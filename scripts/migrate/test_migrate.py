#!/usr/bin/env python3
"""python3 scripts/migrate/test_migrate.py — 搬家工具：用假的舊資料夾和新資料夾（真的 git repo，用公開版的 .gitignore）測。"""
import hashlib, json, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import migrate  # noqa: E402

n = 0
def ok(name, cond, extra=""):
    global n
    assert cond, f"{name} {extra}"
    n += 1


def write(base, rel, text="x", mode=None):
    p = os.path.join(base, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f: f.write(text)
    return p


def snapshot(base):
    out = {}
    for dp, dns, fns in os.walk(base):
        if ".git" in dp.split(os.sep):
            continue
        for f in fns:
            p = os.path.join(dp, f)
            if os.path.islink(p):
                continue
            st = os.stat(p)
            out[os.path.relpath(p, base)] = (st.st_size, st.st_mtime_ns, hashlib.sha256(open(p, "rb").read()).hexdigest())
    return out


def run(*a):
    try:
        return migrate.main(list(a)), ""
    except migrate.Stop as e:
        return 2, str(e)


tmp = tempfile.mkdtemp(prefix="migrate-test-")
try:
    OLD, NEW, OUT, PROJ = (os.path.join(tmp, x) for x in ("old", "new", "out", "projects"))
    # ---- 假的舊資料夾（形狀照 jarvis-office） ----
    for rel, text in {
        "workspace/MEMORY.md": "長期記憶", "workspace/USER.md": "老闆資料", "workspace/IDENTITY.md": "| 名字 | 總經理 |", "workspace/ROUTINE.md": "r",
        "workspace/memory/2026-11-07.md": "昨天", "workspace/self-improving/corrections.md": "### C1", "workspace/proactivity/a.md": "",
        "workspace/AGENTS.md": "規則", "workspace/CLAUDE.md": "c", "workspace/SOUL.md": "s",
        "scripts/tool-guard.py": "# guard", "scripts/blocked-domains.txt": "example.com\n", "scripts/other.sh": "x",
        "agents/eng-agent/IDENTITY.md": "- **Name:** Rex", "agents/eng-agent/MEMORY.md": "m", "agents/eng-agent/memory/2026-11-08.md": "內容Q7",
        "agents/eng-agent/self-improving/memory.md": "r", "agents/eng-agent/.claude/settings.json": "{}", "agents/eng-agent/.mcp.json": "{}",
        "agents/fit-agent/IDENTITY.md": "- **Name:** Sage", "agents/fit-agent/.playwright-mcp/shot.png": "png",
        "agents/eng-agent/.session-id": "11111111-2222-3333-4444-555555555555\n", ".session-id": "aaaaaaaa-2222-3333-4444-555555555555\n",
        "runtime/runs/r1/ledger.jsonl": "{}", "runtime/runs/r1/artifacts/中文 報告#1.md": "z", "runtime/runs/r1/artifacts/repo/.git/HEAD": "ref", "runtime/runs/r1/artifacts/repo/main.py": "p", "runtime/runs/r1/artifacts/a.md": "a", "runtime/depts/eng-agent/x.json": "{}", "runtime/logs/l.log": "l",
        "runtime/previous-sessions.txt": "2026-10-25T11:59:20 bbbbbbbb-2222-3333-4444-555555555555\n", "runtime/backups/b.tgz": "b" * 100,
        "plugin/agents/eng-agent.md": "---\nname: eng-agent\ndescription: 開發部。實作功能\n---\n", "plugin/skills/summarize/SKILL.md": "s", "plugin/skills/extra-skill/SKILL.md": "e",
        "dashboard/index.html": 'dev: { name: "Rex", role: "開發部", title: "Software Engineer", m: "R", color: "#8b5cf6", home: [0, 0], model: "male-a", type: "eng-agent" },\n'
                                'fit: { name: "Sage", role: "運動部", title: "Fitness Coach", m: "Sa", color: "#ca8a04", home: [0, 0], model: "female-a", type: "fit-agent" },',
        "dept": "#!/bin/bash", "family/x.md": "f", ".env": "SECRET=1", "workspace/.env.local": "K=1", "agents/eng-agent/key.pem": "k", "policies/p.md": "p",
    }.items():
        write(OLD, rel, text)
    rold = os.path.realpath(OLD)
    write(OLD, "workspace/.claude/settings.json", json.dumps({"permissions": {"deny": [f"Edit(/{rold}/workspace/MEMORY.md)", "WebFetch(domain:example.com)", f"Write(/{rold}/runtime/runs/**/ledger.jsonl)"], "allow": [f"Read({rold}/**)"]},
                                                              "hooks": {"PreToolUse": [{"hooks": [{"command": f"python3 {rold}/scripts/tool-guard.py"}]}]}}))
    os.symlink("../../plugin/skills", os.path.join(OLD, "agents", "eng-agent", ".claude", "skills"))
    write(PROJ, "-x-agents-eng-agent/11111111-2222-3333-4444-555555555555.jsonl", "對話")   # projects 資料夾名稱照 cwd，下面改成真的 munge
    os.rename(os.path.join(PROJ, "-x-agents-eng-agent"), os.path.join(PROJ, migrate.munge(os.path.join(os.path.realpath(OLD), "agents", "eng-agent"))))
    # ---- 假的新資料夾：真的 git repo，用公開版的 .gitignore、範本、init-local ----
    os.makedirs(NEW)
    subprocess.run(["git", "init", "-q", NEW], check=True)
    shutil.copy(os.path.join(ROOT, ".gitignore"), NEW)
    for rel in ["workspace/USER.example.md", "workspace/MEMORY.example.md", "workspace/IDENTITY.example.md", "team.example.json", "scripts/init-local.sh",
                "blocked-domains.example.txt", "scripts/tool-guard.py", "workspace/.claude/settings.json", "agents/_template/.claude/settings.json"]:
        os.makedirs(os.path.dirname(os.path.join(NEW, rel)), exist_ok=True); shutil.copy(os.path.join(ROOT, rel), os.path.join(NEW, rel))
    os.makedirs(os.path.join(NEW, "skills"))
    subprocess.run(["bash", os.path.join(NEW, "scripts", "init-local.sh")], check=True, capture_output=True)
    for c in (["add", "-A"], ["-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--no-verify", "-m", "public files"]):   # 跟真的 clone 一樣：公開版的檔已經在 git 裡
        subprocess.run(["git", "-C", NEW, *c], check=True, capture_output=True)
    m = migrate.load_map(os.path.join(HERE, "migrate-map.json"))

    before_old, before_new = snapshot(OLD), snapshot(NEW)
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ)
    ok("乾跑成功", code == 0, err)
    ok("乾跑不改來源的任何檔案", snapshot(OLD) == before_old)
    ok("乾跑不改目的地的任何檔案", snapshot(NEW) == before_new)
    ok("乾跑只寫清單（plan.md、plan.json）", sorted(os.listdir(OUT)) == ["plan.json", "plan.md"])
    plan = json.load(open(os.path.join(OUT, "plan.json"), encoding="utf-8"))
    E = {e["src"]: e for e in plan["entries"]}
    ok("每個要搬的檔都有大小和 SHA-256", all(e.get("sha256") and "size" in e for e in plan["entries"] if e["action"] in ("copy", "legacy", "manual")))
    ok("沒有對不到規則的檔", not [e for e in plan["entries"] if e["action"] == "unmatched"])
    ok("記憶原樣搬", E["workspace/memory/2026-11-07.md"]["dst"] == "workspace/memory/2026-11-07.md" and E["agents/eng-agent/memory/2026-11-08.md"]["action"] == "copy")
    ok("workspace/AGENTS.md → AGENTS.local.md（人工合併）", E["workspace/AGENTS.md"]["action"] == "manual" and E["workspace/AGENTS.md"]["dst"] == "workspace/AGENTS.local.md")
    ok("settings → legacy、人工合併", E["agents/eng-agent/.claude/settings.json"]["action"] == "manual")
    ok("中文、空白、# 的路徑也正確判斷為被 git 忽略", E["runtime/runs/r1/artifacts/中文 報告#1.md"]["action"] == "copy" and "runtime/runs/r1/artifacts/中文 報告#1.md" not in plan["git_not_ignored"])
    ok("產出裡夾帶的 .git 內部檔拒絕、那個 repo 的工作檔照搬", E["runtime/runs/r1/artifacts/repo/.git/HEAD"]["action"] == "refused" and E["runtime/runs/r1/artifacts/repo/main.py"]["action"] == "copy")
    ok(".env、.pem 一律拒絕", all(E[k]["action"] == "refused" for k in [".env", "workspace/.env.local", "agents/eng-agent/key.pem"]))
    ok("backups、playwright 截圖、dept、family 不搬，而且有原因", all(E[k]["action"] == "skip" and E[k]["why"] for k in ["runtime/backups/", "agents/fit-agent/.playwright-mcp/shot.png", "dept", "family/x.md"]))
    ok("symlink 不複製", E["agents/eng-agent/.claude/skills"]["action"] == "skip")
    ok("公開版已有的 skill 不搬、多的進 local-skills", E["plugin/skills/summarize/SKILL.md"]["action"] == "skip" and E["plugin/skills/extra-skill/SKILL.md"]["dst"] == "local-skills/extra-skill/SKILL.md")
    ok("team.json：沿用舊 id、名字、部門", plan["team"] == {"departments": [{"name": "開發部", "people": [{"id": "eng-agent", "name": "Rex", "title": "Software Engineer", "does": "開發部", "model": "male-a"}]},
                                                                  {"name": "運動部", "people": [{"id": "fit-agent", "name": "Sage", "title": "Fitness Coach", "does": "", "model": "female-a"}]}]}, json.dumps(plan["team"], ensure_ascii=False))
    S = plan["sessions"]
    ok("session 索引：舊 id、projects 資料夾、對話檔數；沒有 .session-id 的部門是 null、不出錯",
       S["depts"]["eng-agent"]["current_session_id"] == "11111111-2222-3333-4444-555555555555" and len(S["depts"]["eng-agent"]["jsonl_files"]) == 1
       and S["depts"]["fit-agent"]["current_session_id"] is None and S["gm"]["current_session_id"].startswith("aaaaaaaa") and S["previous"][0]["session_id"].startswith("bbbbbbbb"))
    md = open(os.path.join(OUT, "plan.md"), encoding="utf-8").read()
    run("--from", OLD, "--to", NEW, "--out", os.path.join(tmp, "outh"), "--projects", PROJ, "--home", "/new/home")
    mdh = open(os.path.join(tmp, "outh", "plan.md"), encoding="utf-8").read()
    ok("--home：每一條接回指令都用新家的路徑、不用暫時的目的地", "cd /new/home/workspace && claude --resume aaaaaaaa" in mdh and "cd /new/home/agents/eng-agent" in mdh and f"cd {NEW}" not in mdh and "合併時要換成 `/new/home`" in mdh)
    ok("plan.md 有 resume 接法、不搬的原因、要人工合併的", "claude --resume 11111111" in md and "## 不搬的" in md and "## 要人工合併的" in md)
    ok("plan.md 和 plan.json 都沒有檔案內容", not any(t in md + json.dumps(plan, ensure_ascii=False) for t in ["長期記憶", "老闆資料", "Q7", "SECRET=1", "Z9"]))
    ok("F2／G2：舊的 tool-guard 列人工合併；封鎖清單直接複製到新家根目錄（生效）；其他舊腳本不搬", E["scripts/tool-guard.py"]["action"] == "manual" and E["scripts/blocked-domains.txt"]["action"] == "copy"
       and E["scripts/blocked-domains.txt"]["dst"] == "blocked-domains.txt" and E["scripts/other.sh"]["action"] == "skip")
    ok("G2：說明不再寫「已接好」，寫 apply 會放好、verify 會檢查", all("已接好" not in e["why"] for e in plan["entries"]) and "--verify" in E["agents/eng-agent/.claude/settings.json"]["why"])
    opr = plan["old_path_rules"]
    ok("F3：列出 deny 裡寫著舊路徑的規則（2 條）、allow 和 hook 只算數量", len(opr) == 1 and len(opr[0]["deny"]) == 2 and opr[0]["allow_count"] == 1 and opr[0]["hooks_with_old_path"] == 1 and "WebFetch(domain:example.com)" not in opr[0]["deny"])
    ok("F3：plan.md 寫要換成新家的路徑、settings 的說明也寫了", "合併時要換成" in md and "/jarvis-office/" in E["workspace/.claude/settings.json"]["why"])
    ok("目的地 git：每個要搬的檔都會被忽略", plan["git_not_ignored"] == [], plan["git_not_ignored"][:3])

    # ---- F1：apply 只照核准的清單；來源或規則檔變了就停 ----
    ok("--apply 沒給 --plan：停", run("--from", OLD, "--to", NEW, "--out", OUT, "--apply")[0] == 2)
    approved = os.path.join(OUT, "plan.json")
    newf = write(OLD, "workspace/memory/2026-11-09.md", "新的一天")
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ, "--apply", "--plan", approved)
    ok("乾跑之後來源新增檔案：apply 停下來、列出差異、一個檔都沒複製", code == 2 and "新增：workspace/memory/2026-11-09.md" in err and not os.path.exists(os.path.join(NEW, "workspace", "memory")), err)
    os.remove(newf)
    p0 = os.path.join(OLD, "workspace", "MEMORY.md"); keep = open(p0, encoding="utf-8").read()
    write(OLD, "workspace/MEMORY.md", keep + "改")
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ, "--apply", "--plan", approved)
    ok("乾跑之後來源內容改變：apply 停下來、列出差異", code == 2 and "內容改變：workspace/MEMORY.md" in err, err)
    write(OLD, "workspace/MEMORY.md", keep)
    os.remove(os.path.join(OLD, "workspace", "ROUTINE.md"))
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ, "--apply", "--plan", approved)
    ok("乾跑之後來源少了檔：apply 停下來", code == 2 and "不見了：workspace/ROUTINE.md" in err, err)
    write(OLD, "workspace/ROUTINE.md", "r")
    m2 = os.path.join(tmp, "map2.json"); mm = json.load(open(os.path.join(HERE, "migrate-map.json"), encoding="utf-8")); mm["rules"].insert(0, {"from": "workspace/memory", "action": "skip", "label": "x", "why": "x"})
    json.dump(mm, open(m2, "w", encoding="utf-8"), ensure_ascii=False)
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ, "--map", m2, "--apply", "--plan", approved)
    ok("規則檔在乾跑之後改過：apply 停下來", code == 2 and "規則檔" in err, err)
    other = os.path.join(tmp, "other"); os.makedirs(other)
    code, err = run("--from", OLD, "--to", os.path.join(tmp, "other"), "--out", OUT, "--projects", PROJ, "--apply", "--plan", approved)
    ok("核准的清單是別的目的地：停", code == 2 and "不一樣" in err, err)
    # ---- F6：目的地裡的 symlink 不能把檔案帶到外面 ----
    NEW3 = os.path.join(tmp, "new3"); shutil.copytree(NEW, NEW3, symlinks=True)
    outside = os.path.join(tmp, "outside"); os.makedirs(outside); os.symlink(outside, os.path.join(NEW3, "local-skills"))
    run("--from", OLD, "--to", NEW3, "--out", os.path.join(tmp, "out4"), "--projects", PROJ)
    code, err = run("--from", OLD, "--to", NEW3, "--out", os.path.join(tmp, "out4"), "--projects", PROJ, "--apply", "--plan", os.path.join(tmp, "out4", "plan.json"))
    ok("目的地的資料夾是指到外面的 symlink：apply 停下來、外面沒有被寫入", code == 2 and "真實路徑" in err and os.listdir(outside) == [], err)

    # ---- apply（F1 的測試改過來源又改回去：內容一樣，mtime 不同 → 重新乾跑、重新核准） ----
    run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ)
    # G4：核准之後，不搬的東西（每日備份、程式、family）變了、多了檔，apply 照樣可以跑
    write(OLD, "runtime/backups/b.tgz", "c" * 120); write(OLD, "runtime/backups/b2.tgz", "new"); write(OLD, "dept", "#!/bin/bash\n# 改過"); write(OLD, "family/y.md", "新的")
    before_old = snapshot(OLD)
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ, "--apply", "--plan", os.path.join(OUT, "plan.json"))
    ok("apply 成功（G4：不搬的檔變了也不擋）", code == 0, err)
    ok("G2：每個搬過去的部門都有新版 settings.json（接 tool-guard）", all(json.load(open(os.path.join(NEW, "agents", d, ".claude", "settings.json"), encoding="utf-8")) == json.load(open(os.path.join(NEW, "agents", "_template", ".claude", "settings.json"), encoding="utf-8")) for d in ["eng-agent", "fit-agent"]))
    ok("G2：每個搬過去的部門都有 .claude/skills 連結（指到 repo 的 skills/）", all(os.readlink(os.path.join(NEW, "agents", d, ".claude", "skills")) == "../../../skills" and os.path.isdir(os.path.join(NEW, "agents", d, ".claude", "skills")) for d in ["eng-agent", "fit-agent"]))
    ok("G2：封鎖清單直接搬到新家根目錄（蓋過範本）", open(os.path.join(NEW, "blocked-domains.txt"), encoding="utf-8").read() == "example.com\n")
    ok("apply 不改來源", snapshot(OLD) == before_old)
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--verify")
    ok("verify：雜湊全部一致，hook 和封鎖清單的檢查全過", code == 0, err)
    _, _, checks = migrate.verify(NEW, OUT)
    ok("G2：verify 逐一檢查總經理和每個部門的 hook、封鎖清單、模擬擋下", len(checks) == 5 and all(g for _, g in checks), checks)
    os.remove(os.path.join(NEW, "agents", "fit-agent", ".claude", "settings.json"))
    ok("G2：部門少了 settings.json → verify 失敗", run("--from", OLD, "--to", NEW, "--out", OUT, "--verify")[0] == 1)
    shutil.copy(os.path.join(NEW, "agents", "_template", ".claude", "settings.json"), os.path.join(NEW, "agents", "fit-agent", ".claude", "settings.json"))
    man = json.load(open(os.path.join(OUT, "manifest.json"), encoding="utf-8"))
    ok("每個複製的檔跟來源雜湊一致", all(hashlib.sha256(open(os.path.join(NEW, f["dst"]), "rb").read()).hexdigest() == f["sha256"] for f in man["files"] if f["action"] != "symlink") and len(man["files"]) >= 25)
    ok("workspace/USER.md 蓋過範本（init-local 複製出來、沒改過的）", open(os.path.join(NEW, "workspace", "USER.md"), encoding="utf-8").read() == "老闆資料")
    ok("team.json 寫好了、dashboard 讀得進來（departments 陣列）", json.load(open(os.path.join(NEW, "team.json")))["departments"][0]["people"][0]["id"] == "eng-agent")
    st = subprocess.run(["git", "-C", NEW, "status", "--porcelain", "--untracked-files=all"], capture_output=True, text=True).stdout
    ok("記憶類檔案在新資料夾裡被 git 忽略（git status 看不到任何個人檔）", not any(k in st for k in ["memory/", "MEMORY.md", "USER.md", "IDENTITY.md", "runtime/", "agents/", "team.json", "self-improving", "local-skills"]), st)
    chk = subprocess.run(["git", "-C", NEW, "check-ignore", "workspace/memory/2026-11-07.md", "agents/eng-agent/MEMORY.md", "workspace/USER.md", "runtime/runs/r1/artifacts/a.md"], capture_output=True, text=True)
    ok("git check-ignore：記憶、USER、runs 都被忽略", len(chk.stdout.split()) == 4, chk.stdout)

    # ---- 竄改後 verify 失敗 ----
    with open(os.path.join(NEW, "workspace", "memory", "2026-11-07.md"), "a") as f: f.write("改")
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--verify")
    ok("竄改一個目的地檔之後 verify 失敗", code == 1)
    # ---- 目的地已經有不同內容的檔：apply 停下來、不覆蓋 ----
    code, err = run("--from", OLD, "--to", NEW, "--out", OUT, "--projects", PROJ, "--apply", "--plan", os.path.join(OUT, "plan.json"))
    ok("目的地已有內容不同的同名檔：apply 停下來", code == 2 and "不覆蓋" in err, err)
    # ---- 個人檔不會被 git 忽略的話：apply 擋下 ----
    NEW2 = os.path.join(tmp, "new2"); os.makedirs(NEW2); subprocess.run(["git", "init", "-q", NEW2], check=True)
    run("--from", OLD, "--to", NEW2, "--out", os.path.join(tmp, "out2"), "--projects", PROJ)
    code, err = run("--from", OLD, "--to", NEW2, "--out", os.path.join(tmp, "out2"), "--projects", PROJ, "--apply", "--plan", os.path.join(tmp, "out2", "plan.json"))
    ok("目的地沒有忽略個人檔：apply 擋下", code == 2 and "不會被 git 忽略" in err, err)
    ok("被擋下時一個檔都沒複製", not os.path.exists(os.path.join(NEW2, "workspace")))
    os.makedirs(os.path.join(tmp, "nogit")); run("--from", OLD, "--to", os.path.join(tmp, "nogit"), "--out", os.path.join(tmp, "out3"), "--projects", PROJ)
    code, err = run("--from", OLD, "--to", os.path.join(tmp, "nogit"), "--out", os.path.join(tmp, "out3"), "--projects", PROJ, "--apply", "--plan", os.path.join(tmp, "out3", "plan.json"))
    ok("目的地不是 git repo：apply 擋下", code == 2 and "不是 git repo" in err, err)
    # ---- 路徑保護 ----
    ok("清單不能寫進來源", run("--from", OLD, "--to", NEW, "--out", os.path.join(OLD, "x"))[0] == 2)
    ok("乾跑的清單不能寫進目的地", run("--from", OLD, "--to", NEW, "--out", os.path.join(NEW, "runtime", "m"))[0] == 2)
    ok("來源和目的地不能互相包含", run("--from", OLD, "--to", os.path.join(OLD, "sub"), "--out", OUT)[0] == 2)
    # ---- 人數上限跟辦公室版面同一個數字（T1-rev4） ----
    import re as _re
    with open(os.path.join(ROOT, "dashboard", "layout.mjs"), encoding="utf-8") as f:
        ok("PUBLIC_MAX_PEOPLE 讀自 layout.mjs 的 MAX_PEOPLE", migrate.PUBLIC_MAX_PEOPLE == int(_re.search(r"export const MAX_PEOPLE = (\d+)", f.read()).group(1)) == 30, str(migrate.PUBLIC_MAX_PEOPLE))
    print(f"migrate ok（{n} 項）")
finally:
    shutil.rmtree(tmp, ignore_errors=True)
