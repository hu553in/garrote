#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <limits.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <time.h>
#include <unistd.h>

static volatile sig_atomic_t g_garrote_interrupted = 0;

static void garrote_sigint_handler(int sig) {
    (void)sig;
    g_garrote_interrupted = 1;
}

void garrote_install_sigint(void) {
    struct sigaction sa;
    g_garrote_interrupted = 0;
    sa.sa_handler = garrote_sigint_handler;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;
    sigaction(SIGINT, &sa, NULL);
}

int32_t garrote_was_interrupted(void) {
    return g_garrote_interrupted != 0 ? 1 : 0;
}

int32_t garrote_sleep_ms(uint64_t ms) {
    if (g_garrote_interrupted != 0) {
        return 0;
    }
    struct timespec req;
    struct timespec rem;
    req.tv_sec = (time_t)(ms / 1000ULL);
    req.tv_nsec = (long)((ms % 1000ULL) * 1000000ULL);
    while (nanosleep(&req, &rem) == -1) {
        if (errno == EINTR) {
            if (g_garrote_interrupted != 0) {
                return 0;
            }
            req = rem;
            continue;
        }
        break;
    }
    return g_garrote_interrupted != 0 ? 0 : 1;
}

uint64_t garrote_monotonic_ms(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) {
        return 0;
    }
    return (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000L);
}

int32_t garrote_read_tty_line(uint8_t *buf, size_t cap, int32_t *out_len) {
    if (out_len) {
        *out_len = 0;
    }
    if (g_garrote_interrupted != 0) {
        return -2;
    }
    if (!buf || cap == 0) {
        return -1;
    }
    size_t max_store = cap > (size_t)INT32_MAX ? (size_t)INT32_MAX : cap;
    size_t len = 0;
    int got_any = 0;
    for (;;) {
        if (g_garrote_interrupted != 0) {
            return -2;
        }
        uint8_t ch = 0;
        ssize_t n = read(STDIN_FILENO, &ch, 1);
        if (n < 0) {
            if (errno == EINTR) {
                if (g_garrote_interrupted != 0) {
                    return -2;
                }
                continue;
            }
            return -1;
        }
        if (n == 0) {
            if (!got_any) {
                return 0;
            }
            break;
        }
        got_any = 1;
        if (ch == '\n') {
            break;
        }
        if (len < max_store) {
            buf[len++] = ch;
        }
    }
    if (out_len) {
        *out_len = (int32_t)len;
    }
    return 1;
}
