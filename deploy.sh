#!/usr/bin/env bash
# 在服务器上构建并（重新）启动容器。只把端口开在服务器本机 127.0.0.1，由 Cloudflare Tunnel 等反向代理对外。
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-8731}"
DATA="${DATA:-$HOME/.local/share/westlake-home}"
mkdir -p "$DATA/home" && chmod 700 "$DATA"

docker build -t westlake-home .
docker rm -f westlake-home >/dev/null 2>&1 || true
docker run -d --name westlake-home --restart unless-stopped \
  --user "$(id -u):$(id -g)" \
  -p "127.0.0.1:${PORT}:8731" \
  -v "$DATA:/data" \
  --shm-size=256m \
  westlake-home
echo "已启动：http://127.0.0.1:${PORT}/ （数据目录 $DATA）"
