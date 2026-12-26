#!/bin/zsh
# 一条命令部署 any-listen 到 VPS：增量同步源码 → VPS 上 build:web → 重启服务
set -e
rsync -a --exclude node_modules --exclude .git --exclude build --exclude .superpowers --exclude '.DS_Store' \
  "$HOME/any-listen/" folo:/root/any-listen/
ssh folo 'cd /root/any-listen && PATH=/opt/node24/bin:$PATH NODE_ENV=production pnpm build:web 2>&1 | tail -3 && systemctl restart any-listen-web && sleep 2 && systemctl is-active any-listen-web'
echo "VPS deployed: http://100.82.69.2:9500"
# 部署后冒烟（只读/可逆检查）；想跳过用 SKIP_E2E=1 ./deploy-vps.sh
if [[ "$SKIP_E2E" != "1" ]]; then
  echo "Running e2e smoke..."
  node "${0:A:h}/tests/e2e/smoke.mjs" || { echo "E2E smoke failed"; exit 1; }
fi
