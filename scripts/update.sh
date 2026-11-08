#!/usr/bin/env bash
# 更新辦公室：bash scripts/update.sh [--yes]
#   1. 檢查：git repo、在 main、被追蹤的檔沒有本地修改（你的個人檔都在 .gitignore 裡，不算）
#   2. 辦公室 server 在跑就提醒先關（--yes 跳過詢問）
#   3. git fetch，列出這次會更新什麼；新版要新增的檔在你這裡已經有同名的 → 停下（不讓 pull 蓋掉你的檔）
#   4. git pull --ff-only（不會自動 merge 或 reset）。已經是最新版就跳過這步，照樣做 5–7（上次中途失敗的話會接著補完）
#   5. scripts/init-local.sh：補新的範本檔（已有的檔不動）
#   6. 同步部門設定：agents/<id>/.claude/settings.json 跟範本不同 → 先備份成 settings.json.bak-<時間>，再用範本覆蓋；
#      舊檔裡有範本沒有的設定（例如你加的 deny）→ 列出來警告，請你搬到 settings.local.json。
#      .claude/skills 連結不見了或斷了就補回來。settings.local.json（你自己的設定）永遠不動
#   7. scripts/migrations/ 裡還沒跑過的資料轉換（跑過的記在 runtime/migrations-done.txt）
#   8. 印出更新前後的版本、警告、退回指令。從第 4 步開始的輸出（含失敗時的退回指令）都存在 runtime/update-<時間>.log
# 不會碰的：USER.md、MEMORY.md、IDENTITY.md、team.json、各部門的記憶和角色檔、settings.local.json、blocked-domains.txt、runtime/（只寫 log 和紀錄）。
set -Eeuo pipefail
cd "$(dirname "$0")/.."
REPO=$(pwd)
YES=0; [ "${1:-}" = "--yes" ] && YES=1
TS=${UPDATE_TS:-$(date +%Y%m%d-%H%M%S)}   # UPDATE_TS：測試用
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
if command -v curl >/dev/null && curl -s -o /dev/null --max-time 1 "http://127.0.0.1:${PORT}/team.json"; then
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
if [ "$OLD" != "$NEW" ]; then
  git merge-base --is-ancestor "$OLD" "$NEW" || stop "你的 main 有上游沒有的 commit，沒辦法直接快轉。用 git log origin/main..main 看是哪些；確定不要的話，請自己處理（這支腳本不會自動 merge 或 reset）。"
  # 新版要開始追蹤的檔，你這裡已經有同名的（多半是你的個人檔）：pull 會直接蓋掉、退回時還會刪掉 → 先停下（B8 U3）
  clash=$(git diff --name-only --diff-filter=A "$OLD" "$NEW" | while IFS= read -r f; do if [ -e "$f" ] || [ -L "$f" ]; then printf '%s\n' "$f"; fi; done)
  if [ -n "$clash" ]; then
    say "新版要加進 git 的這些檔，你這裡已經有了（不在 git 裡）："; printf '%s\n' "$clash" | sed 's/^/  /'
    stop "繼續的話它們會被新版的內容蓋掉。請先把它們改名或搬到別的地方，再跑一次；之後要用的話再把內容搬回去。"
  fi
fi

# ---------- 從這裡開始會改東西：輸出同時寫進 log（失敗時的退回指令也在裡面，B8 U5） ----------
mkdir -p runtime
LOG="runtime/update-${TS}.log"
exec > >(tee -a "$LOG") 2>&1
BAKS=(); WARN=()
rollback() {
  say ""
  if [ "$OLD" = "$NEW" ]; then
    say "這次沒有換版本。要退回上一次的更新：版本照那次的 runtime/update-*.log 退回，再加上這次做的備份（B10 V3）："
  else
    say "要退回更新前的版本："
    say "  git -C \"${REPO}\" reset --keep ${OLD}"
  fi
  for b in "${BAKS[@]+"${BAKS[@]}"}"; do say "  cp \"${REPO}/${b}\" \"${REPO}/${b%.bak-*}\""; done
  [ "$OLD" = "$NEW" ] && [ ${#BAKS[@]} -eq 0 ] && say "  （這次沒有做任何備份）"
  say "（reset --keep 只移動被追蹤的檔，你的個人檔不會被動到；有本地修改會拒絕，不會覆蓋。資料轉換如果跑過，退回不會還原它。）"
}
warnings() { if [ ${#WARN[@]} -gt 0 ]; then say ""; say "要注意："; printf '%s\n' "${WARN[@]}"; fi; }
trap 'say ""; say "⛔ 更新中途失敗（原因在上面）。修好原因後再跑一次 bash scripts/update.sh，會接著把剩下的步驟做完；或照下面退回。"; warnings; rollback' ERR

# ---------- 4. 拉下來 ----------
if [ "$OLD" = "$NEW" ]; then
  say "已經是最新版（$(git log -1 --format='%h %ad' --date=short)）。檢查範本、部門設定和資料轉換有沒有做完…"
else
  say "這次會更新："; git log --oneline "$OLD..$NEW" | sed 's/^/  /'
  notes=$(git diff "$OLD" "$NEW" -- CHANGELOG.md | sed -n 's/^+\([^+]\)/\1/p; s/^+$//p')
  if [ -n "$notes" ]; then say ""; say "CHANGELOG 新的部分："; printf '%s\n' "$notes" | sed 's/^/  /'; fi
  say ""
  if ! git pull --ff-only --quiet origin main; then
    trap - ERR
    stop "git pull --ff-only 失敗。最常見的原因：你有一個沒進 git 的檔，跟新版要加的檔同名。照上面 git 的訊息把那個檔改名或搬走，再跑一次。"
  fi
fi

# ---------- 5. 補範本 ----------
bash scripts/init-local.sh | sed 's/^/  /'

# ---------- 6. 同步部門設定 ----------
TPL=agents/_template/.claude/settings.json
# 範本的每一個歷史版本（B10 V2）：舊設定裡的項目只要出現在任何一版範本裡，就是「以前範本給的」，不是用戶加的
TPLV=$(mktemp -d); trap 'rm -rf "$TPLV"' EXIT
cp "$TPL" "$TPLV/now.json"
git log --format=%H -- "$TPL" | while IFS= read -r h; do git show "$h:$TPL" > "$TPLV/$h.json" 2>/dev/null || true; done
# 用戶自己加、還沒搬到 settings.local.json 的設定（deny、allow、其他 key），一行一項（B8 U2）。
# 參數：要檢查的檔、那個部門的 settings.local.json。已經搬到 local 的不再列
extra() { python3 - "$1" "$2" "$TPLV" <<'PY'
import glob, json, os, sys
src, local, tdir = sys.argv[1:4]
def load(p):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return None
old = load(src)
if old is None: print("（讀不懂這份 settings.json，請自己打開看）"); sys.exit(0)
known = [t for t in (load(f) for f in glob.glob(os.path.join(tdir, "*.json"))) if t is not None] + ([load(local)] if os.path.exists(local) else [])
def walk(o, ns, path):
    if isinstance(o, dict):
        for k, v in o.items():
            if k.startswith("_"): continue
            walk(v, [n.get(k) for n in ns if isinstance(n, dict)], f"{path}.{k}" if path else k)
    elif isinstance(o, list):
        for x in o:
            if not any(isinstance(n, list) and x in n for n in ns): print(f"{path}: {json.dumps(x, ensure_ascii=False)}")
    elif not any(n == o for n in ns): print(f"{path}: {json.dumps(o, ensure_ascii=False)}")
walk(old, known, "")
PY
}
bakname() { local b="$1.bak-${TS}" k=2; while [ -e "$b" ] || [ -L "$b" ]; do b="$1.bak-${TS}-$k"; k=$((k + 1)); done; printf '%s' "$b"; }   # 同一秒跑兩次也不蓋掉（B8 U4）
synced=()
for d in agents/*/; do
  id=$(basename "$d")
  case "$id" in _template|cto|_*|.*) continue ;; esac   # 範本和 CTO 在 git 裡（pull 就更新了）；_離職、暫存資料夾不管
  [ -d "${d}.claude" ] || continue
  s="${d}.claude/settings.json"
  if [ -L "$s" ]; then say "  略過 ${s}（是連結，不覆蓋）"; continue; fi
  if ! { [ -f "$s" ] && cmp -s "$s" "$TPL"; }; then
    if [ -f "$s" ]; then b=$(bakname "$s"); cp -p "$s" "$b"; BAKS+=("$b"); fi
    cp "$TPL" "$s"; synced+=("$id")
  fi
  # 被移除的設定：每次都檢查這個部門所有的 .bak（B10 V1：上次中途失敗、警告沒印出來，這次照樣會列；之後範本再改版也不會漏）。
  # 搬到 settings.local.json 之後就不再列；確定不要了，就刪掉那些 .bak
  lost=""
  for bk in "${s}".bak-*; do [ -f "$bk" ] && lost+=$(extra "$bk" "${d}.claude/settings.local.json")$'\n'; done
  lost=$(printf '%s' "$lost" | sed '/^$/d' | sort -u)
  if [ -n "$lost" ]; then
    W="⚠️ ${id} 的 .claude/settings.json 有範本沒有的設定，已經從 settings.json 移除（原本的內容在 ${s}.bak-*）："
    say "$W"; WARN+=("$W")
    while IFS= read -r l; do say "    ${l}"; WARN+=("    ${l}"); done <<< "$lost"
    WARN+=("   要繼續用的話，請搬到 ${d}.claude/settings.local.json（那個檔更新時永遠不會動）；確定不要了，就刪掉那些 .bak。")
  fi
  k="${d}.claude/skills"
  # 斷掉的連結（B8 U1）：只刪連結本身，再建一個正確的
  if [ -L "$k" ] && [ ! -e "$k" ]; then rm "$k"; say "  ${id} 的 .claude/skills 連結斷了，已重建"; fi
  [ -e "$k" ] || [ -L "$k" ] || ln -s ../../../skills "$k"
done
if [ ${#synced[@]} -gt 0 ]; then say "已同步部門設定：${synced[*]}（舊的存成 settings.json.bak-${TS}）"; else say "部門設定都是最新的。"; fi
for d in agents/*/.claude/settings.json workspace/.claude/settings.json; do
  case "$d" in agents/_*) continue ;; esac
  [ -f "$d" ] || continue
  grep -q tool-guard "$d" || WARN+=("⚠️ ${d} 沒有接 tool-guard（封鎖網域不會生效）")
done

# ---------- 7. 資料轉換 ----------
DONE=runtime/migrations-done.txt; touch "$DONE"
for m in scripts/migrations/[0-9]*.sh; do
  [ -e "$m" ] || continue
  name=$(basename "$m")
  grep -qxF "$name" "$DONE" && continue
  say "資料轉換：${name}"; bash "$m"; echo "$name" >> "$DONE"
done

# ---------- 8. 結果 ----------
trap - ERR
say ""
if [ "$OLD" = "$NEW" ]; then say "✅ 檢查完成（$(git log -1 --format=%h)）。"; else say "✅ 更新完成：$(git log -1 --format=%h "$OLD") → $(git log -1 --format='%h %ad' --date=short "$NEW")"; fi
warnings
rollback
[ "$OLD" = "$NEW" ] || { say ""; say "請重開辦公室畫面和總經理的對話，新版才會生效。"; }
say "（這次的輸出存在 ${LOG}）"
