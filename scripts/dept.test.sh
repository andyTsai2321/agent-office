#!/bin/bash
# bash scripts/dept.test.sh — 用假的 claude 測 dept 的失敗回報、殘留鎖、中止時的清理（在暫存資料夾跑，不碰真的部門）
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/scripts" "$T/agents/lucy" "$T/agents/bond" "$T/agents/dev-agent" "$T/agents/review-agent" "$T/plugin" "$T/bin"
cp "$ROOT/dept" "$T/"; cp "$ROOT/scripts/session-lib.sh" "$T/scripts/"
cat > "$T/bin/claude" <<'FAKE'
#!/bin/bash
case "$FAKE" in
  ok) echo '{"session_id":"s1","is_error":false,"num_turns":2,"result":"done ok"}' ;;
  err) echo '{"session_id":"s1","is_error":true,"num_turns":1,"result":"rate limited"}' ;;
  crash) echo "boom" >&2; exit 1 ;;
  sleep) sleep 30 ;;
  args) printf '%s\n' "$@" > "$ARGS_OUT"; echo '{"session_id":"s1","is_error":false,"num_turns":1,"result":"done ok"}' ;;   # 記下 dept 帶給 claude 的參數
  grow) echo 'echo LEAKED' >> "$DEPT_FILE"; echo '{"session_id":"s1","is_error":false,"num_turns":1,"result":"done ok"}' ;;   # 執行中原地改寫 dept
esac
FAKE
chmod +x "$T/bin/claude"; echo task > "$T/t.md"
export PATH="$T/bin:$PATH"; D="$T/dept"; L="$T/runtime/depts/lucy/lock"
fail() { echo "FAIL: $1"; exit 1; }

FAKE=ok "$D" send lucy "$T/t.md" | head -1 | grep -q "session_key: s1" || fail "ok 要印 session_key"
FAKE=ok "$D" send lucy "$T/t.md" >/dev/null || fail "ok 要 exit 0"
FAKE=err "$D" send lucy "$T/t.md" >/dev/null && fail "is_error 要 exit 1"
out="$(FAKE=crash "$D" send lucy "$T/t.md" 2>&1)"; echo "$out" | grep -q "沒有交出結果" || fail "沒輸出要說明：$out"
"$D" send "dev-agent bond" "$T/t.md" 2>/dev/null; [ $? -eq 2 ] || fail "多字部門名要拒絕"
"$D" status > "$T/st"; grep -q "^review-agent " "$T/st" || fail "status 要列出 review-agent（Bert）"
grep -q "^dev-agent " "$T/st" || fail "status 要列出 dev-agent（Tom）"
grep -q "^bond " "$T/st" || fail "status 要列出 bond（Nora）"
grep -q "^lucy " "$T/st" || fail "status 要列出 lucy（Linda）"
[ "$(grep -cE '^(dev-agent|review-agent|bond|lucy) ' "$T/st")" = 4 ] || fail "status 只列 4 個部門"
# 不在 MCP_DEPTS 的部門用 plugin 的 agent-office:<部門> agent，不載入 Playwright MCP；在 MCP_DEPTS 的要載入
for d in bond lucy; do
  FAKE=args ARGS_OUT="$T/args" "$D" send "$d" "$T/t.md" >/dev/null || fail "send ${d}（args）要成功"
  grep -qx "agent-office:${d}" "$T/args" || fail "${d} 要用 --agent agent-office:${d}"
  grep -qx -- "--mcp-config" "$T/args" && fail "${d} 不應該載入 MCP"
done
FAKE=args ARGS_OUT="$T/args" "$D" send dev-agent "$T/t.md" >/dev/null || fail "send dev-agent（args）要成功"
grep -qx "agent-office:dev-agent" "$T/args" || fail "dev-agent 要用 --agent agent-office:dev-agent"
grep -qx -- "--mcp-config" "$T/args" || fail "dev-agent（MCP_DEPTS）要載入 MCP"

mkdir -p "$L" && echo 999999 > "$L/pid"
FAKE=ok "$D" send lucy "$T/t.md" >/dev/null 2>&1 || fail "pid 已不在的鎖要自動清掉"
mkdir -p "$L" && echo $$ > "$L/pid"
"$D" send lucy "$T/t.md" 2>/dev/null; [ $? -eq 3 ] || fail "活著的鎖要回 BUSY"
rm -rf "$L"

FAKE=sleep "$D" send lucy "$T/t.md" >/dev/null 2>&1 & p=$!
for _ in $(seq 20); do [ -f "$L/claude.pid" ] && break; sleep 0.1; done
cp="$(cat "$L/claude.pid")"; kill -TERM $p; wait $p 2>/dev/null; sleep 0.3
kill -0 "$cp" 2>/dev/null && fail "中止時 claude 要一起停"
[ -d "$L" ] && fail "中止時要放掉鎖"

out="$(FAKE=grow DEPT_FILE="$D" "$D" send lucy "$T/t.md" 2>&1)" || fail "dept 執行中被改寫要照常 exit 0：$out"
echo "$out" | grep -q LEAKED && fail "dept 執行中被改寫，不能執行到新加的殘段"
# chat：接進同一個 session、占著鎖（Atlas 派工會 BUSY）、結束放鎖、記一筆
FAKE=ok "$D" chat lucy < /dev/null >/dev/null || fail "chat 要能進出"
[ -d "$L" ] && fail "chat 結束要放鎖"
grep -q "老闆直接對話" "$T/runtime/depts/lucy/dispatches.tsv" || fail "chat 要記在 dispatches"
FAKE=sleep "$D" chat lucy < /dev/null >/dev/null 2>&1 & p=$!
for _ in $(seq 20); do [ -f "$L/kind" ] && break; sleep 0.1; done
"$D" send lucy "$T/t.md" 2>/dev/null; [ $? -eq 3 ] || fail "聊天中派工要回 BUSY"
kill -TERM $p; wait $p 2>/dev/null; pkill -f "^/bin/bash $T/bin/claude" 2>/dev/null; rm -rf "$L"
mkdir -p "$L" && echo $$ > "$L/pid"
"$D" chat lucy < /dev/null 2>/dev/null; [ $? -eq 3 ] || fail "部門在忙時不能聊"
rm -rf "$L"
# ask：跟 send 一樣跑一輪、印回覆，但鎖標成 chat、紀錄寫成辦公室訊息
FAKE=ok "$D" ask lucy "$T/t.md" | grep -q "done ok" || fail "ask 要印回覆"
grep -q "老闆辦公室訊息" "$T/runtime/depts/lucy/dispatches.tsv" || fail "ask 要記在 dispatches"
FAKE=sleep "$D" ask lucy "$T/t.md" >/dev/null 2>&1 & p=$!
for _ in $(seq 20); do [ -f "$L/kind" ] && break; sleep 0.1; done
[ "$(cat "$L/kind" 2>/dev/null)" = chat ] || fail "ask 的鎖要標 chat"
kill -TERM $p; wait $p 2>/dev/null; rm -rf "$L"

# context 大小與「建議 reset」提示（token-opt T1）：假 HOME 底下放假的 session jsonl，不碰真的 ~/.claude
H="$T/home"; PD="$H/.claude/projects/$(printf '%s' "$T/agents/bond" | sed 's#[^A-Za-z0-9]#-#g')"; mkdir -p "$PD"
rm -f "$T/agents/bond/.session-id" "$T/runtime/depts/bond/dispatches.tsv"
HOME="$H" "$D" status > "$T/st" || fail "沒有 session 時 status 不能失敗"
grep -qE '^bond +- +- +idle' "$T/st" || fail "沒有 session 的 context 要顯示 -：$(grep bond "$T/st")"
mkdir -p "$T/runs/A" "$T/runs/B"; echo task > "$T/runs/A/t.md"; echo task > "$T/runs/B/t.md"
FAKE=ok HOME="$H" "$D" send bond "$T/runs/A/t.md" > "$T/o" || fail "沒有 session 的派工要成功"
[ "$(wc -l < "$T/o")" -eq 2 ] && sed -n 2p "$T/o" | grep -q "done ok" || fail "沒有 session 時不能有提示：$(cat "$T/o")"
sid="$(cat "$T/agents/bond/.session-id")"
# 最後一行是 tool_result（沒有 usage）、倒數第二筆是 sidechain，真正的是 250K 那筆
{ printf 'not json, cut in half\n'
  echo '{"type":"assistant","message":{"usage":{"input_tokens":3,"cache_read_input_tokens":200000,"cache_creation_input_tokens":49997}}}'
  echo '{"type":"assistant","isSidechain":true,"message":{"usage":{"input_tokens":1,"cache_read_input_tokens":5000}}}'
  echo '{"type":"user","message":{"content":[{"type":"tool_result","content":"x"}]}}'; } > "$PD/$sid.jsonl"
HOME="$H" "$D" status > "$T/st"; grep -qE '^bond +[0-9a-f-]{36} 250K ' "$T/st" || fail "status 要顯示 250K：$(grep bond "$T/st")"
FAKE=ok HOME="$H" "$D" send bond "$T/runs/B/t.md" > "$T/o" || fail "換 run 的派工要成功"
head -1 "$T/o" | grep -q '^session_key: s1' || fail "第一行要是 session_key：$(cat "$T/o")"
[ "$(sed -n 2p "$T/o")" = "建議 reset：bond context 250K，上一件是 A" ] || fail "超過 200K 又換 run 要提示：$(cat "$T/o")"
FAKE=ok HOME="$H" "$D" send bond "$T/runs/B/t.md" > "$T/o"; grep -q "建議 reset" "$T/o" && fail "同 run 不提示"
FAKE=ok HOME="$H" "$D" ask bond "$T/runs/A/t.md" > "$T/o"; grep -q "建議 reset" "$T/o" && fail "ask 不提示"
FAKE=ok HOME="$H" "$D" send bond "$T/runs/A/t.md" > "$T/o"; grep -q "上一件是 B" "$T/o" || fail "聊天不算上一件，上一件要是 B：$(cat "$T/o")"
FAKE=crash HOME="$H" "$D" send bond "$T/runs/B/t.md" > "$T/o" 2>&1
head -1 "$T/o" | grep -q '^session_key: ' && sed -n 2p "$T/o" | grep -q "建議 reset" || fail "部門失敗時也要第一行 session_key、第二行提示：$(cat "$T/o")"
echo '{"type":"assistant","message":{"usage":{"input_tokens":1,"cache_read_input_tokens":150000}}}' > "$PD/$sid.jsonl"
FAKE=ok HOME="$H" "$D" send bond "$T/runs/A/t.md" > "$T/o"; grep -q "建議 reset" "$T/o" && fail "200K 以下不提示"
# 尾端 3MB 裡沒有任何 usage（前面有，但被大段 tool_result 擠出去）→ 顯示 -，不能失敗
{ echo '{"type":"assistant","message":{"usage":{"input_tokens":900000}}}'; head -c 4000000 /dev/zero | tr '\0' x; echo; } > "$PD/$sid.jsonl"
HOME="$H" "$D" status > "$T/st" || fail "讀不到 usage 時 status 不能失敗"
grep -qE '^bond +[0-9a-f-]{36} - ' "$T/st" || fail "尾端沒有 usage 要顯示 -：$(grep bond "$T/st")"

# 中文／UTF-8 locale：macOS 的 /bin/bash 3.2 會把緊接在變數名後面的全形字元（例如「）」）的第一個 byte 當成變數名的一部分
# （2026-10-25：LANG=zh_TW.UTF-8 時派工直接失敗，"dept: line 67: task�: unbound variable"）。變數後面接中文一律寫 ${var}
U="$(locale -a 2>/dev/null | grep -m1 -iE '^(zh_TW|en_US)\.utf-?8$')"
[ -n "$U" ] || fail "找不到 UTF-8 locale，測不了"
LC_ALL="$U" FAKE=ok "$D" send lucy "$T/t.md" > "$T/u8" 2>&1 || fail "LC_ALL=${U} 時 send 要成功：$(cat "$T/u8")"
grep -q "session_key: s1" "$T/u8" || fail "LC_ALL=${U} 時 send 要印 session_key：$(cat "$T/u8")"
LC_ALL="$U" FAKE=ok "$D" ask lucy "$T/t.md" > "$T/u8" 2>&1 || fail "LC_ALL=${U} 時 ask 要成功：$(cat "$T/u8")"
out="$(LC_ALL="$U" "$D" send nope "$T/t.md" 2>&1)"
echo "$out" | grep -q "不認識的部門：nope（可用：dev-agent " || fail "LC_ALL=${U} 時錯誤訊息要完整：${out}"
# 靜態檢查：dept、atlas、scripts/ 的 shell 腳本都不能有「$變數名」緊接非 ASCII 字元
bad="$(perl -ne 'print "$ARGV:$.: $_" if /\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7F]/; close ARGV if eof' "$ROOT/dept" "$ROOT/atlas" "$ROOT"/scripts/*.sh)"
[ -z "$bad" ] || fail "變數後面接中文要寫成 \${var}：
${bad}"
echo ok
