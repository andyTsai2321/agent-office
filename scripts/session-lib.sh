# atlas 與 dept 共用：Claude Code 存 session 的位置，以及「有紀錄就接續、沒有就用這個 id 開新的」。
# 用法：source 之後呼叫 session_args <cwd> <session id>，結果放在陣列 SESSION_ARGS。
project_dir() { printf '%s/.claude/projects/%s' "$HOME" "$(printf '%s' "$1" | sed 's#[^A-Za-z0-9]#-#g')"; }
session_args() {
  SESSION_ARGS=(--session-id "$2")
  [ -f "$(project_dir "$1")/$2.jsonl" ] && SESSION_ARGS=(--resume "$2")
  return 0
}
