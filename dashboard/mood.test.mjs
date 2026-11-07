// node dashboard/mood.test.mjs — 工作狀態（mood.mjs）的規則：近 7 天、五種狀態、優先順序、查證用的事件
import assert from "node:assert/strict";
import { mood, parseCorrections } from "./mood.mjs";

const now = Date.parse("2026-11-08T12:00:00+08:00");
const h = (to, ts, reason = "") => ({ to, ts, reason });
const task = (id, state, history, extra = {}) => ({ run_id: "r1", task_id: id, title: "任務" + id, state, history, ...extra });
const cases = [
  ["沒有任何資料 → 😐 普通，附一則說明", {}, "normal", 1],
  ["近 7 天交件一次就過 → 😊 順", { tasks: [task("T1", "accepted", [h("sent", "2026-11-06T10:00:00+08:00"), h("accepted", "2026-11-07T10:00:00+08:00")])] }, "smooth", 1],
  ["修改後才收下（一次就過 0%）→ 😐 普通", { tasks: [task("T1", "accepted", [h("revision_required", "2026-10-20T10:00:00+08:00"), h("accepted", "2026-11-07T10:00:00+08:00")])] }, "normal", 1],
  ["近 7 天被退件 → 😣 卡，事件寫出哪一件", { tasks: [task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00", "缺測試")])] }, "stuck", 1],
  ["超過 7 天的退件不算 → 😐", { tasks: [task("T2", "rejected", [h("rejected", "2026-10-30T09:00:00+08:00")])] }, "normal", 1],
  ["近 7 天新增 correction → 😣 卡（優先於 😊）", { tasks: [task("T1", "accepted", [h("accepted", "2026-11-07T10:00:00+08:00")])], corrections: [{ id: "C1", date: "2026-11-06", kind: "new", text: "沒查來源" }] }, "stuck", 1],
  ["context 400K → 🥱 累", { ctxK: 400 }, "tired", 1],
  ["手上 3 件沒交 → 🥱 累", { tasks: ["a", "b", "c"].map(id => task(id, "working", [h("sent", "2026-11-08T09:00:00+08:00")])) }, "tired", 1],
  ["卡優先於累", { ctxK: 500, tasks: [task("T3", "blocked", [h("blocked", "2026-11-08T08:00:00+08:00")])] }, "stuck", 1],
  ["這週高分 → ⭐（優先於 😊）", { stars: [{ date: "2026-11-07", score: 5 }], tasks: [task("T1", "accepted", [h("accepted", "2026-11-07T10:00:00+08:00")])] }, "star", 1],
  ["低分不算 ⭐", { stars: [{ date: "2026-11-07", score: 2 }] }, "normal", 1],
];
for (const [name, input, key, nReasons] of cases) {
  const m = mood({ now, ...input });
  assert.equal(m.key, key, name);
  assert.equal(m.reasons.length, nReasons, name + "：事件數");
  assert.ok(m.icon && m.label && m.reasons.every(r => r.date && r.text), name + "：事件要有日期和說明");
}
assert.match(mood({ now, tasks: [task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00", "缺測試")])] }).reasons[0].text, /退件：任務T2（缺測試）/);
assert.equal(mood({ now, tasks: [task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00")])] }).reasons[0].ref, "r1/T2");

const md = `# Corrections Log\n\n### C1 · 2026-11-01 · 回報找不到時\n- 原話：「明明有」\n- 狀態：rule\n- 再犯 2026-11-06：「又說沒有」\n\n### C2 · 2026-11-07 · 交件格式\n- 狀態：active\n`;
assert.deepEqual(parseCorrections(md), [
  { id: "C1", date: "2026-11-01", kind: "new", text: "回報找不到時" },
  { id: "C1", date: "2026-11-06", kind: "again", text: "「又說沒有」" },
  { id: "C2", date: "2026-11-07", kind: "new", text: "交件格式" },
]);
assert.deepEqual(parseCorrections(""), []);
console.log(`mood ok（${cases.length + 4} 項）`);
