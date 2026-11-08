#!/usr/bin/env python3
"""pre-commit 個資防護：被 stage 的檔案只要是個人資料的路徑，或新增的內容像個資、金鑰，就擋下這次 commit。

用法：git 會自動呼叫（scripts/init-local.sh 會設定 core.hooksPath=.githooks）；也可以手動跑 `python3 scripts/git-guard.py`。
只看「這次要 commit 的內容」（git diff --cached），不讀工作區其他檔案。範本（*.example.*）永遠可以 commit。
測試裡故意寫的假資料：在那一行加上 `git-guard: allow` 註解就放行（只放行那一行，路徑規則不受影響）。
"""
import re, subprocess, sys

# 個人資料的路徑（跟 .gitignore 同一份清單；.gitignore 擋得住 git add，擋不住 git add -f 或之前就被追蹤的檔）
PATH_RULES = [
    (r"^team\.json(\.(bak|tmp|lock))?$", "部門名單（team.json 和它的備份、暫存、鎖檔）有你的人名"),
    (r"^office\.json$", "個人設定"),
    (r"^workspace/(USER|MEMORY|IDENTITY|ROUTINE|AGENTS\.local)\.md$", "總經理的個人檔"),
    (r"(^|/)memory/", "每天的記憶"),
    (r"^(workspace|agents/[^/]+)/self-improving/", "自我改進紀錄（被糾正的原話）"),
    (r"^workspace/proactivity/", "個人記錄"),
    (r"^agents/[^/]+/(USER|MEMORY|NOW|HANDOVER)\.md$", "部門的個人檔"),
    (r"^agents/(?!_template/|cto/)[^/]+/", "你自己建的部門（人設、規則都是你填的）"),
    (r"^runtime/", "派工紀錄和產出"),
    (r"^local-skills/", "個人 skill"),
    (r"(^|/)\.mcp\.json$", "MCP 設定"),
    (r"(^|/)\.playwright-mcp/", "瀏覽器截圖"),
    (r"(^|/)\.session-id$", "session id"),
    (r"(^|/)\.env", "環境變數（可能有金鑰）"),
    (r"^blocked-domains\.txt$", "你的封鎖網域清單"),
    (r"(^|/)\.claude/settings\.local\.json$", "你自己的 Claude 權限設定（settings.local.json）"),
    (r"\.(pem|key|p12)$", "金鑰檔"),
    # 總經理資料夾和兩個範本部門：只有公開版本來就有的檔可以 commit（預設擋：USER.bak.md、self-improving.example/ 這類改名一律擋）
    (r"^workspace/(?!(AGENTS|CLAUDE|HEARTBEAT|SOUL|TEAM|TOOLS)\.md$|\.claude/(settings\.json|launch\.json|skills|agents/meeting-speaker\.md)$)", "總經理資料夾裡不是公開版範本的檔（可能是你的個人紀錄）"),
    (r"^agents/(_template|cto)/(?!(AGENTS|CLAUDE|HEARTBEAT|IDENTITY|SOUL|TOOLS)\.md$|\.claude/(settings\.json|skills)$)", "範本部門裡不是公開版範本的檔（可能是你的個人紀錄）"),
]
# 範本只有這幾個確切的位置可以 commit（review-B1 F4：原本任何 *.example.* 都放行，
# workspace/memory/x.example.md、agents/<你的部門>/USER.example.md 這種改名就繞過去了）
EXAMPLE = re.compile(r"^(workspace/[^/]+\.example\.md|agents/(_template|cto)/[^/]+\.example\.md|team\.example\.json|blocked-domains\.example\.txt)$")


def luhn(digits):
    s, alt = 0, False
    for d in reversed(digits):
        n = int(d)
        if alt:
            n = n * 2 - 9 if n > 4 else n * 2
        s, alt = s + n, not alt
    return s % 10 == 0


def tw_id(s):   # 台灣身分證字號：英文字母＋性別碼 1／2＋8 碼，含檢查碼
    m = "ABCDEFGHJKLMNPQRSTUVXYWZIO"
    v = m.index(s[0]) + 10
    total = v // 10 + (v % 10) * 9 + sum(int(c) * w for c, w in zip(s[1:9], range(8, 0, -1))) + int(s[9])
    return total % 10 == 0


CONTENT_RULES = [
    (re.compile(r"\b[A-Z][12]\d{8}\b"), "像台灣身分證字號", tw_id),
    (re.compile(r"\b(?:\d[ -]?){13,19}\b"), "像信用卡號", lambda s: luhn(re.sub(r"\D", "", s)) and len(set(re.sub(r"\D", "", s))) > 2),
    (re.compile(r"\bchat_id\b\s*[:=]\s*['\"]?-?\d{5,}"), "Telegram／Discord 的 chat_id", None),
    (re.compile(r"\bsk-(ant-)?[A-Za-z0-9_-]{20,}"), "API key（sk-…）", None),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"), "GitHub token", None),
    (re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"), "Slack token", None),
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "私鑰", None),
]


def path_problem(path):
    if EXAMPLE.search(path):
        return None
    for pat, why in PATH_RULES:
        if re.search(pat, path):
            return why
    return None


def content_problems(text):
    out = []
    for line in text.splitlines():
        if "git-guard: allow" in line:   # 測試用的假資料：那一行標記就放行（只放行那一行）
            continue
        for pat, why, check in CONTENT_RULES:
            for m in pat.finditer(line):
                if check is None or check(m.group(0)):
                    out.append(why)
    return sorted(set(out))


def staged():
    r = subprocess.run(["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], capture_output=True, check=True)
    return [p for p in r.stdout.decode().split("\0") if p]


def added_lines(path):
    r = subprocess.run(["git", "diff", "--cached", "-U0", "--no-color", "--", path], capture_output=True)
    return "\n".join(l[1:] for l in r.stdout.decode("utf-8", "replace").splitlines() if l.startswith("+") and not l.startswith("+++"))


def main():
    bad = []
    for p in staged():
        why = path_problem(p)
        if why:
            bad.append(f"{p}：{why}")
            continue
        for why in content_problems(added_lines(p)):
            bad.append(f"{p}：內容{why}")
    if bad:
        sys.stderr.write("git-guard：這次 commit 有個人資料，已擋下（內容沒有印出來）：\n" + "\n".join("  - " + b for b in bad)
                         + "\n真的不是個資：把那一行改掉；個人檔請用 git restore --staged <檔> 移出這次 commit。\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
