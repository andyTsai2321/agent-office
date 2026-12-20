// node --test dashboard/bubble.test.mjs — 頭上泡泡的規則（plan-T1 rev1 §2.2）、header 跟 3D 共用的「等你」清單（B2 P1）
import assert from "node:assert/strict";
import test from "node:test";
import { askTasks, askBy, bubbleOf, labelOf, cut, ASK_WORD } from "./bubble.mjs";

const ask = (task_id, state, worker = "dev", extra = {}) => ({ run_id: "r1", task_id, title: `${task_id} 標題`, worker, state, reason: "", at: "2026-12-07T01:00:00Z", ...extra });

test("規則表：每一列", () => {
  const L = i => { const b = bubbleOf(i); return [b.level, b.light, b.line]; };
  assert.deepEqual(L({ wait: "perm" }), [0, "perm", "等你批准權限"]);
  assert.deepEqual(L({ wait: "owner" }), [0, "ask", "等你回覆"]);
  assert.deepEqual(L({ asks: [ask("T2", "blocked")] }), [0, "ask", "等你拍板 T2"]);
  assert.deepEqual(L({ asks: [ask("T3", "transport_failed")] }), [0, "ask", "等你重開 session T3"]);
  assert.deepEqual(L({ asks: [ask("T4", "caller_timeout")] }), [0, "ask", "等你看進度 T4"]);
  assert.deepEqual(L({ meet: { status: "等你意見" } }), [0, "ask", "等你意見"]);
  assert.deepEqual(L({ planAsk: true }), [0, "ask", "等你批准計畫"]);
  assert.deepEqual(L({ meet: { status: "進行中", host: true } }), [1, "work", "主持"]);
  assert.deepEqual(L({ meet: { status: "進行中", speaking: true } }), [1, "work", "發言中"]);
  assert.deepEqual(L({ meet: { status: "進行中" } }), [1, "idle", "開會中"]);
  assert.deepEqual(L({ meet: { status: "召集中" } }), [1, "wait", "等開會"]);
  assert.deepEqual(L({ card: { kind: "work", task_id: "T1", title: "做首頁" } }), [1, "work", "T1 做首頁"]);
  assert.deepEqual(L({ card: { kind: "work", task_id: "T1", title: "做首頁", rev: true } }), [1, "rev", "修改中 T1 做首頁"]);
  assert.deepEqual(L({ busy: true, task: "處理派工" }), [1, "work", "處理派工"]);
  assert.deepEqual(L({ card: { kind: "wait", text: "等 Atlas 驗收 M3-T1" } }), [2, "wait", "等 Atlas 驗收 M3-T1"]);
  assert.deepEqual(L({}), [2, "idle", "待命"]);
  assert.deepEqual(L({ nosess: true }), [2, "none", "待新人訓練"]);
  assert.deepEqual(L({ nosess: true, legacy: true }), [2, "none", "還沒上班"]);
});

test("優先序衝突：等你排在開會前面（B1 M1）", () => {
  assert.equal(bubbleOf({ asks: [ask("T2", "blocked")], meet: { status: "進行中", speaking: true } }).line, "等你拍板 T2");
  assert.equal(bubbleOf({ wait: "perm", asks: [ask("T2", "blocked")] }).line, "等你批准權限");
  assert.equal(bubbleOf({ meet: { status: "等你意見", host: true } }).line, "等你意見");
  assert.equal(bubbleOf({ asks: [ask("T2", "blocked")], card: { kind: "work", task_id: "T9" } }).card.kind, "blocked");
  // 帳本的 bubble 是 blocked、ask 清單還沒輪詢到：一樣算等你
  assert.equal(bubbleOf({ card: { kind: "blocked", task_id: "T5" } }).level, 0);
  // 等驗收又有 session 在回：工作中（大泡泡），任務卡照舊是那張
  const b = bubbleOf({ busy: true, card: { kind: "wait", text: "等 Atlas 驗收 T1" } });
  assert.deepEqual([b.level, b.card.kind], [1, "wait"]);
});

test("任務卡：blocked 照舊、新的 ask 帶字；好幾件只畫第一件並記還有幾件", () => {
  const b = bubbleOf({ asks: [ask("T2", "blocked", "dev", { reason: "等設計稿" })] });
  assert.deepEqual([b.card.kind, b.card.text, b.card.ref], ["blocked", "等老闆拍板 T2：等設計稿", "r1/T2"]);
  const t = bubbleOf({ asks: [ask("T3", "transport_failed"), ask("T4", "caller_timeout")] });
  assert.deepEqual([t.card.kind, t.card.word, t.card.more, t.line], ["ask", ASK_WORD.transport_failed, 1, "等你重開 session T3（還有 1 件）"]);
});

test("askTasks：跟 r2-ui 原本的清單一樣（扁平、去重、會議的在前；B2 P1）", () => {
  const meetings = [
    { status: "開工中", run_id: "m1", progress: { stuck: [{ id: "T1", owner: "dev", title: "a", state: "blocked", k: "b" }, { id: "T2", owner: "dev", title: "b", state: "rejected", k: "f" }, { id: "T3", owner: "dev", title: "c", state: "caller_timeout", k: "b" }] } },
    { status: "待批准", run_id: "m2", progress: { stuck: [{ id: "T9", owner: "dev", state: "blocked", k: "b" }] } },
  ];
  const info = { ask: [ask("T1", "blocked", "dev", { run_id: "m1" }), ask("T5", "transport_failed", null, { run_id: "r9" }), ask("T6", "blocked", "gone", { run_id: "r9" })] };
  const L = askTasks(meetings, info);
  assert.deepEqual(L.map(x => `${x.run_id}/${x.task_id}`), ["m1/T1", "m1/T3", "r9/T5", "r9/T6"]);   // 同一個人兩件就是兩筆；rejected、待批准的會議不算
  // 3D 分組：worker 是空的略過；不在名單上的人留在 map 裡，由畫面找不到人時略過（B2 P4）
  const by = askBy(L);
  assert.deepEqual([...by.keys()], ["dev", "gone"]);
  assert.equal(by.get("dev").length, 2);
  assert.deepEqual(askTasks(undefined, undefined), []);
});

test("狀態字截 12 字（emoji、英文）、aria-label、不轉 HTML（N7）", () => {
  assert.equal(cut("一二三四五六七八九十甲乙丙"), "一二三四五六七八九十甲…");
  assert.equal(cut("🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉"), "🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉");
  assert.equal([...cut("🎉".repeat(13))].length, 12);
  assert.equal(cut("Fix login page error"), "Fix login p…");
  const x = '<img src=x onerror=alert(1)>';
  const b = bubbleOf({ card: { kind: "work", task_id: "T1", title: x } });
  assert.equal(b.line, "T1 " + cut(x));   // 原字（畫面用 textContent），沒有被轉掉也沒有被執行
  assert.equal(labelOf("Ben", "工程師", bubbleOf({ card: { kind: "wait", text: "等 Atlas 驗收 M3" } })), "Ben・工程師，等 Atlas 驗收 M3");
  assert.equal(labelOf("Rex", "", bubbleOf({})), "Rex，待命");
});
