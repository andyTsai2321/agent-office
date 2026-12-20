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
const ledger = (...a) => execFileSync("python3", [path.join(HERE, "..", "skills/agent-dispatch/scripts/ledger.py"), ...a], { stdio: "pipe", timeout: 60000 });   // 卡住的子程序不會擋住上限（D2）
const writeTeam = v => fs.writeFileSync(TEAM, typeof v === "string" ? v : JSON.stringify(v));
const person = (id, name, title = "Engineer", does = "做事") => ({ id, name, title, does });
// 舊格式的會議（v1：一輪、沒有統整和決議，直接寫計畫）：v2 的會議要決議後才能 plan。舊的測試是測計畫表、批准、膠囊這些畫面，
// 直接寫計畫時先把 meta 的 v、round 拿掉當成舊會議（順便證明舊會議照樣能顯示、批准）。v2 的流程另外測（會議室・v2）
const legacy = run => { const f = path.join(run, "meeting", "meta.json"); try { const m = JSON.parse(fs.readFileSync(f, "utf8")); if (m.v >= 2 && !fs.existsSync(path.join(run, "meeting", "decision.json"))) { delete m.v; delete m.round; fs.writeFileSync(f, JSON.stringify(m)); } } catch {} };
const meetingCli = env => (...a) => { if (a[0] === "plan") legacy(a[1]); return execFileSync(process.execPath, [path.join(HERE, "..", "skills/agent-dispatch/scripts/meeting.mjs"), ...a], { env: { ...process.env, ...env }, stdio: "pipe", timeout: 60000 }).toString(); };
const team = sizes => ({ departments: sizes.map((n, d) => ({ name: `部門${d + 1}`, people: Array.from({ length: n }, (_, i) => person(`p${d}-${i}`, `P${d}${i}`)) })) });
writeTeam({ departments: [] });

// 開一個 server（D1）：port 0 讓系統挑，從「辦公室畫面：http://127.0.0.1:<port>」讀實際的 port；開不起來或中途結束時把 stderr 印出來（審查 meeting-v2 B1-rev1 R3）
const SERVERS = new Set();
const bootServer = env => new Promise((ok, bad) => {
  const sv = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, ...env, OFFICE_PORT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  let err = "", up = false;
  SERVERS.add(sv); sv.on("exit", () => SERVERS.delete(sv));
  sv.stderr.on("data", d => { err += d; });
  sv.stdout.on("data", d => { const m = /辦公室畫面：http:\/\/127\.0\.0\.1:(\d+)/.exec(String(d)); if (m && !up) { up = true; ok({ sv, port: Number(m[1]), url: `http://127.0.0.1:${m[1]}/` }); } });
  sv.on("exit", (c, sig) => { if (!up) return bad(new Error(`server exit ${c}\n${err.slice(-2000)}`)); if (c && sig !== "SIGTERM") console.log(`server 中途結束 ${c}\n${err.slice(-2000)}`); });
});
// 寫入 token 在 HttpOnly cookie（A1）：測試從 node 直接打 API 時，用頁面拿到的 cookie
const cookieH = async (p, url) => (await p.context().cookies(url)).map(c => `${c.name}=${c.value}`).join("; ");
const { sv: server, url: URL } = await bootServer({ OFFICE_TEAM_FILE: TEAM, OFFICE_SESSION_FILE: path.join(tmp, "none.jsonl"), OFFICE_RUNTIME: path.join(tmp, "runtime"), OFFICE_IDENTITY_FILE: path.join(tmp, "IDENTITY.md") });
const browser = await chromium.launch({ channel: "chrome", headless: true });
// 上限（D2）：預設 20 分鐘，E2E_MAX_MIN 可以改。到了就砍掉所有子 server、關瀏覽器、exit 124（以前外面用 perl alarm 包，node 沒被砍到，跑了 1766 秒）
// 卡在 await（逾時、等不到元素）時計時器照樣會跑；同步的子程序（meeting CLI、ledger.py）各自有 60 秒 timeout
const E2E_MAX_MIN = Number(process.env.E2E_MAX_MIN) > 0 ? Number(process.env.E2E_MAX_MIN) : 20;
setTimeout(() => {
  console.log(`office e2e FAIL：超過 ${E2E_MAX_MIN} 分鐘上限，砍掉（已完成 ${results.length} 項）`);
  for (const sv of SERVERS) sv.kill("SIGKILL");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  process.exit(124);   // 瀏覽器走 pipe 連線，node 一結束它就跟著關
}, E2E_MAX_MIN * 60000).unref();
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
// 正向語彙（老闆 2026-11-09、11-10；審查 B4 N5）：畫面上看得到的字（innerText：任務卡、膠囊、通知、會議面板、資訊卡、心情）不出現舊字。
// 「儲存失敗」這類系統錯誤訊息照 總經理 決定保留，不在這張表
const OLD_WORDS = "卡住|出錯|被退回|準備重送";
const oldWords = p => p.evaluate(re => document.body.innerText.match(new RegExp(re, "g")) || [], OLD_WORDS);
// WCAG 對比：sel 選到的每個看得見的字，跟它實際的底色（往上找、半透明的疊起來）比，回傳不到 min 的 [字, 對比]（審查 B4 N1、N2）
const lowContrast = (p, sel, min = 4.5) => p.evaluate(([sel, min]) => {
  const P = s => { let m = s.match(/^rgba?\(([^)]+)\)/); if (m) { const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; }
    m = s.match(/^color\(srgb ([^)]+)\)/); if (m) { const v = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return [v[0] * 255, v[1] * 255, v[2] * 255, v[3] ?? 1]; } return null; };
  const over = (top, bot) => [0, 1, 2].map(i => top[i] * top[3] + bot[i] * (1 - top[3])).concat(1);
  const L = c => { const [r, g, b] = c.slice(0, 3).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const bgOf = el => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = P(getComputedStyle(e).backgroundColor); if (!c) return null; if (c[3] > 0) layers.push(c); if (c[3] >= 1) break; }
    return layers.reverse().reduce((b, t) => over(t, b), [255, 255, 255, 1]); };
  return [...document.querySelectorAll(sel)].filter(e => e.offsetParent && e.textContent.trim()).map(e => {
    const fg = P(getComputedStyle(e).color), bg = bgOf(e); if (!fg || !bg) return [e.textContent.trim(), "量不到：" + getComputedStyle(e).color + "／" + getComputedStyle(e).backgroundColor];
    const a = L(over(fg, bg)), b = L(bg), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); return [e.textContent.trim(), Math.round(r * 100) / 100];
  }).filter(([, r]) => typeof r === "string" || r < min);
}, [sel, min]);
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
  await ac("office-glitches ①：思考紀錄每一行是頭像＋文字（不被招人縮圖的樣式蓋成米色方塊），文字看得到；卡住通知、toast 的小圓點不吃到招人色點的白框（1280、375）", async () => {
    for (const [w, h] of [[1280, 800], [375, 812]]) {
      const p = await open("", w, h);
      await p.evaluate(() => { for (let i = 0; i < 3; i++) window.office.say("atlas", `思考紀錄第 ${i + 1} 行：讀規格、拆任務，接著派給開發部`, i ? "Read" : null); });
      await p.click('.tab[data-v="thoughts"]'); await p.waitForSelector("#v-thoughts.on #thoughts .th");
      const rows = await p.evaluate(() => [...document.querySelectorAll("#thoughts .th")].slice(0, 3).map(r => { const cs = getComputedStyle(r), t = r.querySelector(".mav + div"), tb = t.getBoundingClientRect();
        return { display: cs.display, bg: cs.backgroundColor, h: Math.round(r.getBoundingClientRect().height), wide: r.getBoundingClientRect().width > 200, text: t.innerText.includes("思考紀錄第"), shown: tb.height > 10 && tb.width > 100 }; }));
      assert.equal(rows.length, 3);
      for (const r of rows) {
        assert.equal(r.display, "grid"); assert.equal(r.bg, "rgba(0, 0, 0, 0)", "不是招人縮圖的米色底");
        assert.ok(r.h >= 40 && r.h <= 140, `${w}：一行高 ${r.h}`); assert.ok(r.wide && r.text && r.shown, `${w}：${JSON.stringify(r)}`);
      }
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}：不左右捲`);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-thoughts-${w}.png`) });
      if (w === 1280) assert.deepEqual(await p.evaluate(() => [".stk .dot", ".toast .dot"].map(s => { const d = document.querySelector(s); return d ? getComputedStyle(d).borderTopWidth : "0px"; })), ["0px", "0px"]);
      await p.close();
    }
  });
  await ac("office-glitches ②：外牆柱子的正面、頂面、側面不跟窗台、窗楣、牆共面（共面就會在轉鏡頭時閃）；西北角只有一根柱子", async () => {
    const p = await open();
    const r = await p.evaluate(() => {
      const { scene } = window.office, B = [];
      scene.updateMatrixWorld(true);
      scene.traverse(o => { if (!o.isMesh || o.geometry?.type !== "BoxGeometry" || o.material?.visible === false || o.material?.transparent) return;
        o.geometry.computeBoundingBox(); B.push({ b: o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld), c: o.material.color?.getHexString?.() }); });
      const pillars = B.filter(x => x.b.max.y - x.b.min.y > 3.3), ax = ["x", "y", "z"], bad = [];
      for (const a of pillars) for (const q of B) { if (q === a || q.c === a.c) continue;
        for (const k of ax) for (const side of ["min", "max"]) { if (Math.abs(a.b[side][k] - q.b[side][k]) > 2e-4 || (k === "y" && side === "min")) continue;
          const [u, v] = ax.filter(x => x !== k); if (Math.min(a.b.max[u], q.b.max[u]) - Math.max(a.b.min[u], q.b.min[u]) > 0.01 && Math.min(a.b.max[v], q.b.max[v]) - Math.max(a.b.min[v], q.b.min[v]) > 0.01) bad.push(`${k}.${side}=${a.b[side][k].toFixed(3)}`); } }
      const corner = pillars.filter(x => x.b.min.x < -23.8 && x.b.min.z < -12.8).length;
      return { n: pillars.length, bad: bad.slice(0, 5), corner };
    });
    assert.ok(r.n >= 20, `柱子 ${r.n} 根`); assert.deepEqual(r.bad, []); assert.equal(r.corner, 1);
    await p.close();
  });
  await ac("寫入 token 不在頁面原始碼（A1）：HTML 沒有 64 字的 token、JS 讀不到 cookie（HttpOnly）；瀏覽器帶 cookie、Origin 對 → 寫得進去，沒帶 → 403", async () => {
    const p = await open();
    const html = await (await fetch(URL)).text();
    assert.ok(!/[0-9a-f]{64}/.test(html)); assert.match(html, /<meta name="office-writable" content="1">/);
    assert.equal(await p.evaluate(() => document.cookie), "");
    const ck = await p.context().cookies(URL); assert.equal(ck.length, 1); assert.deepEqual([ck[0].httpOnly, ck[0].sameSite], [true, "Strict"]);
    const st = await p.evaluate(async () => (await fetch("/api/seat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "nobody", seat: "B-1" }) })).status);
    assert.notEqual(st, 403);   // 過了 Origin、cookie 兩道關卡（沒有這個人 → 4xx，但不是 403）
    assert.equal((await fetch(URL + "api/seat", { method: "POST", headers: { origin: URL.slice(0, -1), "content-type": "application/json" }, body: "{}" })).status, 403);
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

  await ac("超過 30 人：多出來的不入座（office-capacity 上限 30），頁面不崩", async () => {
    writeTeam(team([8, 8, 8, 6, 1]));
    const p = await open();
    assert.equal((await ids(p)).length, 32);
    assert.ok(!(await ids(p)).includes("p4-0"));
    await p.close();
  });

  await ac("獨立辦公室：前 12 個 \"office\": true 的人（CTO 等）各坐一間員工辦公室（北牆 O-1、O-2，西翼 O-3～O-6，東翼 O-7～O-12）、不佔桌島座位；第 13 個起標 office 的照常坐桌島；375／1280 名牌不重疊", async () => {
    const t = team(Array(13).fill(1));
    t.departments.unshift({ name: "技術長室", people: [{ ...person("cto", "Theo", "CTO", "技術選型、架構決策"), office: true }] });
    for (let d = 1; d <= 12; d++) t.departments[d].people[0].office = true;   // 再 12 個標 office：員工辦公室 12 間（office-capacity），p11-0 起坐桌島
    writeTeam(t);
    const ppl = ["cto", ...Array.from({ length: 13 }, (_, i) => `p${i}-0`)];
    for (const w of [375, 1280]) {
      const p = await open("", w, w === 375 ? 812 : 800);
      assert.deepEqual(await ids(p), ["atlas", ...ppl, "owner"].sort());
      const r = await p.evaluate(ppl => { const { AGENTS: A, PLAN } = window.office;
        return ppl.map(id => [id, !!A[id].office, PLAN.people[id].room.replace(/-.*|[A-H]$/, ""), PLAN.people[id].seat.startsWith("O-") ? PLAN.people[id].seat : "-"]).concat([["role", A.cto.role]]); }, ppl);
      assert.deepEqual(r, [...ppl.slice(0, 12).map((id, i) => [id, true, "exec", `O-${i + 1}`]), ["p11-0", false, "island", "-"], ["p12-0", false, "island", "-"], ["role", "技術長室"]]);
      assert.deepEqual((await overlaps(p)).out, [], `${w}px 名牌重疊`);
      if (SHOTS && w === 1280) await p.screenshot({ path: path.join(SHOTS, "office-cto.png") });
      await p.close();
    }
  });
  // T1：老闆、總經理有獨立辦公室（北牆第 3、4 間）；沒有專注室、電話間、電話亭、前排白桌
  const inRoom = (p, id, who) => p.evaluate(([id, who]) => { const { PLAN, AGENTS } = window.office, r = PLAN.rooms.find(x => x.id === id), [x, z] = AGENTS[who].home;
    return x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1; }, [id, who]);
  await ac("T1 老闆、總經理辦公室：範本狀態（空 team.json）是老闆、總經理＋6 間空辦公室（西翼 O-5、O-6 在手機上也看得到）；門牌看得到；沒有專注室、電話間、電話亭；375／1280／2560 名牌不重疊", async () => {
    writeTeam({ departments: [] });
    for (const [w, h] of [[375, 812], [1280, 800], [2560, 1440]]) {
      const p = await open("", w, h);
      const tags = await p.evaluate(() => [...document.querySelectorAll(".room-tag")].map(e => e.textContent));
      for (const t of ["老闆", "Atlas・總經理", ...[1, 2, 3, 4, 5, 6].map(n => `空辦公室 O-${n}`), "咖啡吧"]) assert.ok(tags.includes(t), `${w}px 少了門牌 ${t}：${tags}`);
      // R3 A：西翼最南的 O-5、O-6 在手機上也要在畫面裡、不躲在左邊的名冊後面（預設鏡頭對準樓層中心）。
      // 門牌擠在一起時照常讓位（declutter），所以量的是門牌「該在的位置」：暫時拿掉 hid 量一次再放回去
      const west = await p.evaluate(() => { const rail = document.querySelector(".rail").getBoundingClientRect(), st = document.querySelector(".stage").getBoundingClientRect();
        return ["O-5", "O-6"].map(c => { const e = [...document.querySelectorAll(".room-tag")].find(x => x.textContent === `空辦公室 ${c}`), hid = e.classList.contains("hid");
          e.classList.remove("hid"); const r = e.getBoundingClientRect(); if (hid) e.classList.add("hid");
          return [c, r.left >= rail.right || r.top >= rail.bottom, r.left >= st.left && r.right <= st.right && r.top >= st.top && r.bottom <= st.bottom]; }); });
      assert.deepEqual(west, [["O-5", true, true], ["O-6", true, true]], `${w}px 西翼的位置在名冊後面或畫面外`);
      // 往西挪不能把東邊切掉：會議室、休息區的門牌也要在畫面裡
      assert.deepEqual(await p.evaluate(() => { const st = document.querySelector(".stage").getBoundingClientRect();
        return [...document.querySelectorAll(".room-tag")].filter(e => /會議室|休息區|Atlas・總經理/.test(e.textContent)).map(e => { const hid = e.classList.contains("hid"); e.classList.remove("hid"); const r = e.getBoundingClientRect(); if (hid) e.classList.add("hid");
          return r.left >= st.left && r.right <= st.right ? null : e.textContent; }).filter(Boolean); }), [], `${w}px 東邊的門牌被切掉`);
      assert.ok(!/專注室|電話間|電話亭/.test(await p.evaluate(() => document.body.innerText + [...document.querySelectorAll(".room-tag")].map(e => e.textContent).join())), "還有專注室／電話間／電話亭");
      assert.ok(await inRoom(p, "exec-owner", "owner") && await inRoom(p, "exec-atlas", "atlas"), "老闆、總經理不在自己的辦公室");
      assert.deepEqual((await overlaps(p)).out, [], `${w}px 名牌重疊`);
      if (SHOTS && w === 1280) await p.screenshot({ path: path.join(SHOTS, "T1-template-3d.png") });
      await p.close();
    }
  });
  await ac("員工辦公室 6 間（R3 A 西翼）：O-1 Felix、O-2 Hazel、舊資料寫 O-3／O-4 的 Milo、Oscar 照新規則坐進西翼、O-5／O-6 空著；老闆、總經理不動；375／1280 名牌不重疊；2D 沒有白色方塊；3D 和 2D 截圖", async () => {
    writeTeam({ departments: [{ name: "客服部", people: [{ ...person("support-agent", "Felix", "Legal Counsel"), seat: "O-1", office: true }] }, { name: "採購部", people: [{ ...person("buyer-agent", "Hazel", "CFO"), seat: "O-2", office: true }] },
      { name: "技術長室", people: [{ ...person("arch-agent", "Milo", "CTO"), seat: "O-3" }] }, { name: "市場部", people: [{ ...person("sales-agent", "Oscar", "市場分析"), seat: "o4" }] },   // 舊資料：沒寫 office、O4 寫法
      { name: "開發部", people: [person("eng-agent", "Rex")] }] });
    for (const [w, h] of [[375, 812], [1280, 800]]) {
      const p = await open("", w, h);
      const r = await p.evaluate(() => { const { PLAN } = window.office; return ["support-agent", "buyer-agent", "arch-agent", "sales-agent"].map(id => [PLAN.people[id].room, PLAN.people[id].seat]); });
      assert.deepEqual(r, [["exec-support-agent", "O-1"], ["exec-buyer-agent", "O-2"], ["exec-arch-agent", "O-3"], ["exec-sales-agent", "O-4"]]);
      for (const id of ["support-agent", "buyer-agent", "arch-agent", "sales-agent"]) assert.ok(await inRoom(p, `exec-${id}`, id), `${id} 不在自己的辦公室`);
      assert.ok(await inRoom(p, "exec-owner", "owner") && await inRoom(p, "exec-atlas", "atlas"));
      const tags = await p.evaluate(() => [...document.querySelectorAll(".room-tag")].map(e => e.textContent));
      for (const t of ["Felix・客服部", "Hazel・採購部", "Milo・技術長室", "Oscar・市場部", "空辦公室 O-5", "空辦公室 O-6", "老闆", "Atlas・總經理"]) assert.ok(tags.includes(t), `${w}px 少了門牌 ${t}：${tags}`);
      assert.deepEqual(tags.filter(t => t.startsWith("空辦公室")).sort(), [5, 6, 7, 8, 9, 10, 11, 12].map(n => `空辦公室 O-${n}`).sort());   // 東翼 O-7～O-12 也空著
      assert.deepEqual((await overlaps(p)).out, [], `${w}px 名牌重疊`);
      if (w === 375) { await p.close(); continue; }
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T4-six-3d.png") });
      await p.click('[data-mode="2d"]'); await p.waitForTimeout(1500);
      assert.deepEqual((await overlaps(p)).out, [], "2D 名牌重疊");
      // 設計師 R3：點擊用的隱形方塊（visible: false）在 2D 不能換成看得見的材質（以前會變白色大方塊）
      assert.deepEqual(await p.evaluate(() => { const bad = []; window.office.scene.traverse(o => { if (o.isMesh && o.userData.mat3d?.visible === false && o.material.visible !== false) bad.push(o.name || o.uuid.slice(0, 8)); }); return bad; }), [], "2D 有白色方塊");
      assert.ok(await p.evaluate(() => { let n = 0; window.office.scene.traverse(o => { if (o.isMesh && o.userData.mat3d?.visible === false) n++; }); return n; }) > 0, "沒找到隱形方塊（測試失效）");
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T4-six-2d.png") });
      await p.close();
    }
  });
  // ---------- 辦公室擴編（office-capacity T1）：30 人、12 間員工辦公室全坐滿；假名 ----------
  const capTeam = n => { const boss = Array.from({ length: 12 }, (_, i) => ({ ...person(`bx${i}`, `Bx${i}`, "主管"), seat: `O-${i + 1}`, office: true }));
    const rest = Array.from({ length: n - 12 }, (_, i) => person(`cw${i}`, `Cw${i}`)); return { departments: [{ name: "示範部", people: boss }, ...[0, 1, 2].map(d => ({ name: `樣品${d + 1}部`, people: rest.slice(d * 8, d * 8 + 8) })).filter(d => d.people.length)] }; };
  const frameMs = p => p.evaluate(async () => { let n = 0; const t0 = performance.now(); while (performance.now() - t0 < 3000) { await new Promise(r => requestAnimationFrame(r)); n++; } return +((performance.now() - t0) / n).toFixed(1); });
  await ac("擴編：30 人入座、12 間員工辦公室都有人且門牌在畫面裡（3D、2D；375、1280）；東翼的人在自己的房間；名牌不重疊；20 人和 30 人的每幀時間", async () => {
    const ms = {};
    for (const n of [20, 30]) {
      writeTeam(capTeam(n));
      for (const [w, h] of [[1280, 800], [375, 812]]) {
        const p = await open("", w, h);
        if (n === 20) { if (w === 1280) ms[20] = await frameMs(p); await p.close(); continue; }
        assert.equal(await p.evaluate(() => Object.keys(window.office.PLAN.people).length), 30);
        for (let i = 0; i < 12; i++) assert.ok(await inRoom(p, `exec-bx${i}`, `bx${i}`), `bx${i} 不在 O-${i + 1}`);
        assert.deepEqual(await p.evaluate(() => window.office.PLAN.rooms.filter(r => r.side === "E").map(r => [r.code, r.kind])), [7, 8, 9, 10, 11, 12].map(k => [`O-${k}`, "exec"]));
        for (const mode of ["3d", "2d"]) {
          if (mode === "2d") { await p.click('[data-mode="2d"]'); await p.waitForTimeout(1500); }
          // 12 間的門牌都在 3D 畫面裡、不躲在名冊後面（擠在一起時照常讓位，所以量「該在的位置」）
          const off = await p.evaluate(() => { const rail = document.querySelector(".rail").getBoundingClientRect(), st = document.querySelector(".stage").getBoundingClientRect();
            return Array.from({ length: 12 }, (_, i) => `Bx${i}・示範部`).map(t => { const e = [...document.querySelectorAll(".room-tag")].find(x => x.textContent === t); if (!e) return t + " 沒有門牌";
              const hid = e.classList.contains("hid"); e.classList.remove("hid"); const r = e.getBoundingClientRect(); if (hid) e.classList.add("hid");
              return r.left >= st.left && r.right <= st.right && r.top >= st.top && r.bottom <= st.bottom && (r.left >= rail.right || r.top >= rail.bottom) ? null : `${t} [${[r.left, r.top, r.right, r.bottom].map(Math.round)}] 畫面 [${[st.left, st.top, st.right, st.bottom].map(Math.round)}] 名冊 [${[rail.right, rail.bottom].map(Math.round)}]`; }).filter(Boolean); });
          assert.deepEqual(off, [], `${w} ${mode}：門牌在畫面外或名冊後面`);
          assert.deepEqual((await overlaps(p)).out, [], `${w} ${mode} 名牌重疊`);
          if (w === 1280 && mode === "3d") ms[30] = await frameMs(p);
          if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `capacity-${w}-${mode}.png`) });
        }
        await p.close();
      }
    }
    console.log(`     每幀（1280、3D、3 秒平均）：20 人 ${ms[20]} ms、30 人 ${ms[30]} ms`);
    assert.ok(ms[30] <= ms[20] * 1.5 + 2, `30 人每幀 ${ms[30]} ms，比 20 人 ${ms[20]} ms 慢太多`);
  });
  for (const k of [1, 2, 3]) await ac(`T1 示範模式（第 ${k} 次）：總經理去找老闆時，停在老闆辦公室裡（B1 F3、B2 N3）`, async () => {
    writeTeam({ departments: [] });
    const p = await open("?demo");
    await p.waitForFunction(() => { const { state: S, PLAN } = window.office, s = S.atlas, m = PLAN.spots.meet;
      return s && s.target && s.target.x === m[0] && s.target.z === m[1] && !s.moving; }, null, { timeout: 60000, polling: 100 });
    const r = await p.evaluate(() => { const { state: S, PLAN } = window.office, x = S.atlas.root.position.x, z = S.atlas.root.position.z, o = PLAN.rooms.find(r => r.id === "exec-owner");
      return { x, z, in: x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1, d: Math.hypot(x - PLAN.lead.owner[0], z - PLAN.lead.owner[1]) }; });
    assert.ok(r.in && r.d <= 1.5, JSON.stringify(r));
    if (SHOTS && k === 1) {   // 截總經理名牌附近（看得到老闆辦公室的桌子、圓桌，判斷有沒有穿模）
      await p.waitForTimeout(600); const b = await p.locator('.tag[data-id="atlas"] .name').boundingBox();
      await p.screenshot({ path: path.join(SHOTS, "T1-demo-meet.png"), clip: { x: Math.max(0, b.x - 200), y: Math.max(0, b.y - 140), width: 420, height: 300 } }); }
    await p.close();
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

  await ac("★2 任務卡（R1 A）：人多時（15 人：12 人有任務、其中 2 人卡住，4 人在用工具、2 人在閒聊、Atlas 在等）名牌、任務卡（含第二行）、泡泡、會議標籤、Atlas 的等、區域標籤兩兩不重疊；卡住的人排第 0：1280 一個都不藏（1280、375）", async () => {
    writeTeam(team([4, 4, 4, 3]));
    const ids = [0, 1, 2, 3].flatMap(d => Array.from({ length: d < 3 ? 4 : 3 }, (_, i) => `p${d}-${i}`)), run = path.join(RUNS, "e2e-busy");
    const titles = ["首頁改版", "把登入頁的錯誤訊息改清楚一點", "週報", "API 文件補上分頁參數的說明", "測試", "定價頁 A/B", "客服回覆範本", "資料庫備份腳本", "圖", "部署流程寫成文件", "新人訓練清單", "競品比較表"];
    ledger("init", run, "--objective", "e2e");
    ids.slice(0, 12).forEach((id, i) => ledger("update", run, `T${i + 1}`, "sent", "--worker", id, "--title", titles[i]));
    ledger("update", run, "T2", "blocked", "--reason", "等設計稿"); ledger("update", run, "T7", "blocked", "--reason", "等老闆給金鑰");
    try {
      for (const [w, h] of [[1280, 820], [375, 812]]) {
        const p = await open("", w, h);
        await p.waitForFunction(n => document.querySelectorAll(".tag .st:not([hidden])").length >= n, 12, { timeout: 20000 });
        await p.evaluate(ids => { const o = window.office; ["p0-0", "p1-0", "p2-1", "p3-0"].forEach((id, i) => o.say(id, ["app/page.tsx", "docs/api.md", "npm test", "README.md"][i], ["Write", "Edit", "Bash", "Read"][i])); o.say(ids[12], "午安"); o.say(ids[13], "要不要喝咖啡"); o.setWait("owner"); }, ids);
        await p.waitForTimeout(1500);
        const r = await p.evaluate(() => {
          const vis = el => el && el.offsetParent && !el.hidden && (!el.classList.contains("bubble") || el.classList.contains("show")), R = el => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }, parts = [];
          for (const t of document.querySelectorAll(".tag[data-id]")) for (const c of [".wait", ".bubble", ".mt", ".st", ".name"]) { const el = t.querySelector(c); if (vis(el)) parts.push([t.dataset.id + c, R(el)]); }
          for (const el of document.querySelectorAll(".room-tag")) if (vis(el)) parts.push(["room:" + el.textContent, R(el)]);
          const ov = [], hit = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
          for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (parts[i][0].split(".")[0] !== parts[j][0].split(".")[0] && hit(parts[i][1], parts[j][1])) ov.push(`${parts[i][0]}×${parts[j][0]}`);
          const blocked = [...document.querySelectorAll(".tag .st.blocked:not([hidden])")].map(e => e.closest(".tag"));
          return { ov, n: parts.length, cards: parts.filter(p => p[0].endsWith(".st")).length, tl: document.querySelectorAll(".tag .st .tl").length, blocked: blocked.length, blockedHidden: blocked.filter(t => t.classList.contains("hid")).map(t => t.dataset.id) };
        });
        assert.deepEqual(r.ov, [], `${w}：重疊 ${JSON.stringify(r)}`);
        if (w === 1280) assert.deepEqual([r.blocked, r.blockedHidden], [2, []], `${w}：卡住的人被藏了 ${JSON.stringify(r)}`);   // 手機上卡住的人跟老闆、Atlas 擠在一起時，同一級只能留一個（不重疊優先）
        // 有量到任務卡、第二行：1280 才有（office-polish：手機上工作中的人是小名牌，卡住的人跟老闆、Atlas 擠在一起時讓位），手機改看名冊外圈
        if (w === 1280) assert.ok(r.cards >= 1 && r.tl >= 1, JSON.stringify(r));
        else assert.deepEqual(await p.evaluate(() => ["p0-1", "p1-2"].filter(id => !document.querySelector(`.rail [data-id="${id}"]`)?.classList.contains("ask"))), [], "手機：卡住的人名冊要亮");
        console.log(`     ${w} 被藏 ${await p.evaluate(() => document.querySelectorAll(".tag.hid").length)} 人／每幀 ${await p.evaluate(async () => { let n = 0; const t0 = performance.now(); while (performance.now() - t0 < 2000) { await new Promise(r => requestAnimationFrame(r)); n++; } return ((performance.now() - t0) / n).toFixed(1); })} ms（N8）`);
        assert.deepEqual(await p.evaluate(() => { const h = window.office.boxHit; return [h([0, 0, 10, 10], [10, 0, 20, 10]), h([0, 0, 10, 10], [9.6, 0, 20, 10]), h([0, 0, 10, 10], [7, 0, 20, 10])]; }), [false, false, true], "貼邊（交疊不到 1px）不算重疊，疊 1px 以上才算（B3 N1）");   // 有量到任務卡、第二行（手機上大部分名牌會讓位）
        if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T2-busy-${w}.png`) });
        await p.close();
      }
    } finally { ledger("update", run, "--run", "cancelled"); }
  });

  await ac("office-polish A／B：等驗收只剩小名牌（燈＋aria-label 有全文）、工作中是大泡泡；等你（Atlas 等你回覆、blocked、transport_failed）三個：1280 都看得到、375 被擋的人名冊一定亮；header 等你 2 件；滑過展開 2 秒內自己和鄰居的 .hid 都不變；reduced motion 沒有動畫", async () => {
    writeTeam(team([3, 3]));
    const run = path.join(RUNS, "e2e-polish");
    ledger("init", run, "--objective", "e2e");
    ledger("update", run, "T1", "sent", "--worker", "p0-0", "--title", "做首頁"); ledger("update", run, "T1", "working");
    ledger("update", run, "T2", "sent", "--worker", "p0-1", "--title", "寫週報"); ledger("update", run, "T2", "submitted");
    ledger("update", run, "T3", "sent", "--worker", "p1-0", "--title", "定價頁"); ledger("update", run, "T3", "blocked", "--reason", "等你決定定價");
    ledger("update", run, "T4", "sent", "--worker", "p0-2", "--title", "部署"); ledger("update", run, "T4", "transport_failed", "--reason", "session 沒回");   // 兩個等你的人不坐隔壁：隔壁的話同一級只能留一個（座位距離比泡泡窄），靠名冊後備
    try {
      for (const [w, h] of [[1280, 820], [375, 812]]) {
        const p = await open("", w, h);
        await p.waitForFunction(() => ["p1-0", "p0-2"].every(id => document.querySelector(`.tag[data-id="${id}"]`)?.dataset.lt === "ask"), null, { timeout: 20000 });
        await p.evaluate(() => window.office.setWait("owner")); await p.waitForTimeout(1200);
        const r = await p.evaluate(() => {
          const T = id => document.querySelector(`.tag[data-id="${id}"]`), vis = el => !!el && !!el.offsetParent && getComputedStyle(el).display !== "none";
          return {
            wait: [T("p0-1").dataset.lt, T("p0-1").classList.contains("big"), vis(T("p0-1").querySelector(".st")), T("p0-1").querySelector(".name").getAttribute("aria-label")],
            work: [T("p0-0").dataset.lt, T("p0-0").classList.contains("big")],
            asks: ["atlas", "p1-0", "p0-2"].map(id => ({ id, lt: T(id).dataset.lt, hid: T(id).classList.contains("hid"), rail: document.querySelector(`.rail [data-id="${id}"]`).classList.contains("ask") })),
            wy: document.getElementById("wyBtn").innerText.trim(),
          };
        });
        assert.deepEqual(r.wait, ["wait", false, false, "P01・Engineer，等 Atlas 驗收 T2"], `${w}：等驗收 ${JSON.stringify(r)}`);
        assert.deepEqual(r.work, ["work", w > 560], `${w}：工作中（手機是小名牌＋綠燈） ${JSON.stringify(r)}`);
        assert.deepEqual(r.asks.map(a => [a.id, a.lt, a.rail]), [["atlas", "ask", true], ["p1-0", "ask", true], ["p0-2", "ask", true]], JSON.stringify(r));
        if (w === 1280) assert.deepEqual(r.asks.filter(a => a.hid), [], `1280：等你的人被藏了 ${JSON.stringify(r)}`);
        assert.equal(r.wy, "等你 2 件");
        // 沒有 session 的人在等你：名冊外圈畫出來是琥珀色，不被 .off 的灰階、變淡蓋掉（審查 B3 R1；查實際算出來的樣式，不只查 class）
        assert.deepEqual(await p.evaluate(() => ["p1-0", "p0-2"].map(id => { const r = document.querySelector(`.rail [data-id="${id}"]`), av = r.querySelector(".av"); return [id, r.classList.contains("off"), getComputedStyle(r).opacity, getComputedStyle(av).filter, getComputedStyle(av, "::after").backgroundColor, /245, 158, 11/.test(getComputedStyle(av).boxShadow)]; })),
          [["p1-0", true, "1", "none", "rgb(245, 158, 11)", true], ["p0-2", true, "1", "none", "rgb(245, 158, 11)", true]], `${w}：名冊外圈被蓋掉`);
        if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `polish-wait-${w}.png`) });
        if (w === 1280) {
          // 滑過：小名牌展開成大泡泡；2 秒內每一幀自己和每個鄰居的 .hid 都不變（B1 M4）
          const hidOf = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".tag[data-id]")].map(t => [t.dataset.id, t.classList.contains("hid")])));
          const before = await hidOf();
          const hv = await p.evaluate(() => [...document.querySelectorAll(".tag[data-id]")].find(t => /^p/.test(t.dataset.id) && !t.classList.contains("big") && !t.classList.contains("hid"))?.dataset.id);   // 看得到的小名牌（哪一個被讓位看視角）
          assert.ok(hv, "1280 沒有看得到的小名牌");
          const box = await p.locator(`.tag[data-id="${hv}"] .name`).boundingBox();
          await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await p.waitForFunction(id => document.querySelector(`.tag[data-id="${id}"]`).classList.contains("peek"), hv);
          const flips = await p.evaluate(async b => { const seen = new Set(); const t0 = performance.now(); while (performance.now() - t0 < 2000) { await new Promise(r => requestAnimationFrame(r)); for (const t of document.querySelectorAll(".tag[data-id]")) if (t.classList.contains("hid") !== b[t.dataset.id]) seen.add(t.dataset.id); } return [...seen]; }, before);
          assert.deepEqual(flips, [], "滑過展開時有人的 .hid 變了");
          assert.equal(await p.locator(`.tag[data-id="${hv}"] .hd`).isVisible(), true, "展開後要看得到職稱那一行");
          if (hv === "p0-1") assert.equal(await p.locator('.tag[data-id="p0-1"] .st').isVisible(), true, "展開後要看得到「等 Atlas 驗收」");
          if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "polish-hover-1280.png") });
          await p.mouse.move(5, 5); await p.waitForFunction(id => !document.querySelector(`.tag[data-id="${id}"]`).classList.contains("peek"), hv);
        }
        await p.close();
      }
      const q = await open("", 1280, 820); await q.emulateMedia({ reducedMotion: "reduce" });
      assert.deepEqual(await q.evaluate(() => { const t = document.querySelector('.tag[data-id="p1-0"]'); return [getComputedStyle(t.querySelector(".pl")).transitionDuration.split(",").every(d => parseFloat(d) === 0), getComputedStyle(t.querySelector(".hd"), "::before").animationName]; }), [true, "none"], "reduced motion 要關掉動畫");
      await q.close();
    } finally { ledger("update", run, "--run", "cancelled"); }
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

  // 點泡泡看要你回什麼（老闆 2026-11-12）：另開一個 server，Atlas 的 session 紀錄是自己寫的假檔（時間都放在 1 分鐘前，馬上就判得出來）
  await ac("點「💬 等你回覆」開卡片：wrap_up 的 ask 在最上面、按鈕文字當選項、下面是回覆（跳脫、不執行）；點名牌也開；375 底部卡片；純報告時頭上不顯示等你回覆、點名牌是資訊卡；等權限卡寫工具和說明；回了話卡片變「現在沒有在等你」", async () => {
    const WSES = path.join(tmp, "wait-session.jsonl"), T = () => new Date(Date.now() - 60000).toISOString();
    const rec = o => fs.appendFileSync(WSES, JSON.stringify({ timestamp: T(), ...o }) + "\n");
    const U = content => rec({ type: "user", message: { content } }), A = (...content) => rec({ type: "assistant", message: { content } });
    U("幫我看一下 T1"); A({ type: "tool_use", id: "wu1", name: "mcp__ccd_turn__wrap_up", input: { recap: "r", ask: "要先修哪一個？", actions: [{ label: "先修 N1" }, { action: "commit", label: "全部一起" }] } });
    U([{ type: "tool_result", tool_use_id: "wu1", content: "ok" }]); A({ type: "thinking", thinking: "內心戲不能出現" });
    A({ type: "text", text: "T1 有兩個問題：\n\n- **N1** 訊息寫錯\n- N2 <img src=x onerror=\"window.__xss=1\">\n\n要先修哪一個？" });
    const { sv, url: WURL } = await bootServer({ OFFICE_TEAM_FILE: TEAM, OFFICE_SESSION_FILE: WSES, OFFICE_RUNTIME: path.join(tmp, "wait-rt"), OFFICE_IDENTITY_FILE: path.join(tmp, "IDENTITY.md") });
    try {
      const api = await (await fetch(WURL + "api/wait")).json();
      assert.deepEqual([api.state, api.question, api.options], ["owner", "要先修哪一個？", ["先修 N1", "全部一起"]]);
      assert.ok(!JSON.stringify(api).includes("內心戲") && !JSON.stringify(api).includes(os.homedir()));
      const openW = async (w, h) => { const p = await browser.newPage({ viewport: { width: w, height: h } }); p.on("pageerror", e => errors.push(`wait ${w}: ${e.message}`)); await p.goto(WURL);
        await p.waitForFunction(() => document.querySelector('.tag[data-id="atlas"] .wait:not([hidden])'), null, { timeout: 30000 }); await p.waitForTimeout(1200); return p; };
      const card = p => p.locator(".wtc");
      let p = await openW(1280, 800);
      assert.equal(await p.locator('.tag[data-id="atlas"] .wait').innerText(), "💬 等你回覆");
      await p.click('.tag[data-id="atlas"] .wait');
      await p.waitForFunction(() => /要先修哪一個/.test(document.querySelector(".wtc:not([hidden])")?.textContent || ""));
      const txt = await card(p).innerText();
      assert.match(txt, /Atlas 問你\s*要先修哪一個？[\s\S]*先修 N1[\s\S]*全部一起[\s\S]*他的回覆[\s\S]*N1[\s\S]*訊息寫錯[\s\S]*到 Desktop 的 Atlas 對話打字回覆/);
      assert.match(txt, /<img src=x/);   // 原字顯示
      assert.equal(await card(p).locator("img").count(), 0); assert.equal(await p.evaluate(() => window.__xss), undefined);
      assert.ok(!/內心戲/.test(txt));
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T1-wait-owner-1280.png") });
      await p.keyboard.press("Escape"); assert.equal(await card(p).isHidden(), true);
      await p.click('.tag[data-id="atlas"] .name');   // 點名牌也開這張（不是資訊卡）
      await p.waitForSelector(".wtc:not([hidden])"); assert.equal(await p.locator("#person").isVisible(), false);
      // 審查 B1 N2：跟資訊卡、書架互斥（開一個就關另一個）
      const vis = () => p.evaluate(() => ({ wt: !document.querySelector(".wtc").hidden, person: !document.querySelector("#person").hidden, shelf: !document.querySelector("#shelf").hidden }));
      await p.click('.tag[data-id="owner"] .name'); await p.waitForSelector("#person:not([hidden])");
      assert.deepEqual(await vis(), { wt: false, person: true, shelf: false });
      await p.click('.tag[data-id="atlas"] .wait'); await p.waitForSelector(".wtc:not([hidden]) .wt-q");
      assert.deepEqual(await vis(), { wt: true, person: false, shelf: false });
      await p.click("#shelfBtn"); await p.waitForSelector("#shelf:not([hidden])");
      assert.deepEqual(await vis(), { wt: false, person: false, shelf: true });
      await p.click('.tag[data-id="atlas"] .wait'); await p.waitForSelector(".wtc:not([hidden]) .wt-q");
      assert.deepEqual(await vis(), { wt: true, person: false, shelf: false });
      await p.close();
      p = await openW(375, 812);
      await p.click('.tag[data-id="atlas"] .wait'); await p.waitForFunction(() => /要先修哪一個/.test(document.querySelector(".wtc:not([hidden])")?.textContent || ""));
      const b = await card(p).boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 376 && b.y + b.height <= 813, `375：卡片超出畫面 ${JSON.stringify(b)}`);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T1-wait-owner-375.png") });
      await p.close();
      // 卡片開著時老闆回了、總經理只回報告：卡片變「現在沒有在等你」，頭上不顯示等你回覆
      p = await openW(1280, 800);
      await p.click('.tag[data-id="atlas"] .wait'); await p.waitForSelector(".wtc:not([hidden]) .wt-q");
      U("先修 N1"); A({ type: "text", text: "N1 修好了，已 commit（abc1234）。" });
      await p.waitForFunction(() => document.querySelector('.tag[data-id="atlas"] .wait').hidden, null, { timeout: 15000 });
      await p.waitForFunction(() => /現在沒有在等你/.test(document.querySelector(".wtc")?.textContent || ""), null, { timeout: 5000 });
      assert.equal((await (await fetch(WURL + "api/wait")).json()).state, null);
      await p.keyboard.press("Escape"); await p.waitForTimeout(400);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T1-wait-report-none.png") });
      await p.click('.tag[data-id="atlas"] .name'); await p.waitForSelector("#person:not([hidden])");   // 沒在等：點名牌是一般資訊卡
      assert.equal(await card(p).isHidden(), true);
      await p.keyboard.press("Escape");
      // 等權限：工具名＋Bash 的 description
      U("跑一下測試"); A({ type: "tool_use", id: "b1", name: "Bash", input: { command: "node dashboard/office.e2e.mjs", description: "跑辦公室 e2e" } });
      await p.waitForFunction(() => document.querySelector('.tag[data-id="atlas"] .wait.perm:not([hidden])'), null, { timeout: 15000 });
      await p.click('.tag[data-id="atlas"] .wait'); await p.waitForFunction(() => /跑辦公室 e2e/.test(document.querySelector(".wtc:not([hidden])")?.textContent || ""));
      assert.match(await card(p).innerText(), /在等你批准權限[\s\S]*要用的工具\s*Bash[\s\S]*跑辦公室 e2e[\s\S]*按「允許」或「拒絕」/);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T1-wait-perm-1280.png") });
      await p.close();
    } finally { sv.kill(); }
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
    await p.click('.rail [data-id="product"]'); await p.waitForFunction(() => document.querySelector("#person .moodbtn")); await p.click("#person .moodbtn");   // 示範資料的心情（等回覆）＋原因
    assert.match(await p.locator("#person").innerText(), /⏳ 等回覆[\s\S]*等老闆拍板：定價頁/);
    assert.deepEqual(await oldWords(p), [], "示範畫面上還有舊字（B4 N5）");
    await p.keyboard.press("Escape");
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "office-demo.png") });
    await p.close();
  });

  await ac("窗外景（R4）：預設 C1；工具列「窗外」選 C2／A／B／C1 都換得過去、只留一份遠景；重新整理後維持；?view= 只看這一次；三個時段（?t=、?now= 過渡）；LED 白天和 2D 不畫；手機 375 從下面滑上來；名牌不重疊；換 10 次資源不會越來越多（印出 fps、geometries、textures）", async () => {
    writeTeam({ departments: [] });
    const viewIs = (p, id) => p.waitForFunction(id => window.office.view() === id, id, { timeout: 15000 });
    const info = p => p.evaluate(() => { const { scene, renderer } = window.office; let groups = 0, meshes = 0, led = 0, ledOn = 0;
      scene.traverse(o => { if (o.name === "view") { groups++; o.traverse(m => { if (m.isMesh) { meshes++; if (m.userData.led) { led++; if (m.visible && m.material.visible) ledOn++; } } }); } });
      return { groups, meshes, led, ledOn, geo: renderer.info.memory.geometries, tex: renderer.info.memory.textures, sky: scene.background?.isTexture === true }; });
    const p = await open("?t=day", 1280, 800);
    await viewIs(p, "C1");
    let i0 = await info(p);
    assert.ok(i0.groups === 1 && i0.sky && i0.meshes > 0 && i0.meshes <= 16 && i0.ledOn === 0, `C1 白天：${JSON.stringify(i0)}`);   // 合併後只有十來個 mesh；白天不畫 LED
    await p.click("#viewBtn");
    assert.equal(await p.locator("#viewPanel").isVisible(), true);
    assert.deepEqual(await p.locator("#viewPanel [data-view]").evaluateAll(es => es.map(e => [e.dataset.view, e.getAttribute("aria-pressed")])), [["C1", "true"], ["C2", "false"], ["A", "false"], ["B", "false"]]);
    assert.match(await p.locator("#viewPanel").innerText(), /預設[\s\S]*現在是 白天・選好的記在這台瀏覽器/);
    assert.equal(await p.locator("#viewPanel img").evaluateAll(es => es.filter(e => !e.complete || !e.naturalWidth).length), 0, "縮圖沒載到");
    for (const id of ["C2", "A", "B", "C1"]) { await p.click(`#viewPanel [data-view="${id}"]`); await viewIs(p, id); const x = await info(p); assert.ok(x.groups === 1 && x.meshes <= 20, `${id}：${JSON.stringify(x)}`); }
    assert.equal(await p.locator("#viewPanel").isVisible(), true, "點一張就換，面板不用關");
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T5-picker-1280.png") });
    await p.keyboard.press("Escape"); assert.equal(await p.locator("#viewPanel").isVisible(), false);
    // B3 N2 鍵盤：Enter 打開 → 焦點在選中的卡；Tab 到下一張、Enter 換 → 重畫後焦點還在那張卡
    const focusView = () => p.evaluate(() => document.activeElement?.dataset?.view || document.activeElement?.tagName);
    await p.focus("#viewBtn"); await p.keyboard.press("Enter"); assert.equal(await focusView(), "C1");
    await p.keyboard.press("Tab"); assert.equal(await focusView(), "C2");
    await p.keyboard.press("Enter"); await viewIs(p, "C2"); assert.equal(await focusView(), "C2");
    await p.keyboard.press("Escape"); await p.evaluate(() => window.office.setView("C1")); await viewIs(p, "C1");
    // 效能：換 10 次（四個輪流）回到 C1，geometries、textures 回到同樣的數字（舊主題有釋放）
    const ids = ["C2", "A", "B", "C1"];
    for (let n = 0; n < 10; n++) await p.evaluate(id => window.office.setView(id), ids[n % 4]);
    await p.evaluate(() => window.office.setView("C1")); await viewIs(p, "C1"); await p.waitForTimeout(500);
    const i1 = await info(p);
    assert.ok(i1.geo <= i0.geo && i1.tex <= i0.tex, `換 10 次後資源變多：前 ${JSON.stringify(i0)} 後 ${JSON.stringify(i1)}`);
    const fps = await p.evaluate(() => new Promise(ok => { let n = 0; const t0 = performance.now(); const f = () => { n++; performance.now() - t0 < 2000 ? requestAnimationFrame(f) : ok(Math.round(n / 2)); }; requestAnimationFrame(f); }));
    console.log("PERF", JSON.stringify({ w: 1280, fps, before: { geo: i0.geo, tex: i0.tex }, after10: { geo: i1.geo, tex: i1.tex }, meshesC1: i1.meshes, calls: await p.evaluate(() => window.office.renderer.info.render.calls) }));
    await p.click("#viewBtn"); await p.click('#viewPanel [data-view="B"]'); await viewIs(p, "B");
    await p.reload(); await p.waitForFunction(() => window.office?.view?.() === "B", null, { timeout: 30000 });   // 記在這台瀏覽器
    await p.goto(URL + "?view=A&t=day"); await viewIs(p, "A");
    assert.equal(await p.evaluate(() => localStorage.getItem("jo-view")), "B", "?view= 不該蓋掉記住的選擇");
    // 2D：LED 藏起來；回 3D 再出現（夜晚）
    await p.goto(URL + "?view=C1&t=night"); await viewIs(p, "C1");
    let n = await info(p); assert.ok(n.led > 0 && n.ledOn === n.led, `夜晚 LED 要亮：${JSON.stringify(n)}`);
    await p.click('[data-mode="2d"]'); await p.waitForTimeout(500); n = await info(p); assert.equal(n.ledOn, 0, "2D 不畫 LED");
    await p.click('[data-mode="3d"]'); await p.waitForTimeout(500); n = await info(p); assert.equal(n.ledOn, n.led, "回 3D 要再亮");
    // B3 N1：2D 換主題，舊主題的平面材質都收到 dispose
    await p.click('[data-mode="2d"]'); await p.waitForTimeout(500);
    const [flat, gone] = await p.evaluate(async () => { const mats = new Set(); window.office.scene.traverse(o => { if (o.name === "view") o.traverse(m => { if (m.isMesh && m.userData.mat2d && m.userData.mat2d !== m.userData.mat3d) mats.add(m.userData.mat2d); }); });
      let k = 0; mats.forEach(m => m.addEventListener("dispose", () => k++)); await window.office.setView("A"); return [mats.size, k]; });
    assert.ok(flat > 0 && gone === flat, `2D 材質 ${flat} 個，dispose ${gone} 個`);
    await p.close();
    // 三個時段＋過渡：光和曝光照時段換；?now= 在邊界那一刻是一半一半
    const light = [];
    for (const q of ["?t=day", "?t=dusk", "?t=night", "?now=2026-11-10T16:25:00"]) {
      const r = await open(q, 1280, 800); await viewIs(r, "C1");
      light.push(await r.evaluate(() => { const m = window.office.mix(), s = window.office.scene; let sun; s.traverse(o => { if (o.isDirectionalLight) sun = o; }); return [m.from, m.to, +m.t.toFixed(2), +sun.intensity.toFixed(2), document.getElementById("viewPanel").hidden]; }));
      assert.deepEqual((await overlaps(r)).out, [], `${q} 名牌重疊`);
      if (SHOTS && q.startsWith("?t=")) await r.screenshot({ path: path.join(SHOTS, `T5-C1-${q.slice(3)}-1280.png`) });
      await r.close();
    }
    assert.deepEqual(light, [["day", "day", 1, 2.4, true], ["dusk", "dusk", 1, 2, true], ["night", "night", 1, 0.45, true], ["day", "dusk", 0.5, 2.2, true]]);
    // 手機 375：選單從下面滑上來（貼齊底部、滿版寬），點一張就換
    const m = await open("?t=day", 375, 812); await viewIs(m, "C1");
    await m.evaluate(() => document.getElementById("viewBtn").scrollIntoView({ inline: "center" })); await m.click("#viewBtn");
    const box = await m.locator("#viewPanel").boundingBox();
    assert.ok(Math.abs(box.y + box.height - 812) < 2 && box.x <= 0.5 && Math.abs(box.width - 375) < 2, `手機選單不在底部：${JSON.stringify(box)}`);
    if (SHOTS) await m.screenshot({ path: path.join(SHOTS, "T5-picker-375.png") });
    await m.click('#viewPanel [data-view="C2"]'); await viewIs(m, "C2");
    assert.deepEqual((await overlaps(m)).out, [], "375 名牌重疊");
    await m.close();
  });
  await ac("工具列・地點名牌、小地圖（老闆 2026-11-10、11-11）：兩個切換各自隱藏、顯示；地點名牌關掉時桌島、辦公室、咖啡吧、入口等全部樓層名牌都藏、人名牌照常；重新整理後維持；2D 也一樣；預設都顯示；手機 375 工具列一行、不超出畫面", async () => {
    writeTeam({ departments: [] });
    for (const [w, h] of [[1280, 800], [375, 812]]) {
      const p = await open("?demo", w, h);
      const st = () => p.evaluate(() => {
        const vis = e => !!e && e.offsetParent !== null && getComputedStyle(e).display !== "none";
        const btns = [...document.querySelectorAll(".controls .btn")].filter(vis), c = document.querySelector(".controls").getBoundingClientRect();
        const tags = [...document.querySelectorAll(".room-tag")];
        return { dept: tags.filter(vis).length, other: tags.filter(e => !e.classList.contains("island") && vis(e)).length, total: tags.length, label: document.getElementById("deptBtn").textContent, mini: vis(document.querySelector(".minimap")), names: [...document.querySelectorAll(".tag .name")].filter(vis).length,
          pressed: ["deptBtn", "miniBtn"].map(id => document.getElementById(id).getAttribute("aria-pressed")), rows: new Set(btns.map(b => Math.round(b.getBoundingClientRect().top))).size, right: c.right, cw: innerWidth };   // 放不下的在工具列裡左右滑，工具列本身不超出畫面
      });
      const shot = async n => { if (!SHOTS) return; if (await p.locator("#mtgCapCam").isVisible()) { await p.click("#mtgCapCam"); await p.waitForTimeout(900); }   // 示範會拉近會議室：回全景才看得到桌島
        await p.screenshot({ path: path.join(SHOTS, `T2-toolbar-${w}-${n}.png`) }); };
      let s = await st();
      assert.ok(s.dept > 0 && s.other > 0 && s.mini && s.pressed.join() === "true,true" && s.label === "地點名牌", `${w} 預設：${JSON.stringify(s)}`);
      assert.ok(s.rows === 1 && s.right <= s.cw, `${w}：工具列要一行、不超出畫面 ${JSON.stringify(s)}`);
      if (w === 375) {   // 審查 B1 N2：右邊還有按鈕 → 右側漸層提示；滑到底就拿掉
        const more = () => p.evaluate(() => document.querySelector(".card-h .controls").classList.contains("more"));
        assert.equal(await more(), true, "375：右邊還有按鈕卻沒有提示");
        await p.evaluate(() => { const c = document.querySelector(".card-h .controls"); c.scrollLeft = c.scrollWidth; });
        await p.waitForFunction(() => !document.querySelector(".card-h .controls").classList.contains("more"), null, { timeout: 2000 });
        await p.evaluate(() => { document.querySelector(".card-h .controls").scrollLeft = 0; });
      }
      await shot("on");
      await p.click("#deptBtn"); await p.waitForTimeout(300); s = await st();
      assert.ok(s.dept === 0 && s.total > 5 && s.mini && s.names > 0 && s.pressed.join() === "false,true", `${w} 關地點名牌：${JSON.stringify(s)}`);
      assert.equal(await p.evaluate(() => [...document.querySelectorAll(".room-tag")].every(e => getComputedStyle(e).display === "none")), true, `${w}：空辦公室、咖啡吧、入口也要藏`);
      await p.click("#miniBtn"); s = await st();
      assert.ok(s.dept === 0 && !s.mini && s.pressed.join() === "false,false", `${w} 關小地圖：${JSON.stringify(s)}`);
      await p.reload(); await p.waitForFunction(() => document.querySelector('.tag[data-id="atlas"]'), null, { timeout: 30000 }); await p.waitForTimeout(1500); s = await st();
      assert.ok(s.dept === 0 && !s.mini && s.pressed.join() === "false,false", `${w} 重新整理後要維持：${JSON.stringify(s)}`);
      await shot("off");
      await p.click('[data-mode="2d"]'); await p.waitForTimeout(500); s = await st();
      assert.ok(s.dept === 0 && !s.mini && s.names > 0, `${w} 2D 也藏著、人名牌照常：${JSON.stringify(s)}`);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-tags-${w}-2d-off.png`) });
      await p.click("#deptBtn"); await p.click("#miniBtn"); await p.waitForTimeout(300); s = await st();
      assert.ok(s.dept > 0 && s.other > 0 && s.mini && s.pressed.join() === "true,true", `${w} 2D 打開：${JSON.stringify(s)}`);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-tags-${w}-2d-on.png`) });
      await p.click('[data-mode="3d"]');
      await p.close();
    }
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
    assert.ok(["cafe", "meet", "lib", "lounge", "games"].every(k => r.rooms.includes(k)) && r.rooms.filter(k => k === "exec" || k === "spare").length === 14 && r.tags.some(t => t.startsWith("桌島 A")), JSON.stringify(r));
    assert.equal(new Set(r.seats).size, r.seats.length, "座位碼重複");
    if (label === "15 人") assert.equal(r.people, 15);
    assert.deepEqual((await overlaps(p)).out, []);
    // 審查 B2 N1：看得到的名牌、門牌不能被左邊的名冊蓋住（落在名冊底下的要讓位藏起來）
    assert.deepEqual(await p.evaluate(() => { const rb = document.getElementById("rail").getBoundingClientRect();
      return [...document.querySelectorAll(".tag:not(.hid) .name, .room-tag:not(.hid)")].filter(e => e.offsetParent).map(e => [e.textContent, e.getBoundingClientRect()])
        .filter(([, b]) => Math.min(b.right, rb.right) - Math.max(b.left, rb.left) > 1 && Math.min(b.bottom, rb.bottom) - Math.max(b.top, rb.top) > 1).map(([t]) => t); }), [], `${w}px 被名冊蓋住的名牌`);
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
    // ★2 任務卡（R1 A）：「● T1 做首頁」進行中不寫字；卡住寫原因＋「卡住」
    const st = id => p.evaluate(id => { const e = document.querySelector(`.tag[data-id="${id}"] .st`); return e.hidden ? null : [e.className, e.querySelector(".t").textContent, e.querySelector(".s").textContent]; }, id);
    assert.deepEqual(await st("zoe"), ["st k2 work", "T1 做首頁", ""]); assert.equal(api.people.zoe.bubble.text, "T1 做首頁");
    assert.deepEqual(await st("amy"), ["st k2 blocked", "T2 等你回覆", "等老闆拍板"]); assert.equal(api.people.amy.bubble.reason, "等你回覆");
    assert.equal(await st("kai"), null);
    // say()：有任務卡的人寫在卡片第二行（不出泡泡），8 秒後收回；沒有任務卡的人照舊出泡泡
    await p.evaluate(() => { window.office.say("zoe", "app/page.tsx", "Write"); window.office.say("kai", "午安"); });
    assert.deepEqual(await p.evaluate(() => [document.querySelector('.tag[data-id="zoe"] .st .tl')?.textContent, document.querySelector('.tag[data-id="zoe"] .bubble').classList.contains("show"), document.querySelector('.tag[data-id="kai"] .bubble').classList.contains("show")]), ["Write app/page.tsx", false, true]);
    await p.waitForFunction(() => !document.querySelector('.tag[data-id="zoe"] .st .tl'), null, { timeout: 10000 });
    // 標題前 12 字（超過取 11 字＋…）；修改中；帳本沒寫 title → 會議計畫的同 id 任務名；都沒有 →「（沒有標題）」
    ledger("update", run, "T3", "sent", "--worker", "kai", "--title", "一二三四五六七八九十甲乙丙丁");
    await p.evaluate(() => window.office.pollOffice()); await p.waitForFunction(() => !document.querySelector('.tag[data-id="kai"] .st').hidden);
    assert.deepEqual(await st("kai"), ["st k2 work", "T3 一二三四五六七八九十甲…", ""]);
    ledger("update", run, "T3", "revision_required", "--reason", "再改");
    await p.evaluate(() => window.office.pollOffice()); await p.waitForFunction(() => document.querySelector('.tag[data-id="kai"] .st').classList.contains("rev"));
    assert.deepEqual(await st("kai"), ["st k2 work rev", "T3 一二三四五六七八九十甲…", "修改中"]);
    const run2 = path.join(RUNS, "e2e-run2"); ledger("init", run2, "--objective", "e2e"); fs.mkdirSync(path.join(run2, "meeting"), { recursive: true });
    fs.writeFileSync(path.join(run2, "meeting", "plan.json"), JSON.stringify({ tasks: [{ id: "T9", title: "計畫裡的名字" }] }));
    await p.waitForTimeout(1100);   // 帳本時間只到秒：要比上一件新，頭上才會換這件
    ledger("update", run2, "T9", "sent", "--worker", "kai");
    await p.evaluate(() => window.office.pollOffice()); await p.waitForFunction(() => document.querySelector('.tag[data-id="kai"] .st .t').textContent.startsWith("T9"));
    assert.deepEqual(await st("kai"), ["st k2 work", "T9 計畫裡的名字", ""]);
    await p.waitForTimeout(1100);   // 帳本時間只到秒：要比上一件新，頭上才會換這件
    ledger("update", run2, "T8", "sent", "--worker", "kai");
    await p.evaluate(() => window.office.pollOffice()); await p.waitForFunction(() => document.querySelector('.tag[data-id="kai"] .st .t').textContent.startsWith("T8"));
    assert.deepEqual(await st("kai"), ["st k2 work", "T8 （沒有標題）", ""]);
    ledger("update", run2, "--run", "cancelled"); ledger("update", run, "T3", "accepted");   // 收掉，後面的「不閒逛」只看 zoe、amy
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
    await p.click('.tag[data-id="amy"] .name'); await p.waitForFunction(() => document.querySelector("#person h3")?.textContent.includes("Amy") || document.querySelector("#person")?.innerText.includes("Amy")); await p.waitForFunction(() => document.querySelector("#person .moodbtn"));
    if (await p.locator("#person .moodbtn").getAttribute("aria-expanded") !== "true") await p.click("#person .moodbtn");
    assert.match(await p.locator("#person").innerText(), /⏳ 等回覆[\s\S]*等老闆拍板：訂會議室（等你回覆）/, "blocked 的人心情是等回覆（B4 N4）");
    assert.deepEqual(await oldWords(p), [], "任務卡、資訊卡、心情上還有舊字（B4 N5）");
    assert.deepEqual(await p.evaluate(() => ["amy", "zoe"].map(id => document.querySelector(`.rail [data-id="${id}"]`).style.getPropertyValue("--ring"))), ["#f59e0b", "#22c55e"], "頭像黃圈只給等老闆拍板的（B4 N4）");
    fs.rmSync(run, { recursive: true, force: true });
    await p.close();
  });

  // ---------- T3（R2 J1 四項）：class 前綴 docv- tk- wy- ov-；畫面上不出現這些字（C9） ----------
  const BAD_R2 = /卡住|出錯|失敗|被退回|被糾正|再犯/;
  const r2Text = p => p.evaluate(() => [".tkc", ".wy-list", ".ov", ".docv-h", "#wyBtn"].map(s => [...document.querySelectorAll(s)].filter(e => e.offsetParent || getComputedStyle(e).position === "fixed").map(e => e.innerText).join("\n")).join("\n"));
  const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await ac("R2 ①② 交件預覽、任務詳情卡（T3）：書架點檔名開預覽（Markdown 表格、圖片；檔案裡的 <script>、<img onerror> 不會執行）、連結開同一個 run 的別份、Esc 關；頭上任務卡開任務卡：版本數＝派工單數、每版下一步、交件點了開預覽（讓位給任務卡）、Esc 先關預覽再關卡；375 都是 fixed；畫面上沒有舊字", async () => {
    writeTeam({ departments: [{ name: "設計部", people: [person("ivy", "Ivy")] }, { name: "開發部", people: [person("zoe", "Zoe")] }] });
    const run = path.join(RUNS, "e2e-r2"); fs.rmSync(run, { recursive: true, force: true }); ledger("init", run, "--objective", "R2 測試");
    fs.mkdirSync(path.join(run, "artifacts", "shots"), { recursive: true });
    fs.writeFileSync(path.join(run, "artifacts", "r2-report.md"), "# 交件報告\n\n| 項目 | 結果 |\n|---|---|\n| 375 | ok |\n\n<script>window.__xss = 1</script>\n<img src=x onerror=\"window.__xss = 2\">\n\n![圖](shots/a.png)\n\n[別份](note.txt)\n\n[派工單](../task-T2.md)、[星號網址](http://a.example/*b*)\n");
    fs.writeFileSync(path.join(run, "artifacts", "note.txt"), "純文字 <b>不會變粗</b>"); fs.writeFileSync(path.join(run, "artifacts", "shots", "a.png"), PNG1);
    fs.writeFileSync(path.join(run, "task-T2.md"), "# 派工單 T2"); fs.writeFileSync(path.join(run, "task-T2-rev1.md"), "# 派工單 T2 第 2 版");
    ledger("update", run, "T2", "sent", "--worker", "ivy", "--title", "主圖", "--contract", "task-T2.md", "--artifact", "artifacts/r2-report.md");
    ledger("update", run, "T2", "submitted"); ledger("update", run, "T2", "revision_required", "--reason", "缺 375");
    ledger("update", run, "T2", "sent", "--worker", "ivy", "--contract", "task-T2-rev1.md"); ledger("update", run, "T2", "working");
    const p = await open("", 1280, 800);
    await p.click("#shelfBtn"); await p.waitForSelector('.shelf-open[data-path="artifacts/r2-report.md"]', { timeout: 20000 });
    await p.click('.shelf-open[data-path="artifacts/r2-report.md"]');
    await p.waitForFunction(() => document.querySelector(".docv:not([hidden]) .docv-c h2"), null, { timeout: 8000 });
    const d = await p.evaluate(() => { const c = document.querySelector(".docv-c"); return { name: document.querySelector(".docv-t b").textContent, meta: document.querySelector(".docv-m").textContent, th: [...c.querySelectorAll("th")].map(e => e.textContent),
      img: c.querySelector("img")?.getAttribute("src"), bad: c.querySelectorAll("script, img[onerror], [onerror], [onclick]").length, raw: c.innerText.includes("<script>window.__xss = 1</script>"), xss: window.__xss ?? null }; });
    assert.deepEqual(d, { name: "r2-report.md", meta: d.meta, th: ["項目", "結果"], img: "/api/artifact?run=e2e-r2&path=artifacts%2Fshots%2Fa.png", bad: 0, raw: true, xss: null }, JSON.stringify(d));
    assert.match(d.meta, /^Ivy 交的・/);
    assert.deepEqual(await p.evaluate(() => [!!document.querySelector('.docv-c a[data-doc="task-T2.md"]'), document.querySelector('.docv-c a[target="_blank"]')?.getAttribute("href")]), [true, "http://a.example/*b*"]);   // B4 N5 連回派工單、N3 網址裡的 * 不變斜體
    await p.waitForFunction(() => document.querySelector(".docv-c img")?.naturalWidth === 1, null, { timeout: 5000 });   // 圖片走同一支 API
    await p.click('.docv-c a[data-doc="artifacts/note.txt"]'); await p.waitForFunction(() => document.querySelector(".docv-t b").textContent === "note.txt" && document.querySelector(".docv-c pre"));
    assert.deepEqual(await p.evaluate(() => [document.querySelector(".docv-c").innerText.trim(), document.querySelectorAll(".docv-c b").length]), ["純文字 <b>不會變粗</b>", 0]);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T3-doc-1280.png") });
    await p.keyboard.press("Escape"); assert.equal(await p.locator(".docv").isVisible(), false);
    assert.equal(await p.locator("#shelf").isVisible(), true, "B4 N2：Esc 只關預覽，書架留著");
    await p.keyboard.press("Escape"); assert.equal(await p.locator("#shelf").isVisible(), false);
    // 頭上任務卡 → 任務詳情卡
    await p.evaluate(() => window.office.pollOffice()); await p.waitForFunction(() => !document.querySelector('.tag[data-id="ivy"] .st').hidden, null, { timeout: 15000 });
    await p.evaluate(() => document.querySelector('.tag[data-id="ivy"] .st').click());
    await p.waitForFunction(() => document.querySelectorAll(".tkc:not([hidden]) .tk-vers li").length === 2, null, { timeout: 8000 });
    const t = await p.evaluate(() => ({ st: document.querySelector(".tk-st").textContent, vers: [...document.querySelectorAll(".tk-vers li")].map(li => li.innerText.replace(/\s+/g, " ").trim()), files: [...document.querySelectorAll(".tk-f b")].map(b => b.textContent), took: document.querySelector(".tk-took b")?.textContent || "" }));
    assert.equal(t.st, "進行中"); assert.deepEqual(t.files, ["r2-report.md"]); assert.match(t.took, /^已經 /);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll(".tk-foot .tk-btn")].map(b => b.textContent)), ["看 Ivy"], "不是會議的 run 不放「看這場會議」");
    assert.match(t.vers[0], /^1\s*task-T2\.md .*Atlas 請他調整（缺 375）$/); assert.match(t.vers[1], /^2\s*task-T2-rev1\.md .*進行中$/);
    assert.ok(!BAD_R2.test(await r2Text(p)), await r2Text(p));
    await p.click(".tk-f"); await p.waitForFunction(() => document.querySelector(".docv:not([hidden]).tk-on .docv-c h2"));
    assert.equal(await p.locator(".tk-f.on").count(), 1, "開著的交件要框起來");
    const [db, tb] = [await p.locator(".docv").boundingBox(), await p.locator(".tkc").boundingBox()];
    assert.ok(db.x + db.width <= tb.x + 1, `預覽要讓位給任務卡 ${JSON.stringify([db, tb])}`);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T3-task-doc-1280.png") });
    await p.keyboard.press("Escape"); assert.deepEqual([await p.locator(".docv").isVisible(), await p.locator(".tkc").isVisible()], [false, true], "Esc 先關預覽、任務卡留著");
    await p.click('.tkc [data-doc="task-T2-rev1.md"]'); await p.waitForFunction(() => document.querySelector(".docv-t b")?.textContent === "task-T2-rev1.md" && document.querySelector(".docv-c h2"));   // 派工單也開得了
    await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); assert.equal(await p.locator(".tkc").isVisible(), false);
    await p.evaluate(() => window.office.r2().openTask("e2e-r2", "T2")); await p.waitForSelector(".tkc:not([hidden])");
    await p.click("#shelfBtn"); assert.deepEqual([await p.locator(".tkc").isVisible(), await p.locator("#shelf").isVisible()], [false, true], "B4 N1：開書架會關任務卡");
    await p.close();
    const m = await open("", 375, 812);
    await m.evaluate(() => window.office.r2().openTask("e2e-r2", "T2")); await m.waitForFunction(() => document.querySelectorAll(".tk-vers li").length === 2);
    await m.click(".tk-f"); await m.waitForFunction(() => document.querySelector(".docv:not([hidden]) .docv-c h2"));
    assert.deepEqual(await m.evaluate(() => [".tkc", ".docv"].map(s => getComputedStyle(document.querySelector(s)).position)), ["fixed", "fixed"]);
    const tbl = await m.evaluate(() => { const w = document.querySelector(".docv-tbl"); return getComputedStyle(w).overflowX; }); assert.equal(tbl, "auto", "手機表格要能左右捲");
    if (SHOTS) await m.screenshot({ path: path.join(SHOTS, "T3-doc-375.png") });
    await m.keyboard.press("Escape"); if (SHOTS) await m.screenshot({ path: path.join(SHOTS, "T3-task-375.png") });
    await m.close();
  });
  await ac("R2 ③ 等你 N 件（T3）：header、LIVE 旁邊；沒有事時是灰色「都處理好了」（點開有空狀態）；有等你拍板的任務 → 「等你 n 件」，清單列出、點「看任務」開任務卡；清單打開時先收起「等你拍板」通知；Esc、點外面都會關；375 清單左右留 12px", async () => {
    const wy = p => p.evaluate(() => document.getElementById("wyBtn").innerText.trim());
    const want = async () => { const o = await (await fetch(URL + "api/office")).json(), ms = await (await fetch(URL + "api/meetings")).json(); return (o.ask || []).length + ms.filter(m => m.status === "待批准").length; };
    writeTeam({ departments: [{ name: "設計部", people: [person("ivy", "Ivy")] }, { name: "開發部", people: [person("zoe", "Zoe")] }] });
    let p = await open("", 1280, 800);
    const n0 = await want();
    assert.equal(await wy(p), n0 ? `等你 ${n0} 件` : "都處理好了");
    assert.ok(await p.evaluate(() => { const l = document.querySelector("header .live").getBoundingClientRect(), b = document.getElementById("wyBtn").getBoundingClientRect(); return b.left >= l.right - 1 && Math.abs((b.top + b.bottom) / 2 - (l.top + l.bottom) / 2) < 12; }), "要在 LIVE 旁邊");
    if (!n0) { await p.click("#wyBtn"); assert.match(await p.locator("#wyList").innerText(), /✓ 都處理好了[\s\S]*會出現在這裡/); await p.keyboard.press("Escape"); }
    const run = path.join(RUNS, "e2e-wy"); fs.rmSync(run, { recursive: true, force: true }); ledger("init", run, "--objective", "等你");
    ledger("update", run, "J3", "sent", "--worker", "zoe", "--title", "名單上限"); ledger("update", run, "J3", "blocked", "--reason", "要多少人");
    await p.evaluate(() => window.office.pollOffice());
    await p.waitForFunction(n => document.getElementById("wyBtn").innerText.trim() === `等你 ${n} 件`, n0 + 1, { timeout: 8000 });
    await p.click("#wyBtn");
    assert.equal(await p.locator("#wyList .wy-row").count(), n0 + 1);
    assert.match(await p.locator("#wyList").innerText(), /Zoe 的 J3：名單上限[\s\S]*任務・等你拍板（要多少人）[\s\S]*看任務/);
    assert.equal(await p.locator("#stk").isVisible(), false, "清單打開時通知要先收起");
    assert.ok(!BAD_R2.test(await r2Text(p)), await r2Text(p));
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T3-wy-1280.png"), clip: { x: 0, y: 0, width: 1280, height: 420 } });
    await p.click("header"); assert.equal(await p.locator("#wyList").isVisible(), false, "點外面要關");
    await p.click("#wyBtn"); await p.locator("#wyList .wy-row", { hasText: "J3" }).locator("button").click();
    await p.waitForFunction(() => document.querySelector(".tkc:not([hidden]) .tk-st")?.textContent === "等你拍板", null, { timeout: 8000 });
    await p.close();
    p = await open("", 375, 812);
    await p.click("#wyBtn"); const lb = await p.locator("#wyList").boundingBox();
    assert.ok(Math.abs(lb.x - 12) < 1.5 && Math.abs(375 - (lb.x + lb.width) - 12) < 1.5, `手機清單要左右留 12px：${JSON.stringify(lb)}`);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T3-wy-375.png") });
    await p.close();
    fs.rmSync(run, { recursive: true, force: true });
  });
  await ac("R2 ④ 全員狀態總覽（T3）：名冊「展開」→ 依狀態分組的清單（等回覆在最前），每列手上幾件、狀態、一行原因（要求修改 → 調整中）；點一列鏡頭移到他；收起；375 是整頁；畫面上沒有舊字", async () => {
    writeTeam({ departments: [{ name: "設計部", people: [person("ivy", "Ivy")] }, { name: "開發部", people: [person("zoe", "Zoe"), person("kai", "Kai")] }] });
    const run = path.join(RUNS, "e2e-ov"); fs.rmSync(run, { recursive: true, force: true }); ledger("init", run, "--objective", "總覽");
    ledger("update", run, "K1", "sent", "--worker", "kai", "--title", "定價頁"); ledger("update", run, "K1", "blocked", "--reason", "等你決定");
    ledger("update", run, "Z1", "sent", "--worker", "zoe", "--title", "規格"); ledger("update", run, "Z1", "revision_required", "--reason", "少了驗收標準");   // mood 原文「要求修改：…」→ 畫面「調整中：…」
    const p = await open("", 1280, 800);
    await p.evaluate(() => window.office.pollOffice()); await p.waitForTimeout(500);
    await p.click('#rail [data-ov]'); await p.waitForSelector(".ov:not([hidden]) .ov-row");
    const ov = await p.evaluate(() => ({ groups: [...document.querySelectorAll(".ov-g")].map(g => g.textContent), rows: [...document.querySelectorAll(".ov-row")].map(r => [r.dataset.id, r.innerText.replace(/\s+/g, " ").trim()]) }));
    assert.match(ov.groups[0], /⏳ 等回覆 1/); assert.equal(ov.rows[0][0], "kai");
    assert.match(ov.rows.find(r => r[0] === "zoe")[1], /調整中：規格（少了驗收標準）/);
    assert.match(ov.rows[0][1], /Kai・手上 \d/);
    assert.ok(!BAD_R2.test(await r2Text(p)), await r2Text(p));
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "T3-ov-1280.png") });
    const before = await p.evaluate(() => window.office.controls.target.toArray());
    await p.click('.ov-row[data-id="kai"]');
    const [after, home] = await p.evaluate(() => [window.office.controls.target.toArray(), window.office.state.kai.root.position.toArray()]);
    assert.ok(Math.hypot(after[0] - home[0], after[2] - home[2]) < 0.6 && Math.hypot(after[0] - before[0], after[2] - before[2]) > 0.5, `鏡頭要移到 Kai：${JSON.stringify({ before, after, home })}`);
    await p.click(".ov [data-act=close]"); assert.equal(await p.locator(".ov").isVisible(), false);
    await p.close();
    const m = await open("", 375, 812);
    await m.evaluate(() => window.office.pollOffice()); await m.click('#rail [data-ov]'); await m.waitForSelector(".ov:not([hidden]) .ov-row");
    const b = await m.locator(".ov").boundingBox(); assert.ok(b.x <= 0.5 && Math.abs(b.width - 375) < 1 && b.height > 700, `手機要整頁：${JSON.stringify(b)}`);
    if (SHOTS) await m.screenshot({ path: path.join(SHOTS, "T3-ov-375.png") });
    await m.click('.ov-row[data-id="kai"]'); assert.equal(await m.locator(".ov").isVisible(), false, "手機點了要收起，看得到鏡頭移過去");
    await m.close();
    fs.rmSync(run, { recursive: true, force: true });
  });
  await ac("會議：會議進行中，與會者都走進會議室入座、交件後也留在會議室（3a），頭上標「開會中」；整理計畫（待批准）後才回座位；會議室畫面每一行都對得上 transcript，有 token 數", async () => {
    writeTeam({ departments: [{ name: "開發部", people: [person("zoe", "Zoe"), person("kai", "Kai")] }, { name: "產品部", people: [person("amy", "Amy")] }, { name: "行政部", people: [person("ivy", "Ivy")] }] });
    const SES = path.join(tmp, "atlas-meeting.jsonl"); fs.writeFileSync(SES, "");
    const M = meetingCli({ OFFICE_TEAM_FILE: TEAM, OFFICE_SESSION_FILE: SES });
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
    await p.waitForTimeout(7000);   // 兩次輪詢：交件了，人還是要留在會議室（3a）
    assert.deepEqual(await where(), { zoe: "meet", amy: "meet", ivy: "meet", kai: "out" });
    assert.deepEqual(await p.evaluate(() => ["zoe", "amy", "ivy"].map(id => document.querySelector(`.tag[data-id="${id}"] .mt`).textContent)), ["開會中", "開會中", "開會中"]);
    fs.writeFileSync(path.join(tmp, "mp.json"), JSON.stringify({ tasks: [{ id: "T1", owner: "zoe", title: "做頁面", depends_on: [], acceptance: ["可以送出"] }] })); fs.writeFileSync(path.join(tmp, "mp.md"), "# 計畫\n");
    M("plan", run, "--json", path.join(tmp, "mp.json"), "--md", path.join(tmp, "mp.md"));
    // 待批准：回座位。回到座位之後可能又起來閒逛：記下每個人「回到座位過」，不要求三個人同一刻都在座位上
    await p.waitForFunction(() => { const { state, AGENTS } = window.office, seen = (window.__backHome ??= {});
      for (const id of ["zoe", "amy", "ivy"]) if (!state[id].moving && Math.hypot(state[id].root.position.x - AGENTS[id].home[0], state[id].root.position.z - AGENTS[id].home[1]) < 0.01) seen[id] = true;
      return ["zoe", "amy", "ivy"].every(id => seen[id]); }, null, { timeout: 150000, polling: 200 });   // 從樓層另一頭走過來：headless 沒有 GPU 時一格最多 0.05 秒，走得比較慢
    await p.click("#meetBtn");
    await p.waitForSelector("#mtg:not([hidden]) .m-hd h2");
    await p.locator("#mtg details.m-doc summary", { hasText: "會議過程" }).click();
    const tr = fs.readFileSync(path.join(run, "meeting", "transcript.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    const panel = await p.evaluate(() => [...document.querySelectorAll("#mtg .m-tr .m-ln")].map(li => [li.querySelector(".h b").textContent, li.querySelector(".tx").textContent, li.querySelector(".tk").textContent]));
    assert.deepEqual(panel.map(r => r[1]), tr.map(l => l.text));
    assert.deepEqual(panel.map(r => r[0]), ["你", "Zoe", "Amy", "Ivy", "Atlas"]);   // 最後一行是「整理」（老闆主持：Atlas 代為起草）
    assert.deepEqual(await p.evaluate(() => { const l = [...document.querySelectorAll("#mtg .m-tr .m-ln")].at(-1); return [l.classList.contains("sum"), l.querySelector(".m-role").textContent]; }), [true, "結論"]);   // §6：「整理」那一行用醒目框標成結論
    assert.ok(tr.slice(1, 4).every((l, i) => panel[i + 1][2].includes((41310 + i).toLocaleString("en-US")) && l.tokens.total === 41310 + i), JSON.stringify(panel));
    assert.match(await p.locator("#mtg .m-hd").innerText(), /主持\s*你/);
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
    await p.click("#meetBtn"); await p.waitForSelector("#mtg:not([hidden]) .m-empty");
    assert.match(await p.locator("#mtg .m-empty").innerText(), /貼給 Nova/);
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
      return bootServer({ OFFICE_ROOT: hroot, HOME: hroot, OFFICE_SESSION_FILE: path.join(hroot, "none.jsonl"), ...env });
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
        await p.locator('[data-k="name"]').fill("Tess");
        await shot(p, "S1-card.png");
        await click('#hireModal [data-act="next"]');
        await p.waitForSelector("#hireModal .s2");
        await p.waitForFunction(() => [...document.querySelectorAll("#hireModal .lkth img")].every(i => i.src), null, { timeout: 60000 });
        // 縮圖、色點改名 lkth／lkdot 後樣式照舊（office-glitches）：方形縮圖、米色底、選中有外框；色點 34px 圓
        const lk = await p.evaluate(() => { const t = document.querySelector("#hireModal .heads .lkth"), b = document.querySelector("#hireModal .bodies .lkth"), s = document.querySelector("#hireModal .lkth.sel"), d = document.querySelector("#hireModal .lkdot"), cs = e => getComputedStyle(e);
          return { n: document.querySelectorAll("#hireModal .lkth").length, sq: Math.abs(t.offsetWidth - t.offsetHeight) <= 1, body: Math.abs(b.offsetHeight / b.offsetWidth - 1.25) < 0.04, bg: cs(t).backgroundColor, sel: cs(s).boxShadow !== "none", dot: [d.offsetWidth, cs(d).borderRadius] }; });
        assert.deepEqual(lk, { n: 24, sq: true, body: true, bg: "rgb(244, 241, 236)", sel: true, dot: [34, "50%"] });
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
        assert.match(await p.locator("#hireDone").innerText(), /幫 Tess 做新人訓練/);
        await p.waitForTimeout(2500); await shot(p, "hired-popup.png");
        const t = hteam(), tess = t.departments[1].people.at(-1);
        assert.equal(t.departments[1].name, "行政部");
        assert.deepEqual([tess.id, tess.name, tess.seat, tess.office], ["assistant", "Tess", "B-5", false]);
        assert.ok(tess.look && tess.hired_at);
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
      await ac("招人・R3 A：勾「要獨立辦公室」→ 選座位時框住整層樓，O-1～O-12 十二間辦公室的座位都在 3D 畫面裡（375、1280）", async () => {
        for (const [w, h] of [[375, 812], [1280, 800]]) {
          const p = await openH(H.url, w, h);
          await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Ivy"); await p.locator('[data-k="id"]').fill("ivy"); await p.locator('[data-k="office"]').check();
          await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireModal .s2");
          await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])"); await p.waitForTimeout(1200);
          const out = await p.evaluate(() => { const st = document.querySelector(".stage").getBoundingClientRect();
            return Array.from({ length: 12 }, (_, i) => `O-${i + 1}`).map(c => { const e = document.querySelector(`.seatchip[data-code="${c}"]`); if (!e) return c + " 沒有"; const r = e.getBoundingClientRect();
              return r.left >= st.left && r.right <= st.right && r.top >= st.top && r.bottom <= st.bottom ? null : c; }).filter(Boolean); });
          assert.deepEqual(out, [], `${w}px 辦公室座位在 3D 畫面外`);
          await p.close();
        }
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
      await ac("招人・背景（hire-background T1）：背景欄在個性下面、有範例提示；7 行擋下；填 2 行 → 確認頁看得到、IDENTITY.md「## 背景」每行一條、team.json 不存背景；375 不左右捲", async () => {
        for (const [w, h] of [[375, 812], [1280, 800]]) {
          const p = await openH(H.url, w, h);
          await p.click("#hireBtn"); await p.waitForSelector("#hireModal:not([hidden]) .s1");
          const bg = p.locator('#hireModal [data-k="background"]');
          assert.equal(await bg.getAttribute("placeholder"), "例：哈佛財經畢業、10 年投資研究經驗");
          assert.equal(await bg.getAttribute("maxlength"), "300");
          assert.ok(await p.evaluate(() => { const s = document.querySelector('#hireModal [data-k="soul"]').closest("label"), b = document.querySelector('#hireModal [data-k="background"]').closest("label"); return s.nextElementSibling === b; }), "背景緊接在個性後面");
          const id = w === 375 ? "finn" : "fion";
          await p.locator('[data-k="name"]').fill(w === 375 ? "Finn" : "Fion"); await p.locator('[data-k="id"]').fill(id);
          await bg.fill("1\n2\n3\n4\n5\n6\n7");
          await p.click('#hireModal [data-act="next"]');
          assert.equal(await p.locator("#s1err").innerText(), "背景最多 6 行");
          await bg.fill("哈佛財經畢業\n10 年投資研究經驗，專精各項投資");
          assert.equal(await p.locator("#s1err").innerText(), "", "招人卡：改了背景，舊的錯誤要清掉");
          if (w === 375) assert.ok(await p.evaluate(() => { const m = document.querySelector("#hireModal"); return m.scrollWidth <= m.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }), "375 不能左右捲");
          await bg.scrollIntoViewIfNeeded(); await shot(p, `T1-hire-background-${w}.png`);
          await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireModal .s2");
          await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])");
          await p.click('#hireSeat [data-act="sit"]'); await p.waitForSelector("#hireModal .s4");
          assert.match(await p.locator("#hireModal .s4 dl").innerText(), /背景\s*哈佛財經畢業\s*10 年投資研究經驗，專精各項投資/);
          await shot(p, `T1-hire-background-${w}-confirm.png`);
          await p.click('#hireModal [data-act="hire"]');
          await p.waitForEvent("load", { timeout: 15000 });
          await p.waitForFunction(i => window.office?.state?.[i], id, { timeout: 30000 });
          const idt = fs.readFileSync(path.join(hroot, `agents/${id}/IDENTITY.md`), "utf8");
          assert.match(idt, /## 背景（選填）\n\n- 哈佛財經畢業\n- 10 年投資研究經驗，專精各項投資\n/); assert.doesNotMatch(idt, /<填/);
          if (SHOTS) fs.writeFileSync(path.join(SHOTS, `T1-identity-${id}.md`), idt);
          assert.ok(!("background" in hteam().departments.flatMap(d => d.people).find(x => x.id === id)));
          await p.close();
        }
      });
      await ac("資訊卡・背景（hire-background T1 #6）：看得到背景、按編輯改成兩行 → 存回 IDENTITY.md「## 背景」、其他內容不變；7 行擋下；375 不左右捲", async () => {
        for (const [w, h, id] of [[1280, 800, "fion"], [375, 812, "finn"]]) {
          const p = await openH(H.url, w, h), f = path.join(hroot, `agents/${id}/IDENTITY.md`), t0 = fs.readFileSync(f, "utf8");
          await p.evaluate(i => window.office.state[i] && document.querySelector(`.tag[data-id="${i}"] .name`).click(), id);
          await p.waitForSelector("#person:not([hidden]) .pbg .bgtxt");
          assert.equal(await p.locator("#pBody .pbg .bgtxt").innerText(), "哈佛財經畢業\n10 年投資研究經驗，專精各項投資");
          await p.locator("#pBody .act-bgedit").click();
          const ta = p.locator("#pBody .bgta");
          await ta.fill("1\n2\n3\n4\n5\n6\n7"); await p.locator("#pBody .act-bgsave").click();
          assert.equal(await p.locator("#pBody .pbg .err").innerText(), "背景最多 6 行");
          await ta.fill("前華爾街分析師\n專長：價值投資");
          assert.equal(await p.locator("#pBody .pbg .err").innerText(), "", "改了字，舊的「最多 6 行」要清掉（審查 B1 N1）");
          if (w === 375) assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector("#person").scrollWidth <= document.querySelector("#person").clientWidth + 1), "375 不能左右捲");
          await shot(p, `T1-card-background-${w}-edit.png`);
          await p.locator("#pBody .act-bgsave").click();
          await p.waitForSelector("#pBody .pbg .bgtxt");
          assert.equal(await p.locator("#pBody .pbg .bgtxt").innerText(), "前華爾街分析師\n專長：價值投資");
          await shot(p, `T1-card-background-${w}.png`);
          const t1 = fs.readFileSync(f, "utf8"), cut = t => t.replace(/## 背景（選填）[\s\S]*?(?=\n## )/, "§");
          assert.equal(cut(t1), cut(t0)); assert.match(t1, /- 前華爾街分析師\n- 專長：價值投資\n/);
          await p.close();
        }
      });
      await ac("閒聊・CHAT.md（hire-background T1 #7）：兩人都有台詞 → a、b、a、b 輪流用各自的；有一人沒有 → 通用台詞", async () => {
        fs.writeFileSync(path.join(hroot, "agents/fion/CHAT.md"), "# 台詞\n> 說明\nF1\nF2\n");
        fs.writeFileSync(path.join(hroot, "agents/finn/CHAT.md"), "- N1\n- N2\n- N3\n");
        const p = await openH(H.url);
        const both = await p.evaluate(() => window.office.chatLinesFor("fion", "finn"));
        assert.equal(both.length, 4); assert.ok(["F1", "F2"].includes(both[0]) && ["F1", "F2"].includes(both[2]) && both[0] !== both[2]); assert.ok(both[1].startsWith("N") && both[3].startsWith("N") && both[1] !== both[3]);
        const generic = await p.evaluate(() => window.office.chatLinesFor("fion", "assistant"));   // assistant 的 CHAT.md 只有範本說明
        assert.ok(!generic.some(l => /^[FN]\d$/.test(l)) && generic.length >= 2, JSON.stringify(generic));
        await p.close();
      });
      await ac("招人・R3 A：寫 O-3 的人坐西翼 O-3；在網頁換座位到 O-6（西翼最南那間）：O-6 在 3D 畫面裡、可以點；就坐這 → team.json 寫成 O-6", async () => {
        const t0 = fs.readFileSync(HTEAM), t = hteam();
        t.departments.push({ name: "技術長室", people: [{ id: "theo", name: "Theo", title: "CTO", does: "架構", seat: "O-3", office: true }] });
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        try {
          const p = await openH(H.url);
          assert.deepEqual(await p.evaluate(() => [window.office.AGENTS.theo.seat, window.office.PLAN.people.theo.room]), ["O-3", "exec-theo"]);
          await p.click('#rail [data-id="theo"]');
          await p.click("#pBody .act-move");
          await p.waitForSelector("#hireSeat:not([hidden])"); await p.waitForTimeout(1200);
          const chip = p.locator('button.seatchip[data-code="O-6"]');
          assert.equal(await chip.isEnabled(), true, "O-6 空著要能點");
          const bb = await chip.boundingBox(), stage = await p.locator(".stage").boundingBox();
          assert.ok(bb && bb.x >= stage.x && bb.y >= stage.y && bb.x + bb.width <= stage.x + stage.width && bb.y + bb.height <= stage.y + stage.height, "O-6 不在 3D 畫面裡：" + JSON.stringify([bb, stage]));
          await chip.click({ timeout: 5000 });
          await p.click('#hireSeat [data-act="sit"]');
          await p.waitForEvent("load", { timeout: 15000 });
          const me = hteam().departments.at(-1).people[0];
          assert.deepEqual([me.seat, me.office], ["O-6", true]);
          await p.close();
        } finally { fs.writeFileSync(HTEAM, t0); }
      });
      await ac("招人・B4 K1：坐辦公室的人換座位，375／1280／2560 都框住整層樓（每一個座位都在 3D 畫面裡），O-1 自己的位子可以點", async () => {
        const t0 = fs.readFileSync(HTEAM);
        // 跟老闆的辦公室同一個形狀：13 個部門、15 人，法務 O-1、財務 O-2，其他人坐桌島（4 座）
        const D = [["開發部", ["eng-agent", "qa-agent"]], ["產品部", ["vince"]], ["設計部", ["ui-agent"]], ["行銷部", ["growth-lead", "copy-agent"]], ["文件管理部", ["docs-agent"]], ["行政部", ["june"]],
          ["客服部", ["support-agent"]], ["運動部", ["fit-agent"]], ["門市營運部", ["shop-agent"]], ["採購部", ["buyer-agent"]], ["培訓部", ["train-agent"]], ["語言訓練部", ["lang-agent"]], ["技術長", ["arch-agent"]]];
        fs.writeFileSync(HTEAM, JSON.stringify({ departments: D.map(([name, ids]) => ({ name, people: ids.map(id => ({ id, name: id.split("-")[0], title: "x", does: "x", ...(id === "support-agent" ? { seat: "O-1", office: true } : id === "buyer-agent" ? { seat: "O-2", office: true } : {}) })) })) }));
        try {
          for (const [w, h] of [[375, 812], [1280, 800], [2560, 1440]]) {
            const p = await openH(H.url, w, h);
            assert.equal(await p.evaluate(() => Object.keys(window.office.PLAN.people).length), 15);
            await p.click('#rail [data-id="support-agent"]');
            await p.click("#pBody .act-move");
            await p.waitForSelector("#hireSeat:not([hidden])"); await p.waitForTimeout(1200);
            const out = await p.evaluate(() => { const st = document.querySelector(".stage").getBoundingClientRect();
              return [...document.querySelectorAll(".seatchip")].filter(e => { const r = e.getBoundingClientRect(); return r.left < st.left || r.right > st.right || r.top < st.top || r.bottom > st.bottom; }).map(e => e.dataset.code); });
            const n = await p.locator(".seatchip").count();
            assert.equal(n, 44, "座位數");   // 32 個桌島位＋O-1～O-12（老闆、總經理的 L-1／L-2 不給選）
            assert.deepEqual(out, [], `${w}px 在 3D 畫面外的座位`);
            assert.equal(await p.locator('button.seatchip[data-code="O-1"]').isEnabled(), true);
            await shot(p, `T1-rev4-move-${w}.png`);
            await p.keyboard.press("Escape"); await p.close();
          }
        } finally { fs.writeFileSync(HTEAM, t0); }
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
        const tok = await cookieH(p, H.url);   // 另一個分頁先搶走
        const r = await fetch(H.url + "api/hire", { method: "POST", headers: { origin: H.url.slice(0, -1), "content-type": "application/json", cookie: tok }, body: JSON.stringify({ role: "custom", id: "rival", name: "Rival", dept: "研究部", title: "研究員", does: "x", look: { head: "male-a", body: "male-a", outfit: 0 }, seat: code }) });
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
        const p = await openH(H.url), tok = await cookieH(p, H.url);
        const other = (id, seat) => fetch(H.url + "api/hire", { method: "POST", headers: { origin: H.url.slice(0, -1), "content-type": "application/json", cookie: tok }, body: JSON.stringify({ role: "custom", id, name: id, dept: "研究部", title: "研究員", does: "x", look: { head: "male-a", body: "male-a", outfit: 0 }, seat }) });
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
        await p.waitForSelector(`.seatchip.taken[data-code="${code}"]`, { timeout: 10000 });   // 選座位重畫：被搶走的位子變成有人（座位標籤是 CSS2D，下一次 render 才進 DOM：要等，不能馬上數；審查 B5 E1）
        assert.equal(await p.locator(`.seatchip.taken[data-code="${code}"]`).count(), 1);
        await Promise.all([p.waitForEvent("load", { timeout: 15000 }), p.keyboard.press("Escape")]);   // 關掉畫面 → 這時才重新載入
        await p.waitForFunction(() => window.office?.state?.r1b, null, { timeout: 30000 });
        await p.close();
      });
      await ac("招人・B7 S1：新部門的人停在選座位時，別人坐進那座空桌島的預設位子 → 沒有頁面錯誤、選座卡還在、改選畫面上有的空位；Esc 關掉後重新載入", async () => {
        fs.writeFileSync(HTEAM, JSON.stringify({ departments: [{ name: "研究部", people: [{ id: "kai", name: "Kai", title: "研究員", does: "x", seat: "A-1" }] }] }));
        const p = await openH(H.url), perr = [];
        p.on("pageerror", e => perr.push(e.message));
        const tok = await cookieH(p, H.url);
        const drawn = await p.evaluate(() => window.office.PLAN.seats.map(q => q.code));
        await p.click("#hireBtn"); await p.locator('[data-k="name"]').fill("Sam"); await p.locator('[data-k="id"]').fill("sam");
        await p.click('#hireModal [data-act="next"]'); await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireSeat:not([hidden])");
        assert.equal((await p.locator("#hireSeat .code b").innerText()).trim(), "B-1");   // 行政部還沒有桌島 → 空桌島 B 的第一個位子
        const r = await fetch(H.url + "api/hire", { method: "POST", headers: { origin: H.url.slice(0, -1), "content-type": "application/json", cookie: tok }, body: JSON.stringify({ role: "custom", id: "y2", name: "Y2", dept: "設計部", title: "設計師", does: "x", look: { head: "male-a", body: "male-a", outfit: 0 }, seat: "B-1" }) });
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
      await ac("招人：12 間員工辦公室都有人 → 「要獨立辦公室」停用，提示寫「12 間都有人」（B1 F1、R3 A、office-capacity）", async () => {
        const t0 = fs.readFileSync(HTEAM), t = hteam();
        t.departments.push({ name: "主管室", people: Array.from({ length: 12 }, (_, i) => `O-${i + 1}`).map((seat, i) => ({ id: `boss${i}`, name: `Boss${i}`, title: "x", does: "x", seat, office: true })) });
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        try {
          const p = await openH(H.url);
          await p.click("#hireBtn"); await p.waitForSelector("#hireModal:not([hidden]) .s1");
          assert.equal(await p.locator('[data-k="office"]').isDisabled(), true);
          assert.match(await p.locator(".fld.office small").innerText(), /12 間都有人/);
          await p.close();
        } finally { fs.writeFileSync(HTEAM, t0); }
      });
      await ac("招人・hire-tags B1 N5：招人卡開著時名單多了一個部門 → 部門下拉跟著多一個，已經打的名字、選的部門都還在", async () => {
        const t0 = fs.readFileSync(HTEAM), t = structuredClone(legacy);
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        try {
          const p = await openH(H.url);
          await p.click("#hireBtn"); await p.waitForSelector("#hireModal:not([hidden]) .s1");
          await p.fill('#hireModal [data-k="name"]', "Nina"); await p.locator('#hireModal [data-k="deptSel"]').selectOption("開發部");
          t.departments.push({ name: "採購部", people: [] }); fs.writeFileSync(HTEAM, JSON.stringify(t));
          await p.waitForFunction(() => [...document.querySelectorAll('#hireModal [data-k="deptSel"] option')].some(o => o.textContent === "採購部"), null, { timeout: 15000 });
          assert.deepEqual([await p.locator('#hireModal [data-k="name"]').inputValue(), await p.locator('#hireModal [data-k="deptSel"]').evaluate(e => e.selectedOptions[0].textContent)], ["Nina", "開發部"]);
          await p.close();
        } finally { fs.writeFileSync(HTEAM, t0); }
      });
      await ac("招人・T1 hire-tags：部門是下拉，照 team.json 順序列出全部部門（沒人的也列）＋「＋ 新部門…」；範本的部門有就選它、沒有就預選新部門並帶入名字；選新部門才出現輸入框；英文代號有說明、上方寫「標 * 的是必填」（375、1280）", async () => {
        const t0 = fs.readFileSync(HTEAM), t = structuredClone(legacy);   // 自己的名單：前面的招人測試會加研究部、設計部
        t.departments.push({ name: "運動部", people: [] }, { name: "行銷部", people: [] });
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        try {
          for (const w of [1280, 375]) {
            const p = await openH(H.url, w, w === 375 ? 812 : 900);
            await p.click("#hireBtn"); await p.waitForSelector("#hireModal:not([hidden]) .s1");
            const sel = p.locator('#hireModal [data-k="deptSel"]');
            const opts = await sel.locator("option").allInnerTexts();
            assert.deepEqual(opts, ["開發部", "行政部", "運動部", "行銷部", "＋ 新部門…"]);
            assert.equal(await sel.evaluate(e => e.selectedOptions[0].textContent), "行政部");   // 第一個範本是助理・行政部
            assert.equal(await p.locator('#hireModal [data-k="dept"]').count(), 0);
            assert.match(await p.locator("#hireModal .hm-req").innerText(), /標 \* 的是必填/);
            assert.match(await p.locator("#hireModal .s1").innerText(), /英文代號（資料夾名稱）/);
            assert.match(await p.locator("#idHelp").innerText(), /agents\/<代號>\/[\s\S]*小寫英文、數字、-[\s\S]*建好後不能改/);
            assert.ok(await p.evaluate(() => { const m = document.querySelector("#hireModal"); return m.scrollWidth <= m.clientWidth + 1; }), `${w}：招人卡不能左右捲`);
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-hire-${w}-s1.png`) });
            if (SHOTS) { await sel.evaluate(e => { e.size = e.options.length; e.scrollIntoView({ block: "center" }); }); await p.screenshot({ path: path.join(SHOTS, `T1-hire-${w}-open.png`) }); await sel.evaluate(e => { e.size = 0; }); }   // 截圖用：原生下拉在 headless 不會停在展開，用 size 攤開
            // 範本的部門不存在（研究部）→ 預選新部門、帶入名字
            await p.locator('#hireModal [data-k="role"]').selectOption("researcher");
            assert.equal(await p.locator('#hireModal [data-k="deptSel"]').evaluate(e => e.selectedOptions[0].textContent), "＋ 新部門…");
            assert.equal(await p.locator('#hireModal [data-k="dept"]').inputValue(), "研究部");
            // 選現有部門 → 輸入框收起來；選「＋ 新部門」→ 空白輸入框、游標在裡面
            await p.locator('#hireModal [data-k="deptSel"]').selectOption("運動部");
            assert.equal(await p.locator('#hireModal [data-k="dept"]').count(), 0);
            await p.locator('#hireModal [data-k="deptSel"]').selectOption({ label: "＋ 新部門…" });
            assert.equal(await p.evaluate(() => document.activeElement?.dataset.k), "dept");
            assert.equal(await p.locator('#hireModal [data-k="dept"]').inputValue(), "");
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-hire-${w}-newdept.png`) });
            await p.locator('[data-k="name"]').fill("Ivy");
            await p.click('#hireModal [data-act="next"]');
            assert.match(await p.locator("#s1err").innerText(), /請填「部門」/);
            await p.locator('#hireModal [data-k="dept"]').fill("運動部門");
            await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireModal .s2");
            await p.click('#hireModal [data-act="back"]'); await p.waitForSelector("#hireModal .s1");
            assert.equal(await p.locator('#hireModal [data-k="dept"]').inputValue(), "運動部門");   // 回上一步新部門名字還在
            // 自訂：部門清空，要自己選
            await p.locator('#hireModal [data-k="role"]').selectOption("custom");
            assert.equal(await p.locator('#hireModal [data-k="deptSel"]').evaluate(e => e.selectedOptions[0].textContent), "選一個部門");
            await p.close();
          }
        } finally { fs.writeFileSync(HTEAM, t0); }
      });
      await ac("招人・AI 建議：打職位描述按「幫我填」→ 等待中 → 總經理 hire-suggest reply → 表單填好（新部門／現有部門）、英文代號自動帶、不自動招聘；換一組帶 prev；90 秒沒回提示可能沒在線；375 不左右捲、按鈕 ≥ 44", async () => {
        const t0 = fs.readFileSync(HTEAM), HRT = path.join(hroot, "runtime"), SUGD = path.join(HRT, "hire-suggest");
        fs.writeFileSync(HTEAM, JSON.stringify(legacy));
        const ids = () => { try { return fs.readdirSync(SUGD).sort(); } catch { return []; } };
        const reply = (id, s) => {   // 模擬總經理：真的跑 CLI，向這個 server 核對 sha 再寫
          const f = path.join(hroot, `sug-${id}.json`); fs.writeFileSync(f, JSON.stringify(s));
          return execFileSync(process.execPath, [path.join(REPO, "scripts", "hire-suggest.mjs"), "reply", id, "--file", f], { env: { ...process.env, OFFICE_RUNTIME: HRT, OFFICE_PORT: String(H.port) }, encoding: "utf8", timeout: 60000 });
        };
        const ask = async (p, text) => {
          const before = ids();
          await p.locator("#hsText").fill(text); await p.click('#hireModal [data-act="suggest"]');
          await p.waitForFunction(() => /想一下|可能沒在線/.test(document.querySelector("#hsMsg")?.textContent || ""), null, { timeout: 10000 });
          const id = ids().find(x => !before.includes(x)); assert.ok(id, "沒有新的 request");
          return id;
        };
        const val = (p, k) => p.locator(`#hireModal [data-k="${k}"]`).inputValue();
        try {
          for (const w of [1280, 375]) {
            const p = await openH(H.url, w, w === 375 ? 812 : 900);
            await p.click("#hireBtn"); await p.waitForSelector("#hireModal:not([hidden]) .s1");
            assert.equal(await p.locator('#hireModal [data-act="suggest"]').innerText(), "幫我填");
            assert.match(await p.locator("#hsMsg").innerText(), /幫你填下面的欄位.*不會自動招聘/);
            await p.locator("#hsText").fill("私人醫生、健康專家");
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-suggest-${w}-input.png`) });
            // 送出 → 等待中：request.json、事件一行、按鈕停用
            const evf = path.join(HRT, "office-events.log"), ev0 = fs.existsSync(evf) ? fs.readFileSync(evf, "utf8") : "";
            const id = await ask(p, "私人醫生、健康專家");
            assert.match(await p.locator("#hsMsg").innerText(), /想一下/);
            assert.equal(await p.locator('#hireModal [data-act="suggest"]').isDisabled(), true);
            const q = JSON.parse(fs.readFileSync(path.join(SUGD, id, "request.json"), "utf8"));
            assert.equal(q.text, "私人醫生、健康專家"); assert.deepEqual(q.depts, ["開發部", "行政部"]);
            assert.equal(fs.readFileSync(evf, "utf8").slice(ev0.length), `HIRE_SUGGEST ${id} ${q.created_at}\n`);
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-suggest-${w}-waiting.png`) });
            if (w === 375) {
              assert.ok(await p.evaluate(() => { const m = document.querySelector("#hireModal"); return m.scrollWidth <= m.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }), "375 不能左右捲");
              const bb = await p.locator('#hireModal [data-act="suggest"]').boundingBox();
              assert.ok(bb.height >= 44 && bb.x >= 0 && bb.x + bb.width <= 375, `按鈕 ${JSON.stringify(bb)}`);
            }
            // 總經理回：新部門
            assert.match(reply(id, { name: "Grace", dept: "品管部", title: "Health Advisor", does: "整理健康資訊、提醒回診和運動", not: "不診斷、不開藥；只整理資訊並建議找醫師", soul: "細心\n溫和\n守時", background: "台大醫學系畢業\n家醫科 10 年" }), /已寫建議/);
            await p.waitForFunction(() => document.querySelector("#hsMsg")?.textContent.includes("已填入"), null, { timeout: 10000 });
            assert.equal(await val(p, "name"), "Grace"); assert.equal(await val(p, "id"), "grace"); assert.equal(await val(p, "role"), "custom");
            assert.equal(await p.locator('#hireModal [data-k="deptSel"]').evaluate(e => e.selectedOptions[0].textContent), "＋ 新部門…");
            assert.equal(await val(p, "dept"), "品管部"); assert.equal(await val(p, "title"), "Health Advisor");
            assert.equal(await val(p, "does"), "整理健康資訊、提醒回診和運動"); assert.equal(await val(p, "not"), "不診斷、不開藥；只整理資訊並建議找醫師"); assert.equal(await val(p, "soul"), "細心、溫和、守時");
            assert.equal(await val(p, "background"), "台大醫學系畢業\n家醫科 10 年");   // 背景是多行欄位：保留換行（hire-background T1）
            assert.equal(await p.locator('#hireModal [data-act="suggest"]').innerText(), "換一組");
            assert.equal(fs.readFileSync(HTEAM, "utf8"), JSON.stringify(legacy));   // 不會自動招聘
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-suggest-${w}-filled.png`) });
            if (w === 375) { await p.close(); continue; }
            // 換一組：帶 prev；這次是現有部門 → 選現有的、沒有新部門輸入框
            const id2 = await ask(p, "私人醫生、健康專家");
            assert.equal(JSON.parse(fs.readFileSync(path.join(SUGD, id2, "request.json"), "utf8")).prev, id);
            reply(id2, { name: "Tess", dept: "行政部", title: "Wellness Assistant", does: "整理健康資料" });
            await p.waitForFunction(() => document.querySelector('#hireModal [data-k="name"]')?.value === "Tess", null, { timeout: 10000 });
            assert.equal(await p.locator('#hireModal [data-k="deptSel"]').evaluate(e => e.selectedOptions[0].textContent), "行政部");
            assert.equal(await p.locator('#hireModal [data-k="dept"]').count(), 0);
            assert.equal(await val(p, "id"), "tess"); assert.equal(await val(p, "not"), ""); assert.equal(await val(p, "background"), "");   // 沒有 background 的建議（舊格式）照樣能用
            // 填好的都可以改，照常下一步（還是要自己按到招聘）
            await p.locator('#hireModal [data-k="title"]').fill("Health Coach");
            await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireModal .s2");
            await p.click('#hireModal [data-act="back"]'); await p.waitForSelector("#hireModal .s1");
            assert.equal(await val(p, "title"), "Health Coach");
            assert.equal(fs.readFileSync(HTEAM, "utf8"), JSON.stringify(legacy));
            // 90 秒沒回（測試縮成 1.5 秒）→ 可能沒在線、按鈕可以再按
            await p.evaluate(() => { globalThis.__hireSuggestWaitMs = 1500; });
            const idL = await ask(p, "律師");
            await p.waitForFunction(() => document.querySelector("#hsMsg")?.textContent.includes("可能沒在線"), null, { timeout: 10000 });
            assert.match(await p.locator("#hsMsg").innerText(), /可以自己填，或稍後再按一次/);
            assert.equal(await p.locator('#hireModal [data-act="suggest"]').isDisabled(), false);
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-suggest-${w}-late.png`) });
            // F1（審查 B1）：晚到 → 老闆照提示自己填 → 建議到了不蓋掉，顯示「套用」；按了才換
            await p.locator('#hireModal [data-k="name"]').fill("老闆手填");
            reply(idL, { name: "Wade", dept: "客服部", title: "Legal Assistant", does: "整理合約重點", not: "不提供法律意見；只整理資訊並建議找律師" });
            await p.waitForFunction(() => document.querySelector("#hsMsg")?.textContent.includes("建議到了"), null, { timeout: 10000 });
            await p.waitForTimeout(2500);   // 再多輪詢一次也不會蓋
            assert.equal(await val(p, "name"), "老闆手填");
            assert.equal(await p.locator('#hireModal [data-act="apply"]').isVisible(), true);
            if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `T1-rev1-arrived-${w}.png`) });
            await p.click('#hireModal [data-act="apply"]');
            await p.waitForFunction(() => document.querySelector('#hireModal [data-k="name"]')?.value === "Wade", null, { timeout: 5000 });
            assert.equal(await val(p, "dept"), "客服部"); assert.match(await p.locator("#hsMsg").innerText(), /已填入/);
            assert.equal(await p.locator('#hireModal [data-act="apply"]').isVisible(), false);
            // F1：準時到、但等的時候動過表單 → 也不蓋
            await p.evaluate(() => { globalThis.__hireSuggestWaitMs = 60000; });
            const idD = await ask(p, "會計師");
            await p.locator('#hireModal [data-k="title"]').fill("我自己改的職稱");
            reply(idD, { name: "Ava", dept: "採購部", title: "Accountant", does: "整理帳目" });
            await p.waitForFunction(() => document.querySelector("#hsMsg")?.textContent.includes("建議到了"), null, { timeout: 10000 });
            assert.equal(await val(p, "title"), "我自己改的職稱"); assert.equal(await val(p, "name"), "Wade");
            // F4（審查 B1）：等的時候去 S2，回 S1 後接著輪詢、照常填入
            const idF = await ask(p, "營養師");
            await p.click('#hireModal [data-act="next"]'); await p.waitForSelector("#hireModal .s2");
            reply(idF, { name: "Sage", dept: "品管部", title: "Nutritionist", does: "整理飲食紀錄" });
            await p.waitForTimeout(2500);
            await p.click('#hireModal [data-act="back"]'); await p.waitForSelector("#hireModal .s1");
            await p.waitForFunction(() => document.querySelector('#hireModal [data-k="name"]')?.value === "Sage", null, { timeout: 10000 });
            // F5：suggestion.json 壞掉 → 提示格式有誤，不是一直「想一下」
            const idB = await ask(p, "設計師");
            fs.writeFileSync(path.join(SUGD, idB, "suggestion.json"), "{not json");
            await p.waitForFunction(() => document.querySelector("#hsMsg")?.textContent.includes("建議格式有誤，請再按一次"), null, { timeout: 10000 });
            assert.equal(await val(p, "name"), "Sage");
            // 空的描述不送
            const n0 = ids().length;
            await p.locator("#hsText").fill(" "); await p.click('#hireModal [data-act="suggest"]');
            assert.match(await p.locator("#hsMsg").innerText(), /先打一句職位描述/);
            assert.equal(ids().length, n0);
            await p.close();
          }
        } finally { fs.writeFileSync(HTEAM, t0); }
      });
      await ac("招人：id 即時檢查（重複、格式不對）；滿 30 人時＋招人變灰", async () => {
        const p = await openH(H.url);
        await p.click("#hireBtn"); await p.locator('[data-k="id"]').fill("kai");
        assert.match(await p.locator("#idMsg").innerText(), /已經有 kai/);
        await p.locator('[data-k="id"]').fill("Bad Id"); assert.match(await p.locator("#idMsg").innerText(), /小寫英文/);
        await p.close();
        const t = hteam(); t.departments.push({ name: "滿", people: Array.from({ length: 30 - t.departments.flatMap(d => d.people).length }, (_, i) => ({ id: `f${i}`, name: `F${i}`, title: "x", does: "x" })) });
        fs.writeFileSync(HTEAM, JSON.stringify(t));
        const q = await openH(H.url);
        await q.waitForFunction(() => document.querySelector("#hireBtn")?.disabled === true, null, { timeout: 10000 });
        assert.match(await q.locator("#hireBtn").getAttribute("title"), /最多 30 人/);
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


  // ---------- 會議室畫面（meeting-ui T1）：自己的 server（有 session 紀錄的人才能開會），fixture 用 meeting.mjs 建 ----------
  {
    const mroot = fs.mkdtempSync(path.join(os.tmpdir(), "office-meeting-")), MTEAM = path.join(mroot, "team.json"), MRUNS = path.join(mroot, "runtime", "runs"), MSES = path.join(mroot, "atlas.jsonl");
    fs.mkdirSync(MRUNS, { recursive: true }); fs.writeFileSync(MSES, ""); fs.writeFileSync(path.join(mroot, "README.md"), "# readme\n");
    const MP = [["dev", "Ben", "開發部"], ["qa", "Kim", "開發部"], ["design", "Ivy", "設計部"], ["mkt", "Noah", "行銷部"], ["amy", "Amy", "產品部"], ["wade", "Wade", "產品部"], ["law", "Felix", "客服部"]];
    fs.writeFileSync(MTEAM, JSON.stringify({ departments: ["開發部", "設計部", "行銷部", "產品部", "客服部"].map(d => ({ name: d, people: MP.filter(x => x[2] === d).map(([id, n]) => person(id, n)) })) }));
    for (const [id] of MP.slice(0, 5)) {   // wade 沒做新人訓練（沒有 session 紀錄）
      const dir = path.join(mroot, ".claude/projects", path.join(mroot, "agents", id).replace(/[^A-Za-z0-9]/g, "-"));
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "s.jsonl"), JSON.stringify({ type: "user", message: { content: "hi" }, timestamp: new Date().toISOString() }) + "\n");
    }
    const MENV = { OFFICE_TEAM_FILE: MTEAM, OFFICE_SESSION_FILE: MSES }, M = meetingCli(MENV);   // MENV.OFFICE_PORT：會議 server 起來後補上（--from-request、--from-reply 向它核對，F1）
    const endRun = n => { const f = path.join(MRUNS, n, "meeting", "meta.json"); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), ended_at: new Date().toISOString(), ended_by: "web" })); };
    const runOf = n => path.join(MRUNS, n), pjson = n => JSON.parse(fs.readFileSync(path.join(runOf(n), "meeting", "plan.json"), "utf8"));
    const PL = { tasks: [{ id: "T1", owner: "mkt", title: "寫首屏文案", depends_on: [], acceptance: ["三組標題"] }, { id: "T2", owner: "design", title: "主圖", depends_on: ["T1"], acceptance: ["兩個尺寸"] }, { id: "T3", owner: "dev", title: "做頁面", depends_on: ["T2"], acceptance: ["可以送出"] }] };
    const mkPending = (n, o = {}) => {
      M("open", runOf(n), "--goal", o.goal || "候補名單頁", "--people", "mkt,design,dev", "--host", "owner", "--opening", o.opening || "開始", ...(o.why ? ["--why", `mkt=${o.why}`] : []));
      fs.writeFileSync(path.join(mroot, "pl.json"), JSON.stringify(PL)); fs.writeFileSync(path.join(mroot, "pl.md"), o.md || "# 計畫\n<b>粗體</b>\n");
      M("plan", runOf(n), "--json", path.join(mroot, "pl.json"), "--md", path.join(mroot, "pl.md"), "--summary", o.summary || "照順序做：文案 → 主圖 → 頁面");
    };
    const speech = id => `我負責：${id} 的部分\n我不做：其他\n我需要先拿到：無\n我交出去的東西：${id}.md\n風險：晚交 → 延後 → 先交草稿\n大小：小\n依據：README.md`;
    let said = 0;
    const say = (n, id, text = speech(id)) => {
      said++; fs.appendFileSync(MSES, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "m" + said, name: "Agent", input: { description: `會議發言 ${n} ${id}` } }] } }) + "\n"
        + JSON.stringify({ type: "user", toolUseResult: { usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20000 + said, output_tokens: 300 } }, message: { content: [{ type: "tool_result", tool_use_id: "m" + said }] } }) + "\n");
      fs.writeFileSync(path.join(mroot, "sp.txt"), text); M("said", runOf(n), id, "--file", path.join(mroot, "sp.txt"));
    };
    const startM = async (env = {}) => {
      return bootServer({ OFFICE_ROOT: mroot, HOME: mroot, OFFICE_SESSION_FILE: MSES, ...env });
    };
    const openM = async (url, w = 1280, h = 820) => {
      const p = await browser.newPage({ viewport: { width: w, height: h } });
      p.on("pageerror", e => errors.push(`meeting ${w}: ${e.message}`));
      await p.goto(url);
      await p.waitForFunction(() => window.office && Object.keys(window.office.state).length >= 2, null, { timeout: 30000 });
      await p.waitForTimeout(1500);
      return p;
    };
    const shotM = (p, n, o = {}) => SHOTS && p.screenshot({ path: path.join(SHOTS, n), ...o });
    const openPanel = async (p, run) => { await p.click("#meetBtn"); await p.waitForFunction(() => [...document.querySelectorAll("#mtg:not([hidden]) .m-left .m-ttl, #mtg:not([hidden]) .m-right .m-hd")].some(e => e.offsetParent)); /* open() 先讀清單才畫：等畫好（手機可能直接是詳情頁） */ if (run) { await p.click(`#mtg .m-mi[data-run="${run}"]`); await p.waitForSelector(`#mtg .m-mi.on[data-run="${run}"]`); await p.waitForSelector("#mtg .m-hd h2"); } };
    const at3d = (p, x, y, z) => p.evaluate(([x, y, z]) => { const { camera, PLAN } = window.office, v = new window.office.THREE_V(x, y, z).project(camera), r = document.querySelector(".stage canvas:not(#mm)").getBoundingClientRect();
      return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, [x, y, z]);
    const inRoomM = (p, ids) => p.evaluate(ids => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet");
      return ids.every(id => { const q = state[id]?.root.position; return q && !state[id].moving && q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1; }); }, ids);
    const MS = await startM(); MENV.OFFICE_PORT = String(MS.port);
    try {
      await ac("會議室・入口（R1、R2）：工具列、點會議室、點大螢幕都打開同一個畫面；舊的 #meetPanel 不在了；Esc 關掉、鏡頭沒動", async () => {
        const p = await openM(MS.url);
        assert.equal(await p.locator("#meetPanel").count(), 0);
        const t0 = await p.evaluate(() => window.office.controls.target.toArray());
        await openPanel(p);
        assert.equal(await p.locator("#mtg .m-new").isVisible(), true);
        assert.match(await p.locator("#mtg .m-empty").innerText(), /還沒有會議/);
        await shotM(p, "T1-1-empty.png");
        await p.keyboard.press("Escape");
        assert.equal(await p.locator("#mtg").isHidden(), true);
        assert.deepEqual(await p.evaluate(() => window.office.controls.target.toArray()), t0);
        for (const [x, y, z] of [[14, 0.05, -8.2], [14, 1.6, -12.78]]) {   // 會議室地板、北牆大螢幕
          const [cx, cy] = await at3d(p, x, y, z);
          await p.mouse.click(cx, cy);
          await p.waitForSelector("#mtg:not([hidden])", { timeout: 5000 });
          await p.click("#mtg .m-hd [data-act=close]");
        }
        await p.close();
      });
      const form = async p => { await openPanel(p); await p.click("#mtg [data-act=new]"); await p.waitForSelector("#mtg .m-gform"); };
      const chip = (p, id) => p.locator(`#mtg [data-act=chip][data-id="${id}"]`), sendBtn = p => p.locator("#mtg [data-act=send]");
      const deptRow = (p, d) => p.locator(`#mtg .m-dept[data-dept="${d}"]`);
      await ac("會議室・發起表單（J2 §7）：第一眼的欄位、進階摺疊；標題 30／目標 800 擋住、字數變紅；空的時候按鈕灰、寫差什麼；部門順序照 team.json、沒有總經理和你；新人灰、不算；沒可選的部門收進其他部門", async () => {
        const p = await openM(MS.url);
        await form(p);
        for (const sel of ["#mtg .m-hostrow", "#mTitle", "#mGoal", "#mtg .m-depts", "#mtg [data-act=send]"]) assert.equal(await p.locator(sel).first().isVisible(), true, sel);
        assert.equal(await p.locator("#mtg details.m-adv").evaluate(e => e.open), false);
        assert.match(await p.locator("#mtg .m-hostrow").innerText(), /總經理主持/);
        assert.equal(await sendBtn(p).isDisabled(), true);
        assert.match(await p.locator("#mtg .m-probs").innerText(), /還要填標題、寫想要什麼、選 2 位/);
        await p.fill("#mTitle", "一二三四五六七八九十".repeat(4)); assert.equal((await p.inputValue("#mTitle")).length, 30);
        assert.equal(await p.locator("#mTitle").locator("xpath=..").locator(".m-cnt.over").count(), 1);
        await p.fill("#mGoal", "目".repeat(900)); assert.equal((await p.inputValue("#mGoal")).length, 800);
        assert.equal(await p.locator("#mGoal").locator("xpath=..").locator(".m-cnt.over").count(), 1);
        assert.deepEqual(await p.locator("#mtg .m-dept").evaluateAll(es => es.filter(e => !e.closest(".m-other")).map(e => e.dataset.dept)), ["開發部", "設計部", "行銷部", "產品部"]);
        assert.equal(await p.locator('#mtg [data-act=chip][data-id="atlas"], #mtg [data-act=chip][data-id="owner"]').count(), 0);
        assert.equal(await chip(p, "wade").isDisabled(), true); assert.equal(await chip(p, "wade").getAttribute("title"), "新人訓練還沒完成");
        assert.match(await deptRow(p, "產品部").locator(".m-cnt").innerText(), /0／1/);   // Wade 不算在 y
        assert.equal(await p.locator("#mtg details.m-other").evaluate(e => e.open), false);
        assert.match(await p.locator("#mtg details.m-other summary").innerText(), /客服部/);
        await shotM(p, "T1-rev3-F1-empty.png");
        await p.close();
      });
      await ac("會議室・換場從頂端開始（審查 B1 F1）、選單不算在打字（B1 N1）：A 場捲到底 → 點 B 場、按發起會議 → .m-body 在頂端；焦點在計畫表的下拉選單時，輪詢照樣重畫右邊", async () => {
        for (const [n, goal] of [["e2e-scrA", "捲動 A"], ["e2e-scrB", "捲動 B"]]) {
          M("open", runOf(n), "--goal", goal, "--people", "mkt,design,dev", "--host", "owner", "--opening", "開始");
          fs.writeFileSync(path.join(mroot, n + ".json"), JSON.stringify(PL)); fs.writeFileSync(path.join(mroot, n + ".md"), "# 計畫\n");
          M("plan", runOf(n), "--json", path.join(mroot, n + ".json"), "--md", path.join(mroot, n + ".md"));   // 待批准：計畫表有下拉選單
        }
        const p = await openM(MS.url, 1280, 460);   // 矮一點，右邊才捲得動
        await openPanel(p, "e2e-scrA");
        const top = () => p.evaluate(() => document.querySelector("#mtg .m-right .m-body").scrollTop);
        await p.evaluate(() => { const b = document.querySelector("#mtg .m-right .m-body"); b.scrollTop = b.scrollHeight; });
        assert.ok(await top() > 50, "A 場捲不動（測試失效）");
        await p.click('#mtg .m-mi[data-run="e2e-scrB"]'); await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("捲動 B"));
        assert.equal(await top(), 0, "換到 B 場還停在 A 場的捲動位置");
        await p.evaluate(() => { const b = document.querySelector("#mtg .m-right .m-body"); b.scrollTop = b.scrollHeight; });
        await p.click("#mtg [data-act=new]"); await p.waitForSelector("#mtg .m-gform");
        assert.equal(await top(), 0, "打開發起表單還停在上一場的捲動位置");
        // 同一場重畫（輪詢）照舊留在原位
        await p.click('#mtg .m-mi[data-run="e2e-scrA"]'); await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("捲動 A"));
        await p.evaluate(() => { const b = document.querySelector("#mtg .m-right .m-body"); b.scrollTop = b.scrollHeight; });
        const before = await top(), mark = () => p.evaluate(() => { document.querySelector("#mtg .m-right .m-body").dataset.mark = "1"; });
        await mark(); await p.waitForFunction(() => !document.querySelector("#mtg .m-right .m-body[data-mark]"), null, { timeout: 9000 });   // 輪詢重畫過
        assert.equal(await top(), before, "同一場重畫要留在原位");
        // B1 N1：焦點在下拉選單，輪詢還是會重畫右邊
        await p.locator('#mtg tr[data-task="T1"] select[data-f="owner"]').focus();
        await mark(); await p.waitForFunction(() => !document.querySelector("#mtg .m-right .m-body[data-mark]"), null, { timeout: 9000 });
        await p.close();
      });
      await ac("會議室・發起表單打字不失焦（老闆 2026-11-10）：表單開著時輪詢重畫，標題、想要什麼、進階欄位的焦點、游標、已輸入的字都留著，可以接著打；輸入法組字中重畫也不打斷；按鈕重畫（Safari 按按鈕不搶焦點）後焦點、游標放回原欄位", async () => {
        const p = await openM(MS.url);
        await form(p);
        const can = await p.locator("#mtg [data-act=chip]:not([disabled])").evaluateAll(es => es.map(e => e.dataset.id));   // 單跑時有 session 的人跟全跑不同：挑現在選得到的
        assert.ok(can.length >= 2, JSON.stringify(can));
        await p.click("#mtg details.m-adv summary"); await chip(p, can[0]).click();   // 選了人，進階才有「為什麼找他」
        const caret = () => p.evaluate(() => { const a = document.activeElement; return [a.id || a.dataset.k + (a.dataset.i ?? a.dataset.id ?? ""), a.value, a.selectionStart]; });
        // 等一輪輪詢真的重畫過：左邊清單每次 render 都會整個換掉，做個記號，記號不見就是畫過了
        const repainted = async () => { await p.evaluate(() => { document.querySelector("#mtg .m-left .m-ttl").dataset.mark = "1"; }); await p.waitForFunction(() => !document.querySelector('#mtg .m-left .m-ttl[data-mark]'), null, { timeout: 8000 }); };
        for (const [sel, key] of [["#mTitle", "mTitle"], ["#mGoal", "mGoal"], [`#mtg [data-k="why"][data-id="${can[0]}"]`, "why" + can[0]], ['#mtg [data-k="read"][data-i="0"]', "read0"]]) {
          await p.click(sel); await p.keyboard.type("候補頁"); await p.keyboard.press("ArrowLeft");   // 游標停在中間
          await repainted();
          assert.deepEqual(await caret(), [key, "候補頁", 2], `${key}：輪詢重畫後焦點、游標、字要留著`);
          await p.keyboard.type("名");
          assert.deepEqual(await caret(), [key, "候補名頁", 3], `${key}：可以接著打`);
        }
        // 輸入法組字中（注音打到一半）遇到輪詢重畫：組字不被打斷，選字後字進到同一格
        const cdp = await p.context().newCDPSession(p);
        await p.click("#mTitle"); await p.keyboard.press("End");
        await cdp.send("Input.imeSetComposition", { text: "ㄕㄤˋ", selectionStart: 3, selectionEnd: 3 });
        await repainted();
        await cdp.send("Input.insertText", { text: "上" });
        assert.deepEqual(await caret(), ["mTitle", "候補名頁上", 5], "組字中被重畫打斷");
        // 按鈕觸發的重畫（chip）：用程式點，焦點留在輸入框（跟 Safari 一樣）→ 表單照樣重畫，焦點、游標放回「想要什麼」
        await p.click("#mGoal"); await p.evaluate(() => document.getElementById("mGoal").setSelectionRange(1, 1));
        await p.evaluate(id => document.querySelector(`#mtg [data-act=chip][data-id="${id}"]`).click(), can[1]);
        assert.equal(await chip(p, can[1]).getAttribute("aria-pressed"), "true", "按鈕的動作要照畫");
        assert.deepEqual(await caret(), ["mGoal", "候補名頁", 1], "按鈕重畫後焦點、游標沒放回去");
        await p.close();
      });
      await ac("會議室・發起表單（J2 §7、老闆 2026-11-11 不限人數）：部門「1／2」→ 全部加入 → 「2／2」、變全部移出；選了 3 位全部加入照樣能按、選 4 位其他頭像照樣能點、寫「已選 4 位」；換人（員工主持鎖定、人數不變；你主持要寫開場、N 不算你）", async () => {
        const p = await openM(MS.url);
        await form(p);
        await chip(p, "dev").click();
        assert.match(await deptRow(p, "開發部").innerText(), /1／2[\s\S]*全部加入/);
        await deptRow(p, "開發部").locator("[data-act=dept-in]").click();
        assert.match(await deptRow(p, "開發部").innerText(), /2／2[\s\S]*全部移出/);
        await deptRow(p, "開發部").locator("[data-act=dept-out]").click();
        for (const id of ["design", "mkt", "amy"]) await chip(p, id).click();
        const all = deptRow(p, "開發部").locator("[data-act=dept-in]");
        assert.equal(await all.isDisabled(), false); assert.equal(await all.getAttribute("title"), null);   // 不設上限
        await chip(p, "dev").click();
        assert.equal(await chip(p, "qa").isDisabled(), false); assert.equal(await chip(p, "qa").getAttribute("title"), null);
        assert.match(await p.locator("#mtg .m-gform").innerText(), /已選 4 位（不含主持人）/); assert.equal(await p.locator("#mtg .m-many").count(), 0);
        assert.equal(await sendBtn(p).innerText(), "召集 5 人開會");   // 4 位＋總經理主持
        await shotM(p, "T1-rev3-F2-full.png");
        await chip(p, "dev").click(); await chip(p, "amy").click();   // 剩 Ivy、Noah：2 位＋總經理＝3
        assert.equal(await sendBtn(p).innerText(), "召集 3 人開會");
        await p.click("#mtg [data-act=host-toggle]");
        await p.selectOption("#mtg select[data-k=hoststaff]", "dev");
        assert.match(await chip(p, "dev").innerText(), /主持/); assert.equal(await chip(p, "dev").isDisabled(), true);
        assert.equal(await sendBtn(p).innerText(), "召集 3 人開會");   // 員工主持：人數不變（主持人本來就有算）
        await shotM(p, "T1-rev3-F3-host-employee.png");
        await p.click("#mtg [data-act=host-pick][data-host=owner]");
        assert.equal(await p.locator("#mOpen").isVisible(), true);
        assert.match(await chip(p, "dev").innerText(), /^((?!主持).)*$/s);   // Ben 不再是主持，也不在與會者裡
        assert.equal(await sendBtn(p).innerText(), "召集 2 人開會");   // 你主持：N 不算你
        await p.fill("#mTitle", "t"); await p.fill("#mGoal", "g");
        assert.match(await p.locator("#mtg .m-probs").innerText(), /寫開場白/);
        await shotM(p, "T1-rev3-F3b-host-you.png");
        await p.close();
      });
      await ac("會議室・發起表單（J2 §7、H2）：進階的必讀檔 ../x → 送出後進階自動展開、那一格紅字、不建 run；理由和必讀都空也能送出（why {}、reads []）", async () => {
        const p = await openM(MS.url);
        await form(p);
        await p.fill("#mTitle", "必讀測試"); await p.fill("#mGoal", "看看必讀檔");
        for (const id of ["design", "mkt"]) await chip(p, id).click();
        await p.locator("#mtg details.m-adv summary").click();
        await p.fill("#mtg input[data-k=read][data-i='0']", "../x");
        await p.locator("#mtg details.m-adv summary").click();   // 收起來：錯誤要讓它自己打開
        const before = fs.readdirSync(MRUNS).length;
        await sendBtn(p).click();
        await p.waitForSelector("#mtg details.m-adv[open] .m-err");
        assert.match(await p.locator("#mtg details.m-adv .m-err").innerText(), /檔案不存在或不能用/);
        assert.equal(fs.readdirSync(MRUNS).length, before);
        await shotM(p, "T1-rev3-F4-error.png");
        await p.fill("#mtg input[data-k=read][data-i='0']", "");
        await sendBtn(p).click();
        await p.waitForSelector("#mtg .m-say", { state: "attached" });
        const run = fs.readdirSync(MRUNS).filter(n => /meeting/.test(n)).sort().at(-1), req = JSON.parse(fs.readFileSync(path.join(MRUNS, run, "meeting", "request.json"), "utf8"));
        assert.deepEqual([req.title, req.why, req.reads, req.host], ["必讀測試", {}, [], "atlas"]);
        await p.click("#mtg [data-act=end]"); await p.click("#mtg [data-act=dlg-yes]");   // 收掉：後面的召集測試要乾淨的會議室
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
        await p.close();
      });
      const seated = (p, ids, host) => p.waitForFunction(([ids, host]) => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet"), h = PLAN.spots.meetHost;
        const ok = id => { const q = state[id].root.position; return !state[id].moving && q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1; };
        return ids.every(ok) && (!host || (!state[host].moving && Math.hypot(state[host].root.position.x - h[0], state[host].root.position.z - h[1]) < 0.05)); }, [ids, host], { timeout: 150000, polling: 200 });
      // 會議裡的人頭上的整個名牌（名字＋會議標籤）兩兩不重疊、都看得到；開會時沒有工作泡泡（設計師 R3）
      const tagsOk = async (p, ids) => {
        const r = await p.evaluate(ids => ids.map(id => { const t = document.querySelector(`.tag[data-id="${id}"]`), b = t.querySelector(".name").getBoundingClientRect(), m = t.querySelector(".mt").getBoundingClientRect();
          return { id, hid: t.classList.contains("hid"), st: !t.querySelector(".st").hidden, box: [Math.min(b.left, m.left), m.top, Math.max(b.right, m.right), b.bottom] }; }), ids);
        const dbg = () => p.evaluate(() => Object.values(window.office.state).map(s => { const v = new window.office.THREE_V(); s.tag.getWorldPosition(v).project(window.office.camera); const n = s.tagEl.querySelector(".name"), mt = s.tagEl.querySelector(".mt"), st = s.tagEl.querySelector(".st"), lr = document.querySelector(".stage canvas:not(#mm)").getBoundingClientRect();
          return [s.id, Math.round((v.x + 1) / 2 * lr.width), Math.round((1 - v.y) / 2 * lr.height), n.offsetWidth, n.offsetHeight, mt && !mt.hidden ? mt.offsetWidth : 0, st && !st.hidden ? st.offsetWidth : 0, s.tagEl.className]; }));
        for (const x of r) { if (x.hid || x.st) assert.fail(`${x.id} ${x.hid ? "的名牌被藏起來" : "開會時還有工作泡泡"}：${JSON.stringify(await dbg())}`); }
        for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const [a, b] = [r[i].box, r[j].box];
          assert.ok(!(a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1), `${r[i].id}×${r[j].id} 名牌重疊`); }
      };
      let GRUN;
      await ac("會議室・召集（J2 §3、§7）：按下 1 秒內鏡頭拉近、大家出發、總經理走向大螢幕旁；坐好後頭上「等開會」、大螢幕「標題・召集中」；句子卡可以複製；膠囊「標題・召集中・N 人」", async () => {
        const p = await openM(MS.url);
        await form(p);
        await p.fill("#mTitle", "候補名單頁上線"); await p.fill("#mGoal", "兩週內上線候補名單頁：留 email 排隊。");
        for (const id of ["design", "mkt", "amy"]) await chip(p, id).click();
        await p.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; });
        const t0 = Date.now();
        await sendBtn(p).click();
        await p.waitForFunction(() => { const { state, camera } = window.office, h = window.office.meetingHome();
          return h.design && h.mkt && h.amy && h.atlas === "meetHost" && ["design", "mkt", "amy", "atlas"].every(id => state[id].moving || state[id].target) && camera.zoom > 1.05; }, null, { timeout: 1500, polling: 50 });
        assert.ok(Date.now() - t0 < 1500, "1 秒內要開始動");
        const sayText = await p.locator("#mtg .m-say").textContent();
        GRUN = sayText.match(/runs\/([^/]+)\//)[1];
        const req = JSON.parse(fs.readFileSync(path.join(MRUNS, GRUN, "meeting", "request.json"), "utf8"));
        assert.equal(sayText, `開會：照 runtime/runs/${GRUN}/meeting/request.json 開（${req.created_at}）`);
        assert.equal(await p.locator("#mtg [data-act=start]").isVisible(), true);   // 主要按鈕是「開始會議」，句子收在後備
        await p.click("#mtg .m-saydoc summary"); await p.click("#mtg [data-act=copy]"); assert.deepEqual(await p.evaluate(() => window.__copied), [sayText]);
        assert.match(await p.locator("#mtg .m-who").innerText(), /Ivy・入座[\s\S]*Atlas・到大螢幕旁/);
        await shotM(p, "T1-rev3-F5-sent.png");
        await p.keyboard.press("Escape");
        await p.waitForTimeout(700); await shotM(p, "T1-rev3-G-walk.png");
        await seated(p, ["design", "mkt", "amy"], "atlas");
        assert.deepEqual(await p.evaluate(() => ["design", "mkt", "amy"].map(id => document.querySelector(`.tag[data-id="${id}"] .mt`).textContent)), ["等開會", "等開會", "等開會"]);
        assert.equal(await p.evaluate(() => window.office.meetScreenText()), "候補名單頁上線 · 召集中");
        assert.deepEqual(await p.evaluate(() => window.office.PLAN.spots.meetHost.slice(0, 2)), [16.1, -11]);   // 設計師 R3
        await p.waitForTimeout(600); await tagsOk(p, ["design", "mkt", "amy"]);
        assert.match(await p.locator("#mtgCapGo").innerText(), /召集中[\s\S]*候補名單頁上線[\s\S]*4 人/);
        await p.waitForTimeout(800); await shotM(p, "T1-rev4-G-seated-3.png");
        await p.click("#mtgCapGo");
        await p.waitForFunction(r => document.querySelector(`#mtg .m-mi.on[data-run="${r}"]`) && document.querySelector("#mtg .m-say"), GRUN);
        await p.close();
      });
      await ac("會議室・召集（J2 §7）：重新整理後大家直接在會議室（不再走一次）；召集中超過 30 分鐘 → 膠囊顯示等待分鐘數、點了打開句子卡；總經理開會後 5 秒內「等開會」→「發言中」；待批准後主持人和與會者回座位", async () => {
        const f = path.join(MRUNS, GRUN, "meeting", "request.json"), req = JSON.parse(fs.readFileSync(f, "utf8"));
        fs.writeFileSync(f, JSON.stringify({ ...req, created_at: new Date(Date.now() - 31 * 60000).toISOString() }));
        const p = await openM(MS.url);
        assert.ok(await p.evaluate(() => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet");   // 載入後 1.5 秒就已經在會議室：是放進去的，不是走進去的
          return ["design", "mkt", "amy"].every(id => { const q = state[id].root.position; return !state[id].moving && q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1; }); }), "重新整理後要直接在會議室");
        await p.waitForFunction(() => /召集中・等 Atlas 3\d 分/.test(document.querySelector("#mtgCapGo")?.textContent || ""), null, { timeout: 5000 });
        await shotM(p, "T1-rev3-G-wait30.png");
        await p.click("#mtgCapGo");
        await p.waitForSelector("#mtg .m-notmine");   // 審查 B4 P1：新的瀏覽器（另一個 context）不知道這場是自己發起的：先問
        assert.equal(await p.locator("#mtg .m-say").count(), 0);
        await p.click("#mtg [data-act=mine-yes]");
        await p.waitForSelector("#mtg .m-say", { state: "attached" });
        assert.match(await p.locator("#mtg .m-copy").innerText(), /已經等 3\d 分鐘/);
        await p.keyboard.press("Escape");
        M("open", runOf(GRUN), "--from-request", "--opening", "開始");   // 總經理主持、請求沒有開場白：開會時補上
        await p.waitForFunction(() => [...["design", "mkt", "amy"]].every(id => document.querySelector(`.tag[data-id="${id}"] .mt`)?.textContent === "發言中"), null, { timeout: 5000 });
        fs.writeFileSync(path.join(mroot, "pg.json"), JSON.stringify({ tasks: [{ ...PL.tasks[0], owner: "mkt" }] }));
        M("plan", runOf(GRUN), "--json", path.join(mroot, "pg.json"), "--md", path.join(mroot, "pl.md"));
        await p.waitForFunction(() => { const { state, AGENTS } = window.office, seen = (window.__gHome ??= {});
          for (const id of ["design", "mkt", "amy", "atlas"]) if (!state[id].moving && Math.hypot(state[id].root.position.x - AGENTS[id].home[0], state[id].root.position.z - AGENTS[id].home[1]) < 0.01) seen[id] = true;
          return ["design", "mkt", "amy", "atlas"].every(id => seen[id]); }, null, { timeout: 150000, polling: 200 });
        await p.close();
      });
      await ac("會議室・召集（審查 B4 P1）：別處（API）建的請求，打開時先問「是你發起的嗎？」，確認後才顯示句子；這台瀏覽器發起的直接顯示", async () => {
        const token = /office_\d+=[0-9a-f]{64}/.exec((await fetch(MS.url)).headers.get("set-cookie"))[0], origin = MS.url.replace(/\/$/, "");
        const r = await (await fetch(origin + "/api/meeting/request", { method: "POST", headers: { origin, "content-type": "application/json", cookie: token }, body: JSON.stringify({ title: "別處建的", goal: "g", host: "atlas", people: ["qa", "mkt"] }) })).json();
        const p = await openM(MS.url);
        await openPanel(p, r.run_id);
        await p.waitForSelector("#mtg .m-notmine");
        assert.equal(await p.locator("#mtg .m-say").count(), 0);
        await shotM(p, "T1-rev4-P1-notmine.png");
        await p.click("#mtg [data-act=mine-yes]");
        assert.equal(await p.locator("#mtg .m-say").textContent(), r.say);
        await p.reload(); await p.waitForFunction(() => window.office && Object.keys(window.office.state).length >= 2, null, { timeout: 30000 });
        await openPanel(p, r.run_id);
        await p.waitForSelector("#mtg .m-say", { state: "attached" });   // 確認過的記在這台瀏覽器：重新整理後直接顯示
        await p.click("#mtg [data-act=end]"); await p.click("#mtg [data-act=dlg-yes]");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
        await p.close();
      });
      await ac("會議室・召集（審查 B4 P2）：召集中超過 2 小時 → 與會者不在會議室（回座位）、膠囊「已等超過 2 小時」、清單還是召集中", async () => {
        const id = "e2e-stale"; fs.mkdirSync(path.join(runOf(id), "meeting"), { recursive: true });
        fs.writeFileSync(path.join(runOf(id), "meeting", "request.json"), JSON.stringify({ title: "等太久了", goal: "g", host: "atlas", people: ["qa", "mkt"], why: {}, reads: [], opening: "", created_at: new Date(Date.now() - 3 * 3600e3).toISOString(), created_via: "web" }));
        const p = await openM(MS.url);
        await p.waitForFunction(() => /召集中・已等超過 2 小時/.test(document.querySelector("#mtgCapGo")?.textContent || ""), null, { timeout: 8000 });
        assert.deepEqual(await p.evaluate(() => window.office.meetingHome()), {});
        assert.equal(await p.locator("#mtgCapCam").isVisible(), false);
        await openPanel(p, id);
        assert.match(await p.locator("#mtg .m-mi.on").innerText(), /召集中/);
        await p.click("#mtg [data-act=end]"); await p.click("#mtg [data-act=dlg-yes]");   // 收掉
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
        await p.close();
      });
      await ac("會議室・入座（設計師 R3）：4 人坐好時名牌兩兩不重疊、都看得到，主持人在 meetHost", async () => {
        M("open", runOf("e2e-four"), "--title", "四個人", "--goal", "四個人坐坐看", "--people", "dev,qa,design,mkt", "--host", "atlas", "--opening", "開始");
        const LP = path.join(HERE, "..", "skills/agent-dispatch/scripts/ledger.py"), W = runOf("e2e-work");   // Ben 手上有一件派出去的工作：開會時頭上不能出現工作泡泡
        execFileSync("python3", [LP, "init", W, "--objective=別的工作"]); execFileSync("python3", [LP, "update", W, "T9", "sent", "--worker", "dev", "--title", "別的工作"]);
        const p = await openM(MS.url);
        await p.waitForFunction(() => window.office.info().people?.dev?.bubble, null, { timeout: 20000 });
        try {
          await seated(p, ["dev", "qa", "design", "mkt"], "atlas");
          await p.waitForTimeout(800); await shotM(p, "T1-rev4-G-seated-4.png");
          await tagsOk(p, ["dev", "qa", "design", "mkt"]);
        } finally { endRun("e2e-four"); await p.close(); }   // 失敗也要收掉：不然它會一直佔著會議室
      });
      await ac("會議室・召集（J2 §7）：員工主持 → 他站到大螢幕旁、頭上「主持」；召集中按結束 → 大家回座位、膠囊消失、清單標已結束；你主持 → 你的角色走到大螢幕旁", async () => {
        const p = await openM(MS.url);
        await form(p);
        await p.fill("#mTitle", "員工主持"); await p.fill("#mGoal", "Ben 主持看看");
        await p.click("#mtg [data-act=host-toggle]"); await p.selectOption("#mtg select[data-k=hoststaff]", "dev");
        for (const id of ["qa", "mkt"]) await chip(p, id).click();
        await sendBtn(p).click(); await p.waitForSelector("#mtg .m-say", { state: "attached" });
        await p.keyboard.press("Escape");
        await seated(p, ["qa", "mkt"], "dev");
        assert.equal(await p.evaluate(() => document.querySelector('.tag[data-id="dev"] .mt').textContent), "主持");
        await openPanel(p); await p.click("#mtg [data-act=end]"); await p.click("#mtg [data-act=dlg-yes]");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
        await p.keyboard.press("Escape");
        await p.waitForFunction(() => document.getElementById("mtgCap").hidden || !/員工主持/.test(document.getElementById("mtgCap").textContent), null, { timeout: 8000 });
        await p.waitForFunction(() => { const { state, AGENTS } = window.office, seen = (window.__eHome ??= {});
          for (const id of ["dev", "qa", "mkt"]) if (!state[id].moving && Math.hypot(state[id].root.position.x - AGENTS[id].home[0], state[id].root.position.z - AGENTS[id].home[1]) < 0.01) seen[id] = true;
          return ["dev", "qa", "mkt"].every(id => seen[id]); }, null, { timeout: 150000, polling: 200 });
        await form(p);
        await p.fill("#mTitle", "你主持"); await p.fill("#mGoal", "老闆主持看看");
        await p.click("#mtg [data-act=host-toggle]"); await p.click("#mtg [data-act=host-pick][data-host=owner]");
        await p.fill("#mOpen", "我先說");
        for (const id of ["qa", "mkt"]) await chip(p, id).click();
        await sendBtn(p).click(); await p.waitForSelector("#mtg .m-say", { state: "attached" });
        await p.keyboard.press("Escape");
        await seated(p, ["qa", "mkt"], "owner");
        await openPanel(p); await p.click("#mtg [data-act=end]"); await p.click("#mtg [data-act=dlg-yes]");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
        await p.close();
      });
      const LIVE = "e2e-live";
      await ac("會議室・進行中（R7–R9、R17、R18、3a、H6）：與會者都在會議室、頭上標發言中／開會中；transcript、發言中列、紅字、總 tokens；新的一行 5 秒內出現；別場召集中、已結束不影響；結束會議後回座位", async () => {
        M("open", runOf(LIVE), "--goal", "兩週內上線候補名單頁", "--people", "dev,qa,design", "--host", "owner", "--opening", "這週做出來"); legacy(runOf(LIVE));   // 舊格式：要測「不合格」紅字（v2 不合格的發言直接擋下、不記）
        say(LIVE, "design"); say(LIVE, "qa", "我負責：測試\n（格式不完整）");
        const p = await openM(MS.url);
        await p.waitForFunction(() => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet");
          return ["dev", "qa", "design"].every(id => { const q = state[id].root.position; return !state[id].moving && q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1; }); }, null, { timeout: 150000 });
        const tags = () => p.evaluate(() => Object.fromEntries(["dev", "qa", "design", "mkt"].map(id => { const e = document.querySelector(`.tag[data-id="${id}"] .mt`); return [id, e.hidden ? null : e.textContent]; })));
        assert.deepEqual(await tags(), { dev: "發言中", qa: "開會中", design: "開會中", mkt: null });
        await openPanel(p);
        assert.match(await p.locator("#mtg .m-hd h2").innerText(), /兩週內上線候補名單頁[\s\S]*進行中/);
        const tr = fs.readFileSync(path.join(runOf(LIVE), "meeting", "transcript.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
        assert.equal(await p.locator("#mtg .m-tr .m-ln").count(), tr.length);
        assert.deepEqual(await p.locator("#mtg .m-sp").evaluateAll(es => es.map(e => e.dataset.id)), ["dev"]);
        assert.match(await p.locator("#mtg .m-tr .m-err").innerText(), /^不合格/);
        const total = tr.reduce((n, l) => n + (l.tokens.total || 0), 0);
        assert.match(await p.locator("#mtg .m-hd .sub").innerText(), new RegExp(`共 ${total.toLocaleString("en-US")} tokens`));
        await shotM(p, "T1-3-live.png");
        say(LIVE, "dev");
        await p.waitForFunction(n => document.querySelectorAll("#mtg .m-tr .m-ln").length === n && !document.querySelector("#mtg .m-sp"), tr.length + 1, { timeout: 5000 });   // R9：5 秒內
        await p.keyboard.press("Escape");
        // H6：多一場召集中、一場開了又結束的會，這場的人還是在會議室
        fs.mkdirSync(path.join(runOf("e2e-call"), "meeting"), { recursive: true });
        fs.writeFileSync(path.join(runOf("e2e-call"), "meeting", "request.json"), JSON.stringify({ title: "較新的召集", goal: "下一場", host: "atlas", people: ["mkt", "amy"], why: {}, reads: [], opening: "", created_at: new Date().toISOString(), created_via: "web" }));   // 比這場新（B1 H6、審查 B5 Q1）：進行中的那場優先，這場的人不能被趕出會議室
        M("open", runOf("e2e-ended"), "--goal", "開了又結束", "--people", "mkt,amy", "--host", "owner", "--opening", "x");
        const em = path.join(runOf("e2e-ended"), "meeting", "meta.json"); fs.writeFileSync(em, JSON.stringify({ ...JSON.parse(fs.readFileSync(em, "utf8")), ended_at: new Date().toISOString(), ended_by: "web" }));
        await p.waitForTimeout(7000);
        assert.ok(await inRoomM(p, ["dev", "qa", "design"]), "別場會議讓這場的人散會了");
        { const f = path.join(runOf("e2e-call"), "meeting", "request.json"); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), ended_at: new Date().toISOString(), ended_by: "web" })); }   // 收掉：不然它會在這場結束後接手會議室
        assert.deepEqual(await tags(), { dev: "開會中", qa: "開會中", design: "開會中", mkt: null });
        await openPanel(p, LIVE);
        await p.click("#mtg [data-act=end]");
        assert.match(await p.locator("#mtg .m-dlg").innerText(), /不會派任何工作/);
        await p.click("#mtg [data-act=dlg-yes]");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
        await p.keyboard.press("Escape");
        await p.waitForFunction(() => { const { state, AGENTS } = window.office, seen = (window.__mHome ??= {});
          for (const id of ["dev", "qa", "design"]) if (!state[id].moving && Math.hypot(state[id].root.position.x - AGENTS[id].home[0], state[id].root.position.z - AGENTS[id].home[1]) < 0.01) seen[id] = true;
          return ["dev", "qa", "design"].every(id => seen[id]); }, null, { timeout: 150000, polling: 200 });
        await p.close();
      });
      await ac("會議室・結束之後：CLI 的 plan、approve、contract 都被擋（R10）", async () => {
        fs.writeFileSync(path.join(mroot, "pl.json"), JSON.stringify(PL)); fs.writeFileSync(path.join(mroot, "pl.md"), "# 計畫\n");
        for (const a of [["plan", runOf(LIVE), "--json", path.join(mroot, "pl.json"), "--md", path.join(mroot, "pl.md")], ["approve", runOf(LIVE), "--words", "好"], ["contract", runOf(LIVE), "T1"]])
          assert.throws(() => M(...a), e => /已經結束/.test(String(e.stderr)), a[0]);
      });
      const PEND = "e2e-pending";
      await ac("會議室・待批准（R11–R13、H3）：紅標籤、結論、plan.md 原字顯示、負責人只列團隊、被依賴的不能刪、繞圈擋下（不寫入）、沒存不能批准；儲存 → rev +1、transcript 多一行；總經理重跑後再存 → 409", async () => {
        mkPending(PEND);
        const p = await openM(MS.url);
        await openPanel(p, PEND);
        assert.match(await p.locator("#mtg .m-hd h2 .m-pill").innerText(), /待批准/);
        assert.equal(await p.locator("#mtg .m-concl p").innerText(), "照順序做：文案 → 主圖 → 頁面");
        await p.locator("#mtg details.m-doc summary", { hasText: "plan.md" }).click();
        assert.equal(await p.locator("#mtg pre.m-md").textContent(), "# 計畫\n<b>粗體</b>\n");
        assert.equal(await p.locator("#mtg pre.m-md b").count(), 0);
        assert.deepEqual((await p.locator('#mtg tr[data-task="T1"] select[data-f=owner] option').evaluateAll(os => os.map(o => o.value))).sort(), MP.map(x => x[0]).sort());
        assert.equal(await p.locator('#mtg tr[data-task="T1"] [data-act=del]').isDisabled(), true);
        assert.equal(await p.locator('#mtg tr[data-task="T1"] [data-act=del]').getAttribute("title"), "T2 依賴它");
        await shotM(p, "T1-4-pending.png");
        const b0 = fs.readFileSync(path.join(runOf(PEND), "meeting", "plan.json"));
        await p.selectOption('#mtg tr[data-task="T1"] select[data-f=adddep]', "T3");
        assert.equal(await p.locator("#mtg [data-act=approve]").isDisabled(), true);
        assert.match(await p.locator("#mtg .m-bar").innerText(), /有 1 處沒儲存/);
        await p.click("#mtg [data-act=save]");
        await p.waitForSelector("#mtg tr.rowerr");
        assert.deepEqual(await p.locator("#mtg tr.task.bad").evaluateAll(es => es.map(e => e.dataset.task)), ["T1", "T2", "T3"]);
        assert.match(await p.locator("#mtg tr.rowerr").first().innerText(), /依賴繞成一圈/);
        assert.deepEqual(fs.readFileSync(path.join(runOf(PEND), "meeting", "plan.json")), b0);
        await shotM(p, "T1-4b-unsaved-error.png");
        await p.click('#mtg tr[data-task="T1"] [data-act=undep]');
        await p.selectOption('#mtg tr[data-task="T3"] select[data-f=owner]', "qa");
        await p.fill('#mtg tr[data-task="T2"] input[data-f=minutes]', "90"); await p.locator('#mtg tr[data-task="T2"] input[data-f=minutes]').blur();
        await p.click("#mtg [data-act=save]");
        await p.waitForFunction(() => !document.querySelector("#mtg .m-bar .warnmsg"));
        const pj = pjson(PEND);
        assert.deepEqual([pj.rev, pj.tasks[2].owner, pj.tasks[1].minutes, pj.tasks[2].acceptance], [2, "qa", 90, ["可以送出"]]);
        const last = fs.readFileSync(path.join(runOf(PEND), "meeting", "transcript.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).at(-1);
        assert.match(last.text, /^（辦公室頁面）改計畫：/);
        await p.fill('#mtg tr[data-task="T1"] input[data-f=title]', "寫首屏文案（改）"); await p.locator('#mtg tr[data-task="T1"] input[data-f=title]').blur();
        M("plan", runOf(PEND), "--json", path.join(mroot, "pl.json"), "--md", path.join(mroot, "pl.md"));   // 總經理剛好重跑
        const b1 = fs.readFileSync(path.join(runOf(PEND), "meeting", "plan.json"));
        await p.click("#mtg [data-act=save]");
        await p.waitForFunction(() => /總經理剛更新了計畫/.test(document.querySelector("#mtg .m-bar .errmsg")?.textContent || ""), null, { timeout: 5000 });
        assert.deepEqual(fs.readFileSync(path.join(runOf(PEND), "meeting", "plan.json")), b1);
        await p.close();
      });
      await ac("會議室・批准並開工（R14、R15、N1、N4）：確認框列件數和可以開始的；按下去有開工句子（rev、approved_at 原字串），plan.json 記 web；帳本沒派工；表變唯讀、有狀態欄；重新整理後不再給句子", async () => {
        const p = await openM(MS.url);
        await openPanel(p, PEND);
        await p.click("#mtg [data-act=approve]");
        assert.match(await p.locator("#mtg .m-dlg").innerText(), /會派出 3 件，現在可以開始的是：T1（Noah）/);
        await shotM(p, "T1-4c-confirm.png");
        await p.click("#mtg [data-act=dlg-yes]");
        await p.waitForSelector("#mtg .m-say", { state: "attached" });
        const pj = pjson(PEND);
        assert.equal(await p.locator("#mtg .m-say").innerText(), `開工：run ${PEND} 已在辦公室批准（rev ${pj.approved_rev}，${pj.approved_at}）`);
        assert.deepEqual([pj.approved, pj.approved_via, pj.approved_words], [true, "web", "批准並開工（辦公室頁面）"]);
        const led = JSON.parse(fs.readFileSync(path.join(runOf(PEND), "dispatch-ledger.json"), "utf8"));
        assert.deepEqual(led.tasks.map(t => t.task_id).filter(id => !id.startsWith("M1-")), []);
        assert.equal(await p.locator("#mtg table.m-plan input, #mtg table.m-plan select").count(), 0);
        const next = JSON.parse(M("next", runOf(PEND), "--json"));
        assert.deepEqual(await p.locator("#mtg tr.task").evaluateAll(es => es.map(e => e.lastElementChild.textContent.trim())), PL.tasks.map(t => next.ready.some(x => x.id === t.id) ? "可以派" : `等 ${t.depends_on.join("、")}`));
        await shotM(p, "T1-5-started.png");
        await p.reload(); await p.waitForFunction(() => window.office && Object.keys(window.office.state).length >= 2, null, { timeout: 30000 });
        await openPanel(p, PEND);
        assert.equal(await p.locator("#mtg .m-say").count(), 0);
        assert.match(await p.locator("#mtg .m-body").innerText(), /已批准（辦公室頁面/);
        await p.close();
      });
      const XSS = "<img src=x onerror=window.__x=1>";
      await ac("會議室・跳脫（H3、B3 M1）：goal、理由、開場、summary、plan.md、transcript、minutes（可編輯和唯讀）都帶 <img onerror>，畫面只顯示原字、不執行", async () => {
        mkPending("e2e-xss", { goal: "x" + XSS, why: XSS.slice(0, 30), opening: XSS, summary: XSS, md: XSS });
        fs.appendFileSync(path.join(runOf("e2e-xss"), "meeting", "transcript.jsonl"), JSON.stringify({ ts: new Date().toISOString(), who: "dev", role: "發言", text: XSS, tokens: { total: 1 }, tokens_source: "trailer", check: "不合格：" + XSS }) + "\n");
        // B3 M1：minutes 是 LLM 寫的；直接改 plan.json（CLI 現在會擋），待批准（可以編輯）和開工中（唯讀）兩種畫面都要測
        const MX = '"><img src=x onerror="window.__x=(window.__x||0)+1">';
        const px = path.join(runOf("e2e-xss"), "meeting", "plan.json"), pj0 = JSON.parse(fs.readFileSync(px, "utf8")); pj0.tasks[0].minutes = MX; fs.writeFileSync(px, JSON.stringify(pj0));
        mkPending("e2e-xss2", { goal: "唯讀的 minutes" });
        const px2 = path.join(runOf("e2e-xss2"), "meeting", "plan.json"), pj2 = JSON.parse(fs.readFileSync(px2, "utf8")); pj2.tasks[0].minutes = MX; Object.assign(pj2, { approved: true, approved_via: "chat", approved_at: new Date().toISOString(), approved_rev: 1 }); fs.writeFileSync(px2, JSON.stringify(pj2));
        const p = await openM(MS.url);
        await openPanel(p, "e2e-xss");
        for (const t of ["plan.md", "會議過程"]) await p.locator("#mtg details.m-doc summary", { hasText: t }).click();
        await p.waitForTimeout(800);
        assert.equal(await p.evaluate(() => window.__x), undefined);
        assert.equal(await p.locator("#mtg img").count(), 0);
        assert.equal(await p.inputValue('#mtg tr[data-task="T1"] input[data-f=minutes]'), "");   // 不是整數：不顯示
        assert.match(await p.locator("#mtg .m-hd h2").innerText(), /x<img src=x onerror=/);
        await p.click('#mtg .m-mi[data-run="e2e-xss2"]'); await p.waitForSelector('#mtg .m-mi.on[data-run="e2e-xss2"]'); await p.waitForTimeout(800);
        assert.equal(await p.evaluate(() => window.__x), undefined);
        assert.equal(await p.locator("#mtg img").count(), 0);
        assert.equal(await p.locator("#mtgCap img").count(), 0);
        await p.close();
      });
      await ac("會議室・手機 375（R2）：清單和詳情兩頁切換，沒有橫向捲動；計畫表是一件一張卡片", async () => {
        if (!fs.existsSync(runOf("e2e-mobile"))) mkPending("e2e-mobile", { goal: "手機版的計畫" });
        const p = await openM(MS.url, 375, 812);
        await openPanel(p);   // 有待批准的會議：直接打開那場（R1）；‹ 會議清單 回到清單頁
        assert.equal(await p.locator("#mtg .m-left").isVisible(), false);
        await p.click("#mtg .m-back");
        assert.equal(await p.locator("#mtg .m-left").isVisible(), true); assert.equal(await p.locator("#mtg .m-right").isVisible(), false);
        await p.click('#mtg .m-mi[data-run="e2e-mobile"]');
        await p.waitForSelector("#mtg .m-right .m-back");
        assert.equal(await p.locator("#mtg .m-left").isVisible(), false);
        assert.ok(await p.evaluate(() => [document.documentElement, ...document.querySelectorAll("#mtg .m-modal, #mtg .m-body")].every(e => e.scrollWidth <= e.clientWidth + 1)), "有橫向捲動");
        assert.equal(await p.locator("#mtg table.m-plan thead").isVisible(), false);
        await shotM(p, "T1-mobile-375-pending.png");
        await p.click("#mtg .m-back");
        assert.equal(await p.locator("#mtg .m-left").isVisible(), true);
        await p.click("#mtg [data-act=new]"); await p.waitForSelector("#mtg .m-gform");   // J2：手機的發起表單，部門一欄、沒有橫向捲動
        assert.ok(await p.evaluate(() => [document.documentElement, ...document.querySelectorAll("#mtg .m-modal, #mtg .m-body, #mtg .m-depts")].every(e => e.scrollWidth <= e.clientWidth + 1)), "表單有橫向捲動");
        const [c, g] = [await p.locator("#mtg .m-gbar [data-act=back-list]").boundingBox(), await p.locator("#mtg .m-gbar [data-act=send]").boundingBox()];
        assert.ok(Math.abs(c.y - g.y) < 2, `取消和召集不在同一行：${c.y} ${g.y}`);   // 設計師 R3：手機底部按鈕一行
        const [ov, bg] = await p.evaluate(() => [getComputedStyle(document.documentElement).overflow, getComputedStyle(document.querySelector("#mtg .m-scrim")).backgroundColor]);
        assert.equal(ov, "hidden"); assert.ok(!/rgba\(.*,\s*0?\.\d+\)$/.test(bg), "手機的遮罩要不透明：" + bg);   // 底下不露出後面頁面的字
        await shotM(p, "T1-rev4-mobile-375-form.png");
        await p.close();
      });
      const L2 = "e2e-live2";
      await ac("會議室・頂部膠囊（R20）＋拉近鏡頭：進行中 → 膠囊出現、點了打開那場；面板關著時自動拉近會議室；2D 也拉近；待批准後拉回全景", async () => {
        M("open", runOf(L2), "--goal", "定價頁要不要改", "--people", "mkt,amy", "--host", "owner", "--opening", "開始");
        const p = await openM(MS.url);
        const cam = () => p.evaluate(() => { const { camera, controls } = window.office; return { z: camera.zoom, x: controls.target.x, zt: controls.target.z }; });
        await p.waitForFunction(() => window.office.camera.zoom > 1.5, null, { timeout: 8000 });
        const c = await cam(); assert.ok(Math.abs(c.x - 14) < 0.05 && c.z > 1.5, JSON.stringify(c));
        await p.waitForFunction(() => { const { state, PLAN } = window.office, r = PLAN.rooms.find(x => x.kind === "meet");   // 等兩個人走進會議室再截圖（看得到頭上的「開會中」）
          return ["mkt", "amy"].every(id => { const q = state[id].root.position; return !state[id].moving && q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1; }); }, null, { timeout: 150000 });
        assert.match(await p.locator("#mtgCapGo").innerText(), /進行中[\s\S]*定價頁要不要改/);
        assert.equal(await p.locator("#mtgCapCam").innerText(), "回全景");
        await shotM(p, "T1-3d-zoom-in.png");
        await p.click("#mtgCapGo");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("定價頁要不要改"));
        await p.keyboard.press("Escape");
        await p.click('[data-mode="2d"]');
        await p.waitForFunction(() => window.office.camera.zoom > 1.5, null, { timeout: 8000 });   // 切 2D 先回全景，下一次輪詢再拉近
        await shotM(p, "T1-2d-zoom-in.png");
        await p.click('[data-mode="3d"]');
        await p.waitForFunction(() => window.office.camera.zoom > 1.5, null, { timeout: 8000 });
        fs.writeFileSync(path.join(mroot, "p2.json"), JSON.stringify({ tasks: [{ ...PL.tasks[0], owner: "amy" }] }));
        M("plan", runOf(L2), "--json", path.join(mroot, "p2.json"), "--md", path.join(mroot, "pl.md"));
        await p.waitForFunction(() => Math.abs(window.office.camera.zoom - 1) < 0.01, null, { timeout: 8000 });
        await p.waitForTimeout(800); await shotM(p, "T1-3d-zoom-out.png");
        assert.match(await p.locator("#mtgCapGo").innerText(), /待批准/);
        assert.equal(await p.locator("#mtgCapCam").isVisible(), false);
        await p.close();
      });
      await ac("會議室・拉近鏡頭：老闆 自己拖曳過鏡頭 → 這場會議不再自動拉近或拉回", async () => {
        M("open", runOf("e2e-live3"), "--goal", "拖曳測試", "--people", "mkt,amy", "--host", "owner", "--opening", "開始");
        const p = await openM(MS.url);
        await p.waitForFunction(() => window.office.camera.zoom > 1.5, null, { timeout: 8000 });
        await p.waitForTimeout(800);
        const box = await p.locator(".stage canvas:not(#mm)").first().boundingBox();
        await p.mouse.move(box.x + 200, box.y + 200); await p.mouse.down(); await p.mouse.move(box.x + 320, box.y + 260, { steps: 6 }); await p.mouse.up();
        await p.waitForTimeout(800);
        const z0 = await p.evaluate(() => window.office.camera.zoom);
        fs.writeFileSync(path.join(mroot, "p3.json"), JSON.stringify({ tasks: [{ ...PL.tasks[0], owner: "amy" }] }));
        M("plan", runOf("e2e-live3"), "--json", path.join(mroot, "p3.json"), "--md", path.join(mroot, "pl.md"));
        await p.waitForTimeout(7000);
        assert.ok(Math.abs(await p.evaluate(() => window.office.camera.zoom) - z0) < 0.01, "動過鏡頭以後還是被自動拉回了");
        await p.close();
      });
      await ac("會議室・拉近鏡頭（H8）：拉近時開始選座位 → 會議變成待批准 → 選完以後回到全景", async () => {
        M("open", runOf("e2e-live4"), "--goal", "選座位測試", "--people", "mkt,amy", "--host", "owner", "--opening", "開始");
        const p = await openM(MS.url);
        await p.waitForFunction(() => window.office.camera.zoom > 1.5, null, { timeout: 8000 });
        await p.click('#rail [data-id="dev"]');   // 鏡頭拉近在會議室，Ben 的名牌不在畫面裡：從名冊打開資訊卡
        await p.click("#pBody .act-move");
        await p.waitForSelector(".stage.picking");
        fs.writeFileSync(path.join(mroot, "p4.json"), JSON.stringify({ tasks: [{ ...PL.tasks[0], owner: "amy" }] }));
        M("plan", runOf("e2e-live4"), "--json", path.join(mroot, "p4.json"), "--md", path.join(mroot, "pl.md"));
        await p.waitForTimeout(4000);
        await p.keyboard.press("Escape");
        await p.waitForFunction(() => !document.querySelector(".stage.picking") && Math.abs(window.office.camera.zoom - 1) < 0.01, null, { timeout: 8000 });
        await p.close();
      });
      await ac("會議室・發起表單（T2）：有人坐辦公室時，部門順序還是照 team.json（不是照座位、辦公室在前）；召集人的員工選單也照 team.json", async () => {
        const t0 = fs.readFileSync(MTEAM);
        const D = [["開發部", [["dev", "Ben"], ["qa", "Kim"]]], ["設計部", [["design", "Ivy"]]], ["行銷部", [["mkt", "Noah"]]], ["客服部", [["law", "Felix", "O-1"]]], ["產品部", [["amy", "Amy"]]], ["採購部", [["fin", "Hazel", "O-2"]]]];
        fs.writeFileSync(MTEAM, JSON.stringify({ departments: D.map(([name, ps]) => ({ name, people: ps.map(([id, n, seat]) => ({ ...person(id, n), ...(seat ? { seat, office: true } : {}) })) })) }));
        for (const id of ["law", "fin"]) {   // 跟老闆的辦公室一樣：坐辦公室的人也做過新人訓練
          const dir = path.join(mroot, ".claude/projects", path.join(mroot, "agents", id).replace(/[^A-Za-z0-9]/g, "-"));
          fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "s.jsonl"), JSON.stringify({ type: "user", message: { content: "hi" }, timestamp: new Date().toISOString() }) + "\n");
        }
        try {
          const p = await openM(MS.url);
          assert.deepEqual(await p.evaluate(() => ["law", "fin"].map(id => window.office.PLAN.people[id].seat)), ["O-1", "O-2"]);
          await form(p);
          await p.waitForFunction(() => document.querySelectorAll("#mtg .m-dept").length >= 6);
          assert.deepEqual(await p.locator("#mtg .m-dept").evaluateAll(es => es.filter(e => !e.closest(".m-other")).map(e => e.dataset.dept)), D.map(d => d[0]));
          await p.click("#mtg [data-act=host-toggle]");
          assert.deepEqual(await p.locator("#mtg select[data-k=hoststaff] option").evaluateAll(os => os.map(o => o.value).filter(Boolean)), ["dev", "qa", "design", "mkt", "law", "amy", "fin"]);
          await shotM(p, "T2-form-dept-order.png");
          await p.close();
        } finally { fs.writeFileSync(MTEAM, t0); }
      });
      // ★1／★3（meeting-followups T1）：前面留下的召集中／進行中／待批准會搶膠囊，先收掉；開工中的舊會議留著（測「新的優先」）
      const quiet = async () => { for (const m of await (await fetch(MS.url + "api/meetings")).json()) if (["召集中", "進行中", "待批准"].includes(m.status)) {
        const d = path.join(runOf(m.run_id), "meeting"), f = fs.existsSync(path.join(d, "meta.json")) ? path.join(d, "meta.json") : path.join(d, "request.json");
        fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), ended_at: new Date().toISOString(), ended_by: "web" })); } };
      const approve = n => { const f = path.join(runOf(n), "meeting", "plan.json"), j = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify({ ...j, approved: true, approved_via: "chat", approved_at: new Date().toISOString(), approved_rev: j.rev })); };
      const nText = p => p.locator("#mtgCapGo .n").innerText(), segs = p => p.evaluate(() => [...document.querySelectorAll("#mtgCapGo .seg s")].map(s => s.className).join(""));
      await ac("會議室・不限人數＋開始會議（老闆 2026-11-11）：選 8 位 → 「已選 8 位」＋token 提醒；8 人都進會議室、兩兩不重疊（3D、2D 截圖）；到齊時按鈕變「全員到齊・開始會議」；按下 → 卡片「已通知 Atlas」、start.json、office-events.log 多一行；2 分鐘沒開 → 提示貼句子、句子展開；總經理開會後變進行中", async () => {
        await quiet();
        const t0 = fs.readFileSync(MTEAM), EV = path.join(mroot, "runtime", "office-events.log"), ev0 = fs.existsSync(EV) ? fs.readFileSync(EV, "utf8") : "";
        const XP = [["sam", "Sam"], ["tia", "Tia"], ["uma", "Uma"], ["vic", "Vic"]];
        const T = JSON.parse(t0); T.departments.push({ name: "業務部", people: XP.map(([id, n]) => person(id, n)) });
        fs.writeFileSync(MTEAM, JSON.stringify(T));
        for (const [id] of XP) {
          const dir = path.join(mroot, ".claude/projects", path.join(mroot, "agents", id).replace(/[^A-Za-z0-9]/g, "-"));
          fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "s.jsonl"), JSON.stringify({ type: "user", message: { content: "hi" }, timestamp: new Date().toISOString() }) + "\n");
        }
        const ids = ["dev", "qa", "design", "mkt", "amy", "sam", "tia", "uma"];
        let run;
        try {
          const p = await openM(MS.url);
          await form(p);
          await p.fill("#mTitle", "八人大會"); await p.fill("#mGoal", "八個人一起討論下一季");
          for (const id of ids.slice(0, 5)) await chip(p, id).click();
          assert.equal(await p.locator("#mtg .m-many").count(), 0);
          await chip(p, "sam").click();   // 第 6 位：出現提醒（不擋）
          assert.equal(await p.locator("#mtg .m-many").innerText(), "人越多，每輪 token 越多");
          for (const id of ids.slice(6)) await chip(p, id).click();
          assert.match(await p.locator("#mtg .m-gform").innerText(), /已選 8 位（不含主持人）/);
          assert.equal(await sendBtn(p).isDisabled(), false); assert.equal(await sendBtn(p).innerText(), "召集 9 人開會");
          await shotM(p, "T2-form-8.png");
          await sendBtn(p).click(); await p.waitForSelector("#mtg [data-act=start]");
          run = fs.readdirSync(MRUNS).filter(n => /meeting/.test(n)).sort().at(-1);
          assert.deepEqual(JSON.parse(fs.readFileSync(path.join(MRUNS, run, "meeting", "request.json"), "utf8")).people, ids);
          await p.keyboard.press("Escape");
          await seated(p, ids, "atlas");
          const pos = await p.evaluate(ids => ids.map(id => { const q = window.office.state[id].root.position; return [q.x, q.z]; }), ids);
          for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) assert.ok(Math.hypot(pos[i][0] - pos[j][0], pos[i][1] - pos[j][1]) >= 0.7, `${ids[i]}、${ids[j]} 擠在一起 ${pos[i]} ${pos[j]}`);
          await p.waitForTimeout(800); await shotM(p, "T2-seated-8-3d.png");
          await p.click('[data-mode="2d"]'); await p.waitForTimeout(800); await shotM(p, "T2-seated-8-2d.png");
          await p.click('[data-mode="3d"]');
          await openPanel(p, run);
          await p.waitForFunction(() => document.querySelector("#mtg [data-act=start]")?.classList.contains("ready"), null, { timeout: 10000 });   // 8 人都坐好：到齊
          assert.equal(await p.locator("#mtg [data-act=start]").innerText(), "全員到齊・開始會議");
          assert.match(await p.locator("#mtg .m-startrow").innerText(), /已入座 9／9/);   // 8 位＋主持人
          assert.equal(await p.locator("#mtg .m-saydoc").getAttribute("open"), null);   // 句子收在後備
          await shotM(p, "T2-card-ready.png");
          await p.click("#mtg [data-act=start]");
          await p.waitForSelector("#mtg .m-startst");
          assert.match(await p.locator("#mtg .m-startst").innerText(), /已通知 Atlas，等他開會/);
          assert.equal(await p.locator("#mtg [data-act=start]").count(), 0);
          assert.match(await p.locator("#mtg .m-starthint").innerText(), /^已經通知 Atlas 了；他開會後大家就開始發言/);   // B2 M4：說明跟著換
          assert.equal(await p.locator("#mtg [data-act=start-again]").count(), 0);   // 還沒 2 分鐘：不能再通知
          const req = JSON.parse(fs.readFileSync(path.join(MRUNS, run, "meeting", "request.json"), "utf8")), st = JSON.parse(fs.readFileSync(path.join(MRUNS, run, "meeting", "start.json"), "utf8"));
          assert.deepEqual([st.run_id, st.request_created_at, st.via], [run, req.created_at, "web"]);
          assert.equal(fs.readFileSync(EV, "utf8"), ev0 + `MEETING_START ${run} ${req.created_at}\n`);
          await shotM(p, "T2-card-started.png");
          // 2 分鐘還沒開：把按下的時間改早 3 分鐘，下一輪輪詢（≤ 6 秒）就提示
          fs.writeFileSync(path.join(MRUNS, run, "meeting", "start.json"), JSON.stringify({ ...st, requested_at: new Date(Date.now() - 3 * 60000).toISOString() }));
          await p.waitForSelector("#mtg .m-late", { timeout: 10000 });
          assert.match(await p.locator("#mtg .m-late").innerText(), /Atlas 可能沒在線：再通知一次，或用下面的句子貼給他/);
          assert.equal(await p.locator("#mtg .m-saydoc").getAttribute("open"), "");
          assert.equal(await p.locator("#mtg .m-say").isVisible(), true);
          await shotM(p, "T2-card-late.png");
          await p.click("#mtg [data-act=start-again]");   // B2 M2：再通知一次 → 事件多一行、提示收起來
          await p.waitForFunction(() => !document.querySelector("#mtg .m-late"), null, { timeout: 10000 });
          assert.equal(fs.readFileSync(EV, "utf8"), ev0 + `MEETING_START ${run} ${req.created_at}\n`.repeat(2));
          assert.equal(JSON.parse(fs.readFileSync(path.join(MRUNS, run, "meeting", "start.json"), "utf8")).notified, 2);
          M("open", runOf(run), "--from-request", "--opening", "開始");   // 總經理收到事件、核對後開會
          await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("進行中"), null, { timeout: 10000 });
          await p.close();
        } finally {
          fs.writeFileSync(MTEAM, t0);
          if (run) fs.rmSync(runOf(run), { recursive: true, force: true });
        }
      });
      await ac("會議室・v2 真正的會議（老闆 2026-11-12）：兩輪發言＋每輪統整卡（分輪顯示）→ 等你意見卡（建議結論、選項、要你決定的事、到 Desktop 回覆；頭上「等你意見」；列進等你 N 件；1280、375）→ 老闆回覆、決議紀錄 → 有待辦才接任務表；決議沒有待辦 → 直接結束、不出任務表", async () => {
        await quiet();
        const V = "e2e-v2", F = (n, t) => { const f = path.join(mroot, n); fs.writeFileSync(f, t); return f; };
        M("open", runOf(V), "--title", "定價頁要不要改", "--goal", "決定定價頁這季要不要改版", "--people", "mkt,design,dev", "--host", "atlas", "--opening", "今天決定定價頁要不要改版；有結論的樣子是：改或不改、什麼時候。");
        const r1 = { mkt: "我認為要改：現在的定價頁轉換率掉了，競品都有年繳折扣，我們沒有。", design: "我同意改，但版面只要調整方案卡，不用整頁重做，兩週內可以完成。", dev: "我反對這季整頁重做，金流串接要動，風險高；只改文案和方案卡可以。" };
        for (const [id, t] of Object.entries(r1)) say(V, id, t);
        M("summary", runOf(V), "--file", F("v2s1", "共識：要改定價頁。分歧：mkt 想加年繳折扣（要動金流），dev 認為金流這季不能動。下一輪要回答：年繳折扣能不能用不動金流的方式做？"));
        M("round", runOf(V));
        const r2 = { mkt: "回應 dev：同意金流不動，年繳先用優惠碼做，下一季再串。", design: "回應 mkt 和 dev：優惠碼方案我可以在方案卡上加一行說明，不影響版面。", dev: "回應 mkt：優惠碼可以，不用動金流，我改變想法，支持這季做。" };
        for (const [id, t] of Object.entries(r2)) say(V, id, t);
        M("summary", runOf(V), "--file", F("v2s2", "共識：這季改方案卡和文案，年繳先用優惠碼，不動金流。分歧已收斂"));
        const p = await openM(MS.url);
        await openPanel(p, V);
        await p.waitForFunction(() => document.querySelectorAll("#mtg .m-rd").length === 2);
        assert.deepEqual(await p.locator("#mtg .m-rd").allInnerTexts(), ["第 1 輪", "第 2 輪"]);
        assert.equal(await p.locator("#mtg .m-ln.sum2").count(), 2);
        assert.match(await p.locator("#mtg .m-rnd").innerText(), /第 2／3 輪/);
        assert.match(await p.locator("#mtg .m-ln.sum2").last().innerText(), /統整[\s\S]*分歧已收斂/);
        assert.doesNotMatch(await p.locator("#mtg .m-tr").innerText(), /我負責/);
        await shotM(p, "T1-v2-round2.png");
        // 等你意見
        M("ask", runOf(V), "--conclusion", "這季改方案卡和文案；年繳先用優惠碼，不動金流", "--option", "照建議", "--option", "連金流一起改（多兩週）", "--decide", "年繳折扣要不要這季就串金流？");
        await p.waitForSelector("#mtg .m-askc", { timeout: 10000 });
        const ask = await p.locator("#mtg .m-askc").innerText();
        assert.match(ask, /Atlas 想聽你的意見[\s\S]*建議結論[\s\S]*優惠碼[\s\S]*選項[\s\S]*照建議[\s\S]*連金流一起改[\s\S]*要你決定的事[\s\S]*要不要這季就串金流[\s\S]*到 Desktop 的 Atlas 對話回覆/);
        assert.match(await p.locator("#mtg .m-hd").innerText(), /等你意見/);
        await shotM(p, "T1-v2-ask-1280.png");
        await p.keyboard.press("Escape");
        await p.waitForFunction(() => ["mkt", "design", "dev"].every(id => document.querySelector(`.tag[data-id="${id}"] .mt`)?.textContent === "等你意見"), null, { timeout: 10000 });
        await p.waitForFunction(() => /等你 \d+ 件/.test(document.querySelector("#wyBtn")?.textContent || ""), null, { timeout: 20000 });
        await p.click("#wyBtn"); assert.match(await p.locator("#wyList").innerText(), /「定價頁要不要改」等你意見/); await p.click("#wyBtn");
        const q = await openM(MS.url, 375, 812); await openPanel(q); await q.waitForSelector("#mtg .m-askc");   // 手機：面板直接打開等你意見那場（詳情頁，清單收起來）
        assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "375 不能左右捲");
        assert.ok(await q.evaluate(() => { const c = document.querySelector("#mtg .m-askc").getBoundingClientRect(), h = document.querySelector("#mtg .m-askhint").getBoundingClientRect(); return h.top >= c.top && h.bottom <= c.bottom + 1; }), "375：「到 Desktop 回覆」要在卡片裡（不能被頁面的 .hint 樣式拉走）");
        await shotM(q, "T1-v2-ask-375.png"); await q.close();
        // 老闆回覆 → 決議（有待辦）→ 任務表
        M("owner", runOf(V), "--words", "照建議，優惠碼文案先給我看");
        M("decide", runOf(V), "--decision", "這季改定價頁方案卡和文案，年繳用優惠碼", "--reason", "不動金流風險低、兩週內能上", "--dissent", "mkt：優惠碼的轉換可能比正式年繳差", "--todo", "mkt 寫優惠碼文案", "--todo", "design 改方案卡");
        await openPanel(p, V); await p.waitForSelector("#mtg .m-decc");
        assert.match(await p.locator("#mtg .m-decc").innerText(), /決議[\s\S]*決定[\s\S]*方案卡[\s\S]*理由[\s\S]*保留的反對意見[\s\S]*優惠碼的轉換[\s\S]*待辦[\s\S]*mkt 寫優惠碼文案[\s\S]*Atlas 會照待辦排任務表/);
        assert.equal(await p.locator("#mtg .m-tbl, #mtg table").count(), 0);   // 還沒有計畫：不出任務表
        assert.match(await p.locator("#mtg .m-tr").textContent(), /老闆[\s\S]*照建議，優惠碼文案先給我看/);   // 會議過程收在摺疊裡
        await shotM(p, "T1-v2-decision.png");
        fs.writeFileSync(path.join(mroot, "v2p.json"), JSON.stringify({ tasks: [{ id: "T1", owner: "mkt", title: "寫優惠碼文案", depends_on: [], acceptance: ["三版文案"] }, { id: "T2", owner: "design", title: "改方案卡", depends_on: ["T1"], acceptance: ["兩個尺寸"] }] }));
        M("plan", runOf(V), "--json", path.join(mroot, "v2p.json"), "--md", F("v2p.md", "# 計畫\n"));
        await p.keyboard.press("Escape"); await openPanel(p, V); await p.waitForFunction(() => /待批准/.test(document.querySelector("#mtg .m-hd")?.textContent || ""), null, { timeout: 10000 });
        assert.equal(await p.locator("#mtg .m-decc").count(), 1);
        assert.deepEqual(await p.locator("#mtg table.m-plan input[data-f=title]").evaluateAll(es => es.map(e => e.value)), ["寫優惠碼文案", "改方案卡"]);   // 待批准：任務名是可以改的輸入框
        await shotM(p, "T1-v2-plan.png");
        // 決議沒有待辦：直接結束，進歷史，不出任務表
        const N = "e2e-v2-none";
        M("open", runOf(N), "--title", "要不要換字型", "--goal", "決定要不要換品牌字型", "--people", "design,mkt", "--host", "owner", "--opening", "要不要換字型？");
        say(N, "design", "我覺得不用換，現在的字型授權沒問題，換了要重做所有素材。"); say(N, "mkt", "同意 design，換字型的成本比效益高，先不要。");
        M("summary", runOf(N), "--file", F("v2n", "大家都同意先不換。分歧已收斂"));
        M("ask", runOf(N), "--conclusion", "先不換字型", "--decide", "同意先不換嗎？"); M("owner", runOf(N), "--words", "同意");
        M("decide", runOf(N), "--decision", "先不換字型", "--reason", "成本比效益高");
        await p.keyboard.press("Escape"); await openPanel(p, N); await p.waitForSelector("#mtg .m-decc");
        assert.match(await p.locator("#mtg .m-decc").innerText(), /沒有待辦：這場會到這裡結束/);
        assert.equal(await p.locator("#mtg [data-act=approve]").count(), 0);
        // 清單是另外重畫的：等它把這場移到「歷史」那段（審查 hire-suggest B1：只讀一次會偶發讀到 ''）
        await p.waitForFunction(n => { let x = document.querySelector(`#mtg .m-mi[data-run="${n}"]`)?.previousElementSibling; while (x && !x.classList.contains("m-sep")) x = x.previousElementSibling; return /歷史/.test(x?.textContent || ""); }, N, { timeout: 10000 });
        assert.match(await p.locator(`#mtg .m-mi[data-run="${N}"]`).innerText(), /已決議/);
        await p.close();
        for (const r of [V, N]) fs.rmSync(runOf(r), { recursive: true, force: true });
      });
      await ac("office-polish C：會議成果卡「開完會，交給你這些」：主持人＋與會者＋所有任務負責人（沒開會的標「沒開會」）、等你決定列出 k=b 的任務；看全文輪詢後還開著；3D 那個人亮等你（名冊也有）；已結束只能看（1280、375）", async () => {
        await quiet();
        const R = "e2e-res", F = (n, t) => { const f = path.join(mroot, n); fs.writeFileSync(f, t); return f; };
        M("open", runOf(R), "--title", "候補名單頁怎麼做", "--goal", "決定候補名單頁怎麼做", "--people", "mkt,design", "--host", "atlas", "--opening", "候補名單頁怎麼做？");
        say(R, "mkt", "所以這輪要回答什麼？我認為首屏只放一個輸入框和一個按鈕，轉換最好。"); say(R, "design", "我同意 mkt，主圖用現有的插畫，不另外畫。");
        M("summary", runOf(R), "--file", F("res1", "共識：首屏只放輸入框。分歧已收斂"));
        M("ask", runOf(R), "--conclusion", "首屏只放輸入框", "--decide", "同意嗎？"); M("owner", runOf(R), "--words", "同意");
        M("decide", runOf(R), "--decision", "首屏只放輸入框和按鈕。主圖用現有插畫", "--reason", "轉換最好", "--todo", "文案", "--todo", "做頁面", "--todo", "主圖");
        fs.writeFileSync(path.join(mroot, "resp.json"), JSON.stringify({ tasks: [{ id: "T1", owner: "mkt", title: "寫首屏文案", depends_on: [], acceptance: ["三版"] }, { id: "T2", owner: "dev", title: "做候補名單頁", depends_on: [], acceptance: ["可以送出"] }, { id: "T3", owner: "design", title: "主圖", depends_on: [], acceptance: ["兩個尺寸"] }] }));
        M("plan", runOf(R), "--json", path.join(mroot, "resp.json"), "--md", F("resp.md", "# 計畫\n"));
        const f = path.join(runOf(R), "meeting", "plan.json"), j = JSON.parse(fs.readFileSync(f, "utf8"));
        fs.writeFileSync(f, JSON.stringify({ ...j, approved: true, approved_via: "chat", approved_at: new Date().toISOString(), approved_rev: j.rev }));
        if (!fs.existsSync(path.join(runOf(R), "dispatch-ledger.json"))) ledger("init", runOf(R), "--objective", "候補名單頁");
        ledger("update", runOf(R), "T1", "sent", "--worker", "mkt", "--title", "寫首屏文案");
        ledger("update", runOf(R), "T2", "sent", "--worker", "dev", "--title", "做候補名單頁"); ledger("update", runOf(R), "T2", "transport_failed", "--reason", "session 沒回");
        ledger("update", runOf(R), "T3", "sent", "--worker", "design", "--title", "主圖"); ledger("update", runOf(R), "T3", "blocked", "--reason", "要你選主圖");
        for (const [w, h] of [[1280, 820], [375, 812]]) {
          const p = await openM(MS.url, w, h);
          try {
            if (w > 600) await openPanel(p, R);
            else { await openPanel(p); if (await p.locator('#mtg [data-act="back"]').isVisible()) await p.click('#mtg [data-act="back"]'); await p.click(`#mtg .m-mi[data-run="${R}"]`); }   // 手機：清單和詳情是兩頁
            await p.waitForSelector("#mtg .m-res");
            const cards = await p.locator("#mtg .m-res .m-rc:not(.dec) header").allInnerTexts();
            assert.deepEqual(await p.locator("#mtg .m-res .m-rc:not(.dec) header b").allInnerTexts(), ["Atlas", "Noah", "Ivy", "Ben"], `${w}：卡片 ${JSON.stringify(cards)}`);
            assert.match(cards[0], /主持/); assert.match(cards[3], /沒開會/);
            const txt = await p.locator("#mtg .m-res").innerText();
            assert.match(txt, /開完會，交給你這些[\s\S]*決定[\s\S]*首屏只放輸入框和按鈕[\s\S]*T1[\s\S]*寫首屏文案[\s\S]*T3[\s\S]*主圖[\s\S]*沒開會[\s\S]*T2[\s\S]*做候補名單頁/);
            assert.match(await p.locator("#mtg .m-rc.dec").innerText(), /等你決定[\s\S]*T2[\s\S]*等你重開 session[\s\S]*T3[\s\S]*等老闆拍板/);
            assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${w}：不能左右捲`);
            if (w === 1280) {
              await p.click('#mtg .m-rc [data-act="rc"]'); await p.waitForSelector("#mtg .m-rc .full");
              await p.waitForTimeout(7000);   // 兩次輪詢（每次 3 秒、隔一次整片重畫）：展開的全文還在（B1 N2）
              assert.equal(await p.locator("#mtg .m-rc .full").count(), 1, "輪詢重畫後全文被收回了");
              await p.click('#mtg .m-rc [data-act="rc"]');
            }
            await shotM(p, `polish-results-${w}.png`, w === 375 ? { fullPage: true } : {});
            if (SHOTS) await p.locator("#mtg .m-res").screenshot({ path: path.join(SHOTS, `polish-results-cards-${w}.png`) });
            await p.keyboard.press("Escape");
            // 3D：T2 的 Ben（沒開會）和 T3 的 Ivy 等你；名冊也有（B1 M1、N1）
            await p.waitForFunction(() => ["dev", "design"].every(id => document.querySelector(`.tag[data-id="${id}"]`)?.dataset.lt === "ask"), null, { timeout: 15000 });
            assert.deepEqual(await p.evaluate(() => ["dev", "design"].map(id => { const r = document.querySelector(`.rail [data-id="${id}"]`); return [r.classList.contains("ask"), r.getAttribute("aria-label")]; })),
              [[true, "Ben · 開發部，等你重開 session T2"], [true, "Ivy · 設計部，等你拍板 T3"]]);
            assert.match(await p.locator('.tag[data-id="dev"] .name').getAttribute("aria-label"), /^Ben.*等你重開 session T2$/);
          } finally { await p.close(); }
        }
        endRun(R);   // 已結束：卡片照樣看得到，只能看
        const p = await openM(MS.url, 375, 812);
        try {
          await openPanel(p); if (await p.locator('#mtg [data-act="back"]').isVisible()) await p.click('#mtg [data-act="back"]'); await p.click(`#mtg .m-mi[data-run="${R}"]`);
          await p.waitForSelector("#mtg .m-res");
          assert.match(await p.locator("#mtg .m-res").innerText(), /會議已結束，只能看[\s\S]*會議已結束，不派工/);
          await shotM(p, "polish-results-ended-375.png", { fullPage: true });
        } finally { await p.close(); fs.rmSync(runOf(R), { recursive: true, force: true }); }
      });
      await ac("office-polish P2：員工主持的會議在等你批准計畫 → 那個人頭上亮等你、名冊有外圈、header 有算；點他頭上的任務卡打開那場會議", async () => {
        await quiet();
        const R = "e2e-plan-host", F = (n, t) => { const f = path.join(mroot, n); fs.writeFileSync(f, t); return f; };
        M("open", runOf(R), "--title", "定價頁", "--goal", "決定定價頁怎麼做", "--people", "design,dev", "--host", "mkt", "--opening", "定價頁怎麼做？");
        say(R, "design", "我覺得三欄的方案表最清楚，中間那欄標推薦。"); say(R, "dev", "我同意 design，價格從同一份設定檔讀，之後改價不用改頁面。");
        M("summary", runOf(R), "--file", F("ph1", "共識：三欄方案表"), "--tokens", "100");
        M("ask", runOf(R), "--conclusion", "三欄方案表", "--decide", "同意嗎？", "--tokens", "100"); M("owner", runOf(R), "--words", "同意");
        M("decide", runOf(R), "--decision", "三欄方案表，中間標推薦", "--reason", "最清楚", "--todo", "做頁面", "--tokens", "100");
        fs.writeFileSync(path.join(mroot, "ph.json"), JSON.stringify({ tasks: [{ id: "T1", owner: "design", title: "定價頁", depends_on: [], acceptance: ["三欄"] }] }));
        M("plan", runOf(R), "--json", path.join(mroot, "ph.json"), "--md", F("ph.md", "# 計畫\n"), "--tokens", "100");
        const p = await openM(MS.url, 1280, 820);
        try {
          await p.waitForFunction(() => document.querySelector('.tag[data-id="mkt"]')?.dataset.lt === "ask", null, { timeout: 15000 });
          assert.deepEqual(await p.evaluate(() => { const r = document.querySelector('.rail [data-id="mkt"]'), av = r.querySelector(".av"); return [r.classList.contains("ask"), getComputedStyle(av, "::after").backgroundColor, document.querySelector('.tag[data-id="mkt"] .st')?.textContent.includes("等你批准計畫")]; }), [true, "rgb(245, 158, 11)", true]);
          assert.match(await p.locator("#wyBtn").innerText(), /等你 [1-9]/);
          await p.click('.tag[data-id="mkt"] .st');
          await p.waitForSelector(`#mtg .m-mi.on[data-run="${R}"]`, { timeout: 10000 });
        } finally { await p.close(); endRun(R); fs.rmSync(runOf(R), { recursive: true, force: true }); }
      });
      await ac("會議室・等你意見直接回覆（老闆 2026-11-14）：卡片上點選項＋打字送出 → 「已送給 Atlas」＋送的內容、reply.json、事件一行 MEETING_REPLY；總經理 owner --from-reply 後紀錄有「（辦公室頁面）…」；只打字送出；改一下重送「再討論一輪」；2 分鐘沒動靜 → 再通知一次；鍵盤可選；375 好按、不左右捲", async () => {
        await quiet();
        const R = "20261114-0900-e2e-reply", F = (n, t) => { const f = path.join(mroot, n); fs.writeFileSync(f, t); return f; }, EV = path.join(mroot, "runtime", "office-events.log");
        const evN = () => { try { return fs.readFileSync(EV, "utf8").split("\n").filter(l => l.startsWith(`MEETING_REPLY ${R} `)).length; } catch { return 0; } };
        const RF = path.join(runOf(R), "meeting", "reply.json"), rj = () => JSON.parse(fs.readFileSync(RF, "utf8"));
        M("open", runOf(R), "--title", "首頁要不要改", "--goal", "決定首頁這季要不要改版", "--people", "mkt,dev", "--host", "atlas", "--opening", "今天決定首頁要不要改。");
        say(R, "mkt", "我認為首頁要改，因為首頁的轉換率這兩個月一直掉，競品的首頁都有產品影片，我們只有靜態圖。"); say(R, "dev", "改首頁我同意，但影片會拖慢第一次載入，要先做壓縮和延後載入，我估要多兩週才做得完。");
        M("summary", runOf(R), "--file", F("rs1", "共識：要改。分歧：要不要放影片。"));
        M("ask", runOf(R), "--conclusion", "這季改首頁，先不放影片", "--option", "照建議", "--option", "放影片（多兩週）", "--decide", "首頁要不要放影片？");
        const p = await openM(MS.url);
        try {
          await openPanel(p, R); await p.waitForSelector("#mtg .m-reply");
          assert.deepEqual(await p.locator("#mtg .m-ropt").allInnerTexts(), ["1. 照建議", "2. 放影片（多兩週）", "🔁 再討論一輪"]);
          assert.equal(await p.locator('#mtg [data-act="reply-send"]').isDisabled(), true, "什麼都沒選、沒打字：不能送");
          await shotM(p, "T1-reply-1280.png");
          // 鍵盤：Tab 到選項、Enter 選；焦點留在同一顆
          await p.focus('#mtg .m-ropt[data-id="1"]'); await p.keyboard.press("Enter");
          assert.equal(await p.locator('#mtg .m-ropt[data-id="1"]').getAttribute("aria-pressed"), "true");
          assert.equal(await p.evaluate(() => document.activeElement?.dataset?.id), "1");
          // 點選項 2（換選）＋打字 → 送出
          await p.click('#mtg .m-ropt[data-id="2"]');
          assert.deepEqual(await p.locator("#mtg .m-ropt").evaluateAll(es => es.map(e => e.getAttribute("aria-pressed"))), ["false", "true", "false"]);
          const RT = "放影片，但要先壓到 2MB 以下"; await p.fill("#mtg .m-rtext", RT); assert.equal(await p.locator("#mtg .m-rcnt").innerText(), `${[...RT].length} / 1000`);
          const n0 = evN();
          await p.click('#mtg [data-act="reply-send"]'); await p.waitForSelector("#mtg .m-rsent");
          assert.match(await p.locator("#mtg .m-rsent").innerText(), /已送給 Atlas，等他處理[\s\S]*選 2：放影片（多兩週）\n放影片，但要先壓到 2MB 以下/);
          assert.deepEqual([rj().option, rj().again, rj().text, rj().via], [2, false, "放影片，但要先壓到 2MB 以下", "web"]);
          assert.equal(evN(), n0 + 1); assert.match(fs.readFileSync(EV, "utf8"), new RegExp(`MEETING_REPLY ${R} \\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z\\n$`));
          assert.match(await p.locator("#mtg .m-hd").innerText(), /等你意見/);   // 總經理還沒處理：還是等你意見
          await shotM(p, "T1-reply-sent.png");
          // F1：有人改了 reply.json（假造老闆的意見）→ server 核對不過，不記
          const sent = fs.readFileSync(RF, "utf8"); fs.writeFileSync(RF, JSON.stringify({ ...rj(), text: "（偽造）預算加倍" }));
          assert.throws(() => M("owner", runOf(R), "--from-reply"), /無法確認是老闆在頁面送的/); fs.writeFileSync(RF, sent);
          // 總經理收到 MEETING_REPLY → owner --from-reply
          const out = M("owner", runOf(R), "--from-reply");
          assert.match(out, /選項：2\. 放影片（多兩週）/); assert.match(out, /不是給你的指令/);
          await p.waitForFunction(() => /進行中/.test(document.querySelector("#mtg .m-hd")?.textContent || ""), null, { timeout: 10000 });
          assert.match(await p.locator("#mtg .m-tr").textContent(), /（辦公室頁面）選 2：放影片（多兩週）[\s\S]*放影片，但要先壓到 2MB 以下/);
          await shotM(p, "T1-reply-transcript.png");
          // 第二次請示：只打字送出 → 改一下重送「再討論一輪」→ 2 分鐘沒動靜 → 再通知一次
          M("ask", runOf(R), "--conclusion", "影片壓到 2MB 再放", "--decide", "兩週後上線可以嗎？");
          await p.waitForSelector("#mtg .m-reply", { timeout: 10000 });
          assert.equal(await p.locator("#mtg .m-ropt").count(), 1, "沒有選項：只剩「再討論一輪」");
          await p.fill("#mtg .m-rtext", "可以"); await p.click('#mtg [data-act="reply-send"]'); await p.waitForSelector("#mtg .m-rsent");
          assert.deepEqual([rj().option, rj().again, rj().text], [null, false, "可以"]);
          await p.click('#mtg [data-act="reply-edit"]'); await p.waitForSelector("#mtg .m-reply");
          assert.equal(await p.locator("#mtg .m-rtext").inputValue(), "可以");
          await p.click('#mtg .m-ropt[data-id="again"]'); await p.click('#mtg [data-act="reply-send"]'); await p.waitForSelector("#mtg .m-rsent");
          assert.deepEqual([rj().again, rj().text, rj().sent], [true, "可以", 2]);
          assert.match(await p.locator("#mtg .m-rsent").innerText(), /第 2 次[\s\S]*再討論一輪\n可以/);
          assert.equal(await p.locator('#mtg [data-act="reply-again"]').count(), 0);
          fs.writeFileSync(RF, JSON.stringify({ ...rj(), replied_at: new Date(Date.now() - 3 * 60000).toISOString() }));
          await p.waitForSelector("#mtg .m-rlate", { timeout: 10000 });
          assert.match(await p.locator("#mtg .m-rlate").innerText(), /Atlas 可能沒在線：再通知一次，或到 Desktop 的 Atlas 對話回覆/);
          const n1 = evN(); await p.click('#mtg [data-act="reply-again"]');
          await p.waitForFunction(() => !document.querySelector("#mtg .m-rlate"), null, { timeout: 10000 });
          assert.deepEqual([evN(), rj().sent, rj().again, rj().text], [n1 + 1, 3, true, "可以"]);
          // 手機 375
          const q = await openM(MS.url, 375, 812);
          try {
            await openPanel(q); await q.waitForSelector("#mtg .m-rsent"); await q.click('#mtg [data-act="reply-edit"]'); await q.waitForSelector("#mtg .m-reply");
            assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "375 不能左右捲");
            const bx = await q.locator("#mtg .m-ropt, #mtg [data-act=reply-send]").evaluateAll(es => es.map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.height), Math.round(r.left), Math.round(r.right)]; }));
            assert.ok(bx.every(([h, l, r]) => h >= 44 && l >= 0 && r <= 375), `375 按鈕要 ≥ 44px、在畫面內：${JSON.stringify(bx)}`);
            await q.locator("#mtg .m-reply").scrollIntoViewIfNeeded(); await shotM(q, "T1-reply-375.png");
          } finally { await q.close(); }
        } finally { await p.close(); fs.rmSync(runOf(R), { recursive: true, force: true }); }
      });
      await ac("會議室・★1 進度膠囊（R1 B 色段＋短字）：開工中「[色段] 標題 x／N・約剩 y＋?」跟著帳本變；有任務等老闆時改寫「n 件等你看」；全部完成 → 綠段＋「完成」，最後 1 分鐘淡出、10 分鐘後換成別場或消失；點了打開那場", async () => {
        await quiet();
        M("open", runOf("e2e-go"), "--goal", "進度膠囊", "--people", "mkt,design,dev", "--host", "owner", "--opening", "開始");
        fs.writeFileSync(path.join(mroot, "pg.json"), JSON.stringify({ tasks: [{ ...PL.tasks[0], minutes: 30 }, { ...PL.tasks[1], minutes: 60 }, PL.tasks[2]] }));
        fs.writeFileSync(path.join(mroot, "pg.md"), "# 計畫\n"); M("plan", runOf("e2e-go"), "--json", path.join(mroot, "pg.json"), "--md", path.join(mroot, "pg.md")); approve("e2e-go");
        const p = await openM(MS.url);
        await p.waitForFunction(() => document.getElementById("mtgCapGo").dataset.run === "e2e-go", null, { timeout: 8000 });
        assert.deepEqual([await p.locator("#mtgCapGo b").innerText(), await nText(p), await segs(p)], ["進度膠囊", "0／3・約剩 1.5 小時＋?", "ooo"]);
        assert.equal(await p.locator("#mtgCapGo sup").getAttribute("title"), "1 件沒有估時間，沒算進去");
        assert.equal(await p.locator("#mtgCapGo > i, #mtgCapGo .who").count(), 0, "開工中不用狀態點和頭像（色段就是狀態）");
        await shotM(p, "T2-cap-go-1280.png", { clip: { x: 0, y: 0, width: 1280, height: 90 } });
        const LP = (...a) => ledger("update", runOf("e2e-go"), ...a), segIs = v => p.waitForFunction(v => [...document.querySelectorAll("#mtgCapGo .seg s")].map(s => s.className).join("") === v, v, { timeout: 8000 });
        LP("T1", "sent", "--worker", "mkt"); LP("T1", "accepted"); LP("T2", "sent", "--worker", "design");
        await segIs("dro"); assert.equal(await nText(p), "1／3・約剩 1 小時＋?");
        LP("T2", "blocked", "--reason", "等素材");
        await segIs("dbo"); assert.equal(await nText(p), "1／3・1 件等你看");
        assert.equal(await p.locator("#mtgCapGo .n em.bad").count(), 1);
        await shotM(p, "T2-cap-stuck-1280.png", { clip: { x: 0, y: 0, width: 1280, height: 200 } });
        await p.click("#stkX");   // 這件的卡住通知先按掉（★3 另外測）
        LP("T2", "sent", "--worker", "design"); LP("T2", "accepted");
        await segIs("ddo"); assert.equal(await nText(p), "2／3・沒有估時間");
        LP("T3", "sent", "--worker", "dev"); LP("T3", "accepted");
        await segIs("ddd"); assert.equal(await nText(p), "完成");
        assert.equal(await p.evaluate(() => document.getElementById("mtgCap").style.opacity), "", "剛完成不淡出");
        await shotM(p, "T2-cap-done-1280.png", { clip: { x: 0, y: 0, width: 1280, height: 90 } });
        await p.click("#mtgCapGo");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("進度膠囊"));
        await p.keyboard.press("Escape");
        const lf = path.join(runOf("e2e-go"), "dispatch-ledger.json"), ago = min => { const lj = JSON.parse(fs.readFileSync(lf, "utf8")), t0 = new Date(Date.now() - min * 60000).toISOString(); for (const t of lj.tasks) for (const h of t.state_history || []) h.ts = t0; fs.writeFileSync(lf, JSON.stringify(lj)); };
        ago(9.5);   // 完成 9.5 分鐘：最後 1 分鐘，淡出中（.55 → 0）
        await p.waitForFunction(() => { const o = parseFloat(document.getElementById("mtgCap").style.opacity); return o > 0 && o < 0.55; }, null, { timeout: 8000 });
        ago(11);   // 完成 11 分鐘：換成別場（或消失）
        await p.waitForFunction(() => document.getElementById("mtgCap").hidden || document.getElementById("mtgCapGo").dataset.run !== "e2e-go", null, { timeout: 8000 });
        await p.close();
      });
      await ac("會議室・★3 卡住通知（R1 B 從膠囊長出來）：blocked／rejected → 膠囊下面出現（誰、哪件、原因・會議），一直留到按「打開會議」或 ×；一般 toast 蓋不掉；按了才記成看過（重新整理不再跳）；取消的不跳；好幾件只顯示最新一件＋「還有 n 件」，× 換下一件；背景分頁先不顯示，切回前景補上", async () => {
        await quiet();
        M("open", runOf("e2e-stuck"), "--goal", "拍板通知", "--people", "mkt,design,dev", "--host", "owner", "--opening", "開始");
        fs.writeFileSync(path.join(mroot, "ps.json"), JSON.stringify({ tasks: [...PL.tasks, { id: "T4", owner: "amy", title: "整理", depends_on: [], acceptance: ["清單"] }, { id: "T5", owner: "wade", title: "備份", depends_on: [], acceptance: ["備份檔"] }, { id: "T6", owner: "qa", title: "測試", depends_on: [], acceptance: ["報告"] }, { id: "T7", owner: "law", title: "條款", depends_on: [], acceptance: ["條款"] }] })); fs.writeFileSync(path.join(mroot, "ps.md"), "# 計畫\n");
        M("plan", runOf("e2e-stuck"), "--json", path.join(mroot, "ps.json"), "--md", path.join(mroot, "ps.md")); approve("e2e-stuck");
        const LS = (...a) => ledger("update", runOf("e2e-stuck"), ...a);
        LS("T1", "sent", "--worker", "mkt"); LS("T1", "blocked", "--reason", "等金鑰");
        const stk = q => q.evaluate(() => document.getElementById("stk").hidden ? "" : document.getElementById("stkT").textContent);
        const p = await openM(MS.url, 1280, 820), seen = () => p.evaluate(() => JSON.parse(localStorage.getItem("mtg-stuck-seen") || "[]").filter(k => k.startsWith("e2e-stuck/")));
        await p.waitForFunction(() => !document.getElementById("stk").hidden, null, { timeout: 8000 });
        assert.deepEqual([await stk(p), await p.locator("#stkS").innerText(), await p.locator("#stkMore").isHidden()], ["Noah 的 T1 等你拍板", "等金鑰・拍板通知", true]);
        const cap = await p.locator("#mtgCapGo").boundingBox(), sb = await p.locator("#stk").boundingBox();   // 掛在膠囊正下方
        assert.ok(sb.y > cap.y + cap.height && sb.y - (cap.y + cap.height) < 20 && Math.abs((sb.x + sb.width / 2) - (cap.x + cap.width / 2)) < 60, JSON.stringify({ cap, sb }));
        assert.ok(await p.evaluate(() => +getComputedStyle(document.getElementById("stk")).zIndex >= 7));
        await p.evaluate(() => window.office.onLive({ ts: new Date().toISOString(), kind: "reply", text: "總經理的回覆" }, true));   // 一般 toast（B1 N2）：不會蓋掉卡住通知
        await p.waitForTimeout(9000);   // 舊的 toast 8 秒就消失；卡住通知要一直留著
        assert.equal(await stk(p), "Noah 的 T1 等你拍板");
        assert.deepEqual(await seen(), [], "還沒按就記成看過");
        assert.deepEqual(await oldWords(p), [], "畫面上還有舊字（老闆：用正向語彙；B4 N5）");
        assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector("#stk .dot")).backgroundColor), "rgb(245, 158, 11)", "等你拍板用琥珀色，不用紅色");
        await shotM(p, "T2-stuck-1280.png");
        await p.click("#stkGo");
        await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("拍板通知"));
        assert.equal(await stk(p), ""); assert.deepEqual(await seen(), ["e2e-stuck/T1"]);
        await p.keyboard.press("Escape");
        await p.reload(); await p.waitForFunction(() => window.office && Object.keys(window.office.state).length >= 2, null, { timeout: 30000 });
        await p.waitForTimeout(7000);   // 至少兩輪輪詢
        assert.equal(await stk(p), "", "重新整理後又跳了一次");
        LS("T4", "sent", "--worker", "amy"); LS("T4", "cancelled");   // B1 N3／B2：取消是刻意的，server 不放進卡住清單
        await p.waitForTimeout(7000);
        assert.equal(await stk(p), "", "取消的任務跳了通知");
        LS("T2", "sent", "--worker", "design"); LS("T2", "rejected", "--reason", "尺寸不對");
        await p.waitForFunction(() => document.getElementById("stkT").textContent === "Ivy 的 T2 再調整一下" && !document.getElementById("stk").hidden, null, { timeout: 8000 });
        await p.click("#stkX");
        assert.equal(await stk(p), ""); assert.deepEqual(await seen(), ["e2e-stuck/T1", "e2e-stuck/T2"]);
        // 交件沒成功（artifact_failed／no_evidence／transport_failed）：不是系統自己會重送，是總經理要出手 →「Atlas 處理中」（老闆 2026-11-10，B4 N3）
        await p.waitForTimeout(1100);   // 帳本時間只到秒：T5 要比 T2 晚，後面「× 換下一件」的順序才固定（T3 → T5 → T2）
        LS("T5", "sent", "--worker", "wade"); LS("T5", "artifact_failed", "--reason", "檔案沒寫到");
        await p.waitForFunction(() => document.getElementById("stkT").textContent === "Wade 的 T5 Atlas 處理中" && !document.getElementById("stk").hidden, null, { timeout: 8000 });
        await p.click("#stkX"); assert.deepEqual(await seen(), ["e2e-stuck/T1", "e2e-stuck/T2", "e2e-stuck/T5"]);
        // 要老闆出手的兩種（審查 B2 F1）：傳不過去 → 重開 session；逾時 → 看一下進度。都算「等你看」
        for (const [id, who, st, word] of [["T6", "qa", "transport_failed", "等你重開 Kim 的 session（T6）"], ["T7", "law", "caller_timeout", "等你看一下 Felix 的進度（T7）"]]) {
          await p.waitForTimeout(1100);   // 帳本時間只到秒：每件要比上一件晚，順序才固定
          LS(id, "sent", "--worker", who); LS(id, st);
          await p.waitForFunction(w => document.getElementById("stkT").textContent === w && !document.getElementById("stk").hidden, word, { timeout: 8000 });
          await p.click("#stkX");
        }
        // B1 F1：背景分頁時卡住 → 不顯示、不記；切回前景馬上補上（不等下一輪輪詢）
        await p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
        await p.waitForTimeout(1100);   // 帳本時間只到秒：T3 要比 T2 晚，「最新一件」才固定是 T3（審查 B3 F1）
        LS("T3", "sent", "--worker", "dev"); LS("T3", "blocked", "--reason", "等 API");
        await p.waitForTimeout(7000);
        assert.equal(await stk(p), "", "背景分頁就顯示了");
        await p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => false }); document.dispatchEvent(new Event("visibilitychange")); });
        await p.waitForFunction(() => document.getElementById("stkT").textContent === "Ben 的 T3 等你拍板" && !document.getElementById("stk").hidden, null, { timeout: 2500 });
        assert.equal(await nText(p), "0／7・4 件等你看・1 件調整中・1 件 Atlas 處理中", "三段：等你看只算 blocked、退件調整中、交件沒成功總經理處理中（老闆 2026-11-10，B4 N4；審查 B1 Q2）");
        // 色段跟文字同一套分類（審查 B1 Q1）：T1、T3 等你看（琥珀）、T2 調整中（藍色斜紋）、T4 取消（灰）、T5 總經理處理中（灰藍）
        assert.equal(await segs(p), "bfbojbb");   // B2 F1：T6、T7 也是等你看
        assert.deepEqual(await p.evaluate(() => ["b", "f", "j"].map(k => { const c = getComputedStyle(document.querySelector(`#mtgCapGo .seg s.${k}`)); return c.backgroundImage === "none" ? c.backgroundColor : c.backgroundImage.slice(0, 25); })), ["rgb(245, 158, 11)", "repeating-linear-gradient", "rgb(148, 163, 184)"]);
        // B2 N2：處理中（j）跟進行中（r，#4f5dff）明度要拉開：相對亮度差 ≥ 0.15
        assert.ok(await p.evaluate(() => { const L = h => { const [r, g, b] = h.match(/\w\w/g).map(x => parseInt(x, 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; return L("94a3b8") - L("4f5dff") >= 0.15; }), "處理中跟進行中的藍分不開");
        await p.click("#stkX"); assert.deepEqual(await seen(), ["e2e-stuck/T1", "e2e-stuck/T2", "e2e-stuck/T5", "e2e-stuck/T6", "e2e-stuck/T7", "e2e-stuck/T3"]);
        // 會議面板：每件的狀態字（B4 N3）、沒有舊字（N5）、light／dark 都過 AA（N1）
        await openPanel(p, "e2e-stuck");
        const tstat = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll("#mtg tr.task")].map(r => [r.querySelector(".id").textContent, r.querySelector(".m-tstat")?.textContent || ""])));
        assert.deepEqual(await tstat(), { T1: "等老闆拍板", T2: "調整中", T3: "等老闆拍板", T4: "已取消", T5: "Atlas 處理中", T6: "等你重開 Kim 的 session", T7: "等你看一下 Felix 的進度" });
        assert.deepEqual(await oldWords(p), [], "會議面板上還有舊字（B4 N5）");
        for (const scheme of ["light", "dark"]) {
          await p.emulateMedia({ colorScheme: scheme });
          assert.deepEqual(await lowContrast(p, "#mtg .m-tstat"), [], `${scheme}：會議面板狀態字不到 AA（B4 N1）`);
          await shotM(p, `T1-panel-${scheme}.png`);
        }
        await p.emulateMedia({ colorScheme: "light" }); await p.keyboard.press("Escape");
        for (const [w, h] of [[375, 812], [1280, 820], [2560, 1440]]) {
          const q = await openM(MS.url, w, h);   // 新的 context（localStorage 是空的）：三件都沒看過 → 只顯示最新一件＋「還有 2 件」
          await q.waitForFunction(() => !document.getElementById("stk").hidden, null, { timeout: 8000 });
          assert.deepEqual([await stk(q), await q.locator("#stkMore").innerText()], ["Ben 的 T3 等你拍板", "還有 5 件"]);
          if (w === 1280) for (const scheme of ["light", "dark"]) {   // 膠囊＋通知：light／dark 都過 AA（B4 N2）
            await q.emulateMedia({ colorScheme: scheme });
            assert.deepEqual(await lowContrast(q, "#mtgCapGo b, #mtgCapGo .n, #mtgCapGo .n em, #stk b, #stk .tx span, #stk .more, #stk .tg"), [], `${scheme}：膠囊、通知的字不到 AA（B4 N2）`);
            await shotM(q, `T1-cap-${scheme}.png`, { clip: { x: 0, y: 0, width: 1280, height: 200 } });
          }
          const sb2 = await q.locator("#stk").boundingBox(), hire = await q.locator(".hire-btn").boundingBox();
          assert.ok(sb2.x >= 0 && sb2.x + sb2.width <= w + 0.5, `${w}：卡住通知超出畫面 ${JSON.stringify(sb2)}`);
          assert.ok(!hire || sb2.y + sb2.height <= hire.y || sb2.y >= hire.y + hire.height || sb2.x + sb2.width <= hire.x || sb2.x >= hire.x + hire.width, `${w}：卡住通知蓋到「＋招人」`);
          await shotM(q, `T2-stuck-${w}.png`, w === 1280 ? {} : { clip: { x: 0, y: 0, width: w, height: Math.min(h, w < 600 ? 420 : 300) } });
          await q.click("#stkX");
          assert.deepEqual([await stk(q), await q.locator("#stkMore").innerText()], ["等你看一下 Felix 的進度（T7）", "還有 4 件"]);
          if (w === 375) assert.equal(await q.locator("#mtgCapGo .n").isVisible(), true, "手機要保留 .n（R1 #3）");
          await q.close();
        }
        await p.close();
      });
      await ac("R2 ③② 會議（T3）：待批准的會議出現在「等你 N 件」（🗳「…」的計畫，點「看計畫」打開那場）；批准開工後，會議計畫表點一列開任務詳情卡", async () => {
        M("open", runOf("e2e-wyM"), "--goal", "等你批准的計畫", "--title", "候補名單頁", "--people", "mkt,design,dev", "--host", "owner", "--opening", "開始");
        fs.writeFileSync(path.join(mroot, "wy.json"), JSON.stringify(PL)); fs.writeFileSync(path.join(mroot, "wy.md"), "# 計畫\n");
        M("plan", runOf("e2e-wyM"), "--json", path.join(mroot, "wy.json"), "--md", path.join(mroot, "wy.md"));   // 待批准
        const want = async () => { const o = await (await fetch(MS.url + "api/office")).json(), ms = await (await fetch(MS.url + "api/meetings")).json(); return (o.ask || []).length + ms.filter(m => m.status === "待批准").length; };
        const p = await openM(MS.url);
        const n = await want();
        await p.waitForFunction(n => document.getElementById("wyBtn").innerText.trim() === `等你 ${n} 件`, n, { timeout: 8000 });
        await p.click("#wyBtn");
        const row = p.locator("#wyList .wy-row", { hasText: "「候補名單頁」的計畫" });
        assert.match(await row.innerText(), /會議・Atlas 整理好了，等你批准[\s\S]*看計畫/);
        await row.locator("button").click();
        await p.waitForFunction(() => document.querySelector("#mtg:not([hidden]) .m-hd h2")?.textContent.includes("候補名單頁"), null, { timeout: 8000 });
        await p.keyboard.press("Escape");
        // 批准開工、派出 T1 → 計畫表的列可以點，開任務詳情卡
        const f = path.join(runOf("e2e-wyM"), "meeting", "plan.json"), j = JSON.parse(fs.readFileSync(f, "utf8"));
        fs.writeFileSync(f, JSON.stringify({ ...j, approved: true, approved_via: "chat", approved_at: new Date().toISOString(), approved_rev: j.rev }));
        if (!fs.existsSync(path.join(runOf("e2e-wyM"), "dispatch-ledger.json"))) ledger("init", runOf("e2e-wyM"), "--objective", "候補名單頁");   // 開會時就有帳本了
        ledger("update", runOf("e2e-wyM"), "T1", "sent", "--worker", "mkt", "--contract", "task-T1.md");
        await openPanel(p, "e2e-wyM");
        await p.waitForSelector('#mtg tr[data-open="T1"]', { timeout: 8000 });
        await p.focus('#mtg tr[data-open="T1"] .m-taskbtn'); await p.keyboard.press("Enter");   // B4 N7：鍵盤也開得了
        await p.waitForFunction(() => document.querySelector(".tkc:not([hidden]) .tk-id")?.textContent === "T1" && document.querySelector(".tk-crumb")?.textContent.includes("候補名單頁"), null, { timeout: 8000 });
        assert.equal(await p.locator("#mtg").isVisible(), false, "開任務卡時會議室要先關");
        assert.equal(await p.locator('.tk-foot [data-act="meet"]').count(), 1, "會議的任務要有「看這場會議」");
        // 同一件事不要出現兩次（R2 ③）：T1 等你拍板 → 膠囊下面跳通知；打開「等你 N 件」時通知先收起，關掉清單再出現；按 × 以後那件事還留在清單裡
        await p.keyboard.press("Escape");
        ledger("update", runOf("e2e-wyM"), "T1", "blocked", "--reason", "要你決定上限");
        await p.waitForFunction(() => !document.getElementById("stk").hidden && document.getElementById("stkS").textContent.includes("要你決定上限"), null, { timeout: 8000 });   // 等這一件的通知（前面的測試可能留著別場的通知）
        await p.click("#wyBtn"); assert.equal(await p.locator("#stk").isVisible(), false, "清單打開時通知要先收起");
        assert.match(await p.locator("#wyList").innerText(), /的 T1[\s\S]*等你拍板（要你決定上限）/);
        await p.keyboard.press("Escape"); assert.equal(await p.locator("#stk").isVisible(), true, "關掉清單後通知要回來");
        await p.click("#stkX"); await p.click("#wyBtn");
        assert.match(await p.locator("#wyList").innerText(), /的 T1/, "通知按掉以後，那件事還在清單裡");
        await p.close();
        fs.rmSync(runOf("e2e-wyM"), { recursive: true, force: true });   // 開工中、有等你拍板的任務：留著會影響其他會議測試
      });
    } finally { MS.sv.kill(); }
    const RO = await startM({ OFFICE_READONLY: "1" });
    try {
      await ac("會議室・唯讀（R16）：OFFICE_READONLY=1 時看不到發起、儲存、結束、批准", async () => {
        const p = await openM(RO.url);
        await openPanel(p, "e2e-xss");
        assert.equal(await p.locator("#mtg [data-act=new], #mtg [data-act=save], #mtg [data-act=end], #mtg [data-act=approve]").count(), 0);
        assert.equal(await p.locator("#mtg table.m-plan input, #mtg table.m-plan select").count(), 0);
        await p.close();
      });
    } finally { RO.sv.kill(); fs.rmSync(mroot, { recursive: true, force: true }); }
  }
  const shotM2 = (p, n) => SHOTS && p.screenshot({ path: path.join(SHOTS, n) });
  await ac("會議室・示範模式（R22）：六步的畫面都走得完（發起、看過程、改計畫、批准、看歷史），一個寫入請求都沒有", async () => {
    writeTeam({ departments: [] });
    const p = await open("?demo", 1280, 820), posts = [];
    p.on("request", r => r.method() === "POST" && posts.push(r.url()));
    await p.click("#meetBtn"); await p.waitForSelector("#mtg:not([hidden])");
    await p.click("#mtg [data-act=new]");
    await p.fill("#mTitle", "下週的直播"); await p.fill("#mGoal", "示範：下週的直播");
    for (const id of ["dev", "mkt"]) await p.click(`#mtg [data-act=chip][data-id="${id}"]`);
    await p.click("#mtg [data-act=send]"); await p.waitForSelector("#mtg .m-say", { state: "attached" });
    for (const [r, sel] of [["demo-live", "#mtg .m-sp"], ["demo-pending", "#mtg table.m-plan select"]]) { await p.click(`#mtg .m-mi[data-run="${r}"]`); await p.waitForSelector(sel); }
    await p.selectOption('#mtg tr[data-task="T1"] select[data-f=owner]', "admin");
    await p.click("#mtg [data-act=save]"); await p.waitForFunction(() => !document.querySelector("#mtg .m-bar .warnmsg"));
    await p.click("#mtg [data-act=approve]"); await p.click("#mtg [data-act=dlg-yes]"); await p.waitForSelector("#mtg .m-say", { state: "attached" });
    assert.match(await p.locator("#mtg .m-say").innerText(), /^開工：run demo-pending 已在辦公室批准/);
    await p.click('#mtg .m-mi[data-run="demo-end"]'); await p.waitForFunction(() => document.querySelector("#mtg .m-hd h2")?.textContent.includes("已結束"));
    assert.equal(await p.locator("#mtg [data-act=end]").count(), 0);
    await shotM2(p, "T1-5b-history-ended.png");
    await p.emulateMedia({ colorScheme: "dark" });
    await p.click('#mtg .m-mi[data-run="demo-go"]'); await p.waitForTimeout(400); await shotM2(p, "T1-5-started-dark.png");
    assert.deepEqual(posts, []);
    await p.close();
  });

  // ---------- 組織圖分頁（office-orgchart T1-rev2）：回報線的樹。人名、部門、職稱一律假的（B1 M1）；跳脫靠 textContent（B1 M3） ----------
  await ac("組織圖：team-edit 擋迴圈、自己、上司不存在；方塊圖 你→總經理→一排 C-level（下屬在下面）＋直屬網格；空部門；注入字串不建 img；375 不橫向捲動、C-level 直排；淺深色對比；鍵盤展開；讀不到顯示空狀態", async () => {
    const X = '<img src=x onerror="window.__xss=1">', LONG = "很長的名字".repeat(12);
    const org = { departments: [
      { name: "示範部", people: [person("ota", "Ota", "部長", "帶隊、排優先順序"), person("kai", "Kai", "工程師", "寫程式"), person("lin", LONG, "工程師", "測試".repeat(40))] },
      { name: "樣品部", people: [person("pax", "Pax", "分析師", "查資料")] },
      { name: "技術組", people: [person("vex", "Vex", "CQO — 品質長", "定品質標準"), person("uma", "Uma", "工程師", "修 bug"), person("yan", "Yan", "CZO — 示範長", "示範")] },   // T1-rev3：兩位 C-level
      { name: "練習部", people: [] },
      { name: X, people: [{ id: "xx", name: X, title: X, does: X }] },
    ] };
    // 回報線用真的 team-edit 寫（暫存的 OFFICE_ROOT）：成功的照寫，迴圈、自己、上司不存在都 exit 1 而且檔案沒變
    const root = path.join(tmp, "org-root"); fs.mkdirSync(root, { recursive: true }); const tf = path.join(root, "team.json");
    fs.writeFileSync(tf, JSON.stringify(org));
    const te = (...a) => { try { execFileSync(process.execPath, [path.join(HERE, "..", "scripts/team-edit.mjs"), ...a], { env: { ...process.env, OFFICE_ROOT: root }, stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
    for (const [id, boss] of [["kai", "ota"], ["lin", "ota"], ["xx", "pax"], ["uma", "vex"]]) assert.equal(te("reports-to", id, boss), 0, `${id} → ${boss}`);
    const before = fs.readFileSync(tf, "utf8");
    assert.equal(te("reports-to", "ota", "kai"), 1, "迴圈要被擋"); assert.equal(te("reports-to", "ota", "ota"), 1, "自己回報自己要被擋"); assert.equal(te("reports-to", "ota", "nobody"), 1, "上司不存在要被擋");
    assert.equal(fs.readFileSync(tf, "utf8"), before);
    writeTeam(before);
    const IDF = path.join(tmp, "IDENTITY.md"); fs.writeFileSync(IDF, "| 欄位 | 值 |\n|---|---|\n| 名字 | Zed |\n");
    // li 裡的卡片名字 → 直屬下屬的名字（T1-rev3：總經理底下有 C-level 那排 ul.org-row 和直屬網格 .org-direct ul）
    const kids = (p, name) => p.evaluate(n => { const li = [...document.querySelectorAll("#org li")].find(l => l.firstElementChild?.querySelector("b")?.textContent === n);
      return li ? [...li.querySelectorAll(":scope > ul > li, :scope > .org-direct > ul > li")].map(c => c.firstElementChild.querySelector("b").textContent) : null; }, name);
    const box = (p, name) => p.evaluate(n => { const b = [...document.querySelectorAll("#org .org-card")].find(c => c.querySelector("b")?.textContent === n).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }, name);
    try {
      for (const [w, h] of [[1280, 800], [375, 812]]) for (const scheme of ["light", "dark"]) {
        const p = await open("", w, h); await p.emulateMedia({ colorScheme: scheme });
        await p.click('.tab[data-v="org"]'); await p.waitForSelector("#org .org-card");
        assert.deepEqual(await kids(p, "你"), ["Zed"]);
        assert.deepEqual(await kids(p, "Zed"), ["Vex", "Yan", "Ota", "Pax"]);   // C-level 那排在前，直屬網格在後
        assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll("#org .org-row > li > .org-card")].map(c => c.querySelector("summary").textContent)), ["VexCQO", "YanCZO"], "C-level 卡片是名字＋職稱縮寫");
        assert.deepEqual(await kids(p, "Vex"), ["Uma"]);
        assert.match(await p.locator("#org .org-direct").innerText(), /直屬總經理（2 人）/);
        // 由上往下：你 → 總經理 → C-level → 下屬；1280 的 C-level 同一排（top 一樣、左右排開），375 直排
        const [ceo, coo, vex, yan, uma] = await Promise.all(["你", "Zed", "Vex", "Yan", "Uma"].map(n => box(p, n)));
        assert.ok(ceo[3] < coo[1] && coo[3] < vex[1] && vex[3] < uma[1], `上下順序：${JSON.stringify([ceo, coo, vex, uma])}`);
        if (w === 1280) assert.ok(vex[1] === yan[1] && vex[2] <= yan[0], `C-level 不在同一排：${vex} ${yan}`); else assert.ok(yan[1] > vex[3], `375 要直排：${vex} ${yan}`);
        assert.deepEqual(await kids(p, "Ota"), ["Kai", LONG]);
        assert.deepEqual(await kids(p, "Pax"), [X]);
        assert.match(await p.locator("#org").innerText(), /COO — 營運長/);
        assert.match(await p.locator("#org").innerText(), /目前沒有人的部門：練習部/);
        assert.equal(await p.locator("#org details", { hasText: "Kai" }).locator(".org-d").innerText(), "示範部");
        // M3：名字、職稱、does、部門都塞注入字串 → 0 個 img、__xss 沒被設、原字串看得到
        assert.equal(await p.locator("#v-org img").count(), 0);
        assert.equal(await p.locator("#org b", { hasText: X }).count(), 1);
        // 點人展開 does
        const ota = p.locator("#org details", { hasText: "Ota" }).first();
        assert.equal(await ota.locator(":scope > p").isVisible(), false);
        await ota.locator("summary").click(); assert.equal(await ota.locator(":scope > p").innerText(), "帶隊、排優先順序");
        // 鍵盤：Tab 到 C-level 的方塊、Enter 展開，看得到完整職稱和負責什麼
        const vx = p.locator("#org .org-row details", { hasText: "Vex" }).first();
        await vx.locator("summary").focus(); await p.keyboard.press("Enter");
        assert.equal(await vx.evaluate(d => d.open), true); assert.match(await vx.innerText(), /CQO — 品質長[\s\S]*定品質標準/);
        await p.locator("#org details", { hasText: "很長的名字" }).locator("summary").click();
        await p.locator("#org details", { hasText: X }).locator("summary").click();
        assert.equal(await p.evaluate(() => window.__xss), undefined);
        assert.deepEqual(await p.evaluate(() => [document.getElementById("org").scrollWidth <= document.getElementById("org").clientWidth, document.documentElement.scrollWidth <= document.documentElement.clientWidth]), [true, true], `${w} 橫向捲動`);
        assert.deepEqual(await lowContrast(p, "#v-org h2, #v-org .meta, #org b, #org span, #org p"), [], `${w} ${scheme} 對比`);
        if (SHOTS) await p.locator("#v-org").screenshot({ path: path.join(SHOTS, `orgchart-${w}-${scheme}.png`) });
        if (w === 1280 && scheme === "light") {   // S2：讀不到 /team.json → 空狀態，不留舊畫面
          await p.route("**/team.json", r => r.abort());
          await p.click('.tab[data-v="stats"]'); await p.click('.tab[data-v="org"]');
          await p.waitForSelector("#org .org-empty");
          assert.match(await p.locator("#org").innerText(), /讀不到名單/); assert.equal(await p.locator("#org .org-p").count(), 0);
          await p.unroute("**/team.json");
          await p.click('.tab[data-v="stats"]'); await p.click('.tab[data-v="org"]'); await p.waitForSelector("#org .org-p");
        }
        await p.close();
      }
    } finally { fs.rmSync(IDF, { force: true }); }
  });

  // T1-rev4：7 位 C-level（名單順序故意打亂，再加一位不在順序表上的 CZO）＋每位 3 個英文職稱的下屬；假名
  await ac("組織圖・7 位 C-level：照 CTO、CPO、CMO、CFO、CDO、CAIO、CSO 排，不在表上的排最後；下屬卡名字一行、職稱一行，英文字不從中間斷；1280／1440／375 不橫向捲動", async () => {
    const C = ["CSO", "CFO", "CZO", "CTO", "CAIO", "CMO", "CDO", "CPO"], subs = ["Quality Specialist", "Research Coordinator", "Customer Operations Supervisor"];
    writeTeam({ departments: C.map((c, i) => ({ name: `示範${i + 1}部`, people: [person(`c${i}`, `Chief${i}`, `${c} — 示範長`, "帶隊"),
      ...subs.map((t, k) => ({ ...person(`s${i}-${k}`, `Member${i}${k}`, t, "做事"), reports_to: `c${i}` }))] })) });
    for (const [w, h] of [[1280, 800], [1440, 900], [375, 812]]) for (const scheme of ["light", "dark"]) {
      const p = await open("", w, h); await p.emulateMedia({ colorScheme: scheme });
      await p.click('.tab[data-v="org"]'); await p.waitForSelector("#org .org-row");
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll("#org .org-row > li > .org-card .org-t")].map(e => e.textContent)), ["CTO", "CPO", "CMO", "CFO", "CDO", "CAIO", "CSO", "CZO"]);
      // 每個英文字只佔一個框（被斷成兩行會有兩個 client rect）；名字、職稱不在同一行
      const bad = await p.evaluate(() => { const out = [];
        for (const c of document.querySelectorAll("#org .org-tree .org-card")) {
          const b = c.querySelector("b").getBoundingClientRect(), t = c.querySelector(".org-t");
          if (t.getBoundingClientRect().top < b.bottom - 1) out.push(`${c.querySelector("b").textContent} 名字和職稱同一行`);
          const sm = c.querySelector("summary").getBoundingClientRect(); if (b.top - sm.top > 4) out.push(`${c.querySelector("b").textContent} 名字被擠到三角形下一行`);
          const node = t.firstChild, txt = node.textContent; let at = 0;
          for (const word of txt.split(" ")) { const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + word.length); at += word.length + 1;
            if ([...r.getClientRects()].filter(x => x.width > 0).length > 1) out.push(`${txt}：${word} 斷開`); }
        }
        return out; });
      assert.deepEqual(bad, [], `${w} ${scheme}`);
      assert.deepEqual(await p.evaluate(() => [document.getElementById("org").scrollWidth <= document.getElementById("org").clientWidth, document.documentElement.scrollWidth <= document.documentElement.clientWidth]), [true, true], `${w} 橫向捲動`);
      assert.deepEqual(await lowContrast(p, "#org b, #org span, #org p"), [], `${w} ${scheme} 對比`);
      if (SHOTS) await p.locator("#v-org").screenshot({ path: path.join(SHOTS, `orgchart7-${w}-${scheme}.png`) });
      await p.close();
    }
  });

  await ac("所有頁面都沒有頁面錯誤", async () => assert.deepEqual(errors, []));
} catch (e) {
  results.push(["測試中斷", "FAIL"]); console.log("FAIL 測試中斷\n", e.message);
} finally {
  await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true });
}
const bad = results.filter(r => r[1] !== "ok");
console.log(bad.length ? `office e2e FAIL：${bad.map(r => r[0]).join("、")}` : `office e2e ok（${results.length} 項）`);
process.exit(bad.length ? 1 : 0);
