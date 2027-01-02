#define _POSIX_C_SOURCE 200809L
#if defined(__APPLE__)
#define _DARWIN_C_SOURCE
#else
#define _DEFAULT_SOURCE
#endif

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static volatile sig_atomic_t g_got_sigint = 0;
static volatile sig_atomic_t g_got_sigterm = 0;
static volatile sig_atomic_t g_got_usr1 = 0;

static void on_sigint(int sig) {
    (void)sig;
    g_got_sigint = 1;
}

static void on_sigterm(int sig) {
    (void)sig;
    g_got_sigterm = 1;
}

static void on_usr1(int sig) {
    (void)sig;
    g_got_usr1 = 1;
}

static void install_handler(int sig, void (*handler)(int)) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handler;
    sigemptyset(&sa.sa_mask);
    sigaction(sig, &sa, NULL);
}

static void block_signal(int sig) {
    sigset_t set;
    sigemptyset(&set);
    sigaddset(&set, sig);
    sigprocmask(SIG_BLOCK, &set, NULL);
}

static void wait_for_signal_unblocked(void) {
    sigset_t empty;
    sigemptyset(&empty);
    sigsuspend(&empty);
}

static int write_text_file(const char *path, const char *text) {
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (fd < 0) {
        return -1;
    }
    size_t len = strlen(text);
    ssize_t written = write(fd, text, len);
    int rc = close(fd);
    return (written == (ssize_t)len && rc == 0) ? 0 : -1;
}

static void exec_self(const char *self_path, char *const argv[]) {
    // NOLINTNEXTLINE(clang-analyzer-optin.taint.GenericTaint) -- test fixture re-execs argv.
    execv(self_path, argv);
    _exit(127);
}

static void sleep_forever(void) {
    for (;;) {
        pause();
    }
}

static void kill_and_reap(pid_t pid) {
    if (pid > 0) {
        (void)kill(pid, SIGKILL);
        (void)waitpid(pid, NULL, 0);
    }
}

static pid_t spawn_sleep_child(char *self_path, char *token, char *index_arg) {
    pid_t pid = fork();
    if (pid < 0) {
        return -1;
    }
    if (pid == 0) {
        char mode[] = "--sleep";
        char *child_argv[] = {self_path, mode, token, index_arg, NULL};
        exec_self(self_path, child_argv);
    }
    return pid;
}

static int run_connected_udp(const char *ready_path, int family) {
    struct sockaddr_in v4 = {
        .sin_family = AF_INET, .sin_port = htons(9), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    struct sockaddr_in6 v6 = {
        .sin6_family = AF_INET6, .sin6_port = htons(9), .sin6_addr = in6addr_loopback};
    struct sockaddr *addr = family == AF_INET ? (struct sockaddr *)&v4 : (struct sockaddr *)&v6;
    socklen_t len = family == AF_INET ? sizeof(v4) : sizeof(v6);
    int fd = socket(family, SOCK_DGRAM, 0);
    if (fd < 0 || connect(fd, addr, len) != 0 || getsockname(fd, addr, &len) != 0) {
        return 1;
    }

    char buf[16];
    unsigned port = ntohs(family == AF_INET ? v4.sin_port : v6.sin6_port);
    snprintf(buf, sizeof(buf), "%u", port);
    if (write_text_file(ready_path, buf) != 0) {
        return 1;
    }
    sleep_forever();
    return 0;
}

static int run_socket_owners(const char *ready_path) {
    struct sockaddr_in6 datagram = {.sin6_family = AF_INET6};
    socklen_t udp_len = sizeof(datagram);
    int udp = socket(AF_INET6, SOCK_DGRAM, 0);
    int v6_only = 0;
    if (udp < 0 || setsockopt(udp, IPPROTO_IPV6, IPV6_V6ONLY, &v6_only, sizeof(v6_only)) != 0 ||
        bind(udp, (struct sockaddr *)&datagram, udp_len) != 0 ||
        getsockname(udp, (struct sockaddr *)&datagram, &udp_len) != 0) {
        return 1;
    }

    struct sockaddr_in server = {.sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    socklen_t tcp_len = sizeof(server);
    int listener = socket(AF_INET, SOCK_STREAM, 0);
    int lifetime[2];
    if (listener < 0 || bind(listener, (struct sockaddr *)&server, tcp_len) != 0 ||
        listen(listener, 2) != 0 ||
        getsockname(listener, (struct sockaddr *)&server, &tcp_len) != 0 || pipe(lifetime) != 0) {
        return 1;
    }

    install_handler(SIGCHLD, SIG_IGN);
    enum { ESTABLISHED_OWNER, CLOSE_WAIT_OWNER, OWNER_COUNT };
    int clients[OWNER_COUNT];
    pid_t owners[OWNER_COUNT];
    for (int i = 0; i < OWNER_COUNT; i++) {
        clients[i] = socket(AF_INET, SOCK_STREAM, 0);
        if (clients[i] < 0 || connect(clients[i], (struct sockaddr *)&server, tcp_len) != 0) {
            return 1;
        }
        int accepted = accept(listener, NULL, NULL);
        char byte;
        if (accepted < 0 || (i == CLOSE_WAIT_OWNER && (shutdown(clients[i], SHUT_WR) != 0 ||
                                                       read(accepted, &byte, 1) != 0))) {
            return 1;
        }
        owners[i] = fork();
        if (owners[i] < 0) {
            return 1;
        }
        if (owners[i] == 0) {
            close(lifetime[1]);
            close(listener);
            for (int j = 0; j <= i; j++) {
                close(clients[j]);
            }
            if (dup(udp) < 0 || dup(accepted) < 0 || write(accepted, "!", 1) != 1) {
                _exit(1);
            }
            (void)read(lifetime[0], &byte, 1);
            _exit(0);
        }
        close(accepted);
        if (read(clients[i], &byte, 1) != 1) {
            return 1;
        }
    }
    close(lifetime[0]);
    close(listener);
    close(udp);

    char buf[96];
    int n = snprintf(buf, sizeof(buf), "%u %u %ld %ld", (unsigned)ntohs(datagram.sin6_port),
                     (unsigned)ntohs(server.sin_port), (long)owners[ESTABLISHED_OWNER],
                     (long)owners[CLOSE_WAIT_OWNER]);
    if (n <= 0 || (size_t)n >= sizeof(buf) || write_text_file(ready_path, buf) != 0) {
        return 1;
    }
    sleep_forever();
    return 0;
}

int main(int argc, char **argv) {
    if (argc >= 1 && argv[0][0] == '\0') {
        if (write(1, "ok\n", 3) < 0) {
            _exit(126);
        }
        sleep_forever();
    }
    if (argc < 2) {
        sleep_forever();
    }

    const char *mode = argv[1];
    if (strcmp(mode, "--reexec-empty-argv0") == 0 && argc == 3) {
        char empty[] = "";
        char *child_argv[] = {empty, argv[2], NULL};
        exec_self(argv[0], child_argv);
    }
    if (strcmp(mode, "--broken-pipe") == 0 && argc >= 3) {
        int fds[2];
        if (pipe(fds) != 0) {
            return 126;
        }
        close(fds[0]);
        if (fds[1] != STDOUT_FILENO) {
            if (dup2(fds[1], STDOUT_FILENO) < 0) {
                close(fds[1]);
                return 126;
            }
            close(fds[1]);
        }
        // NOLINTNEXTLINE(clang-analyzer-optin.taint.GenericTaint) -- test fixture runs argv.
        execv(argv[2], &argv[2]);
        _exit(127);
    }
    if (strcmp(mode, "--coop") == 0 && argc == 3) {
        block_signal(SIGINT);
        block_signal(SIGTERM);
        install_handler(SIGINT, on_sigint);
        install_handler(SIGTERM, on_sigterm);
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        while (g_got_sigint == 0 && g_got_sigterm == 0) {
            wait_for_signal_unblocked();
        }
        return g_got_sigint != 0 ? 0 : 1;
    }
    if (strcmp(mode, "--stubborn") == 0 && (argc == 3 || argc == 4)) {
        install_handler(SIGINT, SIG_IGN);
        if (argc == 4) {
            block_signal(SIGTERM);
            install_handler(SIGTERM, on_sigterm);
        } else {
            install_handler(SIGTERM, SIG_IGN);
        }
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        if (argc == 4) {
            while (g_got_sigterm == 0) {
                wait_for_signal_unblocked();
            }
            if (write_text_file(argv[3], "GOT_TERM") != 0) {
                return 1;
            }
        }
        sleep_forever();
    }
    if (strcmp(mode, "--usr1") == 0 && argc == 4) {
        block_signal(SIGUSR1);
        install_handler(SIGUSR1, on_usr1);
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        for (;;) {
            while (g_got_usr1 == 0) {
                wait_for_signal_unblocked();
            }
            g_got_usr1 = 0;
            if (write_text_file(argv[3], "GOT_USR1") != 0) {
                return 1;
            }
        }
    }
    if ((strcmp(mode, "--fork") == 0 || strcmp(mode, "--fork-ignore-sigint") == 0) && argc == 4) {
        if (strcmp(mode, "--fork-ignore-sigint") == 0) {
            install_handler(SIGINT, SIG_IGN);
        }
        char idx1[] = "1";
        char idx2[] = "2";
        pid_t c1 = spawn_sleep_child(argv[0], argv[3], idx1);
        pid_t c2 = c1 > 0 ? spawn_sleep_child(argv[0], argv[3], idx2) : -1;
        if (c1 <= 0 || c2 <= 0) {
            kill_and_reap(c1);
            kill_and_reap(c2);
            return 1;
        }
        char buf[64];
        int n = snprintf(buf, sizeof(buf), "%ld %ld", (long)c1, (long)c2);
        if (n <= 0 || (size_t)n >= sizeof(buf) || write_text_file(argv[2], buf) != 0) {
            kill_and_reap(c1);
            kill_and_reap(c2);
            return 1;
        }
        sleep_forever();
    }
    if (strcmp(mode, "--zombie") == 0 && argc == 3) {
        install_handler(SIGCHLD, SIG_DFL);
        pid_t child = fork();
        if (child < 0) {
            return 1;
        }
        if (child == 0) {
            _exit(0);
        }
        char buf[32];
        int n = snprintf(buf, sizeof(buf), "%ld", (long)child);
        if (n <= 0 || (size_t)n >= sizeof(buf) || write_text_file(argv[2], buf) != 0) {
            return 1;
        }
        sleep_forever();
    }
    if (strcmp(mode, "--udp4") == 0 && argc == 3) {
        return run_connected_udp(argv[2], AF_INET);
    }
    if (strcmp(mode, "--udp6") == 0 && argc == 3) {
        return run_connected_udp(argv[2], AF_INET6);
    }
    if (strcmp(mode, "--socket-owners") == 0 && argc == 3) {
        return run_socket_owners(argv[2]);
    }
    if (strcmp(mode, "--sleep-ready") == 0 && argc >= 3) {
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        sleep_forever();
    }
    if (strcmp(mode, "--sleep") == 0) {
        sigset_t set;
        sigemptyset(&set);
        sigaddset(&set, SIGALRM);
        sigprocmask(SIG_UNBLOCK, &set, NULL);
        install_handler(SIGALRM, SIG_DFL);
        alarm(60);
        sleep_forever();
    }
    return 2;
}
