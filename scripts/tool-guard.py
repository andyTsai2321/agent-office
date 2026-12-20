#!/usr/bin/env python3
"""PreToolUse hook：擋下用程式連到「封鎖網域」的工具呼叫（老闆自己在 blocked-domains.txt 設定；預設是空的＝什麼都不擋）。

接在 workspace/.claude/settings.json 和每個部門的 .claude/settings.json（matcher "*"），路徑用 $CLAUDE_PROJECT_DIR 的相對位置，
所以整個資料夾搬到哪裡都指得到。這是工具層的一道防線，不是安全邊界：
- 檢查：WebFetch 的 url、所有 mcp__ 工具的整個 tool_input（例如 Playwright 開網頁）、Bash 指令裡的 https?://<網域>
  或「網路指令（curl、wget、python、node、playwright…）… <網域>」。命中 → exit 2 擋下，訊息給 Claude 看。
- 不檢查：Read／Edit／Write／Grep／Glob／WebSearch（規則檔、筆記裡本來就可能寫著網域名稱）。
- 已知抓不到：網域被拆開、編碼，或寫在 $( )、反引號裡的指令。重要的封鎖請同時在 settings 的 permissions.deny 加 WebFetch(domain:…)。
- 出錯時：只有原始輸入裡出現封鎖網域才擋，其他放行（hook 自己壞掉不能讓整個 session 停擺）。

另外（老闆 2026-11-15，meeting-reply T1-rev2）：**部門** session（專案目錄在 <repo>/agents/ 底下）不能碰辦公室頁面的通道：
- 本機位址接辦公室 port（localhost:4545、('127.0.0.1', 4545)；或環境變數 OFFICE_PORT）。原始碼裡單獨的 4545 不算。
- 這個 repo 真正在用的 runtime/office-events.log、runtime/runs/*/meeting/reply.json、start.json，
  和 runtime/hire-suggest/ 整個資料夾（招人卡 AI 建議，2026-11-15）（解開 ~、相對路徑、..、symlink 後比對；讀寫都擋）。
  萬用字元只有寫在這些名字裡才認得出（runtime/h*/ 這種擋不到，審查 hire-suggest B1 F3）。
  原始碼、測試、worktree、scratch clone、暫存目錄裡同名的檔案和字串都放行。
- Bash 指令跑 hire-suggest(.mjs) reply／show（總經理寫招人建議的指令；審查 hire-suggest B1 F2）。測試在程序裡呼叫 CLI，不受影響。
- Bash 看指令（相對路徑用 cwd 和指令裡 cd 過去的資料夾解開）；Write／Edit／NotebookEdit 只看 file_path；其他工具（Read、Grep、Glob、WebFetch、MCP…）看整個 tool_input。
- 總經理（workspace/）不受影響。跟封鎖網域一樣是工具層的防線，不是安全邊界：同機程式繞得過，所以總經理記下頁面來的東西後，還要在對話跟老闆複述確認。

blocked-domains.txt：一行一個主網域（例如 example.com），子網域會自動算進去；# 開頭是註解。這個檔不進 git（範本：blocked-domains.example.txt）。
用法：tool-guard.py [--domains <檔>]（預設是 repo 根目錄的 blocked-domains.txt）
"""
import fnmatch, json, os, re, sys

NET_CMDS = r"(?:curl|wget|http|https|nc|open|python3?|node|npx|deno|bun|playwright|lynx|w3m)"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_domains(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return [ln.split("#")[0].strip().lower() for ln in fh if ln.split("#")[0].strip()]
    except FileNotFoundError:
        return []


def pattern(domains):   # 前後不能接著網域字元；左邊的「.」不算，所以 www.<網域> 也會中
    return r"(?<![a-z0-9-])(?:%s)(?![a-z0-9-])" % "|".join(re.escape(d) for d in domains)


def hit(data, dom):
    has = lambda s: re.search(dom, s, re.I) is not None
    tool, inp = data.get("tool_name") or "", data.get("tool_input") or {}
    if tool.startswith("mcp__"):
        return has(json.dumps(inp, ensure_ascii=False))
    if tool == "WebFetch":
        return has(str(inp.get("url") or ""))
    if tool == "Bash":
        cmd = str(inp.get("command") or "")
        return bool(re.search(r"https?://" + dom, cmd, re.I) or re.search(r"(?:^|[;&|(\s])" + NET_CMDS + r"\s[^;&|]*" + dom, cmd, re.I))
    return False


# 只擋「真的那幾個執行中路徑」（總經理 T1-rev2b）：原始碼、測試、worktree、scratch clone、暫存目錄裡同名的檔案和字串都放行
NAMES = r"(?:office-events\.log|reply\.json|start\.json|hire-suggest(?:/[^\s'\"`<>|;&()=]*)?)"
TOKEN = r"[^\s'\"`<>|;&()=]*" + NAMES   # 指令／輸入裡看起來像路徑、結尾是那三個檔名的片段
HOSTS = r"(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)"
LOOSE = r"runtime/(?:office-events\.log|runs/[^\s'\"]*/meeting/(?:reply|start)\.json|hire-suggest)|hire-suggest(?:\.mjs)?\s+(?:reply|show)\b"
SUGGEST_CLI = r"hire-suggest(?:\.mjs)?['\"]?\s+['\"]?(?:reply|show)\b"   # 總經理專用的指令（F2）   # 輸入壞掉時的退路


def ports():
    return {"4545"} | ({os.environ["OFFICE_PORT"]} if re.fullmatch(r"\d{2,5}", os.environ.get("OFFICE_PORT", "")) else set())


def port_hit(text):   # 本機位址後面不遠處接著辦公室 port：localhost:4545、('127.0.0.1', 4545)；原始碼裡單獨的 4545 不算
    return re.search(r"%s[^\n]{0,20}?(?<!\d)(?:%s)(?!\d)" % (HOSTS, "|".join(sorted(ports()))), text, re.I) is not None


def is_live(p):   # 解開 ~、相對路徑、..、symlink 之後，是不是這個 repo 的 runtime 裡那幾個檔（萬用字元的寫法也算）
    rt = os.path.realpath(os.path.join(ROOT, "runtime"))
    g = re.search(r"[*?\[]", p)
    if g:   # 萬用字元：前面那段資料夾先解開（symlink、..），再拿真的路徑長相去比
        base = os.path.dirname(p[:g.start()])
        pat = os.path.join(os.path.realpath(base or os.sep), p[len(base):].lstrip(os.sep))
        run = os.path.join(rt, "runs", "20261115-0900-meeting", "meeting")
        hs = os.path.join(rt, "hire-suggest")
        return any(fnmatch.fnmatchcase(x, pat) for x in (os.path.join(rt, "office-events.log"), os.path.join(run, "reply.json"), os.path.join(run, "start.json"),
                                                          hs, os.path.join(hs, "20261115-023400-a1b2c3"), os.path.join(hs, "20261115-023400-a1b2c3", "request.json"), os.path.join(hs, "20261115-023400-a1b2c3", "suggestion.json")))
    rel = os.path.relpath(os.path.realpath(p), rt).split(os.sep)
    return rel == ["office-events.log"] or rel[0] == "hire-suggest" or (len(rel) == 4 and rel[0] == "runs" and rel[1] != ".." and rel[2] == "meeting" and rel[3] in ("reply.json", "start.json"))


def live_in(text, bases):   # 文字裡每個像路徑的片段，對每個可能的工作目錄（cwd、指令裡 cd 過去的資料夾）解開來比
    for tok in re.findall(TOKEN, text):
        tok = os.path.expanduser(tok)
        for b in ([None] if os.path.isabs(tok) else bases):
            if is_live(tok if b is None else os.path.join(b, tok)):
                return True
    return False


def is_dept(data):   # 專案目錄在 <repo>/agents/ 底下 = 部門；workspace/ 是總經理
    p = os.environ.get("CLAUDE_PROJECT_DIR") or (data.get("cwd") if isinstance(data, dict) else "") or ""
    if not p:
        return False
    agents = os.path.realpath(os.path.join(ROOT, "agents"))
    return os.path.realpath(p).startswith(agents + os.sep)


def office_hit(data):
    tool, inp = data.get("tool_name") or "", data.get("tool_input") or {}
    cwd = data.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    if tool == "Bash":
        cmd = str(inp.get("command") or "")
        bases = [cwd] + [os.path.join(cwd, os.path.expanduser(d)) for d in re.findall(r"(?:^|[;&|(]\s*)cd\s+([^\s;&|)]+)", cmd)]
        return port_hit(cmd) or live_in(cmd, bases) or re.search(SUGGEST_CLI, cmd) is not None
    if tool in ("Write", "Edit", "MultiEdit", "NotebookEdit"):   # 只看路徑：報告、原始碼裡提到檔名不算
        return live_in(str(inp.get("file_path") or inp.get("notebook_path") or ""), [cwd])
    text = json.dumps(inp, ensure_ascii=False)
    return port_hit(text) or live_in(text, [cwd])


def main(argv):
    path = argv[argv.index("--domains") + 1] if "--domains" in argv else os.path.join(ROOT, "blocked-domains.txt")
    raw = sys.stdin.read()
    try:
        data0 = json.loads(raw)
    except Exception:
        data0 = None
    try:
        dept = is_dept(data0)
        if dept and (office_hit(data0) if isinstance(data0, dict) else (port_hit(raw) or re.search(LOOSE, raw))):
            sys.stderr.write("部門不能碰辦公室頁面的通道（port 4545、office-events.log、reply.json、start.json、hire-suggest/、hire-suggest reply／show），這個呼叫被擋下。需要的話交回總經理。\n")
            return 2
    except Exception:
        if (port_hit(raw) or re.search(LOOSE, raw)) and os.environ.get("CLAUDE_PROJECT_DIR", "").find(os.sep + "agents" + os.sep) >= 0:
            sys.stderr.write("tool-guard 出錯，這個呼叫碰到辦公室頁面的通道，先擋下\n")
            return 2
    try:
        domains = load_domains(path)
    except Exception:
        domains = None
    if domains == []:
        return 0   # 沒有設定封鎖網域：什麼都不擋
    try:
        if domains is None:
            raise RuntimeError("網域檔讀不出來")
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("不是 JSON 物件")
        if hit(data, pattern(domains)):
            sys.stderr.write(f"這個網域被老闆封鎖了（blocked-domains.txt），不能用程式存取：{data.get('tool_name')} 被擋下。需要的話請老闆自己操作。\n")
            return 2
    except Exception as e:
        if domains and re.search(pattern(domains), raw, re.I):
            sys.stderr.write(f"tool-guard 出錯（{type(e).__name__}），這個呼叫裡有封鎖網域，先擋下\n")
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
