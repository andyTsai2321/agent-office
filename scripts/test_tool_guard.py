#!/usr/bin/env python3
"""python3 scripts/test_tool_guard.py — 封鎖網域的 hook：用 example.com 當封鎖網域測（不連任何網站）。"""
import json, os, subprocess, sys, tempfile

GUARD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tool-guard.py")
d = tempfile.mkdtemp(prefix="tool-guard-")
LIST = os.path.join(d, "blocked.txt")
with open(LIST, "w") as f:
    f.write("# 測試\nexample.com\n")


def run(data, domains=LIST, raw=None):
    r = subprocess.run([sys.executable, GUARD, "--domains", domains], input=raw if raw is not None else json.dumps(data), capture_output=True, text=True)
    return r.returncode, r.stderr


n = 0
def ok(name, cond):
    global n
    assert cond, name
    n += 1

B = lambda cmd: {"tool_name": "Bash", "tool_input": {"command": cmd}}
for name, data in [("WebFetch", {"tool_name": "WebFetch", "tool_input": {"url": "https://example.com/a"}}),
                   ("子網域", {"tool_name": "WebFetch", "tool_input": {"url": "https://www.example.com"}}),
                   ("curl", B("curl -s https://example.com")), ("沒寫 https 的 curl", B("curl example.com/x")),
                   ("python", B("python3 fetch.py example.com")), ("管線後面", B("echo hi | wget example.com")),
                   ("MCP（Playwright）", {"tool_name": "mcp__playwright__browser_navigate", "tool_input": {"url": "https://example.com"}})]:
    ok(f"擋下：{name}", run(data)[0] == 2)
for name, data in [("別的網域", {"tool_name": "WebFetch", "tool_input": {"url": "https://example.org"}}),
                   ("只是長得像（notexample.com）", B("curl https://notexample.com")),
                   ("Read 規則檔不擋", {"tool_name": "Read", "tool_input": {"file_path": "/x/example.com.md"}}),
                   ("Edit 不擋", {"tool_name": "Edit", "tool_input": {"file_path": "a", "new_string": "example.com"}}),
                   ("grep 不是網路指令", B("grep -r example.com notes/")),
                   ("WebSearch 不擋", {"tool_name": "WebSearch", "tool_input": {"query": "example.com"}})]:
    ok(f"放行：{name}", run(data)[0] == 0)
ok("沒有清單檔（預設）：什麼都不擋", run(B("curl https://example.com"), domains=os.path.join(d, "none.txt"))[0] == 0)
with open(os.path.join(d, "empty.txt"), "w") as f: f.write("# 只有註解\n")
ok("清單只有註解：什麼都不擋", run(B("curl https://example.com"), domains=os.path.join(d, "empty.txt"))[0] == 0)
ok("輸入壞掉、裡面有封鎖網域：擋", run(None, raw='{"tool_name": "Bash", "tool_input": {"command": "curl example.com"')[0] == 2)
ok("輸入壞掉、沒有封鎖網域：放行", run(None, raw="not json")[0] == 0)
ok("擋下時的訊息給 Claude 看得懂", "blocked-domains.txt" in run(B("curl https://example.com"))[1])
print(f"tool-guard ok（{n} 項）")
