// node --test dashboard/results.test.mjs — 會議成果卡（plan-T1 rev1 §3）。fixture 照真實會議的形狀（內容換成假字）
import assert from "node:assert/strict";
import test from "node:test";
import { resultsOf, pick } from "./results.mjs";

const said = (who, text, role = "發言") => ({ who, role, text });
const T = (id, owner, depends_on = []) => ({ id, owner, title: `${id} 的事`, depends_on });
const view = o => ({ status: "已決議", host: "atlas", people: [], lines: [], decision: null, plan: null, ...o, people: (o.people || []).map(id => ({ id })) });
const brief = r => r && { mode: r.mode, cards: r.cards.map(c => `${c.id}${c.absent ? "（沒開會）" : ""}｜${c.tasks.length ? "任務 " + c.tasks.join("、") : c.decision ? "決定：" + c.decision : c.said ? "說：" + c.said : "沒有分到工作"}`), decide: r.decide };

test("v2 開工中：任務的負責人沒開會也有卡（照 20261114；B1 M2）", () => {
  const r = resultsOf(view({ status: "開工中", people: ["rev", "vince", "cto"], decision: { decision: "卡片存知識點，不整批改寫。", todos: ["a", "b", "c"] },
    lines: [said("rev", "我改主意了。第 2 輪我站在題目層這邊，熟練度記在題目上。"), said("vince", "這輪我先回答。我支持維持卡片層的熟練度"), said("cto", "我負責 schema")],
    plan: { tasks: [T("T1", "cto"), T("T2", "dev", ["T1"]), T("T3", "dev", ["T1"])], next: { stuck: [] } } }));
  assert.deepEqual(brief(r), { mode: "full", decide: null, cards: [
    "atlas｜決定：卡片存知識點，不整批改寫",
    "rev｜說：第 2 輪我站在題目層這邊，熟練度記在題目上",
    "vince｜說：我支持維持卡片層的熟練度",
    "cto｜任務 T1",
    "dev（沒開會）｜任務 T2、T3"] });
});

test("v2 已決議 0 待辦 →「沒有要你決定的事」；有待辦、還沒計畫 → 排計畫中（照 20261129-1645）", () => {
  const v = view({ people: ["a"], decision: { decision: "維持正本", todos: [] }, lines: [said("a", "我的票沒變。主站維持 WordPress 比較省事")] });
  assert.deepEqual(resultsOf(v).decide, { kind: "none" });
  assert.deepEqual(resultsOf({ ...v, decision: { decision: "做", todos: ["x", "y"] } }).decide, { kind: "planning", n: 2 });
});

test("v1 完成、只有 plan：簡版，主持人沒卡（照 20261109）", () => {
  const r = resultsOf(view({ status: "完成", people: ["dev", "design"], plan: { tasks: [T("T1", "dev"), T("T2", "dev"), T("R1", "design")], next: {} } }));
  assert.deepEqual(brief(r), { mode: "lite", decide: null, cards: ["dev｜任務 T1、T2", "design｜任務 R1"] });
});

test("已結束：有 plan → 唯讀＋「會議已結束」（照 20261111）；沒 decision 沒 plan → 不顯示（照 20261115-1731；B1 M3）", () => {
  const r = resultsOf(view({ status: "已結束", people: ["rev", "seek"], lines: [said("rev", "我負責：審查 dev card 的實作計畫和程式")], plan: { tasks: [T("T1", "seek")], next: {} } }));
  assert.deepEqual(brief(r), { mode: "ended", decide: { kind: "ended" }, cards: ["rev｜說：我負責：審查 dev card 的實作計畫和程式", "seek｜任務 T1"] });
  assert.equal(resultsOf(view({ status: "已結束", people: ["a"] })), null);
});

test("會還沒開完不顯示：召集中、進行中、等你意見", () => {
  for (const status of ["召集中", "進行中", "等你意見"]) assert.equal(resultsOf(view({ status, decision: { decision: "x", todos: [] } })), null, status);
  assert.equal(resultsOf(null), null);
});

test("待批准：等你批准 N 件、可以馬上開始 M 件", () => {
  const r = resultsOf(view({ status: "待批准", people: ["a", "b"], plan: { tasks: [T("T1", "a"), T("T2", "b", ["T1"]), T("T3", "b")], next: {} } }));
  assert.deepEqual(r.decide, { kind: "approve", n: 3, free: 2 });
});

test("開工中：stuck 的 k=b（blocked、transport_failed、caller_timeout）列進等你決定；rejected 不算", () => {
  const r = resultsOf(view({ status: "開工中", people: ["a"], plan: { tasks: [T("T1", "a"), T("T2", "a"), T("T3", "a")], next: { stuck: [
    { id: "T1", owner: "a", state: "transport_failed", k: "b" }, { id: "T2", owner: "a", state: "rejected", k: "f" }, { id: "T3", owner: "a", state: "blocked", k: "b" }] } } }));
  assert.deepEqual(r.decide, { kind: "stuck", items: [{ id: "T1", owner: "a", state: "transport_failed" }, { id: "T3", owner: "a", state: "blocked" }] });
});

test("邊界：主持人是你不出卡；沒發言也沒任務；不在 team 的 id 照樣出卡（畫面退回 id）", () => {
  const r = resultsOf(view({ host: "owner", people: ["gone", "quiet"], decision: { decision: "x", todos: [] } }));
  assert.deepEqual(brief(r).cards, ["gone｜沒有分到工作", "quiet｜沒有分到工作"]);
});

test("pick：拿掉 markdown、跳過問句／短句／開場套話、40 字截斷、全部不合格時退回第一句", () => {
  assert.equal(pick("**第一題：靜態網站好在哪**\n我覺得主站改成靜態網站比較好"), "我覺得主站改成靜態網站比較好");   // 第一題…開頭是套話
  assert.equal(pick("所以這輪的目標是什麼？老闆問了兩題。結論是維持 WordPress 比較省事"), "結論是維持 WordPress 比較省事");
  assert.equal(pick("好。"), "好");
  assert.equal([...pick("一".repeat(60))].length, 40);
  assert.equal(pick(""), "");
  assert.equal(pick("<img src=x onerror=alert(1)> 這句話夠長了吧對吧"), "<img src=x onerror=alert(1)> 這句話夠長了吧對吧");   // 原字；畫面用 esc
});
