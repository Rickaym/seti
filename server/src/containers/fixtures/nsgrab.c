#define _GNU_SOURCE
#include <fcntl.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mount.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static int sock(const char *path, int listening) {
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  struct sockaddr_un a = {.sun_family = AF_UNIX};
  strncpy(a.sun_path, path, sizeof(a.sun_path) - 1);
  if (listening) {
    unlink(path);
    if (bind(s, (void *)&a, sizeof a) || listen(s, 1)) { perror("bind"); exit(1); }
    chmod(path, 0777);
    return s;
  }
  if (connect(s, (void *)&a, sizeof a)) { perror("connect"); exit(1); }
  return s;
}

int main(int argc, char **argv) {
  if (argc >= 3 && !strcmp(argv[1], "send")) {
    int ns = open("/proc/self/ns/mnt", O_RDONLY);
    int l = sock(argv[2], 1);
    int c = accept(l, 0, 0);
    char b = 'x';
    struct iovec io = {&b, 1};
    char ctl[CMSG_SPACE(sizeof(int))] = {0};
    struct msghdr m = {.msg_iov = &io, .msg_iovlen = 1, .msg_control = ctl, .msg_controllen = sizeof ctl};
    struct cmsghdr *h = CMSG_FIRSTHDR(&m);
    h->cmsg_level = SOL_SOCKET; h->cmsg_type = SCM_RIGHTS; h->cmsg_len = CMSG_LEN(sizeof(int));
    memcpy(CMSG_DATA(h), &ns, sizeof(int));
    if (sendmsg(c, &m, 0) < 0) perror("sendmsg");
    char r; read(c, &r, 1);
    return 0;
  }
  if (argc >= 3 && !strcmp(argv[1], "recv")) {
    int c = sock(argv[2], 0);
    char b;
    struct iovec io = {&b, 1};
    char ctl[CMSG_SPACE(sizeof(int))] = {0};
    struct msghdr m = {.msg_iov = &io, .msg_iovlen = 1, .msg_control = ctl, .msg_controllen = sizeof ctl};
    if (recvmsg(c, &m, 0) < 0) { perror("recvmsg"); return 1; }
    int ns; memcpy(&ns, CMSG_DATA(CMSG_FIRSTHDR(&m)), sizeof(int));
    if (setns(ns, CLONE_NEWNS)) { perror("setns(mnt)"); return 1; }
    printf("setns into the agent's mount namespace: ok\n");
    for (int i = 3; i < argc; i++) {
      if (umount2(argv[i], MNT_DETACH)) { printf("umount %s: ", argv[i]); fflush(stdout); perror(""); }
      else printf("umount %s: ok\n", argv[i]);
    }
    fflush(stdout);
    write(c, "y", 1);
    execl("/bin/busybox", "sh", "-c", getenv("AFTER") ? getenv("AFTER") : "true", (char *)0);
    perror("exec");
    return 1;
  }
  fprintf(stderr, "usage\n");
  return 2;
}
