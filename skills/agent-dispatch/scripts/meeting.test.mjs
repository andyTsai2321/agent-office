// node skills/agent-dispatch/scripts/meeting.test.mjs — 會議 CLI（meeting.mjs）：開會、發言（實際 token）、計畫驗證、批准、照依賴派
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "meeting-test-")), TEAM = path.join(tmp, "team.json"), SESSION = path.join(tmp, "atlas.jsonl");
fs.writeFileSync(TEAM, JSON.stringify({ departments: [{ name: "開發部", people: [{ id: "dev" }, { id: "qa" }] }, { name: "產品部", people: [{ id: "pm" }] }, { name: "技術長室", people: [{ id: "cto", office: true }] }] }));
fs.writeFileSync(SESSION, "");
process.env.OFFICE_TEAM_FILE = TEAM; process.env.OFFICE_SESSION_FILE = SESSION;
const { main, validatePlan, findCycle, nextTasks, checkSpeech, readTranscript, ledgerStates, meetingView, planWaits } = await import("./meeting.mjs");
const run = name => path.join(tmp, "runs", name);
const sh = (...a) => { try { return { out: main(a), code: 0 }; } catch (e) { return { out: e.message, code: e.code }; } };
const ledger = (...a) => execFileSync("python3", [path.join(HERE, "ledger.py"), ...a], { stdio: "pipe" });
// 假的 Atlas session：一次 Agent 呼叫＋它的結果（toolUseResult.usage 就是 Claude Code 寫的實際用量）
let n = 0;
const fakeAgent = (desc, usage) => {
  const id = "toolu_" + ++n;
  fs.appendFileSync(SESSION, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Agent", input: { description: desc, prompt: "…" } }] } }) + "\n"
    + JSON.stringify({ type: "user", toolUseResult: { totalTokens: 1, usage }, message: { content: [{ type: "tool_result", tool_use_id: id, content: "…" }] } }) + "\n");
};
const fakeCall = (cmd, usage) => fs.appendFileSync(SESSION, JSON.stringify({ type: "assistant", message: { usage, content: [{ type: "tool_use", id: "x" + ++n, name: "Bash", input: { command: cmd } }] } }) + "\n");
const U = (i, w, r, o) => ({ input_tokens: i, cache_creation_input_tokens: w, cache_read_input_tokens: r, output_tokens: o });
const speech = (who, need = "無") => `我負責：${who} 的那一塊\n我不做：別人的部分\n我需要先拿到：${need}\n我交出去的東西：out-${who}.md，打開看得到內容\n風險：來不及 → 延後 → 先交草稿\n大小：小\n依據：README.md`;
const write = (f, s) => { fs.writeFileSync(f, s); return f; };
let k = 0; const ok = (name, fn) => { fn(); k++; };
const FIELDS_LEN = t => checkSpeech(t).fields ? Object.values(checkSpeech(t).fields).reduce((n, v) => n + (v?.length || 0), 0) : 0;   // 7 欄內容的總字數（跟 checkSpeech 同一個算法）

try {
  // ---------- 開會、發言 ----------
  const R = run("20261108-0900-demo");
  ok("參與者要 2～4 位、要在 team.json；主持人要合法", () => {
    assert.match(sh("open", R, "--goal", "g", "--people", "dev", "--opening", "x").out, /2～4/);
    assert.match(sh("open", R, "--goal", "g", "--people", "dev,ghost", "--opening", "x").out, /不在 team.json/);
    assert.match(sh("open", R, "--goal", "g", "--people", "dev,pm", "--host", "nobody").out, /主持人/);
    assert.match(sh("open", R, "--goal", "g", "--people", "dev,pm").out, /--opening/);
  });
  fakeCall(`node skills/agent-dispatch/scripts/meeting.mjs open ${R}`, U(3, 1000, 20000, 400));
  ok("Atlas 主持開會：議程、speak 檔、帳本 M1-*（sent）、開場那一行有 tokens（這次呼叫的實際用量）", () => {
    const r = sh("open", R, "--goal", "週五前出英文版", "--people", "dev,pm,cto", "--why", "dev=寫程式", "--why", "pm=寫規格", "--why", "cto=看架構", "--read", "README.md", "--opening", "今天決定英文版怎麼分工");
    assert.equal(r.code, 0, r.out);
    for (const f of ["meta.json", "agenda.md", "speak-dev.md", "speak-pm.md", "speak-cto.md", "transcript.jsonl"]) assert.ok(fs.existsSync(path.join(R, "meeting", f)), f);
    assert.deepEqual(ledgerStates(R), { "M1-dev": "sent", "M1-pm": "sent", "M1-cto": "sent" });
    assert.deepEqual(readTranscript(R)[0].tokens, { total: 21403, in: 3, cache_write: 1000, cache_read: 20000, out: 400 });
    assert.equal(readTranscript(R)[0].tokens_source, "this_call");
  });
  ok("一個 run 只能開一場會", () => assert.match(sh("open", R, "--goal", "g", "--people", "dev,pm", "--opening", "x").out, /已經開過會/));
  ok("prompt：帶議程、自己的檔案、7 欄格式；不是參與者不能發言、開場只給主持人", () => {
    const p = sh("prompt", R, "dev").out;
    assert.match(p, /唯讀的分身/); assert.match(p, /我需要先拿到/); assert.match(p, /週五前出英文版/);
    assert.match(sh("prompt", R, "qa").out, /不是這場會的參與者/);
    assert.match(sh("prompt", R, "dev", "--role", "開場").out, /主持人/);
  });
  ok("said：找不到這次 Agent 呼叫的用量就擋下（不編數字）", () => assert.match(sh("said", R, "dev", "--file", write(path.join(tmp, "s"), speech("dev"))).out, /找不到/));
  fakeAgent(`會議發言 ${path.basename(R)} dev`, U(10, 5000, 60000, 300));
  fakeAgent(`會議發言 ${path.basename(R)} pm`, U(8, 4000, 50000, 250));
  fakeAgent(`會議發言 ${path.basename(R)} cto`, U(9, 4500, 55000, 280));
  ok("said：發言合格、存 said-<id>.md、tokens 是 session 裡的實際值、帳本 M1 變 submitted", () => {
    const sp = { dev: speech("dev", "pm 的 spec.md"), pm: speech("pm"), cto: speech("cto", "dev 的 api.md") };
    for (const [id, s] of Object.entries(sp)) assert.equal(sh("said", R, id, "--file", write(path.join(tmp, id), s)).code, 0);
    const lines = readTranscript(R).filter(l => l.role === "發言");
    assert.deepEqual(lines.map(l => [l.who, l.tokens.total, l.tokens_source, l.check]), [["dev", 65310, "session", "ok"], ["pm", 54258, "session", "ok"], ["cto", 59789, "session", "ok"]]);
    assert.deepEqual(ledgerStates(R), { "M1-dev": "submitted", "M1-pm": "submitted", "M1-cto": "submitted" });
    assert.ok(fs.readFileSync(path.join(R, "meeting", "said-dev.md"), "utf8").includes("pm 的 spec.md"));
  });
  ok("--tokens：session 裡找不到時，用 Agent 結果的 subagent_tokens（標 trailer）", () => {
    fakeAgent("別的", U(1, 1, 1, 1));
    assert.equal(sh("said", R, "pm", "--role", "追問", "--file", write(path.join(tmp, "f"), "週三前交 spec"), "--tokens", "12345").code, 0);
    const l = readTranscript(R).at(-1); assert.deepEqual([l.role, l.tokens.total, l.tokens_source, l.check], ["追問", 12345, "trailer", "ok"]);
  });
  ok("追問一場只能一次", () => assert.match(sh("said", R, "dev", "--role", "追問", "--file", path.join(tmp, "f"), "--tokens", "1").out, /只能追問一次/));
  ok("格式檢查：缺欄、超過 350 字（340 合格、360 不合格）、依據不是真的檔、需要寫部門 id、空話警告", () => {
    assert.match(checkSpeech("我負責：x").errs.join(), /缺「我不做」/);
    const base = FIELDS_LEN(speech("a")), pad = n => speech("a").replace("那一塊", "那一塊" + "x".repeat(n - base));   // 7 欄內容總字數剛好是 n
    assert.ok(checkSpeech(pad(340)).ok, "340 字要合格");
    assert.match(checkSpeech(pad(360)).errs.join(), /超過 350 字（360）/);
    assert.ok(checkSpeech(pad(350)).ok, "剛好 350 字要合格");
    assert.match(checkSpeech(speech("a").replace("README.md", "nope/no.md")).errs.join(), /依據/);
    assert.match(checkSpeech(speech("a", "設計的東西"), { people: ["dev"] }).errs.join(), /部門 id/);
    assert.ok(checkSpeech(speech("a", "dev 的 x"), { people: ["dev"] }).ok);
    assert.match(checkSpeech(speech("a").replace("那一塊", "那一塊，持續關注")).warns.join(), /持續關注/);
  });

  // ---------- 計畫 ----------
  const plan = { goal: "g", tasks: [
    { id: "T1", owner: "pm", title: "spec", depends_on: [], tier: "🟡", acceptance: ["有 spec.md"] },
    { id: "T2", owner: "dev", title: "實作", depends_on: ["T1"], tier: "🟡", acceptance: ["測試過"] },
    { id: "T3", owner: "cto", title: "架構審", depends_on: ["T2"], tier: "🟡", acceptance: ["ADR"] },
    { id: "T4", owner: "qa", title: "測試計畫", depends_on: [], tier: "🟡", acceptance: ["清單"] }] };
  ok("依賴循環擋下（含自己依賴自己）；缺驗收、負責人不在名單、依賴不存在也擋", () => {
    const cyc = structuredClone(plan); cyc.tasks[0].depends_on = ["T3"];
    assert.deepEqual(findCycle(cyc.tasks), ["T1", "T3", "T2", "T1"]);
    assert.match(sh("plan", R, "--json", write(path.join(tmp, "c.json"), JSON.stringify(cyc)), "--md", write(path.join(tmp, "p.md"), "x")).out, /繞成一圈/);
    const self = structuredClone(plan); self.tasks[3].depends_on = ["T4"]; assert.ok(findCycle(self.tasks));
    const bad = structuredClone(plan); bad.tasks[0].acceptance = []; bad.tasks[1].owner = "ghost"; bad.tasks[2].depends_on = ["T9"];
    assert.deepEqual(validatePlan(bad, ["pm", "dev", "cto", "qa"]).length, 3);
  });
  fakeCall(`node skills/agent-dispatch/scripts/meeting.mjs plan ${R}`, U(5, 2000, 90000, 1500));
  ok("plan：寫 plan.json（approved=false）、plan.md，transcript 加「整理」", () => {
    const r = sh("plan", R, "--json", write(path.join(tmp, "p.json"), JSON.stringify({ ...plan, approved: true })), "--md", path.join(tmp, "p.md"));
    assert.equal(r.code, 0, r.out);
    assert.equal(JSON.parse(fs.readFileSync(path.join(R, "meeting", "plan.json"))).approved, false);   // 自己寫 approved: true 也沒用
    const l = readTranscript(R).at(-1); assert.deepEqual([l.who, l.role, l.tokens.total], ["atlas", "整理", 93505]);
  });
  ok("沒有批准：next 什麼都不派（exit 3）、contract 擋下", () => {
    const r = sh("next", R); assert.equal(r.code, 3); assert.match(r.out, /一件都不能派/);
    assert.deepEqual(nextTasks(JSON.parse(fs.readFileSync(path.join(R, "meeting", "plan.json"))), {}).ready, []);
    assert.match(sh("contract", R, "T1").out, /還沒批准/);
  });
  ok("approve：要老闆原話；記下時間；transcript 加「老闆」（0 tokens）", () => {
    assert.match(sh("approve", R).out, /--words/);
    assert.match(sh("approve", R, "--words", "批准並開工").out, /現在可以派：T1（pm）、T4（qa）/);
    const p = JSON.parse(fs.readFileSync(path.join(R, "meeting", "plan.json")));
    assert.deepEqual([p.approved, p.approved_words, !!p.approved_at], [true, "批准並開工", true]);
    assert.deepEqual(readTranscript(R).at(-1).tokens, { total: 0 });
  });
  ok("依賴：T1 還沒 accepted → T2 等；T1 accepted → T2 可以派；T2 rejected／blocked → T3 繼續等、標上游卡住", () => {
    assert.equal(sh("contract", R, "T2").code !== 0, true);
    assert.equal(sh("contract", R, "T1").code, 0);
    assert.ok(fs.readFileSync(path.join(R, "task-T1.md"), "utf8").includes("meeting/said-pm.md"));
    ledger("update", R, "T1", "sent", "--worker", "pm"); ledger("update", R, "T4", "sent", "--worker", "qa");
    let n = JSON.parse(sh("next", R, "--json").out);
    assert.deepEqual(n.ready, []); assert.deepEqual(n.waiting.map(w => [w.id, w.on.map(d => d.id), w.why]), [["T2", ["T1"], "等上游"], ["T3", ["T2"], "等上游"]]);
    ledger("update", R, "T1", "accepted");
    n = JSON.parse(sh("next", R, "--json").out); assert.deepEqual(n.ready.map(t => t.id), ["T2"]);
    for (const bad of ["rejected", "blocked"]) {
      const st = { ...ledgerStates(R), T2: bad };
      const m = nextTasks(JSON.parse(fs.readFileSync(path.join(R, "meeting", "plan.json"))), st);
      assert.deepEqual(m.ready, []); assert.deepEqual(m.waiting.map(w => [w.id, w.why]), [["T3", "上游卡住"]]); assert.deepEqual(m.stuck.map(s => s.id), ["T2"]);
    }
    assert.match(sh("next", R).out, /T3（cto） 在等 T2（dev，還沒派）/);
  });
  ok("transcript 每一行都有 who、role、tokens（含 total）", () => {
    const L = readTranscript(R);
    assert.ok(L.length >= 7);
    for (const l of L) assert.ok(l.who && l.role && l.tokens && "total" in l.tokens, JSON.stringify(l));
  });
  ok("畫面資料：meetingView、planWaits", () => {
    const v = meetingView(path.join(tmp, "runs"));
    assert.deepEqual([v.status, v.host, v.people.map(p => [p.id, p.speaking])], ["已批准", "atlas", [["dev", false], ["pm", false], ["cto", false]]]);
    assert.equal(v.lines.length, readTranscript(R).length);
    assert.deepEqual(planWaits(path.join(tmp, "runs")), { cto: [{ task: "T3", on: [{ id: "T2", owner: "dev", state: "還沒派" }] }] });
  });

  ok("背景（async）Agent：用量從完成通知讀（tokens_source: notification）", () => {
    const E = run("20261108-0950-async");
    assert.equal(sh("open", E, "--goal", "g", "--people", "dev,pm", "--host", "owner", "--opening", "hi").code, 0);
    const id = "toolu_async1";
    fs.appendFileSync(SESSION, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Agent", input: { description: `會議發言 ${path.basename(E)} dev` } }] } }) + "\n"
      + JSON.stringify({ type: "user", toolUseResult: { isAsync: true, status: "async_launched" }, message: { content: [{ type: "tool_result", tool_use_id: id, content: "launched" }] } }) + "\n"
      + JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: `<task-notification>\n<tool-use-id>toolu_other</tool-use-id>\n<usage><subagent_tokens>11111</subagent_tokens></usage>\n</task-notification>\n<task-notification>\n<tool-use-id>${id}</tool-use-id>\n<usage><subagent_tokens>66078</subagent_tokens><tool_uses>3</tool_uses></usage>\n</task-notification>` } }) + "\n");
    assert.equal(sh("said", E, "dev", "--file", write(path.join(tmp, "a"), speech("dev"))).code, 0);
    const l = readTranscript(E).at(-1); assert.deepEqual([l.tokens, l.tokens_source], [{ total: 66078 }, "notification"]);
  });
  // ---------- 主持人是員工、是老闆 ----------
  ok("員工主持：開場、整理都是他的輕量發言（tokens 從 session 讀）；派工、批准規則不變", () => {
    const E = run("20261108-1000-emp");
    assert.equal(sh("open", E, "--goal", "g2", "--people", "dev,pm", "--host", "cto").code, 0);
    assert.equal(readTranscript(E).length, 0);   // 員工主持：開場要等他講
    assert.match(sh("prompt", E, "cto", "--role", "開場").out, /你是這場會議的主持人/);
    assert.match(sh("said", E, "dev", "--role", "開場", "--file", write(path.join(tmp, "o"), "開場")).out, /開場由主持人做/);
    fakeAgent(`會議開場 ${path.basename(E)} cto`, U(1, 100, 1000, 50));
    assert.equal(sh("said", E, "cto", "--role", "開場", "--file", path.join(tmp, "o")).code, 0);
    fakeAgent(`會議整理 ${path.basename(E)} cto`, U(2, 200, 2000, 60));
    assert.equal(sh("plan", E, "--json", write(path.join(tmp, "e.json"), JSON.stringify({ tasks: [plan.tasks[0]] })), "--md", path.join(tmp, "p.md")).code, 0);
    assert.deepEqual(readTranscript(E).map(l => [l.who, l.role, l.tokens.total, l.tokens_source]), [["cto", "開場", 1151, "session"], ["cto", "整理", 2262, "session"]]);
    assert.equal(sh("next", E).code, 3);
  });
  ok("老闆主持：開場是老闆原話（0 tokens、human），計畫標「Atlas 代為起草」", () => {
    const O = run("20261108-1100-owner");
    assert.equal(sh("open", O, "--goal", "g3", "--people", "dev,qa", "--host", "owner", "--opening", "我想把測試補齊").code, 0);
    fakeCall(`meeting.mjs plan ${O}`, U(1, 1, 1, 1));
    assert.equal(sh("plan", O, "--json", write(path.join(tmp, "o.json"), JSON.stringify({ tasks: [plan.tasks[3]] })), "--md", path.join(tmp, "p.md")).code, 0);
    const L = readTranscript(O);
    assert.deepEqual([L[0].who, L[0].role, L[0].tokens.total, L[0].tokens_source], ["owner", "開場", 0, "human"]);
    assert.match(L[1].text, /代為起草/);
  });
  console.log(`meeting ok（${k} 項）`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
