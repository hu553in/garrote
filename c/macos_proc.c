#include <arpa/inet.h>
#include <errno.h>
#include <libproc.h>
#include <signal.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc.h>
#include <sys/proc_info.h>
#include <sys/socket.h>
#include <sys/sysctl.h>
#include <unistd.h>

typedef struct {
    int32_t pid;
    int32_t ppid;
    uint32_t uid;
    uint32_t state;
    uint64_t start_token;
    uint64_t rss_bytes;
    uint64_t name_len;
    uint64_t cmd_len;
} GarroteMacProc;

typedef struct {
    int32_t pid;
    uint32_t owner_uid;
    uint32_t proto;
    uint16_t local_port;
    uint8_t listening;
    uint8_t _pad;
} GarroteMacPort;

typedef struct {
    GarroteMacProc meta;
    char *name;
    char *cmd;
} ProcEntry;

typedef struct {
    ProcEntry *procs;
    size_t proc_len;
    size_t proc_cap;
    GarroteMacPort *ports;
    size_t port_len;
    size_t port_cap;
    uint32_t inaccessible_count;
} MacSnapshot;

static int push_proc(MacSnapshot *snap, ProcEntry entry) {
    if (snap->proc_len == snap->proc_cap) {
        size_t next = snap->proc_cap == 0 ? 128 : snap->proc_cap * 2;
        ProcEntry *grown = (ProcEntry *)realloc(snap->procs, next * sizeof(ProcEntry));
        if (!grown) {
            return 0;
        }
        snap->procs = grown;
        snap->proc_cap = next;
    }
    snap->procs[snap->proc_len++] = entry;
    return 1;
}

static int push_port_dedup(MacSnapshot *snap, GarroteMacPort port) {
    for (size_t i = snap->port_len; i > 0; i--) {
        GarroteMacPort *p = &snap->ports[i - 1];
        if (p->pid != port.pid) {
            break;
        }
        if (p->proto == port.proto && p->local_port == port.local_port) {
            if (port.listening) {
                p->listening = 1;
            }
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

static char *read_name(pid_t pid, const struct proc_bsdinfo *bsd, size_t *out_len) {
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
    size_t nlen = bounded_strlen(bsd->pbi_name, sizeof(bsd->pbi_name));
    if (nlen > 0) {
        *out_len = nlen;
        return dup_bytes(bsd->pbi_name, nlen);
    }
    size_t clen = bounded_strlen(bsd->pbi_comm, sizeof(bsd->pbi_comm));
    *out_len = clen;
    return dup_bytes(bsd->pbi_comm, clen);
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

static char *read_cmdline(pid_t pid, const struct proc_bsdinfo *bsd, size_t max_cap, char **scratch,
                          size_t *scratch_cap, size_t *out_len) {
    *out_len = 0;
    int mib[3] = {CTL_KERN, KERN_PROCARGS2, pid};
    if (*scratch_cap == 0) {
        size_t init_cap = max_cap < 65536u ? max_cap : 65536u;
        *scratch = (char *)malloc(init_cap);
        if (!*scratch) {
            return dup_bytes("", 0);
        }
        *scratch_cap = init_cap;
    }
    size_t size = *scratch_cap;
    int ret = sysctl(mib, 3, *scratch, &size, NULL, 0);
    if ((ret != 0 && errno == ENOMEM) || (ret == 0 && size >= *scratch_cap)) {
        if (*scratch_cap < max_cap) {
            char *grown = (char *)realloc(*scratch, max_cap);
            if (!grown) {
                return dup_bytes("", 0);
            }
            *scratch = grown;
            *scratch_cap = max_cap;
            size = *scratch_cap;
            ret = sysctl(mib, 3, *scratch, &size, NULL, 0);
        }
    }
    if (ret != 0 || size < sizeof(int32_t) || size >= *scratch_cap) {
        return dup_bytes("", 0);
    }
    int32_t argc = 0;
    memcpy(&argc, *scratch, sizeof(int32_t));
    const char *payload = *scratch + sizeof(int32_t);
    size_t payload_len = size - sizeof(int32_t);
    if (argc <= 0 || (size_t)argc > payload_len) {
        return dup_bytes("", 0);
    }
    size_t exec_len = bounded_strlen(payload, payload_len);
    if (exec_len >= payload_len) {
        return dup_bytes("", 0);
    }
    size_t ptr_size = (bsd->pbi_flags & PROC_FLAG_LP64) ? 8u : 4u;
    size_t argv0_off = (exec_len + 1u + (ptr_size - 1u)) & ~(ptr_size - 1u);
    if (argv0_off > payload_len) {
        return dup_bytes("", 0);
    }
    for (size_t i = exec_len; i < argv0_off; i++) {
        if (payload[i] != '\0') {
            return dup_bytes("", 0);
        }
    }
    if ((size_t)argc > payload_len - argv0_off) {
        return dup_bytes("", 0);
    }

    size_t pos = argv0_off;
    size_t out_cap = 256u;
    size_t len = 0;
    char *out = (char *)malloc(out_cap);
    if (!out) {
        return NULL;
    }
    for (int32_t arg_idx = 0; arg_idx < argc; arg_idx++) {
        if (pos >= payload_len) {
            free(out);
            return dup_bytes("", 0);
        }
        size_t start = pos;
        while (pos < payload_len && payload[pos] != '\0') {
            pos++;
        }
        if (pos >= payload_len) {
            free(out);
            return dup_bytes("", 0);
        }
        size_t arg_len = pos - start;
        size_t extra = arg_len + (arg_idx > 0 ? 1u : 0u) + 1u;
        if (len + extra > out_cap) {
            while (len + extra > out_cap) {
                out_cap *= 2u;
            }
            char *grown = (char *)realloc(out, out_cap);
            if (!grown) {
                free(out);
                return NULL;
            }
            out = grown;
        }
        if (arg_idx > 0) {
            out[len++] = ' ';
        }
        if (arg_len > 0) {
            memcpy(out + len, payload + start, arg_len);
            len += arg_len;
        }
        pos++;
    }
    out[len] = '\0';
    *out_len = len;
    return out;
}

static void scan_pid_ports(MacSnapshot *snap, pid_t pid, uint32_t uid, int32_t all_states,
                           struct proc_fdinfo **fd_buf, size_t *fd_cap_bytes) {
    if (*fd_cap_bytes == 0) {
        *fd_cap_bytes = 512 * sizeof(struct proc_fdinfo);
        *fd_buf = (struct proc_fdinfo *)malloc(*fd_cap_bytes);
        if (!*fd_buf) {
            *fd_cap_bytes = 0;
            return;
        }
    }
    errno = 0;
    int got = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, *fd_buf, (int)*fd_cap_bytes);
    if (got <= 0) {
        if (errno == EPERM || errno == EACCES) {
            snap->inaccessible_count++;
        }
        return;
    }
    if ((size_t)got >= *fd_cap_bytes) {
        int need = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, NULL, 0);
        if (need <= 0) {
            return;
        }
        size_t want = (size_t)need + 32 * sizeof(struct proc_fdinfo);
        if (want > *fd_cap_bytes) {
            struct proc_fdinfo *grown = (struct proc_fdinfo *)realloc(*fd_buf, want);
            if (!grown) {
                return;
            }
            *fd_buf = grown;
            *fd_cap_bytes = want;
        }
        got = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, *fd_buf, (int)*fd_cap_bytes);
        if (got <= 0) {
            return;
        }
    }
    size_t count = (size_t)got / sizeof(struct proc_fdinfo);
    for (size_t i = 0; i < count; i++) {
        if ((*fd_buf)[i].proc_fdtype != PROX_FDTYPE_SOCKET) {
            continue;
        }
        struct socket_fdinfo si;
        int sret =
            proc_pidfdinfo(pid, (*fd_buf)[i].proc_fd, PROC_PIDFDSOCKETINFO, &si, (int)sizeof(si));
        if (sret != (int)sizeof(si)) {
            continue;
        }
        int fam = si.psi.soi_family;
        if (fam != AF_INET && fam != AF_INET6) {
            continue;
        }
        if (si.psi.soi_kind == SOCKINFO_TCP) {
            uint8_t vflag = si.psi.soi_proto.pri_tcp.tcpsi_ini.insi_vflag;
            unsigned int ip_flags = (unsigned int)INI_IPV4 | (unsigned int)INI_IPV6;
            if (((unsigned int)vflag & ip_flags) == 0u) {
                continue;
            }
            int st = si.psi.soi_proto.pri_tcp.tcpsi_state;
            int is_listen = (st == TSI_S_LISTEN);
            if (!is_listen &&
                !(all_states && (st == TSI_S_ESTABLISHED || st == TSI_S__CLOSE_WAIT))) {
                continue;
            }
            uint16_t port = ntohs((uint16_t)si.psi.soi_proto.pri_tcp.tcpsi_ini.insi_lport);
            if (port == 0) {
                continue;
            }
            GarroteMacPort row;
            row.pid = (int32_t)pid;
            row.owner_uid = uid;
            row.proto = 0;
            row.local_port = port;
            row.listening = is_listen ? 1 : 0;
            row._pad = 0;
            push_port_dedup(snap, row);
        }
    }
}

static uint32_t map_bsd_state(uint32_t pbi_status) {
    if (pbi_status == SZOMB) {
        return 1;
    }
    if (pbi_status == SSTOP) {
        return 2;
    }
    if (pbi_status == SRUN || pbi_status == SSLEEP || pbi_status == SIDL) {
        return 0;
    }
    return 3;
}

uint64_t garrote_macos_snapshot(int32_t scan_all_ports, int32_t all_states) {
    MacSnapshot *snap = (MacSnapshot *)calloc(1, sizeof(MacSnapshot));
    if (!snap) {
        return 0;
    }
    pid_t *pids = NULL;
    int pid_count = 0;
    for (int attempt = 0; attempt < 3; attempt++) {
        int est = proc_listallpids(NULL, 0);
        if (est <= 0) {
            break;
        }
        size_t cap = (size_t)est + ((size_t)est / 4) + 64;
        pid_t *grown = (pid_t *)realloc(pids, cap * sizeof(pid_t));
        if (!grown) {
            free(pids);
            free(snap);
            return 0;
        }
        pids = grown;
        int got = proc_listallpids(pids, (int)(cap * sizeof(pid_t)));
        if (got <= 0) {
            pid_count = 0;
            break;
        }
        pid_count = got;
        if ((size_t)got < cap) {
            break;
        }
    }

    char *arg_scratch = NULL;
    size_t arg_cap = 0;
    size_t arg_max_cap = query_argmax();
    struct proc_fdinfo *fd_buf = NULL;
    size_t fd_cap = 0;
    uid_t my_euid = geteuid();

    for (int i = 0; i < pid_count; i++) {
        pid_t pid = pids[i];
        if (pid <= 0) {
            continue;
        }
        struct proc_bsdinfo bsd;
        errno = 0;
        int ret = proc_pidinfo(pid, PROC_PIDTBSDINFO, 1, &bsd, (int)sizeof(bsd));
        if (ret != (int)sizeof(bsd)) {
            if (errno == EPERM || errno == EACCES) {
                snap->inaccessible_count++;
            }
            continue;
        }
        int is_zombie = (bsd.pbi_status == SZOMB);
        uint64_t rss = 0;
        if (!is_zombie) {
            struct proc_taskinfo ti;
            if (proc_pidinfo(pid, PROC_PIDTASKINFO, 0, &ti, (int)sizeof(ti)) == (int)sizeof(ti)) {
                rss = ti.pti_resident_size;
            } else if (!scan_all_ports && my_euid != 0 && bsd.pbi_uid != my_euid) {
                snap->inaccessible_count++;
            }
        }

        size_t name_len = 0;
        char *name = read_name(pid, &bsd, &name_len);
        size_t cmd_len = 0;
        char *cmd = is_zombie
                        ? dup_bytes("", 0)
                        : read_cmdline(pid, &bsd, arg_max_cap, &arg_scratch, &arg_cap, &cmd_len);
        if (!name || !cmd) {
            free(name);
            free(cmd);
            continue;
        }

        ProcEntry entry;
        entry.meta.pid = (int32_t)pid;
        entry.meta.ppid = (int32_t)bsd.pbi_ppid;
        entry.meta.uid = (uint32_t)bsd.pbi_uid;
        entry.meta.state = map_bsd_state(bsd.pbi_status);
        entry.meta.start_token = bsd.pbi_start_tvsec * 1000000ULL + bsd.pbi_start_tvusec;
        entry.meta.rss_bytes = rss;
        entry.meta.name_len = (uint64_t)name_len;
        entry.meta.cmd_len = (uint64_t)cmd_len;
        entry.name = name;
        entry.cmd = cmd;
        if (!push_proc(snap, entry)) {
            free(name);
            free(cmd);
            continue;
        }

        if (scan_all_ports && !is_zombie) {
            scan_pid_ports(snap, pid, (uint32_t)bsd.pbi_uid, all_states, &fd_buf, &fd_cap);
        }
    }

    free(fd_buf);
    free(arg_scratch);
    free(pids);
    return (uint64_t)(uintptr_t)snap;
}

uint64_t garrote_macos_ports_for_pids(const int32_t *pids, size_t count, int32_t all_states) {
    MacSnapshot *snap = (MacSnapshot *)calloc(1, sizeof(MacSnapshot));
    if (!snap) {
        return 0;
    }
    struct proc_fdinfo *fd_buf = NULL;
    size_t fd_cap = 0;
    for (size_t i = 0; i < count; i++) {
        pid_t pid = (pid_t)pids[i];
        if (pid <= 0) {
            continue;
        }
        struct proc_bsdinfo bsd;
        uint32_t uid = 0;
        if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 1, &bsd, (int)sizeof(bsd)) == (int)sizeof(bsd)) {
            if (bsd.pbi_status == SZOMB) {
                continue;
            }
            uid = (uint32_t)bsd.pbi_uid;
        }
        scan_pid_ports(snap, pid, uid, all_states, &fd_buf, &fd_cap);
    }
    free(fd_buf);
    return (uint64_t)(uintptr_t)snap;
}

static MacSnapshot *snapshot_from_handle(uint64_t handle) {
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

uint64_t garrote_macos_proc_name(uint64_t handle, uint64_t idx, uint8_t *dst, size_t cap) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    if (idx >= snap->proc_len) {
        return 0;
    }
    size_t len = (size_t)snap->procs[idx].meta.name_len;
    size_t n = len < cap ? len : cap;
    if (n > 0 && dst != NULL) {
        memcpy(dst, snap->procs[idx].name, n);
    }
    return (uint64_t)n;
}

uint64_t garrote_macos_proc_cmd(uint64_t handle, uint64_t idx, uint8_t *dst, size_t cap) {
    if (handle == 0) {
        return 0;
    }
    const MacSnapshot *snap = snapshot_from_handle(handle);
    if (idx >= snap->proc_len) {
        return 0;
    }
    size_t len = (size_t)snap->procs[idx].meta.cmd_len;
    size_t n = len < cap ? len : cap;
    if (n > 0 && dst != NULL) {
        memcpy(dst, snap->procs[idx].cmd, n);
    }
    return (uint64_t)n;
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
    MacSnapshot *snap = snapshot_from_handle(handle);
    for (size_t i = 0; i < snap->proc_len; i++) {
        free(snap->procs[i].name);
        free(snap->procs[i].cmd);
    }
    free(snap->procs);
    free(snap->ports);
    free(snap);
}

int32_t garrote_macos_get_start_token(int32_t pid, uint64_t *out_token) {
    if (pid <= 0 || !out_token) {
        return 0;
    }
    struct proc_bsdinfo bsd;
    errno = 0;
    int ret = proc_pidinfo((pid_t)pid, PROC_PIDTBSDINFO, 1, &bsd, (int)sizeof(bsd));
    if (ret != (int)sizeof(bsd)) {
        if (errno == ESRCH) {
            errno = 0;
            if (kill((pid_t)pid, 0) == -1 && errno == ESRCH) {
                return 0;
            }
        }
        return -1;
    }
    if (bsd.pbi_status == SZOMB) {
        return 0;
    }
    *out_token = bsd.pbi_start_tvsec * 1000000ULL + bsd.pbi_start_tvusec;
    return 1;
}
