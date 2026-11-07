#!/usr/bin/env bash
# 第一次使用（或建好新部門之後）跑一次：把 *.example.* 範本複製成真正的檔案（已經有就不動），並開啟 git 的個資防護 hook。
# 真正的檔案（USER.md、MEMORY.md、IDENTITY.md、NOW.md、team.json…）都在 .gitignore 裡，不會進 git。
set -euo pipefail
cd "$(dirname "$0")/.."
n=0
for ex in workspace/*.example.md agents/*/*.example.md team.example.json blocked-domains.example.txt; do
  [ -e "$ex" ] || continue
  real="${ex/.example/}"
  if [ ! -e "$real" ]; then cp "$ex" "$real"; n=$((n + 1)); echo "建立 $real"; fi
done
git config core.hooksPath .githooks 2>/dev/null && echo "已開啟 pre-commit 個資防護（.githooks/pre-commit）" || echo "注意：這裡不是 git repo，沒有開啟 pre-commit 防護"
echo "完成（新建 $n 個檔）"
