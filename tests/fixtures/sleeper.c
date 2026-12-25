#define _POSIX_C_SOURCE 200809L

#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static volatile sig_atomic_t g_got_sigint = 0;
static volatile sig_atomic_t g_got_usr1 = 0;

static void on_sigint(int sig) {
    (void)sig;
    g_got_sigint = 1;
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
    execv(self_path, argv);
    _exit(127);
}

static void sleep_forever(void) {
    for (;;) {
        pause();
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
    if (strcmp(mode, "--coop") == 0 && argc == 3) {
        install_handler(SIGINT, on_sigint);
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        while (g_got_sigint == 0) {
            pause();
        }
        return 0;
    }
    if (strcmp(mode, "--stubborn") == 0 && argc == 3) {
        install_handler(SIGINT, SIG_IGN);
        install_handler(SIGTERM, SIG_IGN);
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        sleep_forever();
    }
    if (strcmp(mode, "--usr1") == 0 && argc == 4) {
        install_handler(SIGUSR1, on_usr1);
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        for (;;) {
            pause();
            if (g_got_usr1 != 0) {
                g_got_usr1 = 0;
                if (write_text_file(argv[3], "GOT_USR1") != 0) {
                    return 1;
                }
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
        pid_t c2 = spawn_sleep_child(argv[0], argv[3], idx2);
        if (c1 <= 0 || c2 <= 0) {
            return 1;
        }
        char buf[64];
        int n = snprintf(buf, sizeof(buf), "%ld %ld", (long)c1, (long)c2);
        if (n <= 0 || (size_t)n >= sizeof(buf) || write_text_file(argv[2], buf) != 0) {
            return 1;
        }
        sleep_forever();
    }
    if (strcmp(mode, "--zombie") == 0 && argc == 3) {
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
    if (strcmp(mode, "--sleep-ready") == 0 && argc >= 3) {
        if (write_text_file(argv[2], "ok") != 0) {
            return 1;
        }
        sleep_forever();
    }
    sleep_forever();
    return 0;
}
