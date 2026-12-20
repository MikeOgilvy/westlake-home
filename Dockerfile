# 西湖学生主页 · 服务器部署镜像（Node 24 + Chromium，无头登录）
FROM node:24-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ca-certificates fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY cdp.mjs login.mjs portal.mjs ams.mjs server.mjs ./
COPY public ./public

ENV PORT=8731 \
    BIND=0.0.0.0 \
    WESTLAKE_HOME_PUBLIC=1 \
    NO_WINDOW_LOGIN=1 \
    WESTLAKE_HOME_DATA=/data \
    CHROME_BIN=/usr/bin/chromium \
    CHROME_ARGS="--no-sandbox --disable-dev-shm-usage --disable-gpu" \
    HOME=/data/home

EXPOSE 8731
CMD ["node", "server.mjs"]
