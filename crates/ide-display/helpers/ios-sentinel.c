#include <errno.h>
#include <poll.h>
#include <stdio.h>
#include <unistd.h>
/* EOF closes normally; timeout handles a stranded spawn wrapper. */
int main(void) {
    puts("READY 1"); fflush(stdout);
    for (;;) {
        struct pollfd input = {STDIN_FILENO, POLLIN, 0};
        int ready = poll(&input, 1, 3000);
        if (ready < 0 && errno == EINTR) continue;
        if (ready <= 0) return 0;
        char byte;
        if (read(STDIN_FILENO, &byte, 1) <= 0) return 0;
        if (byte != 'p') return 2;
        puts("PONG");
        if (fflush(stdout) != 0) return 0;
    }
}
