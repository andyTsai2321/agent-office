#!/usr/bin/env python3
"""python3 scripts/test_update.py — scripts/update.sh：在暫存資料夾做一個「上游」和一個用戶的 clone，更新後個人檔一個字都不變。
不碰網路（上游是本機的 bare repo），不連任何封鎖網域（tool-guard 用假網域 blocked.invalid 模擬）。"""
import hashlib, json, os, shutil, socket, subprocess, sys, tempfile, threading, http.server

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
n = 0
def ok(name, cond, extra=""):
    global n
    if not cond: print("✗", name, extra); sys.exit(1)
    n += 1
def sh(cwd, *a, check=True, env=None, inp=None):
    r = subprocess.run(a, cwd=cwd, capture_output=True, text=True, env={**os.environ, **(env or {})}, input=inp, encoding="utf-8", errors="replace")
    if check and r.returncode: raise SystemExit(f"{a} 失敗：{r.stderr}")
    return r
GIT_ENV = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
def git(cwd, *a, check=True): return sh(cwd, "git", *a, check=check, env=GIT_ENV)
def tree(root, skip=(".git",)):
    out = {}
    for d, ds, fs in os.walk(root):
        ds[:] = [x for x in ds if os.path.relpath(os.path.join(d, x), root) not in skip]
        for f in fs + [x for x in ds if os.path.islink(os.path.join(d, x))]:
            p = os.path.join(d, f); k = os.path.relpath(p, root)
            if k.startswith("runtime/update-"): continue
            out[k] = "→" + os.readlink(p) if os.path.islink(p) else hashlib.sha1(open(p, "rb").read()).hexdigest()
    return out
def update(user, *a, env=None): return sh(user, "bash", "scripts/update.sh", *a, check=False, env={"OFFICE_PORT": "1", **(env or {})})

tmp = tempfile.mkdtemp(prefix="office-update-")
try:
    # ---------- 上游：目前的工作目錄（被追蹤的檔＋還沒 commit 的新檔）當版本 A ----------
    work, bare, user = (os.path.join(tmp, x) for x in ("work", "up.git", "user"))
    files = sh(REPO, "git", "ls-files", "-co", "--exclude-standard").stdout.split("\n")
    for f in filter(None, files):
        src = os.path.join(REPO, f)
        if not os.path.lexists(src): continue
        dst = os.path.join(work, f); os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.islink(src): os.symlink(os.readlink(src), dst)
        else: shutil.copy2(src, dst)
    git(tmp, "init", "-q", "-b", "main", work); git(work, "add", "-A"); git(work, "commit", "-qm", "A")
    git(tmp, "clone", "-q", "--bare", work, bare); git(work, "remote", "add", "origin", bare)
    git(tmp, "clone", "-q", bare, user)

    # ---------- 用戶：跑 init-local、填個人檔、建一個部門（設定是舊範本、自己的 settings.local.json、記憶） ----------
    sh(user, "bash", "scripts/init-local.sh")
    personal = {"workspace/USER.md": "# 老闆\n私事A\n", "workspace/MEMORY.md": "記憶 1\n", "workspace/IDENTITY.md": "| 名字 | Nova |\n",
                "team.json": json.dumps({"departments": [{"name": "研究部", "people": [{"id": "mia", "name": "Mia"}]}]}),
                "agents/mia/AGENTS.md": "# Mia\n", "agents/mia/MEMORY.md": "Mia 的記憶\n", "agents/mia/memory/2026-11-08.md": "今天\n",
                "agents/mia/.claude/settings.local.json": '{"permissions":{"deny":["WebFetch(domain:blocked.invalid)"]}}\n',
                "agents/cto/MEMORY.md": "CTO 的記憶\n", "blocked-domains.txt": "blocked.invalid\n"}
    for k, v in personal.items():
        p = os.path.join(user, k); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w", encoding="utf-8").write(v)
    old_settings = open(os.path.join(user, "agents/_template/.claude/settings.json")).read()
    open(os.path.join(user, "agents/mia/.claude/settings.json"), "w").write(old_settings)
    os.symlink("../../../skills", os.path.join(user, "agents/mia/.claude/skills"))
    os.makedirs(os.path.join(user, "agents/nox/.claude")); open(os.path.join(user, "agents/nox/AGENTS.md"), "w").write("# Nox\n")   # 沒有 settings.json、沒有 skills 的部門
    OLD = git(user, "rev-parse", "HEAD").stdout.strip()
    snap0 = tree(user)

    ok("已是最新版：什麼都沒變", "已經是最新版" in update(user).stdout and tree(user) == snap0)

    # ---------- 上游發版 B：範本設定加一個 key、CHANGELOG 新段落、一個資料轉換 ----------
    tpl = os.path.join(work, "agents/_template/.claude/settings.json")
    s = json.load(open(tpl)); s["_版本"] = "B"; open(tpl, "w").write(json.dumps(s, ensure_ascii=False, indent=2) + "\n")
    with open(os.path.join(work, "CHANGELOG.md"), "a") as f: f.write("\n## 測試版 B\n\n- 新增：測試用的新功能。\n")
    os.makedirs(os.path.join(work, "scripts/migrations"), exist_ok=True)
    open(os.path.join(work, "scripts/migrations/001-test.sh"), "w").write("echo ran >> runtime/m.txt\n")
    git(work, "add", "-A"); git(work, "commit", "-qm", "B"); git(work, "push", "-q", "origin", "main")
    NEW = git(work, "rev-parse", "HEAD").stdout.strip()

    # ---------- 擋下來的情況：什麼都不變 ----------
    open(os.path.join(user, "README.md"), "a").write("我改的\n"); snap = tree(user)
    r = update(user)
    ok("被追蹤的檔有修改 → 停下、列出檔案", r.returncode == 1 and "README.md" in r.stdout and "沒有改任何東西" in r.stdout, r.stdout)
    ok("被追蹤的檔有修改 → HEAD 和檔案都沒變", git(user, "rev-parse", "HEAD").stdout.strip() == OLD and tree(user) == snap)
    git(user, "checkout", "-q", "--", "README.md")

    git(user, "switch", "-q", "-c", "other")
    r = update(user); ok("不在 main → 停下", r.returncode == 1 and "不在 main" in r.stdout and tree(user) == snap0, r.stdout)
    git(user, "switch", "-q", "main"); git(user, "branch", "-q", "-D", "other")

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler); threading.Thread(target=srv.serve_forever, daemon=True).start()
    r = update(user, env={"OFFICE_PORT": str(srv.server_address[1])})
    ok("辦公室 server 開著、沒加 --yes（不是終端機）→ 停下、什麼都沒變", r.returncode == 1 and "還開著" in r.stdout and tree(user) == snap0 and git(user, "rev-parse", "HEAD").stdout.strip() == OLD, repr((r.returncode, r.stdout, r.stderr)))
    srv.shutdown()

    git(user, "commit", "-q", "--allow-empty", "-m", "我自己的 commit")
    r = update(user)
    ok("沒辦法快轉（本機有上游沒有的 commit）→ 停下、不 merge 不 reset", r.returncode == 1 and "沒辦法直接快轉" in r.stdout and tree(user) == snap0, r.stdout)
    git(user, "reset", "-q", "--keep", OLD)   # 測試自己清掉那個 commit

    # ---------- 正常更新 ----------
    r = update(user, "--yes")
    out = r.stdout
    ok("更新成功、快轉到 B", r.returncode == 0 and git(user, "rev-parse", "HEAD").stdout.strip() == NEW, out + r.stderr)
    ok("列出這次的 commit 和 CHANGELOG 新段落", "B" in out and "測試版 B" in out and "新增：測試用的新功能" in out)
    after = tree(user)
    changed = sorted(k for k in set(snap0) | set(after) if snap0.get(k) != after.get(k))
    for k in personal: ok(f"個人檔一個字都沒變：{k}", snap0[k] == after[k])
    ok("其他檔：只有被追蹤的檔、部門設定（含 .bak）、nox 補的連結、資料轉換的紀錄變了",
       all(k in ("agents/_template/.claude/settings.json", "CHANGELOG.md", "scripts/migrations/001-test.sh", "agents/mia/.claude/settings.json", "agents/nox/.claude/settings.json", "agents/nox/.claude/skills", "runtime/m.txt", "runtime/migrations-done.txt") or k.startswith("agents/mia/.claude/settings.json.bak-") for k in changed), changed)
    new_tpl = open(os.path.join(user, "agents/_template/.claude/settings.json")).read()
    ok("部門設定已同步成新範本", open(os.path.join(user, "agents/mia/.claude/settings.json")).read() == new_tpl and open(os.path.join(user, "agents/nox/.claude/settings.json")).read() == new_tpl)
    baks = [f for f in os.listdir(os.path.join(user, "agents/mia/.claude")) if f.startswith("settings.json.bak-")]
    ok("舊設定備份成 settings.json.bak-<時間>", len(baks) == 1 and open(os.path.join(user, "agents/mia/.claude", baks[0])).read() == old_settings)
    ok("settings.local.json 沒動", snap0["agents/mia/.claude/settings.local.json"] == after["agents/mia/.claude/settings.local.json"])
    ok("沒有 skills 連結的部門補上連結", os.readlink(os.path.join(user, "agents/nox/.claude/skills")) == "../../../skills")
    ok("資料轉換跑了一次", open(os.path.join(user, "runtime/m.txt")).read() == "ran\n" and "001-test.sh" in open(os.path.join(user, "runtime/migrations-done.txt")).read())
    ok("印出退回指令和「請重開」，也寫進 runtime/update-*.log", f"reset --keep {OLD}" in out and "settings.json.bak-" in out and "請重開辦公室畫面" in out and any(f.startswith("update-") for f in os.listdir(os.path.join(user, "runtime"))))
    ok("git status 乾淨（個人檔、備份都不進 git）", git(user, "status", "--porcelain").stdout.strip() == "", git(user, "status", "--porcelain").stdout)

    # tool-guard 照樣擋封鎖網域：用部門 settings.json 裡真正的 hook 指令跑一次（不連網）
    hook = json.load(open(os.path.join(user, "agents/mia/.claude/settings.json")))["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
    for url, rc in (("https://a.blocked.invalid/x", 2), ("https://ok.invalid/y", 0)):
        r = sh(user, "sh", "-c", hook, check=False, env={"CLAUDE_PROJECT_DIR": os.path.join(user, "agents/mia")}, inp=json.dumps({"tool_name": "WebFetch", "tool_input": {"url": url}}))
        ok(f"更新後 tool-guard：{url} → rc {rc}", r.returncode == rc, r.stderr)

    # ---------- 再發一版：同一個資料轉換不會再跑 ----------
    open(os.path.join(work, "scripts/migrations/002-test.sh"), "w").write("echo ran2 >> runtime/m.txt\n")
    git(work, "add", "-A"); git(work, "commit", "-qm", "C"); git(work, "push", "-q", "origin", "main")
    r = update(user, "--yes")
    ok("同一個資料轉換跑兩次只執行一次；新的會跑", r.returncode == 0 and open(os.path.join(user, "runtime/m.txt")).read() == "ran\nran2\n", r.stdout + r.stderr)
    ok("部門設定已是最新 → 不再備份", "部門設定都是最新的" in r.stdout and len([f for f in os.listdir(os.path.join(user, "agents/mia/.claude")) if f.startswith("settings.json.bak-")]) == 1)

    # ---------- 照印出來的指令退回（退回到 A：第一次更新印的那組） ----------
    cmds = [l.strip() for l in out.split("要退回更新前的版本：")[1].split("\n")[1:] if l.strip().startswith(("git ", "cp "))]
    for c in cmds: sh(user, "sh", "-c", c)
    ok("退回：HEAD 回到更新前", git(user, "rev-parse", "HEAD").stdout.strip() == OLD)
    ok("退回：部門設定還原成舊的", open(os.path.join(user, "agents/mia/.claude/settings.json")).read() == old_settings)
    back = tree(user)
    for k in personal: ok(f"退回後個人檔還是一樣：{k}", back[k] == snap0[k])
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print(f"update ok（{n} 項）")
