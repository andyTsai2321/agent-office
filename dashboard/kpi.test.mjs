// node dashboard/kpi.test.mjs — 績效分頁：數字（PRD §5）、期間、API 驗證與安全、評分檔。fixture 在 dashboard/test/kpi-fixture，跑在暫存複本上
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { makeRuntime, startServer, RUN_A } from "./test/kpi-setup.mjs";
import { parseTs, verdictWord, periodStart, validPeriod, localIso } from "./kpi.mjs";

const env = makeRuntime();
let failed = false;
try {
  // ---------- 小函式 ----------
  assert.equal(parseTs("2026-10-25T13:39:32+0800"), Date.parse("2026-10-25T13:39:32+08:00"));      // Q3
  assert.equal(parseTs("2026-10-25T13:39:32"), Date.parse("2026-10-25T13:39:32+08:00"));            // Q4：沒有時區 = 台北
  assert.equal(parseTs("亂寫"), null); assert.equal(parseTs(undefined), null);
  assert.equal(verdictWord("pass_with_notes (F1-F5 minor)"), "pass_with_notes");
  assert.equal(verdictWord("pass（附 notes）"), "pass"); assert.equal(verdictWord("PASS，小問題"), "pass"); assert.equal(verdictWord("revise"), "revise");
  const NOW = parseTs("2026-10-28T12:00:00+08:00");
  assert.equal(periodStart("week", parseTs("2026-10-26T00:00:00+08:00")), "2026-10-26");   // 週一 00:00:00
  assert.equal(periodStart("week", parseTs("2026-10-25T23:59:59+08:00")), "2026-10-19");   // 週日 23:59:59
  assert.equal(periodStart("month", parseTs("2026-11-01T00:00:00+08:00")), "2026-11-01");
  assert.equal(validPeriod("week", "2026-10-19", NOW), true); assert.equal(validPeriod("week", "2026-11-02", NOW), false);
  assert.equal(localIso(parseTs("2026-10-25T13:00:00+08:00")), "2026-10-25T13:00:00+08:00");

  const port = await startServer(env.runtime);
  const req = (method, p, { body, headers = {} } = {}) => new Promise((ok, bad) => {
    const r = http.request({ port, path: p, method, headers }, res => {
      let d = ""; res.setEncoding("utf8"); res.on("data", c => d += c);
      res.on("end", () => { let json = null; try { json = JSON.parse(d); } catch {} ok({ status: res.statusCode, headers: res.headers, text: d, json }); });
    });
    r.on("error", bad); if (body !== undefined) r.write(body); r.end();
  });
  const kpi = async q => { const r = await req("GET", "/api/kpi" + q); assert.equal(r.status, 200, q + " " + r.text); return r.json; };
  const byId = rep => Object.fromEntries(rep.people.map(p => [p.id, p]));

  // ---------- 期間（AC2–AC5 的 API 面）----------
  const wk = await kpi("");
  assert.deepEqual([wk.range, wk.start, wk.end, wk.min_start, wk.max_start, wk.prev_start, wk.next_start], ["week", "2026-10-26", "2026-11-01", "2026-10-19", "2026-10-26", "2026-10-19", null]);
  assert.deepEqual(wk.current, { week: "2026-10-26", month: "2026-10-01" });
  const ep = await kpi("?range=week&start=2026-10-19");
  assert.equal(ep.prev_start, null); assert.equal(ep.next_start, "2026-10-26");
  const mo = await kpi("?range=month&start=2026-10-01");
  assert.equal(mo.end, "2026-10-31");
  for (const q of ["?range=week&start=2026-10-20", "?range=week&start=2026-10-12", "?range=week&start=2026-11-02", "?range=month&start=2026-10-02", "?range=year", "?range=week&start=x"])
    assert.equal((await req("GET", "/api/kpi" + q)).status, 400, q);   // AC5

  // ---------- 人員順序（Q1）----------
  assert.deepEqual(wk.people.map(p => p.id), ["atlas", "dev-agent", "review-agent", "bond", "lucy"]);
  assert.ok(wk.people.every(p => !("name" in p) && !("role" in p)));   // 名字、職稱由前端從 AGENTS 取

  // ---------- 本週的數字（AC7–AC10；預期值是照 PRD §5 手算的）----------
  const W = byId(wk), m = id => W[id].metrics;
  // Tom：B.T9 在 10-24 派工不算（AC8）；A.T1 被 A.T3 revision_of、B.T4 有 revision_required → 退回 2；
  // B.T4 blocked＋B.T5 超過 24 小時沒動＋B.T6 結果 0 bytes 且鎖不是它（F6b）→ 3；B.T7 0 bytes 但鎖是它 → 還在跑；
  // 平均：A.T1 600000、A.T3 300000（結果檔早 1 秒）、B.T1 900000 → 600000；
  // 一次通過：A.T1 首審 revise ✗、A.T3 首審「pass（附 notes）」✓、B.T1 計畫 revise 不算＋程式 pass ✓；C.T3 審的是別的 run 的 T1，不能算進來（F1、F2）→ 2/3
  // E.T1（init_ledger 格式的 run）用 contract 與 rev1 兩次派工：600000＋1200000 都算進去（F3）→ 平均 (600000+300000+900000+1800000)/4
  assert.deepEqual(m("dev-agent"), { received: 8, done: 4, reworked: 2, failed_or_stuck: 3, avg_ms: 900000, first_pass: { pass: 2, total: 3 } });
  // Bert：A.T5 沒有 dept 紀錄（沒有花費時間），平均 (120000+7200000+60000+120000)/4
  assert.deepEqual(m("review-agent"), { received: 5, done: 5, reworked: 0, failed_or_stuck: 0, avg_ms: 1875000 });
  assert.deepEqual(m("bond"), { received: 0, done: 0, reworked: 0, failed_or_stuck: 0, avg_ms: null });   // AC10
  // Linda 這週有 3 件（公開版把原本其他部門的邊界案例併到 lucy）：
  // - D.T2 在 11-01 派工（這週的週日），75 分鐘 → 完成；
  // - B.T10：Agent tool 派的，沒有 tsv、沒有 state_history → 派工時間退回 run 的 created_at（10-27 08:00），超過 24 小時 → 卡住（F6a）；
  // - B.T11：結果 0 bytes、lock/task 是它但 pid 已經死了（殘留的鎖）→ crash → 卡住（F6）；取消的 B.T8 照列不算（AC8）；
  // 沒有 ledger 的 test-dept 派工不算
  assert.deepEqual(m("lucy"), { received: 3, done: 1, reworked: 0, failed_or_stuck: 2, avg_ms: 4500000 });
  assert.deepEqual(W.lucy.tasks.filter(t => t.run_id === "20261027-0800-beta").map(t => [t.task_id, t.category]).sort(), [["T10", "stuck"], ["T11", "stuck"], ["T8", "cancelled"]]);
  assert.equal(W.lucy.tasks.length, 5);   // 另一件是全部取消的 run F 裡的取消任務
  // Atlas：A（+0800）、B、D（週一 00:00:00）、E（init_ledger：created_by agent:main、final_state planned，F2）；F 全部取消 → 照列不算（F8）
  // 完成 A（final_state）＋D（全部完成）＋E（planned 但任務全部完成）；退回 A.T3 revision_of＋B.T4 revision_required；
  // 平均 A 09:00→13:00、E 15:00→16:00（D 有 accepted 沒 ts，Q5 整個 run 不算）；帳本不完整：A.T5 沒 session_key、D.T2 的 ts 缺
  assert.deepEqual(m("atlas"), { received: 4, done: 3, reworked: 2, failed_or_stuck: 1, avg_ms: 2.5 * 3600e3, ledger_incomplete: 2 });
  assert.deepEqual(W.atlas.tasks.map(r => [r.run_id, r.category]), [["20261027-1600-cancel", "cancelled"], ["20261027-1500-init", "done"],
    ["20261027-0800-beta", "failed"], ["20261026-0900-alpha", "done"], ["20261026-0000-delta", "done"]]);

  // ---------- 2026-10-25 那一週 ----------
  const E = byId(ep);
  // Nora 這週 2 件：G.T1 的 tsv 是相對路徑（F3-1），結果檔早 2 秒還算配得到 → 60000；
  // G.T2 的結果檔早 3 秒、晚 1 秒都配不到 → 不算進平均（原本是另一個部門的案例，公開版併到 bond）
  assert.deepEqual(E.bond.metrics, { received: 2, done: 2, reworked: 0, failed_or_stuck: 0, avg_ms: 60000 });
  assert.equal(E.bond.tasks.find(t => t.task_id === "T1").verdict_text, null);   // 沒有 state_reason → 畫面顯示「（未記錄）」（AC14）
  assert.deepEqual(E["review-agent"].metrics, { received: 1, done: 1, reworked: 0, failed_or_stuck: 0, avg_ms: 30000 });
  assert.deepEqual(E.lucy.metrics, { received: 1, done: 1, reworked: 0, failed_or_stuck: 0, avg_ms: 120000 });   // 週日 23:59:59
  assert.deepEqual(E.atlas.metrics, { received: 1, done: 1, reworked: 0, failed_or_stuck: 0, avg_ms: null, ledger_incomplete: 1 });
  assert.equal(E["dev-agent"].metrics.received, 0);
  assert.deepEqual(E["dev-agent"].metrics.first_pass, { pass: 0, total: 0 });   // 畫面顯示「—」

  // ---------- 10 月：11-01 派工的 D.T2 不算進 10 月 ----------
  const M = byId(mo);
  assert.equal(M.lucy.metrics.received, 3);   // 10-25 的 delta.T1 加上 10-27、10-28 的 B.T10、B.T11 assert.equal(M.atlas.metrics.received, 5); assert.equal(M["dev-agent"].metrics.received, 8);

  // ---------- 任務清單（AC11、AC12、AC14）----------
  const tom = W["dev-agent"].tasks;
  assert.equal(tom.length, 8);
  assert.deepEqual(tom.map(t => t.task_id), ["T7", "T6", "T1", "T5", "T4", "T1", "T3", "T1"]);   // 由新到舊
  assert.deepEqual(tom.map(t => t.category), ["active", "stuck", "done", "stuck", "failed", "done", "done", "done"]);
  assert.equal(tom[2].dispatched_at, "2026-10-27T15:00:00+08:00");   // contracts 裡最早的一筆派工
  const aT1 = tom.find(t => t.run_id === RUN_A && t.task_id === "T1");
  assert.equal(aT1.verdict_text, "做得好");
  assert.equal(tom[0].verdict_text, null);   // 進行中 → 畫面顯示「—」
  assert.deepEqual(aT1.artifacts.map(a => [a.name, a.exists, a.in_runs, a.url]), [
    ["report.md", true, true, `/runs/${RUN_A}/artifacts/report.md`],
    ["notes#1 中文.md", true, true, `/runs/${RUN_A}/artifacts/notes%231%20%E4%B8%AD%E6%96%87.md`],   // F7
    ["missing.md", false, true, null],
    ["hosts", false, false, null],
    ["leak.md", false, false, null],   // 指到 runtime 外面的 symlink：不給連結（F7）
  ]);
  for (const a of aT1.artifacts.filter(a => a.url)) {
    const r = await req("GET", a.url);
    assert.equal(r.status, 200, a.url);
    assert.equal(r.headers["content-type"], "text/plain; charset=utf-8");
    assert.equal(r.headers["x-content-type-options"], "nosniff"); assert.equal(r.headers["content-security-policy"], "sandbox");
  }
  const jt = W.atlas.tasks;
  assert.equal(jt.length, 5); assert.equal(jt.find(r => r.run_id === RUN_A).verdict_text, "登入頁上線");
  // F9：部門名單是 PEOPLE 去掉 atlas（不靠排序）
  const { DEPTS } = await import("./server.mjs");
  assert.deepEqual([...DEPTS].sort(), ["bond", "dev-agent", "lucy", "review-agent"]);

  // ---------- 交付物路徑不能跳出 runs/（AC13、F4）----------
  for (const p of ["/runs/../dashboard/server.mjs", "/runs/%2e%2e/kpi/x", "/runs/..%2f..%2fsecret.txt", `/runs/${RUN_A}/artifacts/leak.md`])
    assert.ok([400, 404].includes((await req("GET", p)).status), p);

  // ---------- 存分數（AC15–AC17 的檔案面、AC20、AC21、F5、F8）----------
  const okHeaders = { "content-type": "application/json; charset=utf-8", origin: `http://127.0.0.1:${port}` };
  const put = (b, headers = okHeaders) => req("PUT", "/api/kpi/score", { body: typeof b === "string" ? b : JSON.stringify(b), headers });
  const good = { range: "week", start: "2026-10-26", person: "dev-agent", score: 4, comment: "交付穩" };
  let r = await put(good);
  assert.equal(r.status, 200, r.text); assert.match(r.json.updated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+08:00$/);
  const file = () => JSON.parse(fs.readFileSync(env.scores, "utf8"));
  assert.deepEqual(file()["week:2026-10-26"]["dev-agent"], { score: 4, comment: "交付穩", updated_at: r.json.updated_at });
  assert.equal(byId(await kpi(""))["dev-agent"].score.score, 4);
  assert.equal(byId(await kpi("?range=month&start=2026-10-01"))["dev-agent"].score, null);   // 週、月分開
  r = await put({ ...good, person: "atlas", score: null, comment: "" }, { "content-type": "application/json", origin: `http://localhost:${port}` });
  assert.equal(r.status, 200);   // localhost 也可以；score 可以是 null
  assert.equal((await put({ ...good, start: "2026-10-19" }, { "content-type": "application/json" })).status, 200);   // 沒有 Origin（例如 curl）可以
  const before = fs.readFileSync(env.scores, "utf8");
  const bad = [
    [{ ...good, score: 6 }, okHeaders, 400], [{ ...good, score: 0 }, okHeaders, 400], [{ ...good, score: 2.5 }, okHeaders, 400],
    [{ ...good, person: "design" }, okHeaders, 400], [{ ...good, comment: "x".repeat(1001) }, okHeaders, 400],
    [{ ...good, start: "2026-10-20" }, okHeaders, 400], [{ ...good, range: "year" }, okHeaders, 400],
    [good, { ...okHeaders, origin: "http://evil.example.com" }, 403],
    [good, { ...okHeaders, origin: `http://127.0.0.1:${port + 1}` }, 403],
    [good, { ...okHeaders, origin: "null" }, 403],
    [good, { ...okHeaders, origin: `http://localhost:${port}.evil.com` }, 403],
    [good, { origin: okHeaders.origin }, 400],                                   // 沒有 Content-Type
    [good, { ...okHeaders, "content-type": "text/plain" }, 400],
    ["{壞掉", okHeaders, 400],
    [JSON.stringify({ ...good, comment: "x".repeat(20000) }), okHeaders, 413],   // body 上限 16 KB
  ];
  for (const [b, h, code] of bad) assert.equal((await put(b, h)).status, code, JSON.stringify(h) + String(b).slice(0, 80));
  assert.equal(fs.readFileSync(env.scores, "utf8"), before);   // 都沒寫檔
  assert.equal((await req("POST", "/api/kpi/score", { body: JSON.stringify(good), headers: okHeaders })).status, 404);

  // 壞掉的 scores.json：PUT 500 且不覆寫（AC21）；GET 照常給數字、分數全 null、scores_error（F8）
  fs.writeFileSync(env.scores, "{壞掉");
  assert.equal((await put(good)).status, 500);
  assert.equal(fs.readFileSync(env.scores, "utf8"), "{壞掉");
  const broken = await kpi("");
  assert.equal(broken.scores_error, true); assert.ok(broken.people.every(p => p.score === null));
  assert.equal(byId(broken)["dev-agent"].metrics.received, 8);
  assert.ok(!fs.existsSync(env.scores + ".tmp"));
  console.log("kpi ok");
} catch (e) {
  failed = true; console.error(e);
} finally {
  env.cleanup();
  process.exit(failed ? 1 : 0);
}
