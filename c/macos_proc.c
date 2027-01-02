#include <arpa/inet.h>
#include <errno.h>
#include <libproc.h>
#include <limits.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc.h>
#include <sys/proc_info.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/sysctl.h>
#include <unistd.h>

static const uint32_t GARROTE_PROC_ALIVE = 0u;
static const uint32_t GARROTE_PROC_ZOMBIE = 1u;
static const uint32_t GARROTE_PROC_STOPPED = 2u;
static const uint32_t GARROTE_PROC_OTHER = 3u;

static const int32_t GARROTE_TOKEN_UNAVAILABLE = -1;
static const int32_t GARROTE_TOKEN_EXITED = 0;
static const int32_t GARROTE_TOKEN_OK = 1;

static const uint16_t GARROTE_PORT_LISTEN = 0u;
static const uint16_t GARROTE_PORT_CONNECTED = 1u;
static const uint16_t GARROTE_PORT_DATAGRAM = 2u;

typedef struct {
    int32_t pid;
    int32_t ppid;
    uint32_t uid;
    uint32_t state;
    uint64_t start_token;
    uint64_t rss_bytes;
    uint64_t sig_ign_mask;
    uint64_t name_len;
    uint64_t cmd_len;
} GarroteMacProc;

typedef struct {
    int32_t pid;
    uint32_t owner_uid;
    uint16_t local_port;
    uint16_t kind;
} GarroteMacPort;

typedef struct {
    const uint16_t *udp_ports;
    size_t udp_count;
    const uint16_t *connected_ports;
    size_t connected_count;
} PortFilter;

typedef struct {
    GarroteMacProc meta;
    char *name;
    char *cmd;
} ProcEntry;

typedef struct {
    ProcEntry *procs;
    size_t proc_len;
    GarroteMacPort *ports;
    size_t port_len;
    size_t port_cap;
    uint32_t inaccessible_count;
} MacSnapshot;

static void free_snapshot(MacSnapshot *snap) {
    if (!snap) {
        return;
    }
    for (size_t i = 0; i < snap->proc_len; i++) {
        free(snap->procs[i].name);
        free(snap->procs[i].cmd);
    }
    free(snap->procs);
    free(snap->ports);
    free(snap);
}

static bool contains_u16(const uint16_t *list, size_t count, uint16_t value) {
    if (!list || count == 0u) {
        return false;
    }
    for (size_t i = 0; i < count; i++) {
        if (list[i] == value) {
            return true;
        }
    }
    return false;
}

static int push_port_dedup(MacSnapshot *snap, GarroteMacPort port) {
    for (size_t i = snap->port_len; i > 0; i--) {
        const GarroteMacPort *p = &snap->ports[i - 1];
        if (p->pid != port.pid) {
            break;
        }
        if (p->local_port == port.local_port && p->kind == port.kind) {
            return 1;
        }
    }
    if (snap->port_len == snap->port_cap) {
        size_t next = snap->port_cap == 0 ? 64 : snap->port_cap * 2;
        GarroteMacPort *grown =
            (GarroteMacPort *)realloc(snap->ports, next * sizeof(GarroteMacPort));
        if (!grown) {
            return 0;
        }
        snap->ports = grown;
        snap->port_cap = next;
    }
    snap->ports[snap->port_len++] = port;
    return 1;
}

static char *dup_bytes(const char *src, size_t len) {
    char *out = (char *)malloc(len + 1);
    if (!out) {
        return NULL;
    }
    if (len > 0) {
        memcpy(out, src, len);
    }
    out[len] = '\0';
    return out;
}

static size_t bounded_strlen(const char *s, size_t max_len) {
    const char *nul = (const char *)memchr(s, '\0', max_len);
    return nul ? (size_t)(nul - s) : max_len;
}

static uint64_t kinfo_start_token(const struct kinfo_proc *kp) {
    return (uint64_t)kp->kp_proc.p_starttime.tv_sec * 1000000ULL +
           (uint64_t)kp->kp_proc.p_starttime.tv_usec;
}

static int fetch_all_kinfo_procs(struct kinfo_proc **out_procs, size_t *out_count) {
    *out_procs = NULL;
    *out_count = 0;
    int mib[3] = {CTL_KERN, KERN_PROC, KERN_PROC_ALL};
    struct kinfo_proc *buf = NULL;

    for (int attempt = 0; attempt < 4; attempt++) {
        size_t need = 0;
        if (sysctl(mib, 3, NULL, &need, NULL, 0) != 0 || need == 0) {
            free(buf);
            return 0;
        }
        size_t cap = need + (need / 4) + 16u * sizeof(struct kinfo_proc);
        struct kinfo_proc *grown = (struct kinfo_proc *)realloc(buf, cap);
        if (!grown) {
            free(buf);
            return 0;
        }
        buf = grown;
        size_t got = cap;
        errno = 0;
        if (sysctl(mib, 3, buf, &got, NULL, 0) == 0) {
            *out_procs = buf;
            *out_count = got / sizeof(struct kinfo_proc);
            return 1;
        }
        if (errno != ENOMEM) {
            free(buf);
            return 0;
        }
    }

    free(buf);
    return 0;
}

static int fetch_one_kinfo_proc(pid_t pid, struct kinfo_proc *out) {
    int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, pid};
    size_t len = sizeof(*out);
    errno = 0;
    if (sysctl(mib, 4, out, &len, NULL, 0) != 0) {
        return -1;
    }
    if (len == 0) {
        return 0;
    }
    return len == sizeof(*out) ? 1 : -1;
}

static char *read_name(pid_t pid, const struct kinfo_proc *kp, uint64_t *out_len) {
    char pathbuf[PROC_PIDPATHINFO_MAXSIZE];
    int plen = proc_pidpath(pid, pathbuf, sizeof(pathbuf));
    if (plen > 0) {
        size_t slen = bounded_strlen(pathbuf, (size_t)plen < sizeof(pathbuf) ? (size_t)plen
                                                                             : sizeof(pathbuf));
        const char *slash = NULL;
        for (size_t i = slen; i > 0; i--) {
            if (pathbuf[i - 1] == '/') {
                slash = &pathbuf[i];
                break;
            }
        }
        const char *base = slash ? slash : pathbuf;
        size_t blen = slash ? (size_t)((pathbuf + slen) - slash) : slen;
        if (blen > 0) {
            *out_len = blen;
            return dup_bytes(base, blen);
        }
    }
    size_t clen = bounded_strlen(kp->kp_proc.p_comm, sizeof(kp->kp_proc.p_comm));
    *out_len = clen;
    return dup_bytes(kp->kp_proc.p_comm, clen);
}

static size_t query_argmax(void) {
    int mib[2] = {CTL_KERN, KERN_ARGMAX};
    int argmax = 0;
    size_t len = sizeof(argmax);
    if (sysctl(mib, 2, &argmax, &len, NULL, 0) == 0 && argmax > 0) {
        size_t val = (size_t)argmax;
        size_t max_argmax = (size_t)4 * 1024 * 1024;
        if (val > max_argmax) {
            val = max_argmax;
        }
        return val;
    }
    return 262144u;
}

static int read_optional_cmdline(const struct kinfo_proc *kp, uid_t self_euid, size_t max_cap,
                                 char **scratch, size_t *scratch_cap, ProcEntry *entry,
                                 int *out_denied) {
    pid_t pid = kp->kp_proc.p_pid;
    int mib[3] = {CTL_KERN, KERN_PROCARGS2, pid};
    if (*scratch_cap == 0) {
        size_t init_cap = max_cap < 65536u ? max_cap : 65536u;
        *scratch = (char *)malloc(init_cap);
        if (!*scratch) {
            return 0;
        }
        *scratch_cap = init_cap;
    }
    size_t size = *scratch_cap;
    errno = 0;
    int ret = sysctl(mib, 3, *scratch, &size, NULL, 0);
    if ((ret != 0 && errno == ENOMEM) || (ret == 0 && size >= *scratch_cap)) {
        if (*scratch_cap < max_cap) {
            char *grown = (char *)realloc(*scratch, max_cap);
            if (!grown) {
                return 0;
            }
            *scratch = grown;
            *scratch_cap = max_cap;
            size = *scratch_cap;
            errno = 0;
            ret = sysctl(mib, 3, *scratch, &size, NULL, 0);
        }
    }
    if (ret != 0) {
        if (!out_denied) {
            return 1;
        }
        if (errno == EPERM || errno == EACCES) {
            *out_denied = 1;
        } else if (errno == EINVAL) {
            uid_t target_euid = kp->kp_eproc.e_ucred.cr_uid;
            int foreign_non_root = (self_euid != 0 && target_euid != self_euid);
            if (foreign_non_root && getpgid(pid) >= 0) {
                *out_denied = 1;
                return 1;
            }
            errno = 0;
            int krc = kill(pid, 0);
            if ((krc == -1 && errno == EPERM) || (krc == 0 && foreign_non_root)) {
                *out_denied = 1;
            }
        }
        return 1;
    }
    if (!entry || size < sizeof(int32_t) || size >= *scratch_cap) {
        return 1;
    }
    int32_t argc = 0;
    memcpy(&argc, *scratch, sizeof(int32_t));
    char *payload = *scratch + sizeof(int32_t);
    size_t payload_len = size - sizeof(int32_t);
    if (argc <= 0 || (size_t)argc > payload_len) {
        return 1;
    }
    size_t exec_len = bounded_strlen(payload, payload_len);
    if (exec_len >= payload_len) {
        return 1;
    }
    size_t ptr_size = ((unsigned int)kp->kp_proc.p_flag & (unsigned int)P_LP64) != 0u ? 8u : 4u;
    size_t argv0_off = (exec_len + 1u + (ptr_size - 1u)) & ~(ptr_size - 1u);
    if (argv0_off > payload_len) {
        return 1;
    }
    for (size_t i = exec_len; i < argv0_off; i++) {
        if (payload[i] != '\0') {
            return 1;
        }
    }
    if ((size_t)argc > payload_len - argv0_off) {
        return 1;
    }

    size_t pos = argv0_off;
    for (int32_t arg_idx = 0; arg_idx < argc; arg_idx++) {
        if (pos >= payload_len) {
            return 1;
        }
        size_t arg_len = bounded_strlen(payload + pos, payload_len - pos);
        if (pos + arg_len >= payload_len) {
            return 1;
        }
        pos += arg_len;
        if (arg_idx + 1 < argc) {
            payload[pos] = ' ';
        }
        pos++;
    }
    size_t len = (pos - 1u) - argv0_off;
    if (len == 0) {
        return 1;
    }
    entry->cmd = dup_bytes(payload + argv0_off, len);
    if (!entry->cmd) {
        return 0;
    }
    entry->meta.cmd_len = len;
    return 1;
}

static int scan_pid_ports(MacSnapshot *snap, pid_t pid, uint32_t uid, struct proc_fdinfo **fd_buf,
                          size_t *fd_cap_bytes, const PortFilter *filter) {
    if (*fd_cap_bytes == 0) {
        *fd_cap_bytes = 512 * sizeof(struct proc_fdinfo);
        *fd_buf = (struct proc_fdinfo *)malloc(*fd_cap_bytes);
        if (!*fd_buf) {
            *fd_cap_bytes = 0;
            return 0;
        }
    }
    int denied = 0;
    errno = 0;
    int got = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, *fd_buf, (int)*fd_cap_bytes);
    if (got <= 0) {
        if (errno == EPERM || errno == EACCES) {
            snap->inaccessible_count++;
        }
        return 1;
    }
    if ((size_t)got >= *fd_cap_bytes) {
        errno = 0;
        int need = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, NULL, 0);
        if (need <= 0) {
            if (errno == EPERM || errno == EACCES) {
                snap->inaccessible_count++;
            }
            return 1;
        }
        size_t want = (size_t)need + 32 * sizeof(struct proc_fdinfo);
        if (want > *fd_cap_bytes) {
            struct proc_fdinfo *grown = (struct proc_fdinfo *)realloc(*fd_buf, want);
            if (!grown) {
                return 0;
            }
            *fd_buf = grown;
            *fd_cap_bytes = want;
        }
        errno = 0;
        got = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, *fd_buf, (int)*fd_cap_bytes);
        if (got <= 0) {
            if (errno == EPERM || errno == EACCES) {
                snap->inaccessible_count++;
            }
            return 1;
        }
    }
    size_t count = (size_t)got / sizeof(struct proc_fdinfo);
    for (size_t i = 0; i < count; i++) {
        if ((*fd_buf)[i].proc_fdtype != PROX_FDTYPE_SOCKET) {
            continue;
        }
        struct socket_fdinfo si;
        errno = 0;
        int sret =
            proc_pidfdinfo(pid, (*fd_buf)[i].proc_fd, PROC_PIDFDSOCKETINFO, &si, (int)sizeof(si));
        if (sret != (int)sizeof(si)) {
            if (errno == EPERM || errno == EACCES) {
                denied = 1;
            }
            continue;
        }
        int fam = si.psi.soi_family;
        if (fam != AF_INET && fam != AF_INET6) {
            continue;
        }
        const struct in_sockinfo *ip;
        uint16_t kind;
        if (si.psi.soi_kind == SOCKINFO_TCP) {
            int state = si.psi.soi_proto.pri_tcp.tcpsi_state;
            if (state == TSI_S_LISTEN) {
                kind = GARROTE_PORT_LISTEN;
            } else if (filter->connected_count > 0u &&
                       (state == TSI_S_ESTABLISHED || state == TSI_S__CLOSE_WAIT)) {
                kind = GARROTE_PORT_CONNECTED;
            } else {
                continue;
            }
            ip = &si.psi.soi_proto.pri_tcp.tcpsi_ini;
        } else if (filter->udp_count > 0u && si.psi.soi_kind == SOCKINFO_IN &&
                   si.psi.soi_type == SOCK_DGRAM && si.psi.soi_protocol == IPPROTO_UDP) {
            kind = GARROTE_PORT_DATAGRAM;
            ip = &si.psi.soi_proto.pri_in;
        } else {
            continue;
        }
        unsigned int ip_flags = (unsigned int)INI_IPV4 | (unsigned int)INI_IPV6;
        if (((unsigned int)ip->insi_vflag & ip_flags) == 0u) {
            continue;
        }
        uint16_t port = ntohs((uint16_t)ip->insi_lport);
        if (port == 0u ||
            (kind == GARROTE_PORT_CONNECTED &&
             !contains_u16(filter->connected_ports, filter->connected_count, port)) ||
            (kind == GARROTE_PORT_DATAGRAM &&
             !contains_u16(filter->udp_ports, filter->udp_count, port))) {
            continue;
        }
        GarroteMacPort row;
        row.pid = (int32_t)pid;
        row.owner_uid = uid;
        row.local_port = port;
        row.kind = kind;
        if (!push_port_dedup(snap, row)) {
            return 0;
        }
    }
    if (denied) {
        snap->inaccessible_count++;
    }
    return 1;
}

static uint32_t map_bsd_state(uint32_t p_stat) {
    if (p_stat == SZOMB) {
        return GARROTE_PROC_ZOMBIE;
    }
    if (p_stat == SSTOP) {
        return GARROTE_PROC_STOPPED;
    }
    if (p_stat == SRUN || p_stat == SSLEEP || p_stat == SIDL) {
        return GARROTE_PROC_ALIVE;
    }
    return GARROTE_PROC_OTHER;
}

uint64_t garrote_macos_snapshot(bool scan_ports, bool port_owners_only, bool commands_only,
                                int32_t detail_pid, const uint16_t *udp_ports, size_t udp_count,
                                const uint16_t *connected_ports, size_t connected_count) {
    MacSnapshot *snap = (MacSnapshot *)calloc(1, sizeof(MacSnapshot));
    if (!snap) {
        return 0;
    }
    const PortFilter filter = {udp_ports, udp_count, connected_ports, connected_count};
    struct kinfo_proc *kps = NULL;
    size_t kp_count = 0;
    if (!fetch_all_kinfo_procs(&kps, &kp_count)) {
        free(snap);
        return 0;
    }
    if (kp_count > 0) {
        snap->procs = (ProcEntry *)calloc(kp_count, sizeof(ProcEntry));
        if (!snap->procs) {
            free(kps);
            free(snap);
            return 0;
        }
    }

    char *arg_scratch = NULL;
    size_t arg_cap = 0;
    size_t arg_max_cap = query_argmax();
    struct proc_fdinfo *fd_buf = NULL;
    size_t fd_cap = 0;
    uid_t self_euid = geteuid();

    for (size_t i = 0; i < kp_count; i++) {
        const struct kinfo_proc *kp = &kps[i];
        pid_t pid = kp->kp_proc.p_pid;
        if (pid <= 0) {
            continue;
        }
        ProcEntry *entry = &snap->procs[snap->proc_len++];
        entry->meta.pid = (int32_t)pid;
        entry->meta.ppid = (int32_t)kp->kp_eproc.e_ppid;
        entry->meta.uid = (uint32_t)kp->kp_eproc.e_ucred.cr_uid;
        entry->meta.state = map_bsd_state((uint32_t)kp->kp_proc.p_stat);
        entry->meta.start_token = kinfo_start_token(kp);
        entry->meta.sig_ign_mask = (uint64_t)(uint32_t)kp->kp_proc.p_sigignore;

        bool is_zombie = entry->meta.state == GARROTE_PROC_ZOMBIE;
        size_t ports_before = snap->port_len;
        if (scan_ports && !is_zombie &&
            !scan_pid_ports(snap, pid, entry->meta.uid, &fd_buf, &fd_cap, &filter)) {
            goto fail;
        }
        if (port_owners_only && snap->port_len == ports_before) {
            continue;
        }

        bool details = detail_pid == 0 || detail_pid == pid;
        int cmd_denied = 0;
        if (!is_zombie &&
            !read_optional_cmdline(kp, self_euid, arg_max_cap, &arg_scratch, &arg_cap,
                                   details ? entry : NULL, scan_ports ? NULL : &cmd_denied)) {
            goto fail;
        }
        if (cmd_denied) {
            snap->inaccessible_count++;
        }
        if (commands_only && !entry->cmd) {
            continue;
        }

        if (details && !is_zombie) {
            struct proc_taskinfo ti;
            if (proc_pidinfo(pid, PROC_PIDTASKINFO, 0, &ti, (int)sizeof(ti)) == (int)sizeof(ti)) {
                entry->meta.rss_bytes = ti.pti_resident_size;
            }
        }
        if (details) {
            entry->name = read_name(pid, kp, &entry->meta.name_len);
            if (!entry->name) {
                goto fail;
            }
        }
    }

    free(fd_buf);
    free(arg_scratch);
    free(kps);
    return (uint64_t)(uintptr_t)snap;

fail:
    free(fd_buf);
    free(arg_scratch);
    free(kps);
    free_snapshot(snap);
    return 0;
}

uint64_t garrote_macos_ports_for_pids(const int32_t *pids, size_t count, const uint16_t *udp_ports,
                                      size_t udp_count, const uint16_t *connected_ports,
                                      size_t connected_count) {
    MacSnapshot *snap = (MacSnapshot *)calloc(1, sizeof(MacSnapshot));
    if (!snap) {
        return 0;
    }
    const PortFilter filter = {udp_ports, udp_count, connected_ports, connected_count};
    struct proc_fdinfo *fd_buf = NULL;
    size_t fd_cap = 0;
    for (size_t i = 0; i < count; i++) {
        pid_t pid = (pid_t)pids[i];
        if (pid <= 0) {
            continue;
        }
        struct kinfo_proc kp;
        uint32_t uid = 0;
        int rc = fetch_one_kinfo_proc(pid, &kp);
        if (rc == 0) {
            continue;
        }
        if (rc == 1) {
            if (kp.kp_proc.p_stat == SZOMB) {
                continue;
            }
            uid = (uint32_t)kp.kp_eproc.e_ucred.cr_uid;
        }
        if (!scan_pid_ports(snap, pid, uid, &fd_buf, &fd_cap, &filter)) {
            free(fd_buf);
            free_snapshot(snap);
            return 0;
        }
    }
    free(fd_buf);
    return (uint64_t)(uintptr_t)snap;
}

static MacSnapshot *snapshot_from_handle(uint64_t handle) {
    // NOLINTNEXTLINE(performance-no-int-to-ptr) -- Blood FFI passes opaque pointers as uint64_t.
    return (MacSnapshot *)(uintptr_t)handle;
}

uint64_t garrote_macos_proc_count(uint64_t handle) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    return (uint64_t)snap->proc_len;
}

int32_t garrote_macos_proc_at(uint64_t handle, uint64_t idx, GarroteMacProc *out) {
    if (handle == 0 || !out) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    if (idx >= snap->proc_len) {
        return 0;
    }
    *out = snap->procs[idx].meta;
    return 1;
}

static uint64_t copy_snapshot_bytes(const char *src, size_t len, uint8_t *dst, size_t cap) {
    if (!src) {
        return 0;
    }
    size_t n = len < cap ? len : cap;
    if (n > 0 && dst != NULL) {
        memcpy(dst, src, n);
    }
    return (uint64_t)n;
}

uint64_t garrote_macos_proc_name(uint64_t handle, uint64_t idx, uint8_t *dst, size_t cap) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    if (idx >= snap->proc_len) {
        return 0;
    }
    return copy_snapshot_bytes(snap->procs[idx].name, (size_t)snap->procs[idx].meta.name_len, dst,
                               cap);
}

uint64_t garrote_macos_proc_cmd(uint64_t handle, uint64_t idx, uint8_t *dst, size_t cap) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    if (idx >= snap->proc_len) {
        return 0;
    }
    return copy_snapshot_bytes(snap->procs[idx].cmd, (size_t)snap->procs[idx].meta.cmd_len, dst,
                               cap);
}

uint64_t garrote_macos_port_count(uint64_t handle) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    return (uint64_t)snap->port_len;
}

int32_t garrote_macos_port_at(uint64_t handle, uint64_t idx, GarroteMacPort *out) {
    if (handle == 0 || !out) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    if (idx >= snap->port_len) {
        return 0;
    }
    *out = snap->ports[idx];
    return 1;
}

uint32_t garrote_macos_inaccessible_count(uint64_t handle) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    return snap->inaccessible_count;
}

void garrote_macos_free_snapshot(uint64_t handle) {
    if (handle == 0) {
        return;
    }
    free_snapshot(snapshot_from_handle(handle));
}

int32_t garrote_macos_get_start_token(int32_t pid, uint64_t *out_token) {
    if (!out_token) {
        return GARROTE_TOKEN_UNAVAILABLE;
    }
    if (pid <= 0) {
        return GARROTE_TOKEN_EXITED;
    }
    struct kinfo_proc kp;
    int rc = fetch_one_kinfo_proc((pid_t)pid, &kp);
    if (rc == 1) {
        if (kp.kp_proc.p_stat == SZOMB) {
            return GARROTE_TOKEN_EXITED;
        }
        *out_token = kinfo_start_token(&kp);
        return GARROTE_TOKEN_OK;
    }
    if (rc == 0) {
        errno = 0;
        if (kill((pid_t)pid, 0) == -1 && errno == ESRCH) {
            return GARROTE_TOKEN_EXITED;
        }
    }
    return GARROTE_TOKEN_UNAVAILABLE;
}

static int usable_tty_path(const char *path) {
    return path[0] != '\0' && strcmp(path, "/dev/tty") != 0;
}

static uint64_t copy_tty_path(const char *path, uint8_t *dst, size_t cap) {
    size_t len = strlen(path);
    if (len == 0 || len > cap) {
        return 0;
    }
    memcpy(dst, path, len);
    return (uint64_t)len;
}

uint64_t garrote_macos_stdin_tty_path(uint8_t *dst, size_t cap) {
    if (!dst || cap == 0) {
        return 0;
    }
    char path_buf[PATH_MAX];
    if (ttyname_r(STDIN_FILENO, path_buf, sizeof(path_buf)) == 0 && usable_tty_path(path_buf)) {
        return copy_tty_path(path_buf, dst, cap);
    }
    struct kinfo_proc kp;
    if (fetch_one_kinfo_proc(getpid(), &kp) == 1 && kp.kp_eproc.e_tdev != (dev_t)-1) {
        char dev_buf[NAME_MAX];
        if (devname_r(kp.kp_eproc.e_tdev, (mode_t)S_IFCHR, dev_buf, (int)sizeof(dev_buf)) != NULL &&
            dev_buf[0] != '\0' && strcmp(dev_buf, "??") != 0) {
            int n = snprintf(path_buf, sizeof(path_buf), "/dev/%s", dev_buf);
            if (n > 0 && (size_t)n < sizeof(path_buf) && usable_tty_path(path_buf)) {
                return copy_tty_path(path_buf, dst, cap);
            }
        }
    }
    if (ttyname_r(STDOUT_FILENO, path_buf, sizeof(path_buf)) == 0 && usable_tty_path(path_buf)) {
        return copy_tty_path(path_buf, dst, cap);
    }
    return 0;
}
