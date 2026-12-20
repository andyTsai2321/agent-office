#!/usr/bin/env python3
"""派工帳本（runtime/runs/<run_id>/dispatch-ledger.json）的兩個動作：

  python3 ledger.py init   <run_dir> --objective "…" [--created-by atlas]
  python3 ledger.py update <run_dir> <task_id> <state> [--reason "…"] [--title …] [--contract task-T1.md]
                           [--worker eng-agent] [--session-key …] [--revision-of T1] [--tier 🟡] [--artifact path ...]
  python3 ledger.py update <run_dir> --run <final_state> [--reason "…"]   # 整個 run 的結論

時間一律自動寫（本機時區的 ISO 8601），不讓呼叫的人手填。欄位名稱照 SKILL.md 的帳本格式，不要改。
"""
import argparse, json, os, sys, tempfile
from datetime import datetime

LEDGER = "dispatch-ledger.json"
STATES = {   # 合法狀態；後面的字是 dashboard 怎麼分類
    "planned": "進行中", "sent": "進行中", "working": "進行中", "submitted": "進行中", "revision_required": "進行中",
    "accepted": "完成", "accepted_with_notes": "完成",
    "rejected": "失敗", "blocked": "失敗", "artifact_failed": "失敗", "no_evidence": "失敗", "transport_failed": "失敗", "caller_timeout": "失敗",
    "cancelled": "取消",
}


def now():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def path_of(run_dir):
    return os.path.join(run_dir, LEDGER)


def load(run_dir):
    with open(path_of(run_dir), encoding="utf-8") as f:
        return json.load(f)


def save(run_dir, data):
    # 先寫暫存檔再改名：dashboard 隨時在讀，不能讀到寫一半的檔
    fd, tmp = tempfile.mkstemp(dir=run_dir, prefix=".ledger-", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path_of(run_dir))


def cmd_init(a):
    if os.path.exists(path_of(a.run_dir)):
        sys.exit(f"已經有帳本了：{path_of(a.run_dir)}")
    os.makedirs(os.path.join(a.run_dir, "artifacts"), exist_ok=True)
    save(a.run_dir, {
        "schema_version": "agent-office-ledger/1",
        "run_id": os.path.basename(os.path.normpath(a.run_dir)),
        "objective": a.objective,
        "created_by": a.created_by,
        "created_at": now(),
        "final_state": "planned",
        "tasks": [],
    })
    print(path_of(a.run_dir))


def cmd_update(a):
    data = load(a.run_dir)
    state = a.state if a.run is None else a.run
    if state not in STATES:
        sys.exit(f"不認識的狀態：{state}（可用：{'、'.join(STATES)}）")
    if a.run is not None:
        data["final_state"] = state
        if a.reason:
            data["final_reason"] = a.reason
        save(a.run_dir, data)
        return
    if not a.task_id:
        sys.exit("要給 task_id")
    task = next((t for t in data["tasks"] if t.get("task_id") == a.task_id), None)
    if task is None:
        task = {"task_id": a.task_id, "state": None, "state_history": []}
        data["tasks"].append(task)
    for key, val in (("title", a.title), ("revision_of", a.revision_of), ("si_seen", a.si_seen), ("tier", a.tier)):   # tier：三級制 🟢／🟡／🔴（週報算件數）   # si_seen：派工當下部門 self-improving 的最新 R／C 號（skills/self-improving/si-seen.sh）
        if val:
            task[key] = val
    if a.contract:   # 第一份是 contract；修訂後續派的另外記在 contracts，dashboard 會把每一份的派工都算給這件
        if not task.get("contract"):
            task["contract"] = a.contract
        task.setdefault("contracts", [task["contract"]])
        if a.contract not in task["contracts"]:
            task["contracts"].append(a.contract)
    if a.worker or a.session_key:
        w = task.setdefault("worker", {})
        if a.worker:
            w.setdefault("planned", a.worker)
            w["executed"] = a.worker
        if a.session_key:
            w["session_key"] = a.session_key
    for p in a.artifact or []:
        arts = task.setdefault("expected_artifacts", [])
        if not any(x.get("path") == p for x in arts):
            arts.append({"path": p})
    task["state_history"].append({"from": task.get("state"), "to": state, "ts": now(), "reason": a.reason or ""})
    task["state"] = state
    if a.reason:
        task["state_reason"] = a.reason
    save(a.run_dir, data)


def main(argv=None):
    p = argparse.ArgumentParser(description="派工帳本：init 建立、update 改狀態")
    sub = p.add_subparsers(dest="cmd", required=True)
    i = sub.add_parser("init")
    i.add_argument("run_dir")
    i.add_argument("--objective", required=True)
    i.add_argument("--created-by", default="atlas")
    i.set_defaults(fn=cmd_init)
    u = sub.add_parser("update")
    u.add_argument("run_dir")
    u.add_argument("task_id", nargs="?")
    u.add_argument("state", nargs="?")
    u.add_argument("--run", metavar="FINAL_STATE")
    for flag in ("--reason", "--title", "--contract", "--worker", "--session-key", "--revision-of", "--si-seen"):
        u.add_argument(flag)
    u.add_argument("--tier", choices=["🟢", "🟡", "🔴"])
    u.add_argument("--artifact", action="append")
    u.set_defaults(fn=cmd_update)
    a = p.parse_args(argv)
    if a.cmd == "update" and a.run is None and (not a.task_id or not a.state):
        p.error("update 要給 <task_id> <state>，或用 --run <final_state>")
    a.fn(a)


if __name__ == "__main__":
    main()
