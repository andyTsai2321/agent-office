// node dashboard/mood.test.mjs — 工作狀態（mood.mjs）的規則：近 7 天、六種狀態、優先順序、查證用的事件
import assert from "node:assert/strict";
import { mood, parseCorrections, MOODS } from "./mood.mjs";

const now = Date.parse("2026-11-08T12:00:00+08:00");
const h = (to, ts, reason = "") => ({ to, ts, reason });
const task = (id, state, history, extra = {}) => ({ run_id: "r1", task_id: id, title: "任務" + id, state, history, ...extra });
const cases = [
  ["沒有任何資料 → 😐 普通，附一則說明", {}, "normal", 1],
  ["近 7 天交件一次就過 → 😊 順", { tasks: [task("T1", "accepted", [h("sent", "2026-11-06T10:00:00+08:00"), h("accepted", "2026-11-07T10:00:00+08:00")])] }, "smooth", 1],
  ["修改後才收下（一次就過 0%）→ 😐 普通", { tasks: [task("T1", "accepted", [h("revision_required", "2026-10-20T10:00:00+08:00"), h("accepted", "2026-11-07T10:00:00+08:00")])] }, "normal", 1],
  ["近 7 天被退件 → 🔧 調整中（不是在等老闆），事件寫出哪一件", { tasks: [task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00", "缺測試")])] }, "fixing", 1],
  ["超過 7 天的退件不算 → 😐", { tasks: [task("T2", "rejected", [h("rejected", "2026-10-30T09:00:00+08:00")])] }, "normal", 1],
  ["近 7 天新增 correction → 🔧 調整中（優先於 😊）", { tasks: [task("T1", "accepted", [h("accepted", "2026-11-07T10:00:00+08:00")])], corrections: [{ id: "C1", date: "2026-11-06", kind: "new", text: "沒查來源" }] }, "fixing", 1],
  ["blocked 跟退件都有 → ⏳ 等回覆，事件只列在等老闆的那件（B4 N4）", { tasks: [task("T3", "blocked", [h("blocked", "2026-11-08T08:00:00+08:00", "等金鑰")]), task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00")])] }, "stuck", 1],
  ["調整中優先於累", { ctxK: 500, tasks: [task("T2", "revision_required", [h("revision_required", "2026-11-08T08:00:00+08:00")])] }, "fixing", 1],
  ["context 400K → 🥱 累", { ctxK: 400 }, "tired", 1],
  ["手上 3 件沒交 → 🥱 累", { tasks: ["a", "b", "c"].map(id => task(id, "working", [h("sent", "2026-11-08T09:00:00+08:00")])) }, "tired", 1],
  ["等回覆優先於累", { ctxK: 500, tasks: [task("T3", "blocked", [h("blocked", "2026-11-08T08:00:00+08:00")])] }, "stuck", 1],
  ["這週高分 → ⭐（優先於 😊）", { stars: [{ date: "2026-11-07", score: 5 }], tasks: [task("T1", "accepted", [h("accepted", "2026-11-07T10:00:00+08:00")])] }, "star", 1],
  ["低分不算 ⭐", { stars: [{ date: "2026-11-07", score: 2 }] }, "normal", 1],
];
for (const [name, input, key, nReasons] of cases) {
  const m = mood({ now, ...input });
  assert.equal(m.key, key, name);
  assert.equal(m.reasons.length, nReasons, name + "：事件數");
  assert.ok(m.icon && m.label && m.reasons.every(r => r.date && r.text), name + "：事件要有日期和說明");
}
assert.match(mood({ now, tasks: [task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00", "缺測試")])] }).reasons[0].text, /調整中：任務T2（缺測試）/);
assert.equal(mood({ now, tasks: [task("T2", "rejected", [h("rejected", "2026-11-05T09:00:00+08:00")])] }).reasons[0].ref, "r1/T2");

const md = `# Corrections Log\n\n### C1 · 2026-11-01 · 回報找不到時\n- 原話：「明明有」\n- 狀態：rule\n- 再犯 2026-11-06：「又說沒有」\n\n### C2 · 2026-11-07 · 交件格式\n- 狀態：active\n`;
assert.deepEqual(parseCorrections(md), [
  { id: "C1", date: "2026-11-01", kind: "new", text: "回報找不到時" },
  { id: "C1", date: "2026-11-06", kind: "again", text: "「又說沒有」" },
  { id: "C2", date: "2026-11-07", kind: "new", text: "交件格式" },
]);
assert.deepEqual(parseCorrections(""), []);

// 只有日期的 correction／評分：一天裡每個鐘點都要算「今天」（以前用當天中午比 now，台灣早上 08–12 點會漏掉）
process.env.TZ = "Asia/Taipei";
for (let hr = 0; hr < 24; hr++) {
  const at = Date.parse(`2026-11-08T${String(hr).padStart(2, "0")}:30:00+08:00`);
  const c = date => mood({ now: at, corrections: [{ id: "C1", date, kind: "new", text: "x" }] }).key;
  assert.equal(c("2026-11-08"), "fixing", `${hr}:30 今天的 correction 要算`);
  assert.equal(c("2026-11-01"), "fixing", `${hr}:30 7 天前那天還算`);
  assert.equal(c("2026-10-31"), "normal", `${hr}:30 8 天前不算`);
  assert.equal(c("2026-11-09"), "normal", `${hr}:30 明天（未來）不算`);
  assert.equal(mood({ now: at, stars: [{ date: "2026-11-08", score: 5 }] }).key, "star", `${hr}:30 今天的高分要算`);
}
assert.deepEqual([MOODS.stuck, MOODS.fixing], [["⏳", "等回覆"], ["🔧", "調整中"]], "心情標籤用正向說法（老闆：不要「卡」）");
console.log(`mood ok（${cases.length + 6} 項）`);
