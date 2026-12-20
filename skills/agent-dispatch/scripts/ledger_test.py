#!/usr/bin/env python3
"""python3 skills/agent-dispatch/scripts/ledger_test.py：ledger.py 的 init／update，以及產出的格式（欄位、狀態）符合帳本規格。"""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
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

    run("update", rd, "T1", "sent", "--title", "建登入頁", "--contract", "task-T1.md", "--worker", "eng-agent", "--session-key", "s1", "--artifact", "artifacts/report.md", "--si-seen", "R0/C1")
    run("update", rd, "T1", "revision_required", "--reason", "少測試")
    run("update", rd, "T1", "sent", "--contract", "task-T1-rev1.md", "--si-seen", "R1/C2")
    run("update", rd, "T1", "accepted", "--reason", "做得好")
    run("update", rd, "T2", "bogus", ok=False)                         # 不認識的狀態
    run("update", rd, "T2", ok=False)                                  # 少了 state
    run("update", rd, "--run", "accepted")
    d = json.load(open(os.path.join(rd, "dispatch-ledger.json"), encoding="utf-8"))
    t = d["tasks"][0]
    assert d["final_state"] == "accepted" and len(d["tasks"]) == 1
    assert t["state"] == "accepted" and t["state_reason"] == "做得好"
    assert t["contract"] == "task-T1.md" and t["contracts"] == ["task-T1.md", "task-T1-rev1.md"]
    assert t["worker"] == {"planned": "eng-agent", "executed": "eng-agent", "session_key": "s1"}
    assert t["expected_artifacts"] == [{"path": "artifacts/report.md"}]
    assert t["si_seen"] == "R1/C2"                                      # 修訂後重派，記的是重派當下的值
    run("update", rd, "T3", "planned", "--tier", "🟡")
    assert next(x for x in json.load(open(os.path.join(rd, "dispatch-ledger.json"), encoding="utf-8"))["tasks"] if x["task_id"] == "T3")["tier"] == "🟡"
    run("update", rd, "T4", "planned", "--tier", "紅", ok=False)       # 只收 🟢／🟡／🔴
    assert [h["to"] for h in t["state_history"]] == ["sent", "revision_required", "sent", "accepted"]
    assert [h["from"] for h in t["state_history"]] == [None, "sent", "revision_required", "sent"]
    assert all(h["ts"] for h in t["state_history"])
    assert not [f for f in os.listdir(rd) if f.startswith(".ledger-")]   # 暫存檔有收乾淨

    # 狀態都在帳本規格的分類裡（references/state-machine.md）；分類規則跟這裡寫死的一份對照，改了狀態名稱這裡會失敗
    CATEGORY = {"done": {"accepted", "accepted_with_notes"},
                "failed": {"rejected", "blocked", "artifact_failed", "no_evidence", "transport_failed", "caller_timeout"},
                "cancelled": {"cancelled"}}
    category = lambda st: next((k for k, v in CATEGORY.items() if st in v), "active")
    assert category(t["state"]) == "done" and category(d["final_state"]) == "done"
    assert category("sent") == "active" and category("revision_required") == "active"
    sys.path.insert(0, HERE)
    import ledger
    assert set(ledger.STATES) >= set().union(*CATEGORY.values()) | {"planned", "sent", "revision_required"}
print("ledger ok")
