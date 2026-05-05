#!/usr/bin/env python3
import fcntl
import os
import select
import signal
import struct
import subprocess
import sys
import termios


def parse_int(value, fallback):
    try:
        return int(value)
    except Exception:
        return fallback


def set_window_size(fd, rows, cols):
    try:
        packed = struct.pack("HHHH", rows, cols, 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, packed)
    except Exception:
        pass


cwd = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else os.path.expanduser("~")
shell = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else os.environ.get("SHELL", "/bin/bash")
cols = parse_int(sys.argv[3], 80) if len(sys.argv) > 3 else 80
rows = parse_int(sys.argv[4], 24) if len(sys.argv) > 4 else 24

master_fd, slave_fd = os.openpty()
set_window_size(slave_fd, rows, cols)

env = os.environ.copy()
env["TERM"] = "xterm-256color"
env["COLORTERM"] = "truecolor"
env["FORCE_COLOR"] = "1"

process = subprocess.Popen(
    [shell, "-i"],
    stdin=slave_fd,
    stdout=slave_fd,
    stderr=slave_fd,
    cwd=cwd,
    env=env,
    start_new_session=True,
    close_fds=True,
)

os.close(slave_fd)

stdin_fd = sys.stdin.buffer.fileno()
stdout_fd = sys.stdout.buffer.fileno()


def shutdown():
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except Exception:
        pass

    try:
        os.close(master_fd)
    except Exception:
        pass


try:
    while True:
        readable, _, _ = select.select([master_fd, stdin_fd], [], [], 0.05)

        if master_fd in readable:
            try:
                data = os.read(master_fd, 8192)
            except OSError:
                break

            if not data:
                break

            os.write(stdout_fd, data)
            sys.stdout.buffer.flush()

        if stdin_fd in readable:
            try:
                data = os.read(stdin_fd, 8192)
            except OSError:
                break

            if not data:
                break

            os.write(master_fd, data)

        if process.poll() is not None:
            try:
                while True:
                    readable, _, _ = select.select([master_fd], [], [], 0)

                    if master_fd not in readable:
                        break

                    data = os.read(master_fd, 8192)

                    if not data:
                        break

                    os.write(stdout_fd, data)
                    sys.stdout.buffer.flush()
            except Exception:
                pass

            break
finally:
    shutdown()