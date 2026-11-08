#!/usr/bin/env python3
"""python3 scripts/test_git_guard.py — pre-commit 個資防護：在暫存 repo 裡用真的 git commit 測。"""
import os, shutil, subprocess, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def sh(cwd, *a, check=True):
    return subprocess.run(a, cwd=cwd, capture_output=True, text=True, check=check)


def repo():
    d = tempfile.mkdtemp(prefix="guard-test-")
    sh(d, "git", "init", "-q")
    sh(d, "git", "config", "user.email", "t@example.invalid"); sh(d, "git", "config", "user.name", "t")
    os.makedirs(os.path.join(d, "scripts")); os.makedirs(os.path.join(d, ".githooks"))
    shutil.copy(os.path.join(HERE, "git-guard.py"), os.path.join(d, "scripts"))
    shutil.copy(os.path.join(ROOT, ".githooks", "pre-commit"), os.path.join(d, ".githooks"))
    shutil.copy(os.path.join(ROOT, ".gitignore"), d)
    sh(d, "git", "config", "core.hooksPath", ".githooks")
    return d


def commit(d, path, text="x\n", force=True):
    p = os.path.join(d, path); os.makedirs(os.path.dirname(p) or d, exist_ok=True)
    with open(p, "w") as f: f.write(text)
    sh(d, "git", "add", *(["-f"] if force else []), path)
    r = sh(d, "git", "commit", "-q", "-m", "t", check=False)
    if r.returncode: sh(d, "git", "rm", "-q", "--cached", path, check=False)   # 被擋下：移出暫存區，下一項才乾淨
    return r


n = 0
def ok(name, cond, extra=""):
    global n
    assert cond, f"{name} {extra}"
    n += 1


d = repo()
try:
    r = commit(d, "README.md", "hello\n", force=False)
    ok("一般檔案可以 commit", r.returncode == 0, r.stderr)
    for path, why in [("workspace/memory/2026-11-08.md", "每天的記憶"), ("memory/x.md", "每天的記憶"), ("workspace/USER.md", "總經理的個人檔"),
                      ("workspace/MEMORY.md", "總經理的個人檔"), ("workspace/IDENTITY.md", "總經理的個人檔"), ("agents/dev/IDENTITY.md", "你自己建的部門"),
                      ("agents/cto/MEMORY.md", "部門的個人檔"), ("agents/_template/NOW.md", "部門的個人檔"), ("workspace/self-improving/corrections.md", "自我改進"),
                      ("team.json", "team.json"), ("team.json.bak", "team.json"), ("team.json.lock", "team.json"), ("workspace/AGENTS.local.md", "總經理的個人檔"), ("agents/_template/AGENTS.local.md", "範本部門"), ("agents/cto/AGENTS.local.md", "範本部門"), ("runtime/runs/r/ledger.json", "派工紀錄"), ("agents/cto/.mcp.json", "MCP"), (".env.local", "環境變數")]:
        r = commit(d, path)
        ok(f"擋下 {path}", r.returncode != 0 and why in r.stderr, r.stderr)
    for path in ["workspace/memory/2026-11-08.example.md", "agents/sales/USER.example.md", "workspace/self-improving.example/x.md", "agents/sales/x.example.md",
                 "runtime/runs/r.example.json", "workspace/memory/a.example.md", "workspace/USER.bak.md", "agents/cto/notes.md", "workspace/drafts/a.md"]:
        r = commit(d, path)
        ok(f"改名成 .example 也擋：{path}", r.returncode != 0, r.stderr)
    for path in ["workspace/.claude/settings.local.json", "agents/cto/.claude/settings.local.json", "agents/_template/.claude/settings.local.json", "workspace/.claude/notes.json", "agents/cto/.claude/x/y.json"]:
        r = commit(d, path, "{}\n")
        ok(f"G1：.claude 裡只放行公開版的檔，其他擋：{path}", r.returncode != 0, r.stderr)
    with open(os.path.join(d, "workspace", ".claude", "settings.local.json"), "w") as f: f.write("{}\n")
    r = sh(d, "git", "add", "workspace/.claude/settings.local.json", check=False)
    ok("G1：settings.local.json 被 .gitignore 忽略（git add 不加 -f 加不進去）", r.returncode != 0 and "ignored" in r.stderr and "settings.local.json" not in sh(d, "git", "diff", "--cached", "--name-only").stdout)
    for path in ["workspace/.claude/settings.json", "workspace/.claude/launch.json", "workspace/.claude/agents/meeting-speaker.md", "agents/_template/.claude/settings.json", "agents/cto/.claude/settings.json"]:
        r = commit(d, path, "{}\n")
        ok(f"G1：公開版的 .claude 檔照常可以 commit：{path}", r.returncode == 0, r.stderr)
    for path in ["workspace/USER.example.md", "agents/_template/MEMORY.example.md", "team.example.json", "agents/_template/AGENTS.md", "agents/cto/SOUL.md",
                 "skills/self-improving/memory.md", "dashboard/work.mjs"]:
        r = commit(d, path, "範本\n")
        ok(f"可以 commit {path}", r.returncode == 0, r.stderr)
    for text, why in [("身分證 A123456789\n", "身分證"), ("卡號 4539 1488 0343 6467\n", "信用卡"), ("chat_id: 123456789\n", "chat_id"),   # git-guard: allow
                      ("key = sk-ant-abcdefghijklmnopqrstuvwxyz012345\n", "API key"), ("ghp_abcdefghijklmnopqrstuvwxyz0123456789\n", "GitHub"),   # git-guard: allow
                      ("-----BEGIN RSA PRIVATE KEY-----\n", "私鑰")]:   # git-guard: allow
        r = commit(d, "notes/a.txt", text)
        ok(f"內容{why}被擋", r.returncode != 0 and why in r.stderr and text.strip()[-6:] not in r.stderr, r.stderr)
    for text in ["版本 1.2.3、日期 2026-11-08、port 4545\n", "訂單 1234567890123456（不是卡號，Luhn 不通過）\n", "A123456788 不是合法字號\n", "測試卡 4111 1111 1111 1111\n"]:   # git-guard: allow
        r = commit(d, "notes/b.txt", text)
        ok(f"不誤擋：{text.strip()}", r.returncode == 0, r.stderr)
    r = commit(d, "notes/c.txt", "A123456789  # git-guard: allow\n")   # git-guard: allow
    ok("標了 git-guard: allow 的那一行放行", r.returncode == 0, r.stderr)
    r = commit(d, "workspace/memory/y.md", "x  # git-guard: allow\n")
    ok("allow 不放行個人檔的路徑", r.returncode != 0)
    print(f"git-guard ok（{n} 項）")
finally:
    shutil.rmtree(d, ignore_errors=True)
