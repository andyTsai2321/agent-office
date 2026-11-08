#!/usr/bin/env bash
# 更新辦公室：bash scripts/update.sh [--yes]
#   1. 檢查：git repo、在 main、被追蹤的檔沒有本地修改（你的個人檔都在 .gitignore 裡，不算）
#   2. 辦公室 server 在跑就提醒先關（--yes 跳過詢問）
#   3. git fetch，列出這次會更新什麼；已是最新就結束
#   4. git pull --ff-only（不會自動 merge 或 reset）
#   5. scripts/init-local.sh：補新的範本檔（已有的檔不動）
#   6. 同步部門設定：agents/<id>/.claude/settings.json 跟範本不同 → 先備份成 settings.json.bak-<時間>，再用範本覆蓋；
#      .claude/skills 連結不見了就補回來。settings.local.json（你自己的設定）永遠不動
#   7. scripts/migrations/ 裡還沒跑過的資料轉換（跑過的記在 runtime/migrations-done.txt）
#   8. 印出更新前後的版本、退回指令；同一份也寫進 runtime/update-<時間>.log
# 不會碰的：USER.md、MEMORY.md、IDENTITY.md、team.json、各部門的記憶和角色檔、settings.local.json、blocked-domains.txt、runtime/。
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$(pwd)
YES=0; [ "${1:-}" = "--yes" ] && YES=1
TS=$(date +%Y%m%d-%H%M)
say() { printf '%s\n' "$*"; }
stop() { say ""; say "⛔ $*"; say "沒有改任何東西。"; exit 1; }

# ---------- 1. 檢查 ----------
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || stop "這裡不是 git repo（${REPO}）。"
branch=$(git symbolic-ref --short -q HEAD || true)
[ "$branch" = "main" ] || stop "現在不在 main（在：${branch:-沒有分支}）。先 git switch main 再更新。"
dirty=$(git status --porcelain --untracked-files=no)
if [ -n "$dirty" ]; then
  say "這些被追蹤的檔有本地修改："; printf '%s\n' "$dirty" | sed 's/^/  /'
  stop "更新會覆蓋它們。個人內容請放在不進 git 的檔（例如 USER.md、settings.local.json）；想丟掉修改就 git restore <檔>，想留著就先備份到別的地方再 restore。"
fi

# ---------- 2. 辦公室 server ----------
PORT=${OFFICE_PORT:-4545}
if command -v curl >/dev/null && curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/team.json"; then
  say "辦公室畫面（port ${PORT}）還開著。更新完要重開它才會用到新版。"
  if [ $YES -eq 0 ]; then
    [ -t 0 ] || stop "要繼續請加 --yes。"
    read -r -p "繼續更新？[y/N] " a; [ "$a" = "y" ] || [ "$a" = "Y" ] || stop "你選了不更新。"
  fi
fi

# ---------- 3. 有什麼新的 ----------
OLD=$(git rev-parse HEAD)
git fetch --quiet origin main || stop "git fetch 失敗（網路或 GitHub 連不上）。"
NEW=$(git rev-parse origin/main)
if [ "$OLD" = "$NEW" ]; then say "已經是最新版（$(git log -1 --format='%h %ad' --date=short)）。"; exit 0; fi
if ! git merge-base --is-ancestor "$OLD" "$NEW"; then
  stop "你的 main 有上游沒有的 commit，沒辦法直接快轉。用 git log origin/main..main 看是哪些；確定不要的話，請自己處理（這支腳本不會自動 merge 或 reset）。"
fi
say "這次會更新："; git log --oneline "$OLD..$NEW" | sed 's/^/  /'
notes=$(git diff "$OLD" "$NEW" -- CHANGELOG.md | sed -n 's/^+\([^+]\)/\1/p; s/^+$//p')
[ -n "$notes" ] && { say ""; say "CHANGELOG 新的部分："; printf '%s\n' "$notes" | sed 's/^/  /'; }

# ---------- 4. 拉下來 ----------
say ""
git pull --ff-only --quiet origin main || stop "git pull --ff-only 失敗。最常見的原因：你有一個沒進 git 的檔，跟新版要加的檔同名。照上面 git 的訊息把那個檔改名或搬走，再跑一次。"

# 從這裡開始已經換成新版：之後失敗也要印出退回指令
BAKS=()
rollback() {
  say ""; say "要退回更新前的版本："
  say "  git -C \"$REPO\" reset --keep $OLD"
  for b in "${BAKS[@]+"${BAKS[@]}"}"; do say "  cp \"$REPO/$b\" \"$REPO/${b%.bak-*}\""; done
  say "（reset --keep 只移動被追蹤的檔，你的個人檔不會被動到；有本地修改會拒絕，不會覆蓋。資料轉換如果跑過，退回不會還原它。）"
}
trap 'say ""; say "⛔ 更新中途失敗。"; rollback' ERR

# ---------- 5. 補範本 ----------
bash scripts/init-local.sh | sed 's/^/  /'

# ---------- 6. 同步部門設定 ----------
TPL=agents/_template/.claude/settings.json
synced=()
for d in agents/*/; do
  id=$(basename "$d")
  case "$id" in _template|cto|_*|.*) continue ;; esac   # 範本和 CTO 在 git 裡（pull 就更新了）；_離職、暫存資料夾不管
  [ -d "$d.claude" ] || continue
  s="$d.claude/settings.json"
  if [ -L "$s" ]; then say "  略過 ${s}（是連結，不覆蓋）"; continue; fi
  if [ -f "$s" ] && cmp -s "$s" "$TPL"; then :; else
    if [ -f "$s" ]; then cp -p "$s" "$s.bak-$TS"; BAKS+=("$s.bak-$TS"); fi
    cp "$TPL" "$s"; synced+=("$id")
  fi
  [ -e "$d.claude/skills" ] || ln -s ../../../skills "$d.claude/skills"
done
if [ ${#synced[@]} -gt 0 ]; then say "已同步部門設定：${synced[*]}（舊的存成 settings.json.bak-${TS}）"; else say "部門設定都是最新的。"; fi
for d in agents/*/.claude/settings.json workspace/.claude/settings.json; do
  case "$d" in agents/_*) continue ;; esac
  [ -f "$d" ] || continue
  grep -q tool-guard "$d" || say "⚠️ $d 沒有接 tool-guard（封鎖網域不會生效）"
done

# ---------- 7. 資料轉換 ----------
mkdir -p runtime; DONE=runtime/migrations-done.txt; touch "$DONE"
for m in scripts/migrations/[0-9]*.sh; do
  [ -e "$m" ] || continue
  name=$(basename "$m")
  grep -qxF "$name" "$DONE" && continue
  say "資料轉換：$name"; bash "$m"; echo "$name" >> "$DONE"
done

# ---------- 8. 結果 ----------
trap - ERR
{
  say ""; say "✅ 更新完成：$(git log -1 --format=%h "$OLD") → $(git log -1 --format='%h %ad' --date=short "$NEW")"
  rollback
  say ""; say "請重開辦公室畫面和總經理的對話，新版才會生效。"
} | tee "runtime/update-$TS.log"
