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
                "team.json": json.dumps({"departments": [{"name": "研究部", "people": [{"id": "sage", "name": "Sage"}]}]}),
                "agents/sage/AGENTS.md": "# Sage\n", "agents/sage/MEMORY.md": "Sage 的記憶\n", "agents/sage/memory/2026-11-08.md": "今天\n",
                "agents/sage/.claude/settings.local.json": '{"permissions":{"deny":["WebFetch(domain:blocked.invalid)"]}}\n',
                "agents/cto/MEMORY.md": "CTO 的記憶\n", "blocked-domains.txt": "blocked.invalid\n"}
    for k, v in personal.items():
        p = os.path.join(user, k); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w", encoding="utf-8").write(v)
    old_settings = open(os.path.join(user, "agents/_template/.claude/settings.json")).read()
    open(os.path.join(user, "agents/sage/.claude/settings.json"), "w").write(old_settings)
    os.symlink("../../../skills", os.path.join(user, "agents/sage/.claude/skills"))
    os.makedirs(os.path.join(user, "agents/nox/.claude")); open(os.path.join(user, "agents/nox/AGENTS.md"), "w").write("# Nox\n")   # 沒有 settings.json、沒有 skills 的部門
    # rex：用戶直接在部門 settings.json 加了 deny（應該放 settings.local.json）；lux：skills 連結斷了（B8 U1、U2）
    rex = json.loads(old_settings); rex.setdefault("permissions", {}).setdefault("deny", []).append("WebFetch(domain:example.invalid)")
    os.makedirs(os.path.join(user, "agents/rex/.claude")); open(os.path.join(user, "agents/rex/.claude/settings.json"), "w").write(json.dumps(rex, ensure_ascii=False, indent=2))
    os.makedirs(os.path.join(user, "agents/lux/.claude")); open(os.path.join(user, "agents/lux/.claude/settings.json"), "w").write(old_settings)
    os.symlink("../../../nowhere", os.path.join(user, "agents/lux/.claude/skills"))
    os.makedirs(os.path.join(user, "runtime"), exist_ok=True); open(os.path.join(user, "runtime/notes.txt"), "w").write("我的筆記\n")   # 被忽略的個人檔（U3 用）
    OLD = git(user, "rev-parse", "HEAD").stdout.strip()

    r = update(user)
    ok("已是最新版：說「已經是最新版」，照樣把部門設定補完（nox 補上設定、lux 的斷連結重建）", r.returncode == 0 and "已經是最新版" in r.stdout and os.path.isfile(os.path.join(user, "agents/nox/.claude/settings.json"))
       and os.readlink(os.path.join(user, "agents/lux/.claude/skills")) == "../../../skills" and "連結斷了，已重建" in r.stdout, r.stdout + r.stderr)
    r0 = r.stdout
    ok("U2：rex 的 settings.json 裡用戶加的 deny 被移除時，結果裡有 ⚠️、列出那一項、說要搬到 settings.local.json",
       "⚠️ rex" in r0 and "WebFetch(domain:example.invalid)" in r0 and "settings.local.json" in r0.split("要注意：")[1] and "⚠️ lux" not in r0, r0)
    ok("U2：警告也在 log 裡，舊設定（含 deny）在 .bak", any("WebFetch(domain:example.invalid)" in open(os.path.join(user, "runtime", f)).read() for f in os.listdir(os.path.join(user, "runtime")) if f.startswith("update-"))
       and any("example.invalid" in open(os.path.join(user, "agents/rex/.claude", f)).read() for f in os.listdir(os.path.join(user, "agents/rex/.claude")) if f.startswith("settings.json.bak-")))
    ok("已是最新版：個人檔一個字都沒變、HEAD 沒變", all(tree(user)[k] == hashlib.sha1(v.encode()).hexdigest() for k, v in personal.items()) and git(user, "rev-parse", "HEAD").stdout.strip() == OLD)
    snap0 = tree(user)

    # ---------- 上游發版 B：範本設定加一個 key、CHANGELOG 新段落、一個資料轉換；不小心用 add -f 加了 runtime/notes.txt ----------
    tpl = os.path.join(work, "agents/_template/.claude/settings.json")
    s = json.load(open(tpl)); s["_版本"] = "B"
    h = s["hooks"]["PreToolUse"][0]["hooks"][0]; assert "這次沒有檢查封鎖網域" in h["command"]
    h["command"] = h["command"].replace("這次沒有檢查封鎖網域", "這次沒有檢查封鎖網域（v2）")   # 範本的 hook 改了一個字（B10 V2）
    open(tpl, "w").write(json.dumps(s, ensure_ascii=False, indent=2) + "\n")
    with open(os.path.join(work, "CHANGELOG.md"), "a") as f: f.write("\n## 測試版 B\n\n- 新增：測試用的新功能。\n")
    os.makedirs(os.path.join(work, "scripts/migrations"), exist_ok=True)
    open(os.path.join(work, "scripts/migrations/001-test.sh"), "w").write("echo ran >> runtime/m.txt\n")
    os.makedirs(os.path.join(work, "runtime"), exist_ok=True); open(os.path.join(work, "runtime/notes.txt"), "w").write("上游的\n")
    git(work, "add", "-A"); git(work, "add", "-f", "runtime/notes.txt"); git(work, "commit", "-qm", "B"); git(work, "push", "-q", "origin", "main")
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

    r = update(user, "--yes")
    ok("U3：新版要新增的檔你這裡已經有（被忽略的 runtime/notes.txt）→ 停下、列出、檔案沒被蓋掉", r.returncode == 1 and "runtime/notes.txt" in r.stdout and tree(user) == snap0
       and open(os.path.join(user, "runtime/notes.txt")).read() == "我的筆記\n" and git(user, "rev-parse", "HEAD").stdout.strip() == OLD, r.stdout)
    os.rename(os.path.join(user, "runtime/notes.txt"), os.path.join(tmp, "notes-moved.txt")); snap0 = tree(user)   # 用戶照指示先搬走

    # ---------- 正常更新 ----------
    r = update(user, "--yes")
    out = r.stdout
    ok("更新成功、快轉到 B", r.returncode == 0 and git(user, "rev-parse", "HEAD").stdout.strip() == NEW, out + r.stderr)
    ok("列出這次的 commit 和 CHANGELOG 新段落", "B" in out and "測試版 B" in out and "新增：測試用的新功能" in out)
    after = tree(user)
    changed = sorted(k for k in set(snap0) | set(after) if snap0.get(k) != after.get(k))
    for k in personal: ok(f"個人檔一個字都沒變：{k}", snap0[k] == after[k])
    ok("其他檔：只有被追蹤的檔、部門設定（含 .bak）、資料轉換的紀錄變了",
       all(k in ("agents/_template/.claude/settings.json", "CHANGELOG.md", "scripts/migrations/001-test.sh", "runtime/notes.txt", "runtime/m.txt", "runtime/migrations-done.txt")
           or (k.startswith("agents/") and "/.claude/settings.json" in k) for k in changed), changed)
    new_tpl = open(os.path.join(user, "agents/_template/.claude/settings.json")).read()
    ok("部門設定已同步成新範本（sage、nox、rex、lux）", all(open(os.path.join(user, f"agents/{d}/.claude/settings.json")).read() == new_tpl for d in ("sage", "nox", "rex", "lux")))
    baks = [f for f in os.listdir(os.path.join(user, "agents/sage/.claude")) if f.startswith("settings.json.bak-")]
    ok("舊設定備份成 settings.json.bak-<時間到秒>", len(baks) == 1 and len(baks[0]) == len("settings.json.bak-20261108-142400") and open(os.path.join(user, "agents/sage/.claude", baks[0])).read() == old_settings, baks)
    ok("settings.local.json 沒動", snap0["agents/sage/.claude/settings.local.json"] == after["agents/sage/.claude/settings.local.json"])
    ok("V2：範本的 hook 改了字，沒被用戶動過的部門（sage、lux、nox）沒有假警告", all(f"⚠️ {d}" not in out for d in ("sage", "lux", "nox")), out)
    ok("rex 的 deny 還沒搬到 settings.local.json → 這次照樣列出（只列 deny，不列舊的 hook）",
       "⚠️ rex" in out and "WebFetch(domain:example.invalid)" in out and "PreToolUse" not in out.split("要注意：")[1], out)
    log1 = [f for f in os.listdir(os.path.join(user, "runtime")) if f.startswith("update-")]
    ok("資料轉換跑了一次", open(os.path.join(user, "runtime/m.txt")).read() == "ran\n" and "001-test.sh" in open(os.path.join(user, "runtime/migrations-done.txt")).read())
    ok("印出退回指令和「請重開」，也寫進 runtime/update-*.log", f"reset --keep {OLD}" in out and "settings.json.bak-" in out and "請重開辦公室畫面" in out and any(f"reset --keep {OLD}" in open(os.path.join(user, "runtime", f)).read() for f in log1))
    ok("git status 乾淨（個人檔、備份都不進 git）", git(user, "status", "--porcelain").stdout.strip() == "", git(user, "status", "--porcelain").stdout)

    # tool-guard 照樣擋封鎖網域：用部門 settings.json 裡真正的 hook 指令跑一次（不連網）
    hook = json.load(open(os.path.join(user, "agents/sage/.claude/settings.json")))["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
    for url, rc in (("https://a.blocked.invalid/x", 2), ("https://ok.invalid/y", 0)):
        r = sh(user, "sh", "-c", hook, check=False, env={"CLAUDE_PROJECT_DIR": os.path.join(user, "agents/sage")}, inp=json.dumps({"tool_name": "WebFetch", "tool_input": {"url": url}}))
        ok(f"更新後 tool-guard：{url} → rc {rc}", r.returncode == rc, r.stderr)

    # ---------- 發版 C：範本又改、一支要等條件才會成功的資料轉換；aaa 的設定是唯讀（同步到一半失敗）。U1：修好之後重跑會補完 ----------
    s["_版本"] = "C"; open(tpl, "w").write(json.dumps(s, ensure_ascii=False, indent=2) + "\n")
    open(os.path.join(work, "scripts/migrations/002-needs-ok.sh"), "w").write("[ -f runtime/ok ] || { echo 'runtime/ok 不存在'; exit 1; }\necho ran2 >> runtime/m.txt\n")
    git(work, "add", "-A"); git(work, "commit", "-qm", "C"); git(work, "push", "-q", "origin", "main")
    C = git(work, "rev-parse", "HEAD").stdout.strip()
    aaa = os.path.join(user, "agents/aaa/.claude/settings.json"); os.makedirs(os.path.dirname(aaa)); open(aaa, "w").write(new_tpl); os.chmod(aaa, 0o444)
    # a0d：排在 aaa 前面、settings.json 有用戶加的 deny；這次會先被同步（deny 移除），接著 aaa 失敗（B10 V1）
    a0d = json.loads(new_tpl); a0d.setdefault("permissions", {}).setdefault("deny", []).append("WebFetch(domain:a0d.invalid)")
    os.makedirs(os.path.join(user, "agents/a0d/.claude")); open(os.path.join(user, "agents/a0d/.claude/settings.json"), "w").write(json.dumps(a0d, ensure_ascii=False, indent=2))
    TS = {"UPDATE_TS": "20261108-150000"}
    r = update(user, "--yes", env=TS)
    ok("U1：同步到一半失敗 → 說「修好原因後再跑一次」，也印退回指令", r.returncode != 0 and "修好原因後再跑一次" in r.stdout and f"reset --keep {NEW}" in r.stdout and git(user, "rev-parse", "HEAD").stdout.strip() == C, r.stdout + r.stderr)
    ok("V1：中途失敗時，已經移除的 deny 也印出來（a0d）", "⚠️ a0d" in r.stdout and "WebFetch(domain:a0d.invalid)" in r.stdout, r.stdout)
    ok("U5：失敗時的退回指令也寫進 log", f"reset --keep {NEW}" in open(os.path.join(user, "runtime/update-20261108-150000.log")).read())
    ok("U1：失敗那一刻，aaa 後面的部門（sage）還沒同步", open(os.path.join(user, "agents/sage/.claude/settings.json")).read() == new_tpl)
    os.chmod(aaa, 0o644)
    r = update(user, "--yes", env=TS)
    ok("U1：修好後重跑 → 「已經是最新版」但接著同步（sage 變成 C）；資料轉換 002 失敗 → 停下、沒記錄", r.returncode != 0 and "已經是最新版" in r.stdout
       and json.load(open(os.path.join(user, "agents/sage/.claude/settings.json")))["_版本"] == "C" and "002-needs-ok.sh" not in open(os.path.join(user, "runtime/migrations-done.txt")).read(), r.stdout + r.stderr)
    ok("V1：修好再跑（a0d 已經跟範本一樣）照樣警告那個 deny", "⚠️ a0d" in r.stdout and "WebFetch(domain:a0d.invalid)" in r.stdout, r.stdout)
    ok("V3：沒換版本的這次，退回指令列出這次做的備份（aaa 的 -2），並說版本照上一次的 log 退回",
       "這次沒有換版本" in r.stdout and "settings.json.bak-20261108-150000-2" in r.stdout.split("這次沒有換版本")[1], r.stdout)
    abaks = sorted(f for f in os.listdir(os.path.dirname(aaa)) if f.startswith("settings.json.bak-"))
    ok("U4：同一秒跑兩次，aaa 的備份沒被蓋掉（第二份加 -2）", abaks == ["settings.json.bak-20261108-150000", "settings.json.bak-20261108-150000-2"], abaks)
    open(os.path.join(user, "runtime/ok"), "w").write("")
    r = update(user, "--yes")
    ok("U1：再修好重跑 → 002 跑了一次、有記錄；001 沒有再跑", r.returncode == 0 and open(os.path.join(user, "runtime/m.txt")).read() == "ran\nran2\n" and "002-needs-ok.sh" in open(os.path.join(user, "runtime/migrations-done.txt")).read(), r.stdout + r.stderr)
    open(os.path.join(user, "agents/a0d/.claude/settings.local.json"), "w").write('{"permissions":{"deny":["WebFetch(domain:a0d.invalid)"]}}\n')   # 老闆照指示搬過去
    r = update(user, "--yes")
    ok("搬到 settings.local.json 之後就不再警告 a0d（rex 沒搬，照樣警告）", "⚠️ a0d" not in r.stdout and "⚠️ rex" in r.stdout, r.stdout)
    ok("全部做完之後再跑：部門設定都是最新的、不再備份、不再跑資料轉換", r.returncode == 0 and "部門設定都是最新的" in r.stdout and open(os.path.join(user, "runtime/m.txt")).read() == "ran\nran2\n"
       and len([f for f in os.listdir(os.path.join(user, "agents/sage/.claude")) if f.startswith("settings.json.bak-")]) == 2)

    # ---------- 照印出來的指令退回（退回到 A：第一次更新印的那組） ----------
    cmds = [l.strip() for l in out.split("要退回更新前的版本：")[1].split("\n")[1:] if l.strip().startswith(("git ", "cp "))]
    for c in cmds: sh(user, "sh", "-c", c)
    ok("退回：HEAD 回到更新前", git(user, "rev-parse", "HEAD").stdout.strip() == OLD)
    ok("退回：部門設定還原成舊的", all(open(os.path.join(user, f"agents/{d}/.claude/settings.json")).read() == old_settings for d in ("sage", "rex", "lux", "nox")))
    back = tree(user)
    for k in personal: ok(f"退回後個人檔還是一樣：{k}", back[k] == snap0[k])
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print(f"update ok（{n} 項）")
