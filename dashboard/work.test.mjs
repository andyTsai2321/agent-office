// node dashboard/work.test.mjs — 泡泡、書架、合作次數、心情要跟帳本對得上。帳本用真的 ledger.py 寫（格式跟 Atlas 用的一樣）
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { officeData, bubbleFor, directTurns } from "./work.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "office-work-")), runs = path.join(tmp, "runtime", "runs"), agents = path.join(tmp, "agents");
const ledger = (...a) => execFileSync("python3", [path.join(ROOT, "skills/agent-dispatch/scripts/ledger.py"), ...a], { stdio: "pipe" });
const run = id => { const d = path.join(runs, id); fs.mkdirSync(runs, { recursive: true }); ledger("init", d, "--objective", "測試"); return d; };
const art = (d, name, ms) => { const f = path.join(d, "artifacts", name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x"); fs.utimesSync(f, ms / 1000, ms / 1000); };
try {
  const A = run("run-a"), B = run("run-b");
  ledger("update", A, "T1", "sent", "--worker", "dev", "--title", "做首頁", "--artifact", "artifacts/home.md");
  ledger("update", A, "T1", "accepted", "--reason", "可以");
  ledger("update", A, "T2", "sent", "--worker", "pm", "--title", "寫規格");
  ledger("update", A, "T2", "submitted");
  ledger("update", B, "T3", "sent", "--worker", "dev", "--title", "修 bug");
  ledger("update", B, "T3", "working");
  ledger("update", B, "T4", "sent", "--worker", "ops", "--title", "上線");
  ledger("update", B, "T4", "blocked", "--reason", "等金鑰");
  const now = Date.now();
  art(A, "home.md", now - 3000); art(A, "notes/extra.txt", now - 1000); art(B, "old.md", now - 5000);
  fs.mkdirSync(path.join(agents, "pm", "self-improving"), { recursive: true });
  const today = new Date(now).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(agents, "pm", "self-improving", "corrections.md"), `### C1 · ${today} · 規格漏欄位\n- 狀態：active\n`);

  const d = officeData({ runtime: path.join(tmp, "runtime"), agentsDir: agents, ids: ["dev", "pm", "ops", "idle"], sessions: { dev: { at: now - 60e3, ctxK: 120, direct: 2 }, pm: { at: now - 3 * 3600e3, ctxK: 400 } }, now });
  const P = d.people;
  // 泡泡
  assert.deepEqual(P.dev.bubble, { kind: "work", text: "T3 修 bug", ref: "run-b/T3" });
  assert.deepEqual(P.pm.bubble, { kind: "wait", text: "等 Atlas 驗收 T2", ref: "run-a/T2" });
  assert.deepEqual(P.ops.bubble, { kind: "blocked", text: "卡住 T4：等金鑰", ref: "run-b/T4" });
  assert.equal(P.idle.bubble, null);
  // 在班：有 session 且 30 分鐘內有動靜或手上有沒交的；沒有 session 是灰的
  assert.deepEqual([P.dev.session, P.dev.onDuty, P.pm.session, P.pm.onDuty, P.ops.session, P.idle.session], [true, true, true, false, false, false]);
  // 書架：最新的在前；對到帳本的有人名和驗收狀態，沒對到的人名是 null
  assert.deepEqual(d.shelf.map(s => [s.name, s.run_id, s.task_id, s.who, s.accepted]), [
    ["extra.txt", "run-a", null, null, false], ["home.md", "run-a", "T1", "dev", true], ["old.md", "run-b", null, null, false]]);
  // 心情
  assert.equal(P.ops.mood.key, "stuck"); assert.match(P.ops.mood.reasons[0].text, /卡住（blocked）：上線（等金鑰）/);
  assert.equal(P.pm.mood.key, "stuck"); assert.match(P.pm.mood.reasons[0].text, /被糾正：規格漏欄位/);   // 有 correction 優先於 context 400K
  assert.equal(P.dev.mood.key, "smooth");
  // 合作：dev 這個月 2 件派工＋2 次直接對話；同一個 run 的同事
  assert.deepEqual(P.dev.collab, { month: 4, tasks: 2, direct: 2, peers: [{ id: "ops", n: 1 }, { id: "pm", n: 1 }] });
  // 已結案的 run 不出泡泡
  ledger("update", B, "--run", "cancelled");
  const d2 = officeData({ runtime: path.join(tmp, "runtime"), agentsDir: agents, ids: ["dev", "ops"], now });
  assert.equal(d2.people.dev.bubble, null); assert.equal(d2.people.ops.bubble, null);
  // 14 天前的 blocked 不掛在頭上
  assert.equal(bubbleFor([{ run_open: true, last: now - 15 * 864e5, state: "blocked", task_id: "X" }], now), null);
  // 直接對話：Atlas 派工、tool_result、系統訊息都不算
  const u = (text, ts = new Date(now).toISOString()) => ({ type: "user", timestamp: ts, message: { content: text } });
  assert.equal(directTurns([u("嗨"), u("ATLAS 派工（run x）"), u("<system>"), { type: "user", timestamp: new Date(now).toISOString(), message: { content: [{ type: "tool_result" }] } }, u("舊的", "2020-01-01T00:00:00Z")], now), 1);
  console.log("work ok");
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
