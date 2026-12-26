#!/bin/zsh
# 拆石/大改前的源码快照备份：git bundle（含完整历史）+ 本地备份分支 + tag
# 用法：./scripts/backup.sh [label]   例：./scripts/backup.sh before-split-p1
set -e
REPO_ROOT="${0:A:h:h}"
LABEL="${1:-manual}"
STAMP="$(date +%Y%m%d-%H%M)"
SHA="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
BACKUP_DIR="$HOME/any-listen-backups"
BUNDLE="$BACKUP_DIR/any-listen-${SHA}-${STAMP}.bundle"

mkdir -p "$BACKUP_DIR"
git -C "$REPO_ROOT" bundle create "$BUNDLE" --all
git -C "$REPO_ROOT" branch -f "backup/${LABEL}-${STAMP}" HEAD
git -C "$REPO_ROOT" tag -f "backup-${LABEL}-${STAMP}" HEAD

echo "Backup created:"
echo "  bundle : $BUNDLE"
echo "  branch : backup/${LABEL}-${STAMP}"
echo "  tag    : backup-${LABEL}-${STAMP}  (HEAD=$SHA)"
echo "恢复：git clone $BUNDLE any-listen-restore  或  git checkout backup-${LABEL}-${STAMP}"
