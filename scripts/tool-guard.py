#!/usr/bin/env python3
"""PreToolUse hook：擋下用程式連到「封鎖網域」的工具呼叫（老闆自己在 blocked-domains.txt 設定；預設是空的＝什麼都不擋）。

接在 workspace/.claude/settings.json 和每個部門的 .claude/settings.json（matcher "*"），路徑用 $CLAUDE_PROJECT_DIR 的相對位置，
所以整個資料夾搬到哪裡都指得到。這是工具層的一道防線，不是安全邊界：
- 檢查：WebFetch 的 url、所有 mcp__ 工具的整個 tool_input（例如 Playwright 開網頁）、Bash 指令裡的 https?://<網域>
  或「網路指令（curl、wget、python、node、playwright…）… <網域>」。命中 → exit 2 擋下，訊息給 Claude 看。
- 不檢查：Read／Edit／Write／Grep／Glob／WebSearch（規則檔、筆記裡本來就可能寫著網域名稱）。
- 已知抓不到：網域被拆開、編碼，或寫在 $( )、反引號裡的指令。重要的封鎖請同時在 settings 的 permissions.deny 加 WebFetch(domain:…)。
- 出錯時：只有原始輸入裡出現封鎖網域才擋，其他放行（hook 自己壞掉不能讓整個 session 停擺）。

blocked-domains.txt：一行一個主網域（例如 example.com），子網域會自動算進去；# 開頭是註解。這個檔不進 git（範本：blocked-domains.example.txt）。
用法：tool-guard.py [--domains <檔>]（預設是 repo 根目錄的 blocked-domains.txt）
"""
import json, os, re, sys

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


def main(argv):
    path = argv[argv.index("--domains") + 1] if "--domains" in argv else os.path.join(ROOT, "blocked-domains.txt")
    raw = sys.stdin.read()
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
