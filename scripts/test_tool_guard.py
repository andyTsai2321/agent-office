#!/usr/bin/env python3
"""python3 scripts/test_tool_guard.py — 封鎖網域的 hook：用 example.com 當封鎖網域測（不連任何網站）。"""
import json, os, subprocess, sys, tempfile

GUARD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tool-guard.py")
d = tempfile.mkdtemp(prefix="tool-guard-")
LIST = os.path.join(d, "blocked.txt")
with open(LIST, "w") as f:
    f.write("# 測試\nexample.com\n")


BASE_ENV = {k: v for k, v in os.environ.items() if k not in ("CLAUDE_PROJECT_DIR", "OFFICE_PORT")}   # 跑測試的 session 可能本身就是部門：專案目錄由每個測試自己給


def run(data, domains=LIST, raw=None, project=None, env=None):
    e = {**BASE_ENV, **({"CLAUDE_PROJECT_DIR": project} if project else {}), **(env or {})}
    r = subprocess.run([sys.executable, GUARD, "--domains", domains], input=raw if raw is not None else json.dumps(data), capture_output=True, text=True, env=e)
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
# ---- 部門不能碰辦公室頁面的通道（老闆 2026-11-15，meeting-reply T1-rev2／rev2b）----
# 只擋這個 repo 真正在用的 runtime/office-events.log、runtime/runs/*/meeting/{reply,start}.json，和「本機位址:4545」；
# 原始碼、測試、別的 clone、暫存目錄裡同名的檔案和字串都放行（開發部改會議程式時要 grep、編輯這些字）
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEPT, GM = os.path.join(REPO, "agents", "research"), os.path.join(REPO, "workspace")
RT = os.path.join(REPO, "runtime")
LIVE_REPLY, LIVE_START, LIVE_EV = os.path.join(RT, "runs", "20261114-0900-x", "meeting", "reply.json"), os.path.join(RT, "runs", "20261114-0900-x", "meeting", "start.json"), os.path.join(RT, "office-events.log")
NONE = os.path.join(d, "none.txt")   # 沒有封鎖網域：這道照樣要擋
R = lambda f: {"tool_name": "Read", "tool_input": {"file_path": f}}
W = lambda f, c="x": {"tool_name": "Write", "tool_input": {"file_path": f, "content": c}}
at = lambda data, cwd: {**data, "cwd": cwd}
os.symlink(RT, os.path.join(d, "rtlink"))
home = os.path.expanduser("~")
office = [("curl 辦公室 API", B("curl -s -X POST http://127.0.0.1:4545/api/meeting/reply -d '{}'")), ("localhost:4545", B("curl localhost:4545/")),
          ("python 連 4545", B("python3 -c \"import http.client; http.client.HTTPConnection('127.0.0.1', 4545)\"")),
          ("WebFetch 4545", {"tool_name": "WebFetch", "tool_input": {"url": "http://localhost:4545/"}}),
          ("MCP 開 4545", {"tool_name": "mcp__playwright__browser_navigate", "tool_input": {"url": "http://127.0.0.1:4545/"}}),
          ("寫真的 reply.json（絕對路徑）", W(LIVE_REPLY)), ("讀真的 start.json", R(LIVE_START)), ("Edit 真的 start.json", {"tool_name": "Edit", "tool_input": {"file_path": LIVE_START, "old_string": "a", "new_string": "b"}}),
          ("相對路徑（從部門資料夾 ../../runtime）", R("../../runtime/office-events.log")), ("..（agents/../runtime）", R(os.path.join(REPO, "agents", "..", "runtime", "office-events.log"))),
          ("symlink 指到 runtime", R(os.path.join(d, "rtlink", "runs", "20261114-0900-x", "meeting", "reply.json"))),
          ("Bash 寫事件行", B(f"echo 'MEETING_REPLY 20261114-0900-x 2026-11-14T00:00:00Z' >> {LIVE_EV}")), ("Bash 相對路徑", B("tail ../../runtime/office-events.log")),
          ("Bash 先 cd 進 meeting 再寫", B("cd ../../runtime/runs/20261114-0900-x/meeting && printf '{}' > reply.json")),
          ("Bash 萬用字元", B("cat ../../runtime/runs/*/meeting/start.json")), ("Grep 真的 reply.json", {"tool_name": "Grep", "tool_input": {"pattern": "x", "path": LIVE_REPLY}}),
          # 招人卡 AI 建議（2026-11-15）：runtime/hire-suggest/ 整個資料夾
          ("寫真的 suggestion.json", W(os.path.join(RT, "hire-suggest", "20261115-023400-a1b2c3", "suggestion.json"), "{}")), ("讀真的 request.json", R(os.path.join(RT, "hire-suggest", "20261115-023400-a1b2c3", "request.json"))),
          ("ls 資料夾本身", B("ls ../../runtime/hire-suggest")), ("Bash 萬用字元寫建議", B("cp x.json ../../runtime/hire-suggest/*/suggestion.json")),
          ("先 cd 進去再寫", B("cd ../../runtime/hire-suggest/20261115-023400-a1b2c3 && echo '{}' > suggestion.json")),
          ("Glob 資料夾", {"tool_name": "Glob", "tool_input": {"pattern": "*", "path": os.path.join(RT, "hire-suggest")}}),
          # F2：總經理專用的 hire-suggest reply／show（不論路徑怎麼寫）
          ("跑 hire-suggest reply", B("node scripts/hire-suggest.mjs reply 20261115-023400-a1b2c3 --file x.json")),
          ("跑 hire-suggest show（絕對路徑）", B(f"node {os.path.join(REPO, 'scripts', 'hire-suggest.mjs')} show 20261115-023400-a1b2c3")),
          ("引號包起來", B("node 'scripts/hire-suggest.mjs' 'reply' 20261115-023400-a1b2c3 --file x.json"))]
if REPO.startswith(home + os.sep):
    office.append(("~ 寫法", R("~/" + os.path.relpath(LIVE_EV, home))))
for name, data in office:
    rc, err = run(at(data, DEPT), domains=NONE, project=DEPT)
    ok(f"部門擋下：{name}", rc == 2 and "辦公室頁面的通道" in err)
    ok(f"總經理放行：{name}", run(at(data, GM), domains=NONE, project=GM)[0] == 0)
ok("部門：OFFICE_PORT 改了也擋新的 port", run(B("curl 127.0.0.1:5050/"), domains=NONE, project=DEPT, env={"OFFICE_PORT": "5050"})[0] == 2)
tmp_rt = os.path.join(d, "office-meeting-x", "runtime")   # e2e 的暫存目錄、別的 clone
for name, data in [("grep 原始碼裡的 reply.json", B('grep -rn "reply.json" dashboard/ skills/ && grep -n start.json skills/agent-dispatch/scripts/meeting.mjs')),
                   ("Grep 工具找字串", {"tool_name": "Grep", "tool_input": {"pattern": "reply\\.json|office-events\\.log", "path": os.path.join(REPO, "skills")}}),
                   ("讀會議程式", R(os.path.join(REPO, "skills", "agent-dispatch", "scripts", "meeting.mjs"))),
                   ("改測試（Edit 只看路徑）", {"tool_name": "Edit", "tool_input": {"file_path": os.path.join(REPO, "dashboard", "meeting-api.test.mjs"), "old_string": "reply.json", "new_string": "start.json"}}),
                   ("報告內容提到檔名", W(os.path.join(REPO, "runtime", "runs", "20261114-0900-x", "artifacts", "T1-report.md"), "核對 reply.json 和 start.json")),
                   ("e2e 暫存目錄的 reply.json", R(os.path.join(tmp_rt, "runs", "20261114-0900-x", "meeting", "reply.json"))),
                   ("別的 clone 的事件檔", B(f"tail {os.path.join(d, 'clone', 'runtime', 'office-events.log')}")),
                   ("不是 meeting 資料夾的 start.json", R(os.path.join(RT, "runs", "20261114-0900-x", "artifacts", "start.json"))),
                   ("原始碼裡的 4545", B("grep -n 4545 dashboard/server.mjs")), ("跑 e2e", B("cd dashboard && node office.e2e.mjs")),
                   ("別的 port", B("curl localhost:3000/")), ("一般 Read", R("README.md")),
                   ("改 hire-suggest 原始碼", {"tool_name": "Edit", "tool_input": {"file_path": os.path.join(REPO, "scripts", "hire-suggest.mjs"), "old_string": "a", "new_string": "b"}}),
                   ("跑 hire-suggest 的 unit test", B("node dashboard/hire-suggest.test.mjs")), ("grep 原始碼裡的 reply", B("grep -n 'reply' scripts/hire-suggest.mjs")),
                   ("e2e 暫存目錄的 hire-suggest", R(os.path.join(tmp_rt, "hire-suggest", "20261115-023400-a1b2c3", "request.json")))]:
    ok(f"部門放行：{name}", run(at(data, DEPT), domains=NONE, project=DEPT)[0] == 0)
ok("部門判斷用 hook 輸入的 cwd（沒有 CLAUDE_PROJECT_DIR 時）", run({**B("curl localhost:4545"), "cwd": DEPT}, domains=NONE)[0] == 2)
ok("輸入壞掉、部門、裡面有 localhost:4545：擋", run(None, raw='{"tool_name": "Bash", "tool_input": {"command": "curl localhost:4545', domains=NONE, project=DEPT)[0] == 2)
ok("輸入壞掉、部門、只是原始碼字串：放行", run(None, raw='{"tool_name": "Bash", "tool_input": {"command": "grep reply.json src', domains=NONE, project=DEPT)[0] == 0)
# ---- G5：settings.json 裡的 hook 指令（用 sh 跑，跟 Claude Code 一樣）----
import shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
repo = os.path.join(d, "repo"); os.makedirs(os.path.join(repo, "scripts")); os.makedirs(os.path.join(repo, "agents", "dev", "sub"))
subprocess.run(["git", "init", "-q", repo], check=True)
shutil.copy(GUARD, os.path.join(repo, "scripts"))
with open(os.path.join(repo, "blocked-domains.txt"), "w") as f: f.write("example.com\n")
def hook(rel, project, data):
    cmd = json.load(open(os.path.join(ROOT, rel, ".claude", "settings.json"), encoding="utf-8"))["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
    r = subprocess.run(["sh", "-c", cmd], input=json.dumps(data), capture_output=True, encoding="utf-8", errors="replace", env={**os.environ, "CLAUDE_PROJECT_DIR": project})
    return r.returncode, r.stderr
bad, good = B("curl https://example.com"), {"tool_name": "Read", "tool_input": {"file_path": "a"}}
for rel, proj in [("workspace", os.path.join(repo, "workspace")), ("agents/_template", os.path.join(repo, "agents", "dev")), ("agents/cto", os.path.join(repo, "agents", "dev", "sub"))]:
    os.makedirs(proj, exist_ok=True)
    ok(f"G5：{rel} 的 hook 在 repo 裡（深度不同也一樣）找得到 tool-guard、擋得住封鎖網域", hook(rel, proj, bad)[0] == 2 and hook(rel, proj, good)[0] == 0)
lost = os.path.join(d, "nowhere", "agents", "x"); os.makedirs(lost)
rc, err = hook("agents/_template", lost, good)
ok("G5：找不到 tool-guard 時不擋（exit 1＝只顯示警告），而且說清楚沒有檢查", rc == 1 and "沒有檢查封鎖網域" in err)
ok("G5：找不到 tool-guard 時，連 Bash 也不會被誤擋成 exit 2", hook("agents/_template", lost, bad)[0] == 1)
port = B("curl http://127.0.0.1:4545/api/meeting/reply")
ok("G5：部門範本的 hook 擋辦公室 port；workspace 的 hook 放行", hook("agents/_template", os.path.join(repo, "agents", "dev"), port)[0] == 2 and hook("workspace", os.path.join(repo, "workspace"), port)[0] == 0)
print(f"tool-guard ok（{n} 項）")
