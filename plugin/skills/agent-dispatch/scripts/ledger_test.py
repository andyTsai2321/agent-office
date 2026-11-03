#!/usr/bin/env python3
"""python3 plugin/skills/agent-dispatch/scripts/ledger_test.py：ledger.py 的 init／update，以及產出的格式 dashboard 讀得懂。"""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", "..", "..", ".."))
LEDGER = os.path.join(HERE, "ledger.py")


def run(*args, ok=True):
    r = subprocess.run([sys.executable, LEDGER, *args], capture_output=True, text=True)
    assert (r.returncode == 0) == ok, (args, r.returncode, r.stderr)
    return r


with tempfile.TemporaryDirectory() as tmp:
    rd = os.path.join(tmp, "runtime", "runs", "20261103-0900-demo")
    run("init", rd, "--objective", "做登入頁")
    assert os.path.isdir(os.path.join(rd, "artifacts"))
    d = json.load(open(os.path.join(rd, "dispatch-ledger.json"), encoding="utf-8"))
    assert d["run_id"] == "20261103-0900-demo" and d["created_by"] == "atlas" and d["final_state"] == "planned" and d["tasks"] == []
    run("init", rd, "--objective", "x", ok=False)                       # 不覆蓋既有帳本

    run("update", rd, "T1", "sent", "--title", "建登入頁", "--contract", "task-T1.md", "--worker", "dev-agent", "--session-key", "s1", "--artifact", "artifacts/report.md")
    run("update", rd, "T1", "revision_required", "--reason", "少測試")
    run("update", rd, "T1", "sent", "--contract", "task-T1-rev1.md")
    run("update", rd, "T1", "accepted", "--reason", "做得好")
    run("update", rd, "T2", "bogus", ok=False)                         # 不認識的狀態
    run("update", rd, "T2", ok=False)                                  # 少了 state
    run("update", rd, "--run", "accepted")
    d = json.load(open(os.path.join(rd, "dispatch-ledger.json"), encoding="utf-8"))
    t = d["tasks"][0]
    assert d["final_state"] == "accepted" and len(d["tasks"]) == 1
    assert t["state"] == "accepted" and t["state_reason"] == "做得好"
    assert t["contract"] == "task-T1.md" and t["contracts"] == ["task-T1.md", "task-T1-rev1.md"]
    assert t["worker"] == {"planned": "dev-agent", "executed": "dev-agent", "session_key": "s1"}
    assert t["expected_artifacts"] == [{"path": "artifacts/report.md"}]
    assert [h["to"] for h in t["state_history"]] == ["sent", "revision_required", "sent", "accepted"]
    assert [h["from"] for h in t["state_history"]] == [None, "sent", "revision_required", "sent"]
    assert all(h["ts"] for h in t["state_history"])
    assert not [f for f in os.listdir(rd) if f.startswith(".ledger-")]   # 暫存檔有收乾淨

    # dashboard 讀得懂：用 kpi.mjs 算這個 run（同一份分類規則）
    js = f"""
    import {{ loadTasks }} from {json.dumps(os.path.join(ROOT, "dashboard", "kpi.mjs"))};
    const ts = loadTasks({json.dumps(os.path.join(tmp, "runtime"))}, Date.now()).flatMap(r => r.tasks);
    const t = ts.find(x => x.task_id === "T1");
    console.log(JSON.stringify({{ category: t.category, owner: t.owner, reworked: t.reworked, artifacts: t.artifacts.map(a => a.name) }}));
    """
    out = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    got = json.loads(out.stdout.strip().splitlines()[-1])
    assert got == {"category": "done", "owner": "dev-agent", "reworked": True, "artifacts": ["report.md"]}, got
print("ledger ok")
