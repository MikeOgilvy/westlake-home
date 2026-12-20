#!/usr/bin/env bash
# 可选：把西湖大学官网的校徽和网站图标下载到 public/img/，只供自己本机使用。
# 校徽属于西湖大学，所以没有放进仓库；不下载的话页面会显示自带的图标。
set -euo pipefail
cd "$(dirname "$0")/../public"
mkdir -p img
for v in color white; do
  curl -fsSL -o "img/westlake-logo-$v.png" "https://www.westlake.edu.cn/images/header_icon_$v.png"
done
curl -fsSL -o img/favicon.ico https://www.westlake.edu.cn/favicon.ico
echo "已下载到 public/img/"
