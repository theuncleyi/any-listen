#!/bin/zsh
# 一条命令部署 any-listen 到 VPS：增量同步源码 → VPS 上 build:web → 重启服务
set -e
rsync -a --exclude node_modules --exclude .git --exclude build --exclude .superpowers --exclude '.DS_Store' \
  "$HOME/any-listen/" folo:/root/any-listen/
ssh folo 'cd /root/any-listen && PATH=/opt/node24/bin:$PATH NODE_ENV=production pnpm build:web 2>&1 | tail -3 && systemctl restart any-listen-web && sleep 2 && systemctl is-active any-listen-web'
echo "VPS deployed: http://100.82.69.2:9500"
