// node dashboard/office.e2e.mjs [截圖資料夾] — Desktop 版辦公室：team.json 入座、熱更新、壞掉的 team.json、名牌不重疊、資訊卡、demo。
// server 用暫存的 team.json（OFFICE_TEAM_FILE），不讀真的 session 紀錄（OFFICE_SESSION_FILE 指到不存在的檔）。playwright 來源見 test/playwright.mjs。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium } from "./test/playwright.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "office-e2e-")), TEAM = path.join(tmp, "team.json"), RUNS = path.join(tmp, "runtime", "runs");
fs.mkdirSync(RUNS, { recursive: true });
const ledger = (...a) => execFileSync("python3", [path.join(HERE, "..", "skills/agent-dispatch/scripts/ledger.py"), ...a], { stdio: "pipe" });
const writeTeam = v => fs.writeFileSync(TEAM, typeof v === "string" ? v : JSON.stringify(v));
const person = (id, name, title = "Engineer", does = "做事") => ({ id, name, title, does });
const team = sizes => ({ departments: sizes.map((n, d) => ({ name: `部門${d + 1}`, people: Array.from({ length: n }, (_, i) => person(`p${d}-${i}`, `P${d}${i}`)) })) });
writeTeam({ departments: [] });

const port = 45000 + Math.floor(Math.random() * 4000);
const server = spawn(process.execPath, [path.join(HERE, "server.mjs")], {
  env: { ...process.env, OFFICE_PORT: String(port), OFFICE_TEAM_FILE: TEAM, OFFICE_SESSION_FILE: path.join(tmp, "none.jsonl"), OFFICE_RUNTIME: path.join(tmp, "runtime"), OFFICE_IDENTITY_FILE: path.join(tmp, "IDENTITY.md") }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((ok, bad) => { server.stdout.on("data", d => String(d).includes("辦公室畫面") && ok()); server.on("exit", c => bad(new Error("server exit " + c))); });
const URL = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
const ONLY = process.env.E2E_ONLY;   // 開發用：只跑名稱含這段文字的項目
const ac = async (name, fn) => {
  if (ONLY && !name.includes(ONLY)) return;
  try { await fn(); results.push([name, "ok"]); console.log("ok  ", name); }
  catch (e) { results.push([name, "FAIL"]); console.log("FAIL", name, "\n", e.message); }
};
const errors = [];
async function open(q = "", w = 1280, h = 800) {
  const p = await browser.newPage({ viewport: { width: w, height: h } });
  p.on("pageerror", e => errors.push(`${q || "live"} ${w}: ${e.message}`));
  await p.goto(URL + q);
  await p.waitForFunction(() => document.querySelector('.tag[data-id="atlas"]'), null, { timeout: 30000 });
  await p.waitForTimeout(1500);
  return p;
}
const ids = p => p.evaluate(() => [...document.querySelectorAll(".tag")].map(t => t.dataset.id).sort());
// 名牌和房間標示：看得見的 .name、.room-tag 兩兩不重疊；每個人的名牌位置都不同（＝座位不重複）
const overlaps = p => p.evaluate(() => {
  const r = [...document.querySelectorAll(".tag .name, .room-tag")].filter(e => e.offsetParent).map(e => [e.closest(".tag")?.dataset.id || e.textContent, e.getBoundingClientRect()]);
  const out = [];
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
    const a = r[i][1], b = r[j][1];
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) out.push(`${r[i][0]}×${r[j][0]}`);
  }
  return { out, n: r.length };
});

try {
  await ac("空的 team.json：只有 Atlas 和老闆，沒有頁面錯誤", async () => {
    const p = await open();
    assert.deepEqual(await ids(p), ["atlas", "owner"]);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "office-empty.png") });
    await p.close();
  });

  await ac("熱更新：server 開著時改 team.json（0 → 3 人 → 刪 1 人），頁面不用手動重新整理就跟著變", async () => {
    const p = await open();
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe"), person("ben", "Ben")] }, { name: "行政部", people: [person("kai", "Kai")] }] });
    await p.waitForFunction(() => document.querySelectorAll(".tag").length === 5, null, { timeout: 15000 });
    assert.deepEqual(await ids(p), ["atlas", "ben", "kai", "owner", "zoe"]);
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe")] }, { name: "行政部", people: [person("kai", "Kai")] }] });
    await p.waitForFunction(() => document.querySelectorAll(".tag").length === 4 && !document.querySelector('.tag[data-id="ben"]'), null, { timeout: 15000 });
    await p.close();
  });

  for (const [label, content, want] of [
    ["語法錯誤", "{ departments: [", ["atlas", "owner"]],
    ["departments 不是陣列", { departments: { name: "x" } }, ["atlas", "owner"]],
    ["people 不是陣列、部門是 null", { departments: [null, { name: "A", people: "zoe" }, { name: "B", people: [person("kai", "Kai")] }] }, ["atlas", "kai", "owner"]],
    ["缺 id、id 不合法、缺名字、null 的人", { departments: [{ name: "A", people: [{ name: "NoId" }, person("Bad Id", "X"), { id: "noname" }, null, person("ok", "Ok")] }] }, ["atlas", "noname", "ok", "owner"]],
    ["重複的 id", { departments: [{ name: "A", people: [person("dup", "D1")] }, { name: "B", people: [person("dup", "D2"), person("solo", "S")] }] }, ["atlas", "dup", "owner", "solo"]],
  ]) await ac(`壞掉的 team.json（${label}）：頁面不崩，Atlas 照樣在，合法的人照樣入座`, async () => {
    writeTeam(content);
    const before = errors.length, p = await open();
    assert.deepEqual(await ids(p), want);
    assert.equal(errors.length, before, errors.slice(before).join("；"));
    const r = await (await fetch(URL + "team.json")).json();
    assert.ok(Array.isArray(r.departments), "/team.json 一定回陣列");
    await p.close();
  });

  for (const [w, h] of [[375, 812], [1280, 800]]) await ac(`12 人（6 個部門各 2 人）在 ${w}px：每個人都入座、名牌不重疊`, async () => {
    writeTeam(team([2, 2, 2, 2, 2, 2]));
    const p = await open("", w, h);
    assert.equal((await ids(p)).length, 14);
    const r = await overlaps(p);
    assert.deepEqual(r.out, [], `名牌重疊（量了 ${r.n} 個）：${r.out.join("、")}`);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `office-12-${w}.png`) });
    await p.close();
  });

  await ac("超過 20 人：多出來的不入座（R6 上限 20），頁面不崩", async () => {
    writeTeam(team([4, 4, 4, 4, 4, 1]));
    const p = await open();
    assert.equal((await ids(p)).length, 22);
    assert.ok(!(await ids(p)).includes("p5-0"));
    await p.close();
  });

  await ac("獨立辦公室：前 4 個 \"office\": true 的人（CTO 等）各坐一間北牆玻璃辦公室、不佔桌島座位；第 5 個標 office 的照常坐桌島；375／1280 名牌不重疊", async () => {
    const t = team([1, 1, 1, 1, 1]);
    t.departments.unshift({ name: "技術長室", people: [{ ...person("cto", "Theo", "CTO", "技術選型、架構決策"), office: true }] });
    for (const d of [1, 2, 3, 4]) t.departments[d].people[0].office = true;   // 再 4 個標 office：辦公室只有 4 間，第 5 個（p3-0）坐桌島
    writeTeam(t);
    for (const w of [375, 1280]) {
      const p = await open("", w, w === 375 ? 812 : 800);
      assert.deepEqual(await ids(p), ["atlas", "cto", "owner", "p0-0", "p1-0", "p2-0", "p3-0", "p4-0"]);
      const r = await p.evaluate(() => { const { AGENTS: A, PLAN } = window.office;
        return ["cto", "p0-0", "p1-0", "p2-0", "p3-0", "p4-0"].map(id => [id, !!A[id].office, PLAN.people[id].room.replace(/-.*|[A-H]$/, "")]).concat([["role", A.cto.role]]); });
      assert.deepEqual(r, [["cto", true, "exec"], ["p0-0", true, "exec"], ["p1-0", true, "exec"], ["p2-0", true, "exec"], ["p3-0", false, "island"], ["p4-0", false, "island"], ["role", "技術長室"]]);
      assert.deepEqual((await overlaps(p)).out, [], `${w}px 名牌重疊`);
      if (SHOTS && w === 1280) await p.screenshot({ path: path.join(SHOTS, "office-cto.png") });
      await p.close();
    }
  });
  await ac("點名牌：資訊卡顯示名字、職稱、部門、負責什麼；Esc 或關閉後收起", async () => {
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe", "Software Engineer", "寫設計、開發")] }] });
    const p = await open();
    await p.click('.tag[data-id="zoe"] .name');
    await p.waitForFunction(() => !document.getElementById("person").hidden);
    const text = await p.locator("#person").innerText();
    for (const s of ["Zoe", "Software Engineer", "開發部", "寫設計、開發"]) assert.ok(text.includes(s), `資訊卡少了「${s}」`);
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => document.getElementById("person").hidden, null, { timeout: 5000 }).catch(async () => {
      await p.locator("#person button").first().click(); await p.waitForFunction(() => document.getElementById("person").hidden);
    });
    await p.close();
  });

  await ac("資訊卡：部門有 context 欄（讀 /ctx；沒有 session 就寫「沒有 session」），Atlas 沒有", async () => {
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe")] }] });
    assert.deepEqual(await (await fetch(URL + "ctx")).json(), { zoe: null });
    const p = await open();
    await p.click('.tag[data-id="zoe"] .name');
    await p.waitForFunction(() => document.querySelector("#person .ctx")?.innerText.includes("沒有 session"), null, { timeout: 5000 });
    await p.click('.tag[data-id="atlas"] .name');
    await p.waitForTimeout(500);
    assert.equal(await p.locator("#person .ctx").count(), 0);
    await p.close();
  });

  await ac("卡住泡泡：wait 事件在 Atlas 頭上顯示等權限（紅）／等你回覆，null 收起", async () => {
    const p = await open();
    const send = e => p.evaluate(e => window.office.onLive({ ts: new Date().toISOString(), ...e }, false), e);
    const bubble = () => p.evaluate(() => { const el = document.querySelector('.tag[data-id="atlas"] .wait'); return [el.hidden, el.classList.contains("perm"), el.textContent]; });
    await send({ kind: "wait", value: "perm" }); assert.deepEqual(await bubble(), [false, true, "⏳ 等你批准權限"]);
    await send({ kind: "wait", value: "owner" }); assert.deepEqual(await bubble(), [false, false, "💬 等你回覆"]);
    await send({ kind: "wait", value: null }); assert.deepEqual(await bubble(), [true, false, ""]);
    await p.close();
  });

  await ac("做事時坐在位置上：Atlas 收訊息、查資料、Write、回覆時目標都是自己的座位", async () => {
    const p = await open();
    const send = e => p.evaluate(e => window.office.onLive({ ts: new Date().toISOString(), ...e }, false), e);
    const off = () => p.evaluate(() => { const { state, AGENTS } = window.office, t = state.atlas.target, h = AGENTS.atlas.home; return t ? Math.hypot(t.x - h[0], t.z - h[1]) : 0; });
    const out = [];
    for (const e of [{ kind: "prompt", from: "Desktop", text: "幫我查一下" }, { kind: "tool", name: "Read", summary: "筆記", vault: true }, { kind: "tool", name: "Write", summary: "a.md", vault: false }, { kind: "reply", text: "好了" }]) {
      await send(e); if (await off() > 1e-6) out.push(`${e.kind}${e.name ? "/" + e.name : ""} 之後 Atlas 要去別的地方`);
    }
    await send({ kind: "done" });
    assert.deepEqual(out, []);
    await p.close();
  });

  await ac("?demo：示範隊伍入座、名牌不重疊、沒有頁面錯誤", async () => {
    writeTeam({ departments: [] });
    const before = errors.length, p = await open("?demo");
    await p.waitForTimeout(12000);   // 讓示範劇本跑一段（派工、走去書櫃、回座位），劇本裡的錯誤才抓得到
    assert.ok((await ids(p)).length >= 5);
    assert.deepEqual((await overlaps(p)).out, []);
    assert.equal(errors.length, before, errors.slice(before).join("；"));
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "office-demo.png") });
    await p.close();
  });

  const T15 = { departments: [{ name: "開發部", people: [person("d1", "Dana"), person("d2", "Eli"), person("d3", "Fay"), person("d4", "Gus")] }, { name: "產品部", people: [person("q1", "Hal"), person("q2", "Ida"), person("q3", "Jon")] },
    { name: "設計部", people: [person("s1", "Kat"), person("s2", "Lou")] }, { name: "行銷部", people: [person("m1", "Max"), person("m2", "Nia")] }, { name: "行政部", people: [person("a1", "Ola")] },
    { name: "技術長室", people: [{ ...person("cto", "Theo", "CTO"), office: true }] }, { name: "財務室", people: [{ ...person("fin", "Pia", "CFO"), office: true }] }, { name: "法務室", people: [{ ...person("law", "Quin", "Counsel"), office: true }] }] };
  for (const [w, h] of [[375, 812], [1280, 800], [2560, 1440]]) for (const [label, q, t] of [["0 人", "", { departments: [] }], ["示範隊伍", "?demo", { departments: [] }], ["15 人", "", T15]]) await ac(`R6 版面 ${label} 在 ${w}px：桌島、北牆辦公室、會議室、茶水間、閱覽角都在；座位碼唯一；名牌和房間標示不重疊`, async () => {
    writeTeam(t);
    const p = await open(q, w, h);
    if (q) await p.waitForTimeout(1500);
    const r = await p.evaluate(() => { const L = window.office.PLAN; return { rooms: L.rooms.map(r => r.kind), islands: L.islands.length, seats: L.seats.map(s => s.code), people: Object.keys(L.people).length,
      tags: [...document.querySelectorAll(".room-tag")].map(e => e.textContent) }; });
    assert.ok(["cafe", "meet", "lib", "lounge", "games"].every(k => r.rooms.includes(k)) && r.rooms.filter(k => k === "exec" || k === "spare").length === 4 && r.tags.some(t => t.startsWith("桌島 A")), JSON.stringify(r));
    assert.equal(new Set(r.seats).size, r.seats.length, "座位碼重複");
    if (label === "15 人") assert.equal(r.people, 15);
    assert.deepEqual((await overlaps(p)).out, []);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `office-${label === "0 人" ? "empty" : label === "15 人" ? "15" : "demo"}-${w}.png`) });
    await p.close();
  });

  await ac("真資料：泡泡和書架跟帳本對得上；有工作的人不閒逛（25 秒內不離座）；沒有 session 的人在名冊是灰的", async () => {
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe"), person("kai", "Kai")] }, { name: "行政部", people: [person("amy", "Amy")] }] });
    const run = path.join(RUNS, "e2e-run");
    ledger("init", run, "--objective", "e2e");
    ledger("update", run, "T1", "sent", "--worker", "zoe", "--title", "做首頁", "--artifact", "artifacts/home.md");
    ledger("update", run, "T1", "working");
    ledger("update", run, "T2", "sent", "--worker", "amy", "--title", "訂會議室");
    ledger("update", run, "T2", "blocked", "--reason", "等你回覆");
    fs.writeFileSync(path.join(run, "artifacts", "home.md"), "x"); fs.writeFileSync(path.join(run, "artifacts", "notes.txt"), "y");
    const api = await (await fetch(URL + "api/office")).json();
    const p = await open();
    await p.waitForFunction(() => document.querySelector('.tag[data-id="zoe"] .st:not([hidden])'), null, { timeout: 20000 });
    const st = id => p.evaluate(id => { const e = document.querySelector(`.tag[data-id="${id}"] .st`); return e.hidden ? null : e.textContent; }, id);
    assert.equal(await st("zoe"), "⌨ " + api.people.zoe.bubble.text); assert.equal(api.people.zoe.bubble.text, "T1 做首頁");
    assert.equal(await st("amy"), "⛔ " + api.people.amy.bubble.text); assert.equal(api.people.amy.bubble.text, "卡住 T2：等你回覆");
    assert.equal(await st("kai"), null);
    assert.ok(await p.evaluate(() => document.querySelector('.rail [data-id="zoe"]').classList.contains("off")), "沒有 session 的人名冊要是灰的");
    await p.click("#shelfBtn");
    await p.waitForFunction(() => !document.getElementById("shelf").hidden && document.querySelectorAll(".shelf-list li").length);
    const shelf = await p.evaluate(() => [...document.querySelectorAll(".shelf-list li b")].map(b => b.textContent));
    assert.deepEqual(shelf, api.shelf.map(s => s.name)); assert.deepEqual(shelf.sort(), ["home.md", "notes.txt"]);
    assert.match(await p.locator(".shelf-list li", { hasText: "home.md" }).innerText(), /Zoe/);
    let moved = 0;
    for (let i = 0; i < 50; i++) {
      moved = Math.max(moved, await p.evaluate(() => { const { state, AGENTS } = window.office; return Math.max(...["zoe", "amy"].map(id => Math.hypot(state[id].root.position.x - AGENTS[id].home[0], state[id].root.position.z - AGENTS[id].home[1]))); }));
      await p.waitForTimeout(500);
    }
    assert.equal(moved, 0, "有工作的人離開了座位");
    await p.click('.tag[data-id="zoe"] .name');
    await p.waitForFunction(() => document.querySelector("#person .moodbtn"));
    await p.click("#person .moodbtn");
    const card = await p.locator("#person").innerText();
    assert.ok(card.includes(api.people.zoe.mood.label) && card.includes("這個月合作 1 次") && card.includes("跟 Amy 合作 1 次"), card);
    fs.rmSync(run, { recursive: true, force: true });
    await p.close();
  });

  await ac("會議：發言中（M1 sent）的人走進會議室入座，交件（said → submitted）後回座位；面板每一行都對得上 transcript，有 token 數", async () => {
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe"), person("kai", "Kai")] }, { name: "產品部", people: [person("amy", "Amy")] }, { name: "行政部", people: [person("ivy", "Ivy")] }] });
    const SES = path.join(tmp, "atlas-meeting.jsonl"); fs.writeFileSync(SES, "");
    const M = (...a) => execFileSync(process.execPath, [path.join(HERE, "..", "skills/agent-dispatch/scripts/meeting.mjs"), ...a], { env: { ...process.env, OFFICE_TEAM_FILE: TEAM, OFFICE_SESSION_FILE: SES }, stdio: "pipe" }).toString();
    const run = path.join(RUNS, "e2e-meeting");
    M("open", run, "--goal", "做候補名單頁", "--people", "zoe,amy,ivy", "--host", "owner", "--opening", "這週把候補名單頁做出來");
    const p = await open("", 1280, 800);
    const where = () => p.evaluate(() => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet");
      return Object.fromEntries(["zoe", "amy", "ivy", "kai"].map(id => { const q = state[id].root.position; return [id, q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1 ? "meet" : "out"]; })); });
    await p.waitForFunction(() => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet");
      return ["zoe", "amy", "ivy"].every(id => { const q = state[id].root.position; return !state[id].moving && q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1; }); }, null, { timeout: 150000 });   // 從樓層另一頭走過來：headless 沒有 GPU 時一格最多 0.05 秒，走得比較慢
    assert.deepEqual(await where(), { zoe: "meet", amy: "meet", ivy: "meet", kai: "out" });
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "meeting-in-room.png") });
    const speech = id => `我負責：${id} 的部分\n我不做：其他\n我需要先拿到：無\n我交出去的東西：${id}.md\n風險：晚交 → 延後 → 先交草稿\n大小：小\n依據：README.md`;
    for (const [i, id] of ["zoe", "amy", "ivy"].entries()) {
      fs.appendFileSync(SES, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t" + i, name: "Agent", input: { description: `會議發言 e2e-meeting ${id}` } }] } }) + "\n"
        + JSON.stringify({ type: "user", toolUseResult: { usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 40000 + i, output_tokens: 300 } }, message: { content: [{ type: "tool_result", tool_use_id: "t" + i }] } }) + "\n");
      fs.writeFileSync(path.join(tmp, "sp.txt"), speech(id)); M("said", run, id, "--file", path.join(tmp, "sp.txt"));
    }
    // 交件後沒有工作的人回到座位之後可能又起來閒逛：記下每個人「回到座位過」，不要求三個人同一刻都在座位上
    await p.waitForFunction(() => { const { state, AGENTS } = window.office, seen = (window.__backHome ??= {});
      for (const id of ["zoe", "amy", "ivy"]) if (!state[id].moving && Math.hypot(state[id].root.position.x - AGENTS[id].home[0], state[id].root.position.z - AGENTS[id].home[1]) < 0.01) seen[id] = true;
      return ["zoe", "amy", "ivy"].every(id => seen[id]); }, null, { timeout: 150000, polling: 200 });   // 從樓層另一頭走過來：headless 沒有 GPU 時一格最多 0.05 秒，走得比較慢
    await p.click("#meetBtn");
    await p.waitForFunction(() => document.querySelectorAll(".meet-lines li").length === 4, null, { timeout: 10000 });
    const tr = fs.readFileSync(path.join(run, "meeting", "transcript.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    const panel = await p.evaluate(() => [...document.querySelectorAll(".meet-lines li")].map(li => [li.querySelector("b").textContent, li.querySelector("div").innerText, li.querySelector(".k").textContent]));
    assert.deepEqual(panel.map(r => r[1]), tr.map(l => l.text));
    assert.deepEqual(panel.map(r => r[0]), ["你", "Zoe", "Amy", "Ivy"]);
    assert.ok(tr.slice(1).every((l, i) => panel[i + 1][2].includes((41310 + i).toLocaleString("en-US")) && l.tokens.total === 41310 + i), JSON.stringify(panel));
    assert.match(await p.locator("#meetBody").innerText(), /主持人 · 狀態\s*你 · 進行中/);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "meeting-panel.png") });
    fs.rmSync(run, { recursive: true, force: true });
    await p.close();
  });

  await ac("總經理的名字：沒設定時是 Atlas；IDENTITY.md 的「名字」改成 Nova → 名牌、會議面板都跟著變（程式裡的 id 還是 atlas）", async () => {
    writeTeam({ departments: [] });
    let p = await open();
    assert.equal(await p.locator('.tag[data-id="atlas"] .name').evaluate(e => e.firstChild.textContent), "Atlas");
    await p.close();
    fs.writeFileSync(path.join(tmp, "IDENTITY.md"), "# Nova\n\n| 欄位 | 內容 |\n|---|---|\n| 名字 | Nova |\n| 職稱 | 總經理 |\n");
    assert.equal((await (await fetch(URL + "team.json")).json()).gm.name, "Nova");
    p = await open();
    assert.equal(await p.locator('.tag[data-id="atlas"] .name').evaluate(e => e.firstChild.textContent), "Nova");
    assert.equal(await p.locator('.rail [data-id="atlas"] .nm').innerText(), "Nova");
    assert.match(await p.locator("#meetPanel .ph span").textContent(), /跟 Nova 說/);
    fs.rmSync(path.join(tmp, "IDENTITY.md"));
    await p.close();
  });

  // ---------- 招人畫面（J5 §9；hire-ui.mjs）：另開一個 server，專案根目錄指到暫存資料夾（OFFICE_ROOT），有範本和職缺 ----------
  {
    const REPO = path.join(HERE, ".."), hroot = fs.mkdtempSync(path.join(os.tmpdir(), "office-hire-"));
    fs.mkdirSync(path.join(hroot, "agents")); fs.mkdirSync(path.join(hroot, "templates"));
    for (const d of ["_template", "cto"]) fs.cpSync(path.join(REPO, "agents", d), path.join(hroot, "agents", d), { recursive: true, verbatimSymlinks: true });
    fs.copyFileSync(path.join(REPO, "templates/roles.json"), path.join(hroot, "templates/roles.json"));
    const HTEAM = path.join(hroot, "team.json"), hteam = () => JSON.parse(fs.readFileSync(HTEAM, "utf8"));
    // 舊格式：只有 model，沒有 look、seat
    const legacy = { departments: [{ name: "開發部", people: [{ id: "kai", name: "Kai", title: "工程師", does: "寫程式", model: "male-b" }, { id: "lin", name: "Lin", title: "工程師", does: "寫測試", model: "female-d" }] }, { name: "行政部", people: [{ id: "ada", name: "Ada", title: "助理", does: "整理", model: "female-a" }] }] };
    const startH = async (env = {}) => {
      const hp = 49000 + Math.floor(Math.random() * 900);
      const sv = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, OFFICE_PORT: String(hp), OFFICE_ROOT: hroot, HOME: hroot, OFFICE_SESSION_FILE: path.join(hroot, "none.jsonl"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
      await new Promise((ok, bad) => { sv.stdout.on("data", d => String(d).includes("辦公室畫面") && ok()); sv.on("exit", c => bad(new Error("server exit " + c))); });
      return { sv, url: `http://127.0.0.1:${hp}/` };
    };
    const openH = async (url, w = 1600, h = 1000) => {
      const p = await browser.newPage({ viewport: { width: w, height: h } });
      p.on("pageerror", e => errors.push(`hire ${w}: ${e.message}`));
      await p.goto(url);
      await p.waitForFunction(() => window.office && Object.keys(window.office.state).length >= 2, null, { timeout: 30000 });
      await p.waitForTimeout(1200);
      return p;
    };
    const shot = (p, n) => SHOTS && p.screenshot({ path: path.join(SHOTS, n) });
    fs.writeFileSync(HTEAM, JSON.stringify(legacy, null, 2));
    const H = await startH();
    try {
      await ac("招人：舊格式 team.json（只有 model）照常顯示；沒有 session、也沒有 hired_at 的人是灰色，名牌寫「還沒上班」，資訊卡是「幫 X 開工」；剪貼簿不能用時複製的是那句話（B6 R3）", async () => {
        const p = await openH(H.url);
        assert.deepEqual((await ids(p)).filter(i => !["atlas", "owner"].includes(i)), ["ada", "kai", "lin"]);
        await p.waitForFunction(() => document.querySelectorAll(".tag.nosess").length === 3, null, { timeout: 20000 });
        assert.match(await p.locator('.tag[data-id="kai"] .name').evaluate(e => getComputedStyle(e, "::after").content), /還沒上班/);
        await p.locator('.tag[data-id="kai"] .name').click();
        await p.waitForSelector("#person:not([hidden]) .pend");
        assert.match(await p.locator("#pBody .pend").innerText(), /還沒上班[\s\S]*幫 Kai 開工/);
        assert.equal(await p.locator("#pBody .pend .copy").getAttribute("data-copy"), "幫 Kai 開工");
        assert.equal(await p.locator("#pBody .linkbtn.copy").getAttribute("data-copy"), "幫 Kai 辦離職");
        // R3：剪貼簿 API 不能用 → 用暫時的 textarea 複製，複製到的是「幫 Kai 辦離職」（不是旁邊的座位碼）
        await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("denied")); window.__copied = []; document.addEventListener("copy", () => window.__copied.push(String(getSelection()) || document.activeElement?.value)); });
        await p.locator("#pBody .linkbtn.copy").click();
        await p.waitForFunction(() => window.__copied.length > 0, null, { timeout: 5000 });
        assert.deepEqual(await p.evaluate(() => window.__copied), ["幫 Kai 辦離職"]);
        assert.equal(await p.locator("#hireBtn").isVisible(), true);
        await p.close();
      });
      await ac("招人：預設值點到底 ≤ 6 下（＋招人、下一步、下一步、就坐這、招聘＝5 下，只打名字）；成功後灰色坐在選的位子，彈窗有那句話；team.json 多一筆、其他人一個字都沒變", async () => {
        const before = hteam(), p = await openH(H.url);
        let clicks = 0; const click = async sel => { await p.locator(sel).click(); clicks++; };
        await click("#hireBtn");
        await p.waitForSelector("#hireModal:not([hidden]) .s1");
        await p.locator('[data-k="name"]').fill("Nora");
        await shot(p, "S1-card.png");
        await click('#hireModal [data-act="next"]');
        await p.waitForSelector("#hireModal .s2");
        await p.waitForFunction(() => [...document.querySelectorAll("#hireModal .th img")].every(i => i.src), null, { timeout: 60000 });
        await p.waitForTimeout(500); await shot(p, "S2-look.png");
        await click('#hireModal [data-act="next"]');
        await p.waitForSelector("#hireSeat:not([hidden])");
        const code = (await p.locator("#hireSeat .code b").innerText()).trim();
        assert.equal(code, "B-5");   // 預設職缺是助理（行政部）：坐行政部那座島（B，Ada 在 B-1）的下一個空位
        await p.waitForTimeout(600); await shot(p, "S3-seat.png");
        await click('#hireSeat [data-act="sit"]');
        await p.waitForSelector("#hireModal .s4");
        await p.waitForFunction(() => document.querySelector("#s4img")?.src, null, { timeout: 20000 });
        await shot(p, "S4-confirm.png");
        await click('#hireModal [data-act="hire"]');
        assert.ok(clicks <= 6, String(clicks));
        await p.waitForEvent("load", { timeout: 15000 });
        await p.waitForFunction(() => window.office?.state?.assistant, null, { timeout: 30000 });   // id 用職缺建議的 assistant（只打名字）
        await p.waitForSelector("#hireDone:not([hidden])");
        assert.match(await p.locator("#hireDone").innerText(), /幫 Nora 做新人訓練/);
        await p.waitForTimeout(2500); await shot(p, "hired-popup.png");
        const t = hteam(), nora = t.departments[1].people.at(-1);
        assert.equal(t.departments[1].name, "行政部");
        assert.deepEqual([nora.id, nora.name, nora.seat, nora.office], ["assistant", "Nora", "B-5", false]);
        assert.ok(nora.look && nora.hired_at);
        t.departments[1].people.pop(); assert.deepEqual(t, before);
        assert.ok(fs.existsSync(path.join(hroot, "agents/assistant/AGENTS.md")));
        assert.equal(await p.locator('.tag[data-id="assistant"]').evaluate(e => e.classList.contains("nosess")), true);
        assert.match(await p.locator('.tag[data-id="assistant"] .name').evaluate(e => getComputedStyle(e, "::after").content), /待新人訓練/);   // 有 hired_at：待新人訓練
        await p.waitForFunction(() => { const { state, AGENTS } = window.office, s = state.assistant; return !s.moving && Math.hypot(s.root.position.x - AGENTS.assistant.home[0], s.root.position.z - AGENTS.assistant.home[1]) < 0.01; }, null, { timeout: 60000, polling: 300 });
        await p.locator("#hireDone [data-act=done]").click();
        await p.locator('.tag[data-id="assistant"] .name').click();
        await p.waitForSelector("#person:not([hidden]) .pend");
        await p.waitForTimeout(400); await shot(p, "pending-card.png");
        await p.close();
      });
      await ac("招人：S2 選了女頭＋男身＋第 3 色＋膚色 4，team.json 存的就是這組；重新整理後外型只來自 team.json", async () => {
        const p = await openH(H.url);
        await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Ivy"); await p.locator('[data-k="id"]').fill("ivy"); await p.click('#hireModal [data-act="next"]');
        await p.waitForSelector("#hireModal .s2");
        for (const sel of ['[data-head="female-f"]', '[data-body="male-a"]', '[data-outfit="2"]', '[data-skin="3"]']) { await p.locator("#hireModal " + sel).click(); await p.waitForSelector("#hireModal .s2"); }
        assert.equal(await p.locator('#hireModal [data-head="female-f"]').getAttribute("aria-pressed"), "true");
        await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        await p.click('#hireSeat [data-act="sit"]'); await p.waitForSelector("#hireModal .s4");
        assert.match(await p.locator("#hireModal .tags").innerText(), /頭 女 f[\s\S]*身 男 a[\s\S]*森林綠[\s\S]*膚色 深/);
        await p.click('#hireModal [data-act="hire"]');
        await p.waitForEvent("load", { timeout: 15000 });
        await p.waitForFunction(() => window.office?.state?.ivy, null, { timeout: 30000 });
        const ivy = hteam().departments.flatMap(d => d.people).find(x => x.id === "ivy");
        assert.deepEqual(ivy.look, { head: "female-f", body: "male-a", outfit: 2, skin: 3 });
        assert.deepEqual(await p.evaluate(() => window.office.AGENTS.ivy.look), ivy.look);
        await p.reload(); await p.waitForFunction(() => window.office?.state?.ivy, null, { timeout: 30000 });
        assert.deepEqual(await p.evaluate(() => [window.office.AGENTS.ivy.model, window.office.AGENTS.ivy.head]), ["male-a", "female-f"]);
        await p.close();
      });
      await ac("招人・換座位：資訊卡 → 換座位 → 點空位 → 就坐這；team.json 只有那個人的 seat 變了，人在新座位", async () => {
        const before = hteam(), p = await openH(H.url);
        await p.locator('.tag[data-id="lin"] .name').click();
        await p.click("#pBody .act-move");
        await p.waitForSelector("#hireSeat:not([hidden])");
        await p.locator('.seatchip[data-code="B-8"]').click();
        assert.equal((await p.locator("#hireSeat .code b").innerText()).trim(), "B-8");
        assert.match(await p.locator("#hireSeat .warn").innerText(), /行政部 的桌島/);
        await p.click('#hireSeat [data-act="sit"]');
        await p.waitForEvent("load", { timeout: 15000 });
        await p.waitForFunction(() => window.office?.state?.lin, null, { timeout: 30000 });
        const after = hteam(), lin = after.departments[0].people[1];
        assert.deepEqual([lin.seat, lin.office], ["B-8", false]);
        delete lin.seat; delete lin.office; assert.deepEqual(after, before);
        assert.deepEqual(await p.evaluate(() => window.office.AGENTS.lin.seat), "B-8");
        await p.close();
      });
      await ac("招人・搶座位：S3 選好之後別人先坐走了 → S4 顯示「這個位子剛被坐走了」和「回去選座位」，表單保留，沒有寫檔", async () => {
        const p = await openH(H.url);
        await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Max"); await p.locator('[data-k="id"]').fill("max"); await p.click('#hireModal [data-act="next"]');
        await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        const code = (await p.locator("#hireSeat .code b").innerText()).trim();
        await p.click('#hireSeat [data-act="sit"]'); await p.waitForSelector("#hireModal .s4");
        const tok = await p.evaluate(() => document.querySelector('meta[name="office-token"]').content);   // 另一個分頁先搶走
        const r = await fetch(H.url + "api/hire", { method: "POST", headers: { origin: H.url.slice(0, -1), "content-type": "application/json", "x-office-token": tok }, body: JSON.stringify({ role: "custom", id: "rival", name: "Rival", dept: "研究部", title: "研究員", does: "x", look: { head: "male-a", body: "male-a", outfit: 0 }, seat: code }) });
        assert.equal(r.status, 201);
        const t0 = fs.readFileSync(HTEAM);
        await p.click('#hireModal [data-act="hire"]');
        await p.waitForSelector("#hireModal .s4 .err");
        assert.match(await p.locator("#hireModal .s4 .err").innerText(), /這個位子剛被坐走了/);
        assert.equal((await p.locator('#hireModal [data-act="back"]').innerText()).trim(), "回去選座位");
        await shot(p, "S4-error.png");
        assert.deepEqual(fs.readFileSync(HTEAM), t0);
        await p.click('#hireModal [data-act="back"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        assert.notEqual((await p.locator("#hireSeat .code b").innerText()).trim(), code);
        await p.close();
      });
      await ac("招人・B6 R1：填表或確認時名單被別人改了，頁面不重新載入、表單還在；按招聘看到「剛被坐走」和「回去選座位」；關掉畫面才重新載入", async () => {
        const p = await openH(H.url), tok = await p.evaluate(() => document.querySelector('meta[name="office-token"]').content);
        const other = (id, seat) => fetch(H.url + "api/hire", { method: "POST", headers: { origin: H.url.slice(0, -1), "content-type": "application/json", "x-office-token": tok }, body: JSON.stringify({ role: "custom", id, name: id, dept: "研究部", title: "研究員", does: "x", look: { head: "male-a", body: "male-a", outfit: 0 }, seat }) });
        await p.evaluate(() => { window.__mark = 1; });
        await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Zed"); await p.locator('[data-k="id"]').fill("zed");
        const free = (await (await fetch(H.url + "api/hire/options")).json()), taken = new Set(Object.keys(free.seats.taken));
        const spare = free.seats.islands.flatMap(x => x.seats).filter(c => !taken.has(c)).at(-1);
        assert.equal((await other("r1a", spare)).status, 201);
        await p.waitForTimeout(4500);
        assert.equal(await p.evaluate(() => window.__mark), 1);   // 沒有重新載入
        assert.equal(await p.locator('[data-k="name"]').inputValue(), "Zed");
        await p.click('#hireModal [data-act="next"]'); await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        const code = (await p.locator("#hireSeat .code b").innerText()).trim();
        await p.click('#hireSeat [data-act="sit"]'); await p.waitForSelector("#hireModal .s4");
        assert.equal((await other("r1b", code)).status, 201);
        await p.waitForTimeout(4500);
        assert.equal(await p.evaluate(() => window.__mark), 1);
        await p.click('#hireModal [data-act="hire"]');
        await p.waitForSelector("#hireModal .s4 .err");
        assert.match(await p.locator("#hireModal .s4 .err").innerText(), /剛被坐走/);
        assert.equal((await p.locator('#hireModal [data-act="back"]').innerText()).trim(), "回去選座位");
        await p.click('#hireModal [data-act="back"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        assert.equal(await p.locator(`.seatchip.taken[data-code="${code}"]`).count(), 1);   // 選座位重畫：被搶走的位子變成有人
        await Promise.all([p.waitForEvent("load", { timeout: 15000 }), p.keyboard.press("Escape")]);   // 關掉畫面 → 這時才重新載入
        await p.waitForFunction(() => window.office?.state?.r1b, null, { timeout: 30000 });
        await p.close();
      });
      await ac("招人・B7 S1：新部門的人停在選座位時，別人坐進那座空桌島的預設位子 → 沒有頁面錯誤、選座卡還在、改選畫面上有的空位；Esc 關掉後重新載入", async () => {
        fs.writeFileSync(HTEAM, JSON.stringify({ departments: [{ name: "研究部", people: [{ id: "kai", name: "Kai", title: "研究員", does: "x", seat: "A-1" }] }] }));
        const p = await openH(H.url), perr = [];
        p.on("pageerror", e => perr.push(e.message));
        const tok = await p.evaluate(() => document.querySelector('meta[name="office-token"]').content);
        const drawn = await p.evaluate(() => window.office.PLAN.seats.map(q => q.code));
        await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Sam"); await p.locator('[data-k="id"]').fill("sam");
        await p.click('#hireModal [data-act="next"]'); await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        assert.equal((await p.locator("#hireSeat .code b").innerText()).trim(), "B-1");   // 行政部還沒有桌島 → 空桌島 B 的第一個位子
        const r = await fetch(H.url + "api/hire", { method: "POST", headers: { origin: H.url.slice(0, -1), "content-type": "application/json", "x-office-token": tok }, body: JSON.stringify({ role: "custom", id: "y2", name: "Y2", dept: "設計部", title: "設計師", does: "x", look: { head: "male-a", body: "male-a", outfit: 0 }, seat: "B-1" }) });
        assert.equal(r.status, 201);
        await p.waitForSelector('.seatchip.taken[data-code="B-1"]', { timeout: 10000 });
        await p.waitForTimeout(500);
        assert.deepEqual(perr, []);
        assert.equal(await p.locator("#hireSeat").isVisible(), true);
        const now = (await p.locator("#hireSeat .code b").innerText()).trim();
        assert.ok(drawn.includes(now) && now !== "B-1", now);   // 改選畫面上有畫出來的空位（不是還沒畫的 C-1）
        assert.equal(await p.locator(`.seatchip.sel[data-code="${now}"]`).count(), 1);
        await Promise.all([p.waitForEvent("load", { timeout: 15000 }), p.keyboard.press("Escape")]);
        await p.waitForFunction(() => window.office?.state?.y2, null, { timeout: 30000 });
        await p.close();
      });
      await ac("招人・B6 R2：捏外型連點 10 次顏色，WebGL buffer 不再一直增加（縮圖、預覽換人時釋放 geometry）", async () => {
        const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
        p.on("pageerror", e => errors.push(`hire R2: ${e.message}`));
        await p.addInitScript(() => { window.__buf = 0; for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) { const c = C.prototype.createBuffer, d = C.prototype.deleteBuffer; C.prototype.createBuffer = function () { window.__buf++; return c.apply(this, arguments); }; C.prototype.deleteBuffer = function (b) { if (b) window.__buf--; return d.apply(this, arguments); }; } });
        await p.goto(H.url); await p.waitForFunction(() => window.office && Object.keys(window.office.state).length >= 2, null, { timeout: 30000 });
        await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Buf"); await p.click('#hireModal [data-act="next"]');
        const clickColour = async k => { await p.locator(`#hireModal [data-outfit="${k}"]`).click(); await p.waitForSelector('#hireModal .opts[data-thumbs="done"]', { timeout: 60000 }); await p.waitForTimeout(300); };
        await p.waitForSelector('#hireModal .opts[data-thumbs="done"]', { timeout: 60000 });
        const n = [];
        for (let k = 0; k < 10; k++) { await clickColour(k % 8); if (k === 1 || k === 9) n.push(await p.evaluate(() => window.__buf)); }
        assert.ok(n[1] - n[0] < 60, `buffer：第 2 次 ${n[0]}、第 10 次 ${n[1]}`);   // 修之前每點一次 +400
        await p.close();
      });
      await ac("招人：id 即時檢查（重複、格式不對）；滿 20 人時＋招人變灰", async () => {
        const p = await openH(H.url);
        await p.click("#hireBtn"); await p.locator('[data-k="id"]').fill("kai");
        assert.match(await p.locator("#idMsg").innerText(), /已經有 kai/);
        await p.locator('[data-k="id"]').fill("Bad Id"); assert.match(await p.locator("#idMsg").innerText(), /小寫英文/);
        await p.close();
        const t = hteam(); t.departments.push({ name: "滿", people: Array.from({ length: 20 - t.departments.flatMap(d => d.people).length }, (_, i) => ({ id: `f${i}`, name: `F${i}`, title: "x", does: "x" })) });
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        const q = await openH(H.url);
        await q.waitForFunction(() => document.querySelector("#hireBtn")?.disabled === true, null, { timeout: 10000 });
        assert.match(await q.locator("#hireBtn").getAttribute("title"), /最多 20 人/);
        await q.close();
      });
    } finally { H.sv.kill(); }
    await ac("招人・OFFICE_READONLY=1：看不到＋招人，資訊卡沒有換座位", async () => {
      fs.writeFileSync(HTEAM, JSON.stringify(legacy));
      const R = await startH({ OFFICE_READONLY: "1" });
      try {
        const p = await openH(R.url);
        assert.equal(await p.locator("#hireBtn").isVisible(), false);
        await p.locator('.tag[data-id="kai"] .name').click(); await p.waitForSelector("#person:not([hidden])");
        assert.equal(await p.locator("#pBody .act-move").count(), 0);
        await p.close();
      } finally { R.sv.kill(); }
    });
    await ac("招人・辦公室全景：3 人、15 人（招人版的 team.json：有 look、seat）", async () => {
      const looks = (n, d) => Array.from({ length: n }, (_, i) => ({ id: `q${d}-${i}`, name: `Q${d}${i}`, title: "x", does: "x", look: { head: ["female-a", "male-c", "female-e", "male-f"][i % 4], body: ["male-b", "female-c", "male-e", "female-b"][(i + d) % 4], outfit: (i + d) % 8, skin: (i * 3 + d) % 4 } }));
      for (const [label, sizes] of [["3", [2, 1]], ["15", [5, 4, 3, 2, 1]]]) {
        const t = { departments: sizes.map((n, d) => ({ name: `部門${d + 1}`, people: looks(n, d) })) };
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        for (const p of t.departments.flatMap(d => d.people).slice(1)) {   // 除了第一個人，大家都有 session（上班、彩色）；第一個人待新人訓練（灰）
          const dir = path.join(hroot, ".claude/projects", path.join(hroot, "agents", p.id).replace(/[^A-Za-z0-9]/g, "-"));
          fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "s.jsonl"), JSON.stringify({ type: "assistant", message: { stop_reason: "end_turn", content: [] }, timestamp: new Date().toISOString() }) + "\n");
        }
        const R = await startH();
        try {
          const p = await openH(R.url);
          await p.waitForFunction(n => document.querySelectorAll(".tag.nosess").length === 1 && document.querySelectorAll(".tag").length === n + 2, sizes.reduce((a, b) => a + b, 0), { timeout: 20000 });
          await p.waitForTimeout(1500); await shot(p, `office-${label}.png`); await p.close();
        } finally { R.sv.kill(); fs.rmSync(path.join(hroot, ".claude"), { recursive: true, force: true }); }
      }
    });
    fs.rmSync(hroot, { recursive: true, force: true });
  }

  await ac("所有頁面都沒有頁面錯誤", async () => assert.deepEqual(errors, []));
} catch (e) {
  results.push(["測試中斷", "FAIL"]); console.log("FAIL 測試中斷\n", e.message);
} finally {
  await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true });
}
const bad = results.filter(r => r[1] !== "ok");
console.log(bad.length ? `office e2e FAIL：${bad.map(r => r[0]).join("、")}` : `office e2e ok（${results.length} 項）`);
process.exit(bad.length ? 1 : 0);
