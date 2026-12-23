#!/bin/sh
set -eu

SOCK_DIR="/run/hopfort"
SOCK_PATH="${SOCK_DIR}/guacd.sock"

mkdir -p "${SOCK_DIR}"
chown 10001:10001 "${SOCK_DIR}"
chmod 0750 "${SOCK_DIR}"
rm -f "${SOCK_PATH}"

# 仅绑定容器回环地址，并通过 0660 权限 Unix Domain Socket 仅授权给非 root hopfort-server (10001:10001)
/opt/guacamole/sbin/guacd -b 127.0.0.1 -l 4822 -f &
GUACD_PID=$!

trap 'kill "${GUACD_PID}" 2>/dev/null || true' INT TERM

exec socat "UNIX-LISTEN:${SOCK_PATH},user=10001,group=10001,mode=660,fork,reuseaddr" "TCP:127.0.0.1:4822"

