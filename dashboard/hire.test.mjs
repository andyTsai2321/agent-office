// node dashboard/hire.test.mjs — 招人、換座位、離職的寫入（hire.mjs、team-store.mjs）和網頁的寫入關卡（server.mjs）。
// 每條都在暫存資料夾裡做（OFFICE_ROOT）；「什麼都沒改」用整棵資料夾樹的 hash 比對。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.dirname(HERE);
process.env.NODE_ENV = "test";
const { hire, moveSeat, removePerson, setGroup, setReportsTo, setTitle, options, storePaths, cleanText, readBackground, writeBackground, readChat, BG_NOTE } = await import("./hire.mjs");
const { safeWrite, withLock, peopleOf } = await import("./team-store.mjs");
const { setWarn, planOffice } = await import("./layout.mjs");
setWarn(() => {});

let n = 0;
const ok = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("✗ " + name); throw e; } };
const LOOK = { head: "female-c", body: "male-a", outfit: 2, skin: 1 };
const body = (o = {}) => ({ role: "researcher", id: "sage", name: "Sage", dept: "研究部", title: "研究員", does: "查資料、寫摘要", not: "不寫程式", soul: "好奇", look: LOOK, seat: "B-3", ...o });
const TEAM0 = { version: 7, departments: [{ name: "開發部", people: [{ id: "kai", name: "Kai", title: "工程師", does: "寫程式", seat: "A-1", extra: { keep: true } }] }] };

function fixture(team = TEAM0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hire-"));
  fs.mkdirSync(path.join(root, "agents"));
  fs.mkdirSync(path.join(root, "templates"));
  fs.cpSync(path.join(REPO, "agents/_template"), path.join(root, "agents/_template"), { recursive: true, verbatimSymlinks: true });
  fs.cpSync(path.join(REPO, "agents/cto"), path.join(root, "agents/cto"), { recursive: true, verbatimSymlinks: true });
  fs.copyFileSync(path.join(REPO, "templates/roles.json"), path.join(root, "templates/roles.json"));
  if (team) fs.writeFileSync(path.join(root, "team.json"), typeof team === "string" ? team : JSON.stringify(team, null, 2) + "\n");
  process.env.OFFICE_ROOT = root;
  return { root, P: storePaths(root) };
}
// 整棵樹：路徑 → 內容 hash（symlink 記目標）
function tree(root) {
  const out = {};
  const walk = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), st = fs.lstatSync(p), k = path.relative(root, p);
    if (st.isSymbolicLink()) out[k] = "→" + fs.readlinkSync(p); else if (st.isDirectory()) { out[k + "/"] = "dir"; walk(p); } else out[k] = crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex"); } };
  walk(root); return out;
}
const team = P => JSON.parse(fs.readFileSync(P.team, "utf8"));
const throws = (fn, status, re) => assert.throws(fn, e => (status == null || e.status === status) && (!re || re.test(e.message)) || assert.fail(`${e.status} ${e.message}`));
const withFail = (step, fn) => { process.env.OFFICE_HIRE_FAIL = String(step); try { return fn(); } finally { delete process.env.OFFICE_HIRE_FAIL; } };

// ---------- 成功 ----------
await ok("招聘成功：資料夾、symlink、角色檔沒有佔位字、team.json 多一筆、其他資料一個字都沒變、寫 log", () => {
  const { P } = fixture(), before = team(P);
  const r = hire(P, body(), { now: "2026-11-08T10:00:00+08:00" });
  assert.deepEqual(r, { id: "sage", say: "幫 Sage 做新人訓練" });
  const A = path.join(P.agents, "sage");
  assert.ok(fs.lstatSync(path.join(A, ".claude/skills")).isSymbolicLink());
  for (const f of ["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md", "HEARTBEAT.md", "TOOLS.md"]) assert.doesNotMatch(fs.readFileSync(path.join(A, f), "utf8"), /<填|<名字>|<部門>|<職稱>|<id>/, f);
  for (const f of ["USER.md", "MEMORY.md", "NOW.md"]) assert.ok(fs.existsSync(path.join(A, f)), f);
  assert.match(fs.readFileSync(path.join(A, "AGENTS.md"), "utf8"), /^- 查資料、寫摘要$/m);
  assert.match(fs.readFileSync(path.join(A, "IDENTITY.md"), "utf8"), /\| 名字 \| Sage \|/);
  const after = team(P), added = after.departments[1].people[0];
  assert.deepEqual(added, { id: "sage", name: "Sage", title: "研究員", does: "查資料、寫摘要", look: LOOK, seat: "B-3", office: false, hired_at: "2026-11-08T10:00:00+08:00" });
  assert.equal(after.departments[1].name, "研究部");
  after.departments.pop(); assert.deepEqual(after, before);   // 額外的頂層 key、人員欄位都還在（M2）
  assert.ok(!fs.existsSync(P.lock) && !fs.existsSync(P.tmp));
  assert.match(fs.readFileSync(P.log, "utf8"), /"action":"hire".*"id":"sage"/);
  assert.equal(fs.readdirSync(P.agents).filter(n => n.startsWith(".hire-")).length, 0);
});
await ok("同部門：加在那個部門的 people 最後", () => {
  const { P } = fixture(); hire(P, body({ dept: "開發部", seat: "A-2" }));
  assert.deepEqual(team(P).departments[0].people.map(p => p.id), ["kai", "sage"]);
});
await ok("沒有 team.json（第一次）：建一份", () => { const { P } = fixture(null); hire(P, body({ seat: "A-2" })); assert.equal(team(P).departments[0].people[0].id, "sage"); });

// ---------- 每一步失敗都回復（錯誤注入） ----------
for (const step of [4, 5, 6, 7]) await ok(`第 ${step} 步失敗：agents/ 底下沒有多出 sage 或 .hire-*，team.json 位元組不變，鎖已放掉`, () => {
  const { root, P } = fixture(), t0 = tree(root);
  withFail(step, () => throws(() => hire(P, body()), undefined, /注入/));
  assert.deepEqual(tree(root), t0);
});
await ok("第 8 步（log）失敗：照樣成功", () => { const { P } = fixture(); withFail(8, () => hire(P, body())); assert.ok(fs.existsSync(path.join(P.agents, "sage"))); assert.ok(!fs.existsSync(P.log)); });
await ok("錯誤注入只在 NODE_ENV=test 而且有 OFFICE_ROOT 時生效（m5）", () => {
  const { P } = fixture(); process.env.NODE_ENV = "production";
  try { withFail(4, () => hire(P, body())); } finally { process.env.NODE_ENV = "test"; }
  assert.ok(fs.existsSync(path.join(P.agents, "sage")));
});

// ---------- 409：不覆蓋 ----------
await ok("同一個 id 招兩次：第二次 409，第一次的資料夾和名單沒變", () => {
  const { root, P } = fixture(); hire(P, body()); const t0 = tree(root);
  throws(() => hire(P, body({ seat: "B-4" })), 409, /已經有 sage/);
  assert.deepEqual(tree(root), t0);
});
await ok("M1：_離職/data-lead-20261101 在 → 招 data-lead 409、招 data 成功", () => {
  const { P } = fixture(); fs.mkdirSync(path.join(P.gone, "data-lead-20261101"), { recursive: true });
  throws(() => hire(P, body({ id: "data-lead" })), 409);
  hire(P, body({ id: "data" }));
  assert.ok(options(P).ids.includes("data-lead"));
});
await ok("已有 agents/<id> 資料夾但不在名單上（含空資料夾）：409 說明原因，資料夾沒被取代；options 列在 orphans", () => {
  const { root, P } = fixture(); fs.mkdirSync(path.join(P.agents, "sage")); const t0 = tree(root);
  throws(() => hire(P, body()), 409, /不在名單上/);
  assert.deepEqual(tree(root), t0);
  assert.deepEqual(options(P).orphans, ["sage"]);
});
await ok("座位被搶 → 409「剛被坐走了」；畫面上沒畫的桌島（C，只用到 A）→ 400；滿 30 人 → 409", () => {
  const { P } = fixture(); throws(() => hire(P, body({ seat: "A-1" })), 409, /坐走/); throws(() => hire(P, body({ seat: "C-3" })), 400);
  const big = { departments: [{ name: "X", people: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: "p" })) }] };
  const f = fixture(big); throws(() => hire(f.P, body()), 409, /最多 30 人/);
  assert.equal(options(f.P).full, true);
});

await ok("options.depts：team.json 全部部門照順序（沒人的也列）、去重、略過壞掉的；沒有 team.json → []（T1 hire-tags）", () => {
  const { P } = fixture({ departments: [{ name: "開發部", people: [] }, null, { name: "運動部", people: [{ id: "x", name: "X" }] }, { name: "  " }, { people: [] }, { name: "行銷部" }, { name: "開發部", people: [] }] });
  assert.deepEqual(options(P).depts, ["開發部", "運動部", "行銷部"]);
  assert.deepEqual(options(fixture(null).P).depts, []);
});

await ok("B1 N1：同一個 id 招兩次 → 409 訊息寫「英文代號」（不再寫 id）", () => {
  const { P } = fixture(); hire(P, body());
  throws(() => hire(P, body({ seat: "B-4" })), 409, /已經有 sage 了，換一個英文代號$/);
});
await ok("B1 N2：team.json 的部門名前後有空白：options.depts 給 trim 過的名字；招進「運動部」加進原本那個部門，不會多一個", () => {
  const { P } = fixture({ departments: [{ name: " 運動部 ", people: [] }, { name: "開發部", people: [] }] });
  assert.deepEqual(options(P).depts, ["運動部", "開發部"]);
  hire(P, body({ dept: "運動部", seat: "A-1" }));
  const t = team(P);
  assert.deepEqual(t.departments.map(d => [d.name, d.people.map(p => p.id)]), [[" 運動部 ", ["sage"]], ["開發部", []]]);
  assert.ok(options(P).seats.islands.some(s => s.dept === "運動部"));   // B1-rev1 R1：桌島的部門名也 trim，招人卡比對得到
});

// ---------- M2：壞掉的 team.json ----------
await ok("M2：team.json 寫到一半（{\"departments\":[）→ 500，位元組不變，沒建資料夾", () => {
  const { root, P } = fixture('{"departments":['), t0 = tree(root);
  throws(() => hire(P, body()), 500); throws(() => moveSeat(P, { id: "kai", seat: "B-1" }), 500);
  assert.deepEqual(tree(root), t0);
  const g = fixture('{"departments":{}}'); throws(() => hire(g.P, body()), 500);
});

// ---------- M3：鎖 ----------
await ok("M3：別人剛建的鎖 → 409，鎖檔原封不動；60 秒前的殘留鎖 → 清掉後成功，鎖也放掉", () => {
  const { P } = fixture(); fs.writeFileSync(P.lock, '{"owner":"atlas"}');
  throws(() => hire(P, body()), 409, /正在改名單/);
  assert.equal(fs.readFileSync(P.lock, "utf8"), '{"owner":"atlas"}');
  const old = (Date.now() - 60_000) / 1000; fs.utimesSync(P.lock, old, old);
  hire(P, body());
  assert.ok(!fs.existsSync(P.lock)); assert.equal(fs.readdirSync(path.dirname(P.lock)).filter(n => n.includes(".lock")).length, 0);
});
await ok("鎖：只放掉自己的鎖（nonce 不同就不刪）", () => {
  const { P } = fixture();
  withLock(P, "t", () => { fs.writeFileSync(P.lock, '{"nonce":"someone-else"}'); });
  assert.ok(fs.existsSync(P.lock));
});
await ok("m1：拿到鎖後清掉超過 10 分鐘的 .hire-*，新的不動", () => {
  const { P } = fixture(); const a = path.join(P.agents, ".hire-old-aaaaaa"), b = path.join(P.agents, ".hire-new-bbbbbb");
  fs.mkdirSync(a); fs.mkdirSync(b); const old = (Date.now() - 11 * 60_000) / 1000; fs.utimesSync(a, old, old);
  hire(P, body());
  assert.ok(!fs.existsSync(a) && fs.existsSync(b));
});

// ---------- 驗證 ----------
await ok("id：../x、a/b、_template、.hire-x、ATLAS、atlas、owner、1abc、a → 400，什麼都沒寫", () => {
  const { root, P } = fixture(), t0 = tree(root);
  for (const id of ["../x", "a/b", "_template", ".hire-x", "ATLAS", "atlas", "owner", "1abc", "a", "x".repeat(25), 7]) throws(() => hire(P, body({ id })), 400);
  assert.deepEqual(tree(root), t0);
});
await ok("外型、座位、職缺、長度不合法 → 400", () => {
  const { P } = fixture();
  for (const o of [{ look: { ...LOOK, head: "../x" } }, { look: { ...LOOK, skin: 4 } }, { look: { ...LOOK, outfit: 8 } }, { look: null }, { seat: "E-1" }, { seat: "B-3", office: true },
    { role: "hacker" }, { role: "_defaults" }, { name: "" }, { name: "x".repeat(25) }, { does: "" }, { soul: "1\n2\n3\n4\n5\n6" }, { dept: "x".repeat(17) }]) throws(() => hire(P, body(o)), 400);
});
await ok("招人選 O-13（沒有這間）、L-2（總經理的辦公室）→ 400「沒有這個座位」，什麼都沒寫；O-3～O-6 是西翼、O-7～O-12 是東翼的辦公室，選得到（R3 A、office-capacity）", () => {
  const { root, P } = fixture(), t0 = tree(root);
  for (const seat of ["O-13", "L-2"]) throws(() => hire(P, body({ seat, office: seat[0] !== "L" })), 400, /沒有這個座位/);
  assert.deepEqual(tree(root), t0);
});
await ok("白名單：多帶的欄位不寫進檔案；O1 正規化成 O-1、office 由座位碼推出（m7）", () => {
  const { P } = fixture(); hire(P, body({ x: 1, hired_at: "fake", seat: "O1", office: true }));
  const p = team(P).departments[1].people[0];
  assert.equal(p.x, undefined); assert.notEqual(p.hired_at, "fake"); assert.equal(p.seat, "O-1"); assert.equal(p.office, true);
});
await ok("文字：控制字元去掉、換行變空白；| < > 換全形；$& 不會被展開（m3）", () => {
  const { P } = fixture(); hire(P, body({ name: "a$&b|<填：x>\u0007", does: "一\n二", soul: "好奇\n\n細心" }));
  const id = fs.readFileSync(path.join(P.agents, "sage/IDENTITY.md"), "utf8");
  assert.match(id, /\| 名字 \| a\$&b｜＜填：x＞ \|/);
  assert.match(fs.readFileSync(path.join(P.agents, "sage/AGENTS.md"), "utf8"), /^- 一 二$/m);
  assert.match(fs.readFileSync(path.join(P.agents, "sage/SOUL.md"), "utf8"), /^好奇\n細心$/m);
  assert.equal(team(P).departments[1].people[0].name, "a$&b|<填：x>");   // team.json 存原字（JSON.stringify 處理跳脫）
  assert.equal(cleanText("x\u0000y\u001bz"), "xyz");
});
await ok("自訂職缺：用 _defaults 填滿範本", () => {
  const { P } = fixture(); hire(P, body({ role: "custom", id: "zoe" }));
  assert.match(fs.readFileSync(path.join(P.agents, "zoe/IDENTITY.md"), "utf8"), /\| emoji \| 🙂 \|/);
});

// ---------- CTO（G4、m6） ----------
await ok("CTO：id 不是 cto → 400；是 cto → 只加 team.json，agents/cto 一個位元組都沒動；招過以後 options 不再列 CTO", () => {
  const { P } = fixture(), t0 = tree(path.join(P.agents, "cto"));
  assert.ok(options(P).roles.some(r => r.key === "cto"));
  throws(() => hire(P, body({ role: "cto", id: "sam" })), 400, /cto/);
  hire(P, body({ role: "cto", id: "cto", name: "Theo", dept: "技術部", title: "技術長", seat: "O-1" }));
  assert.deepEqual(tree(path.join(P.agents, "cto")), t0);
  assert.equal(team(P).departments[1].people[0].office, true);
  assert.ok(!options(P).roles.some(r => r.key === "cto"));
  throws(() => hire(P, body({ role: "cto", id: "cto", seat: "O-2" })), 409);
});

// ---------- 換座位 ----------
await ok("換座位：只有那個人的 seat、office 變了；座位被搶 → 409；第 7 步失敗 → 不變", () => {
  const { P } = fixture(); hire(P, body()); const before = team(P);
  moveSeat(P, { id: "sage", seat: "o2" });
  const after = team(P); assert.equal(after.departments[1].people[0].seat, "O-2"); assert.equal(after.departments[1].people[0].office, true);
  after.departments[1].people[0].seat = "B-3"; after.departments[1].people[0].office = false; assert.deepEqual(after, before);
  throws(() => moveSeat(P, { id: "sage", seat: "A-1" }), 409);
  assert.deepEqual(moveSeat(P, { id: "sage", seat: "O-2" }), { id: "sage", seat: "O-2" });   // 自己現在的座位：照樣寫回，不回 409（B3 G1）
  throws(() => moveSeat(P, { id: "nobody", seat: "B-1" }), 404);
  throws(() => moveSeat(P, { id: "sage", seat: "B-1", office: true }), 400);
  for (const seat of ["O-13", "L-1"]) throws(() => moveSeat(P, { id: "sage", seat }), 400, /沒有這個座位/);   // 老闆、總經理的辦公室、不存在的辦公室不能選
  assert.deepEqual(moveSeat(P, { id: "sage", seat: "o5" }), { id: "sage", seat: "O-5" });   // 西翼（R3 A）
  assert.equal(team(P).departments.flatMap(d => d.people).find(p => p.id === "sage").office, true);
  const t0 = fs.readFileSync(P.team); withFail(7, () => throws(() => moveSeat(P, { id: "sage", seat: "B-1" }))); assert.deepEqual(fs.readFileSync(P.team), t0);
});

// ---------- 離職（team-edit.mjs remove） ----------
await ok("離職：資料夾搬到 _離職/<id>-YYYYMMDD、從名單移除（部門空了也移除）；之後同 id 不能再招；第 7 步失敗 → 搬回來", () => {
  const { root, P } = fixture(); hire(P, body());
  const t0 = tree(root); withFail(7, () => throws(() => removePerson(P, "sage", { today: new Date(2026, 10, 8) }))); assert.deepEqual(tree(root), t0);
  assert.deepEqual(removePerson(P, "sage", { today: new Date(2026, 10, 8) }), { id: "sage", moved: path.join("agents", "_離職", "sage-20261108") });
  assert.ok(fs.existsSync(path.join(P.gone, "sage-20261108/AGENTS.md")) && !fs.existsSync(path.join(P.agents, "sage")));
  assert.equal(team(P).departments.length, 1);
  throws(() => hire(P, body()), 409);
});

// ---------- 只寫允許的地方 ----------
await ok("safeWrite：專案外、不在白名單的路徑、symlink 都拒絕（m4）", () => {
  const { root, P } = fixture();
  for (const p of [path.join(root, "../x"), path.join(root, "README.md"), path.join(root, "workspace/USER.md"), path.join(root, "agents/_template/AGENTS.md")]) assert.throws(() => safeWrite(P, p, "x"), /不允許/);
  fs.mkdirSync(path.join(P.agents, "sage")); fs.symlinkSync("/tmp/hire-test-target", path.join(P.agents, "sage/evil.md"));
  assert.throws(() => safeWrite(P, path.join(P.agents, "sage/evil.md"), "x"), /symlink/);
  assert.ok(!fs.existsSync("/tmp/hire-test-target"));
});
await ok("寫入的程式不呼叫外部指令（沒有 child_process）", () => {
  for (const f of ["hire.mjs", "team-store.mjs"]) assert.doesNotMatch(fs.readFileSync(path.join(HERE, f), "utf8"), /child_process/, f);
});

// ---------- scripts/team-edit.mjs（總經理用；M3） ----------
const { execFileSync } = await import("node:child_process");
const editIn = (root, input, ...a) => { try { return { rc: 0, out: execFileSync(process.execPath, [path.join(REPO, "scripts/team-edit.mjs"), ...a], { env: { ...process.env, OFFICE_ROOT: root }, input, stdio: "pipe" }).toString() }; } catch (e) { return { rc: e.status, out: String(e.stderr) }; } };
const edit = (root, ...a) => editIn(root, "", ...a);
await ok("team-edit：seats 列空位；add（look 省略＝職缺預設）、seat、remove 都走同一把鎖；失敗 exit 1 而且什麼都沒改", () => {
  const { root, P } = fixture();
  const seats = JSON.parse(edit(root, "seats").out);   // B5 n2：每座島的部門和空位
  assert.deepEqual(seats.islands[0], { id: "A", dept: "開發部", free: ["A-5", "A-2", "A-6", "A-3", "A-7", "A-4", "A-8"] });   // 照自動補位的順序（同一欄先北後南），第一個就是建議的位子
  assert.equal(seats.islands[1].dept, "空桌島"); assert.deepEqual(seats.offices, Array.from({ length: 12 }, (_, i) => `O-${i + 1}`));   // 北牆 2 間＋西翼 4 間＋東翼 6 間；老闆、總經理（L-1、L-2）不列出來
  const a = edit(root, "add", JSON.stringify({ ...body(), look: undefined, id: "eve", seat: "A-2" }));
  assert.equal(a.rc, 0, a.out); assert.deepEqual(team(P).departments[1].people[0].look, { head: "female-c", body: "female-c", outfit: 2, skin: 2 });
  assert.equal(edit(root, "seat", "eve", "B-5").rc, 0); assert.equal(team(P).departments[1].people[0].seat, "B-5");
  fs.writeFileSync(P.lock, "{}"); const t0 = tree(root);
  const busy = edit(root, "seat", "eve", "B-6"); assert.equal(busy.rc, 1); assert.match(busy.out, /正在改名單/); assert.deepEqual(tree(root), t0);
  fs.unlinkSync(P.lock);
  assert.equal(edit(root, "remove", "eve").rc, 0); assert.ok(!team(P).departments.some(d => d.people.some(p => p.id === "eve")));
  assert.equal(edit(root, "bogus").rc, 1);
  const noSeat = edit(root, "add", JSON.stringify({ ...body(), id: "x2", seat: undefined })); assert.equal(noSeat.rc, 1); assert.match(noSeat.out, /要寫 seat/);
});
// R3 A：O-3／O-4 不再是「舊版老闆、總經理的房間」，寫 O-3／O-4 的人直接坐進西翼那一間，沒有警告；換座位照常
const LEGACY = { departments: [{ name: "技術長室", people: [{ id: "cto", name: "Theo", title: "CTO", does: "架構", seat: "O-3", office: true }] }, { name: "開發部", people: [{ id: "kai", name: "Kai", title: "工程師", does: "寫程式", seat: "O-4", office: true }] }] };
const legacyWarns = P => { const w = []; setWarn(m => w.push(m)); try { planOffice(team(P).departments); } finally { setWarn(() => {}); } return w; };
await ok("R3 A API：寫 O-3、O-4 的人坐西翼那一間、沒有警告；moveSeat 到 O-6 成功，別人的位子照樣 409", () => {
  const { P } = fixture(LEGACY);
  assert.deepEqual(Object.fromEntries(Object.entries(planOffice(team(P).departments).people).map(([id, p]) => [id, p.seat])), { cto: "O-3", kai: "O-4" });
  assert.deepEqual(legacyWarns(P), []);
  throws(() => moveSeat(P, { id: "cto", seat: "O-4" }), 409);   // kai 的位子
  assert.deepEqual(moveSeat(P, { id: "cto", seat: "O-6" }), { id: "cto", seat: "O-6" });
  assert.equal(team(P).departments[0].people[0].seat, "O-6"); assert.equal(team(P).departments[0].people[0].office, true);
});
await ok("R3 A CLI：team-edit.mjs seat <id> O-5 → exit 0，seats 列出的辦公室少了那一間", () => {
  const { root, P } = fixture(LEGACY);
  const r = edit(root, "seat", "kai", "O-5"); assert.equal(r.rc, 0, r.out);
  assert.equal(team(P).departments[1].people[0].seat, "O-5");
  assert.deepEqual(JSON.parse(edit(root, "seats").out).offices, ["O-1", "O-2", "O-4", "O-6", "O-7", "O-8", "O-9", "O-10", "O-11", "O-12"]);
});
await ok("B5 n1：add - 從 stdin 讀 JSON，名字和說明裡有 ' 照樣正確", () => {
  const { root, P } = fixture();
  const r = editIn(root, JSON.stringify({ ...body(), id: "obrien", name: "O'Brien", does: "doesn't guess", seat: "A-3" }), "add", "-");
  assert.equal(r.rc, 0, r.out);
  const p = team(P).departments[1].people[0]; assert.equal(p.name, "O'Brien"); assert.equal(p.does, "doesn't guess");
  assert.match(fs.readFileSync(path.join(P.agents, "obrien/IDENTITY.md"), "utf8"), /\| 名字 \| O'Brien \|/);
});
await ok("背景（選填）：寫進 IDENTITY.md「## 背景」每行一條，換全形、去控制字元；不進 team.json；沒填寫「（未填）」不留佔位；>300 字或 >6 行 → 400（hire-background T1）", () => {
  const { P } = fixture();
  hire(P, body({ background: "哈佛財經畢業\n\n10 年投資研究經驗 <PE|VC>\u0007" }));
  const idt = fs.readFileSync(path.join(P.agents, "sage/IDENTITY.md"), "utf8");
  assert.match(idt, /## 背景（選填）\n\n- 哈佛財經畢業\n- 10 年投資研究經驗 ＜PE｜VC＞\n\n- 這是人設設定。.*不能拿來替建議背書/);
  assert.doesNotMatch(idt, /<填/);
  assert.ok(!("background" in team(P).departments[1].people[0]));
  hire(P, body({ id: "wade", name: "Wade", seat: "B-4" }));
  const empty = fs.readFileSync(path.join(P.agents, "wade/IDENTITY.md"), "utf8");
  assert.match(empty, /## 背景（選填）\n\n- （未填）\n/); assert.doesNotMatch(empty, /<填/);
  const { P: Q, root } = fixture(), t0 = tree(root);
  for (const background of ["字".repeat(301), "1\n2\n3\n4\n5\n6\n7"]) throws(() => hire(Q, body({ background })), 400, /background|背景最多 6 行/);
  assert.deepEqual(tree(root), t0);   // 擋下來時什麼都沒寫
  hire(Q, body({ background: ["1", "2", "3", "4", "5", "6"].join("\n") + "\n\n\n", id: "ok6", seat: "B-5" }));   // 空行不算行數
  assert.match(fs.readFileSync(path.join(Q.agents, "ok6/IDENTITY.md"), "utf8"), /- 1\n- 2\n- 3\n- 4\n- 5\n- 6\n\n- 這是人設設定/);
});
await ok("背景：CTO 不建資料夾，帶背景 → 400 什麼都沒寫；不帶照常（hire-background T1）", () => {
  const { root, P } = fixture(), t0 = tree(root);
  throws(() => hire(P, body({ role: "cto", id: "cto", background: "MIT" })), 400, /agents\/cto\/IDENTITY\.md/);
  assert.deepEqual(tree(root), t0);
});
await ok("team-edit add：帶 background 寫進 IDENTITY.md；不帶也成功、寫「（未填）」（hire-background T1）", () => {
  const { root, P } = fixture();
  const a = editIn(root, JSON.stringify({ ...body(), id: "fin", name: "Fin", seat: "A-3", background: "哈佛財經畢業\n專精各項投資" }), "add", "-");
  assert.equal(a.rc, 0, a.out);
  assert.match(fs.readFileSync(path.join(P.agents, "fin/IDENTITY.md"), "utf8"), /- 哈佛財經畢業\n- 專精各項投資\n/);
  const b = edit(root, "add", JSON.stringify({ ...body(), id: "nob", name: "Nob", seat: "A-4" }));
  assert.equal(b.rc, 0, b.out);
  assert.match(fs.readFileSync(path.join(P.agents, "nob/IDENTITY.md"), "utf8"), /- （未填）/);
  for (const p of team(P).departments.flatMap(d => d.people)) assert.ok(!("background" in p), p.id);
});
await ok("B5 n3：離職資料夾用本地日期（凌晨 1 點也算當天）", () => {
  const { P } = fixture(); hire(P, body());
  assert.equal(removePerson(P, "sage", { today: new Date(2026, 10, 8, 1, 0) }).moved, path.join("agents", "_離職", "sage-20261108"));
});

// ---------- 網頁的寫入關卡（server.mjs，§8） ----------
async function startServer(root, env = {}) {
  const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, NODE_ENV: "test", OFFICE_ROOT: root, OFFICE_PORT: "0", OFFICE_SESSION_FILE: path.join(root, "none.jsonl"), HOME: root, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let err = ""; child.stderr.on("data", d => { err += d; });
  const port = await new Promise((res, rej) => { child.stdout.on("data", d => { const m = /辦公室畫面：http:\/\/127\.0\.0\.1:(\d+)/.exec(String(d)); if (m) res(Number(m[1])); }); child.on("exit", c => rej(new Error("server 結束 " + c + "\n" + err))); setTimeout(() => rej(new Error("server 沒起來")), 8000); });
  const base = `http://127.0.0.1:${port}`, r = await fetch(base + "/"), html = await r.text(), setCookie = r.headers.get("set-cookie") || "";
  return { child, port, base, html, setCookie, token: new RegExp(`^office_${port}=([0-9a-f]{64});`).exec(setCookie)?.[1] || "" };   // A1：token 在 HttpOnly cookie
}
const post = (S, url, data, h = {}) => fetch(S.base + url, { method: "POST", headers: { origin: S.base, "content-type": "application/json", cookie: `office_${S.port}=${S.token}`, ...h }, body: typeof data === "string" ? data : JSON.stringify(data) });
{
  const { root } = fixture(), S = await startServer(root);
  try {
    await ok("/ 用 HttpOnly＋SameSite=Strict 的 cookie 給 64 字的 token，HTML 裡沒有 token（A1），Cache-Control: no-store", async () => {
      assert.equal(S.token.length, 64);
      assert.match(S.setCookie, /; HttpOnly; SameSite=Strict; Path=\/$/);
      assert.ok(!S.html.includes(S.token)); assert.match(S.html, /<meta name="office-writable" content="1">/);
      assert.equal((await fetch(S.base + "/")).headers.get("cache-control"), "no-store");
    });
    await ok("關卡：每一種都被拒絕，而且什麼都沒寫", async () => {
      const t0 = tree(root), b = body();
      const cases = [
        [{ origin: "http://evil.example" }, 403], [{ origin: "" }, 403], [{ origin: `http://127.0.0.1:${S.port + 1}` }, 403],
        [{ cookie: "" }, 403], [{ cookie: `office_${S.port}=${"f".repeat(64)}` }, 403], [{ cookie: `office_${S.port}=abc` }, 403],
        [{ cookie: `office_${S.port + 1}=${S.token}` }, 403], [{ cookie: "", "x-office-token": S.token }, 403],   // A1：別的 port 的 cookie、舊的 header 都不算
        [{ "content-type": "text/plain" }, 415], [{ "content-type": "application/x-www-form-urlencoded" }, 415],
      ];
      for (const [h, code] of cases) assert.equal((await post(S, "/api/hire", b, h)).status, code, JSON.stringify(h));
      assert.equal((await post(S, "/api/hire", "{")).status, 400);
      assert.equal((await post(S, "/api/hire", "[]")).status, 400);
      assert.equal((await post(S, "/api/hire", "null")).status, 400);
      assert.equal((await post(S, "/api/hire", { ...b, pad: "x".repeat(17 * 1024) })).status, 413);
      assert.equal((await post(S, "/api/hire", body({ id: "../x" }))).status, 400);
      assert.equal((await fetch(S.base + "/api/hire")).status, 405);
      const pre = await fetch(S.base + "/api/hire", { method: "OPTIONS", headers: { origin: "http://evil.example", "access-control-request-method": "POST" } });
      assert.equal(pre.status, 405); assert.equal(pre.headers.get("access-control-allow-origin"), null);
      const host = await new Promise(res => { import("node:http").then(({ request }) => { const r = request({ host: "127.0.0.1", port: S.port, path: "/api/hire", method: "POST", headers: { host: "attacker.com", origin: S.base, "content-type": "application/json", cookie: `office_${S.port}=${S.token}` } }, x => res(x.statusCode)); r.end(JSON.stringify(b)); }); });
      assert.equal(host, 403);
      assert.deepEqual(tree(root), t0);
    });
    await ok("合法的 POST → 201；兩個分頁同時搶同一個座位 → 一個 201、一個 409「剛被坐走了」", async () => {
      const [a, b] = await Promise.all([post(S, "/api/hire", body({ id: "ann", seat: "B-1" })), post(S, "/api/hire", body({ id: "bob", seat: "B-1" }))]);
      const codes = [a.status, b.status].sort(); assert.deepEqual(codes, [201, 409]);
      const loser = a.status === 409 ? a : b; assert.match((await loser.json()).error, /坐走/);
      const opt = await (await fetch(S.base + "/api/hire/options")).json();
      assert.equal(opt.seats.taken["B-1"] === "ann" || opt.seats.taken["B-1"] === "bob", true); assert.equal(opt.readonly, false);
      assert.equal((await post(S, "/api/seat", { id: "kai", seat: "B-8" })).status, 201);
    });
    await ok("上班：agents/<id> 的 session 紀錄一出現，/events 在 5 秒內推 {kind:session}，/api/office 的 session 變 true", async () => {
      const off = async () => (await (await fetch(S.base + "/api/office")).json()).people?.kai?.session;
      assert.equal(await off(), false);
      const ctl = new AbortController(), res = await fetch(S.base + "/events", { signal: ctl.signal }), rd = res.body.getReader();
      await rd.read();   // replay
      const dir = path.join(root, ".claude/projects", path.join(root, "agents", "kai").replace(/[^A-Za-z0-9]/g, "-"));
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "s1.jsonl"), JSON.stringify({ type: "user", message: { content: "hi" }, timestamp: new Date().toISOString() }) + "\n");
      const t0 = Date.now(); let got = false, buf = "";
      while (!got && Date.now() - t0 < 5000) {
        const r = await Promise.race([rd.read(), new Promise(ok => setTimeout(() => ok({}), 5000 - (Date.now() - t0)))]);
        if (r.value) buf += Buffer.from(r.value).toString(); got = /"kind":"session","agent":"kai"/.test(buf);
      }
      ctl.abort();
      assert.ok(got, buf.slice(0, 300)); assert.equal(await off(), true);
    });
    await ok("重開 server 後，舊 token → 403", async () => {
      const S2 = await startServer(root);
      try { assert.equal((await post({ ...S2, token: S.token }, "/api/seat", { id: "kai", seat: "B-7" })).status, 403); } finally { S2.child.kill(); }
    });
  } finally { S.child.kill(); }
}
{
  const { root } = fixture(), S = await startServer(root, { OFFICE_READONLY: "1" });
  try {
    await ok("OFFICE_READONLY=1：沒有 token、POST 403、options 標 readonly", async () => {
      const t0 = tree(root);
      assert.equal(S.token, ""); assert.equal(S.setCookie, ""); assert.match(S.html, /<meta name="office-writable" content="">/);
      assert.equal((await post(S, "/api/hire", body())).status, 403);
      assert.equal((await post(S, "/api/seat", { id: "kai", seat: "B-1" })).status, 403);
      assert.equal((await (await fetch(S.base + "/api/hire/options")).json()).readonly, true);
      assert.deepEqual(tree(root), t0);
    });
  } finally { S.child.kill(); }
}
// ---------- 背景編輯、閒聊台詞（hire-background T1 #6 #7） ----------
await ok("背景編輯：只換「## 背景」那一節，其他每個位元組都不變；換兩次結果一樣；清空寫「（未填）」；讀回來不含說明行", () => {
  const { P } = fixture(); hire(P, body({ background: "舊背景" }));
  const f = path.join(P.agents, "sage/IDENTITY.md"), t0 = fs.readFileSync(f, "utf8");
  assert.deepEqual(readBackground(P, "sage"), { id: "sage", background: "舊背景", file: "agents/sage/IDENTITY.md" });
  const r = writeBackground(P, { id: "sage", background: "哈佛財經畢業\n\n10 年投資 <PE>\u0007" });
  assert.equal(r.background, "哈佛財經畢業\n10 年投資 ＜PE＞");
  const t1 = fs.readFileSync(f, "utf8"), cut = t => t.replace(/## 背景（選填）[\s\S]*?(?=\n## )/, "§");
  assert.equal(cut(t1), cut(t0));   // 這節以外完全一樣
  assert.match(t1, /## 背景（選填）\n\n- 哈佛財經畢業\n- 10 年投資 ＜PE＞\n\n- 這是人設設定。[^\n]*\n\n## 生活面/);
  writeBackground(P, { id: "sage", background: "哈佛財經畢業\n10 年投資 <PE>" }); assert.equal(fs.readFileSync(f, "utf8"), t1);
  writeBackground(P, { id: "sage", background: "" });
  assert.match(fs.readFileSync(f, "utf8"), /## 背景（選填）\n\n- （未填）\n\n- 這是人設設定/); assert.equal(readBackground(P, "sage").background, "");
  assert.equal(fs.readFileSync(f, "utf8").split(BG_NOTE).length, 2);   // 說明行只有一行
});
await ok("背景編輯：舊版說明行（寫的是老闆的名字）一樣當成說明：讀的時候不算背景，寫的時候換成新版、只留一行", () => {
  const { P } = fixture(); hire(P, body());
  const f = path.join(P.agents, "sage/IDENTITY.md"), legacy = BG_NOTE.replace("對老闆說話時", "對 Kai 說話時");
  fs.writeFileSync(f, "# 身分\n\n## 背景（選填）\n\n- 前記者\n\n" + legacy + "\n");
  assert.equal(readBackground(P, "sage").background, "前記者");
  writeBackground(P, { id: "sage", background: "前記者\n愛跑步" });
  const t = fs.readFileSync(f, "utf8");
  assert.ok(!t.includes(legacy) && t.split(BG_NOTE).length === 2, t);
});
await ok("背景編輯：舊員工沒有這一節 → 加在最後，原本的內容一字不改；檔案最後是背景節", () => {
  const { P } = fixture(); hire(P, body());
  const f = path.join(P.agents, "sage/IDENTITY.md"), old = "# 身分\n\n| 名字 | Sage |\n\n## 生活面（選填）\n\n- 愛喝茶\n";
  fs.writeFileSync(f, old);
  writeBackground(P, { id: "sage", background: "前記者" });
  assert.equal(fs.readFileSync(f, "utf8"), old + "\n## 背景（選填）\n\n- 前記者\n\n" + BG_NOTE + "\n");
});
await ok("背景編輯：CTO 寫到 agents/cto/IDENTITY.local.md（不進 git），agents/cto 其他檔一個位元組都沒動；CLAUDE.md 有 @IDENTITY.local.md、.gitignore 有它", () => {
  const { root, P } = fixture();
  hire(P, body({ role: "cto", id: "cto", name: "Theo", dept: "技術長室", title: "CTO", seat: "O-1" }));
  const before = tree(path.join(root, "agents/cto"));
  const r = writeBackground(P, { id: "cto", background: "前大廠架構師" });
  assert.equal(r.file, "agents/cto/IDENTITY.local.md");
  const after = tree(path.join(root, "agents/cto")); delete after["IDENTITY.local.md"]; assert.deepEqual(after, before);
  assert.match(fs.readFileSync(path.join(P.agents, "cto/IDENTITY.local.md"), "utf8"), /^## 背景（選填）\n\n- 前大廠架構師\n/);
  assert.match(fs.readFileSync(path.join(REPO, "agents/cto/CLAUDE.md"), "utf8"), /^@IDENTITY\.md\n@IDENTITY\.local\.md$/m);
  assert.match(fs.readFileSync(path.join(REPO, ".gitignore"), "utf8"), /^\*\*\/IDENTITY\.local\.md$/m);
});
await ok("@ 匯入（審查 B1 資安提醒）：招人卡每個欄位和背景裡的 @ 都寫成全形 ＠；角色檔裡的半形 @ 只剩範本原本就有的（例如 CLAUDE.md 的 @SOUL.md）", () => {
  const { P } = fixture(), at = "@../../line-daily/env";
  hire(P, body({ role: "custom", name: `N${at}`.slice(0, 24), dept: "研究部", title: `t ${at}`, does: `d ${at}`, not: `n ${at}`, soul: `s ${at}`, background: `b ${at}\n@CLAUDE.md` }));
  const A = path.join(P.agents, "sage"), count = (t, c) => t.split(c).length - 1;
  for (const f of fs.readdirSync(A).filter(n => n.endsWith(".md"))) {
    const tpl = path.join(P.template, f.endsWith(".md") && !fs.existsSync(path.join(P.template, f)) ? f.replace(".md", ".example.md") : f);
    assert.equal(count(fs.readFileSync(path.join(A, f), "utf8"), "@"), count(fs.readFileSync(tpl, "utf8"), "@"), f);
  }
  assert.match(fs.readFileSync(path.join(A, "AGENTS.md"), "utf8"), /^- d ＠\.\.\/\.\.\/line-daily\/env$/m);
  assert.match(fs.readFileSync(path.join(A, "IDENTITY.md"), "utf8"), /^- b ＠\.\.\/\.\.\/line-daily\/env\n- ＠CLAUDE\.md$/m);
  writeBackground(P, { id: "sage", background: "@x" });
  assert.match(fs.readFileSync(path.join(A, "IDENTITY.md"), "utf8"), /^- ＠x$/m);
});
await ok("審查 B1 N2／N3：「## 背景故事」是別的節，原樣保留、背景另外加在最後；寫完沒有留下 .tmp 檔", () => {
  const { P } = fixture(); hire(P, body());
  const f = path.join(P.agents, "sage/IDENTITY.md"), old = "# 身分\n\n## 背景故事\n\n小時候住在海邊\n\n## 生活面（選填）\n\n- 愛喝茶\n";
  fs.writeFileSync(f, old);
  writeBackground(P, { id: "sage", background: "前記者" });
  const t = fs.readFileSync(f, "utf8");
  assert.ok(t.startsWith(old), t); assert.match(t, /## 背景（選填）\n\n- 前記者\n/);
  assert.deepEqual(fs.readdirSync(path.join(P.agents, "sage")).filter(n => n.includes(".tmp")), []);
});
await ok("審查 B1 M1：.gitignore 忽略每個部門（含 _template、cto）的 CHAT.md，但 CHAT.example.md 照樣進 git", () => {
  const ign = p => spawnSync("git", ["check-ignore", "-q", p], { cwd: REPO }).status === 0;
  for (const p of ["agents/_template/CHAT.md", "agents/cto/CHAT.md", "agents/sage/CHAT.md"]) assert.ok(ign(p), p);
  assert.ok(!ign("agents/_template/CHAT.example.md"));
});
await ok("背景編輯擋下（什麼都沒寫）：id 不合法、../、不在名單、資料夾是 symlink、>300 字、>6 行、不是字串、鎖被占用 → 400／404／409", () => {
  const { root, P } = fixture(); hire(P, body());
  fs.symlinkSync(path.join(P.agents, "sage"), path.join(P.agents, "kai"));   // kai 在名單上，但 agents/kai 是 symlink
  const t0 = tree(root);
  for (const [b, code] of [[{ id: "../sage", background: "x" }, 400], [{ id: "Sage", background: "x" }, 400], [{ id: "nobody", background: "x" }, 404], [{ id: "kai", background: "x" }, 404],
    [{ id: "sage", background: "字".repeat(301) }, 400], [{ id: "sage", background: "1\n2\n3\n4\n5\n6\n7" }, 400], [{ id: "sage", background: 3 }, 400], [null, 400]]) throws(() => writeBackground(P, b), code);
  fs.writeFileSync(P.lock, "{}"); throws(() => writeBackground(P, { id: "sage", background: "x" }), 409); fs.unlinkSync(P.lock);
  assert.deepEqual(tree(root), t0);
  throws(() => readBackground(P, "../x"), 400); throws(() => readBackground(P, "nobody"), 404);
});
await ok("閒聊台詞：CHAT.md 每行一句，略過空行、# 標題、> 說明、<!-- -->；去掉開頭的 -；超過 60 字截斷、最多 40 句；範本的說明檔＝沒有台詞；沒有檔、不在名單 → []", () => {
  const { P } = fixture(); hire(P, body());
  assert.ok(fs.existsSync(path.join(P.agents, "sage/CHAT.md"))); assert.deepEqual(readChat(P, "sage"), { id: "sage", lines: [] });   // 從 CHAT.example.md 複製來的只有說明
  fs.writeFileSync(path.join(P.agents, "sage/CHAT.md"), ["# 台詞", "> 說明", "<!-- 註解 -->", "", "- 我以前在華爾街", "  最近在讀巴菲特的信  ", "<b>粗體</b>", "長".repeat(80), ...Array.from({ length: 50 }, (_, i) => `第 ${i} 句`)].join("\n"));
  const { lines } = readChat(P, "sage");
  assert.deepEqual(lines.slice(0, 3), ["我以前在華爾街", "最近在讀巴菲特的信", "<b>粗體</b>"]);   // 原樣回給頁面，頁面用 textContent 顯示
  assert.equal([...lines[3]].length, 60); assert.ok(lines[3].endsWith("…")); assert.equal(lines.length, 40);
  assert.deepEqual(readChat(P, "kai").lines, []); assert.deepEqual(readChat(P, "nobody").lines, []); throws(() => readChat(P, "../x"), 400);
  // 審查 B1 N4：只讀前 64 KB（20 MB 的檔也很快；64 KB 之後的句子不會出現）
  fs.writeFileSync(path.join(P.agents, "sage/CHAT.md"), "開頭\n" + "x".repeat(20 * 1024 * 1024) + "\n結尾\n");
  const t0 = Date.now(), big = readChat(P, "sage").lines;
  assert.ok(Date.now() - t0 < 300, `${Date.now() - t0} ms`); assert.equal(big[0], "開頭"); assert.ok(!big.includes("結尾"));
});
{
  const { root } = fixture(), S = await startServer(root);
  try {
    await ok("server：GET /api/background、/api/chat 唯讀；POST /api/background 要同源＋cookie，合法 → 201 寫進 IDENTITY.md", async () => {
      const P = storePaths(root); hire(P, body());
      assert.equal((await fetch(S.base + "/api/background?id=sage")).status, 200);
      assert.equal((await fetch(S.base + "/api/background?id=../x")).status, 400);
      assert.equal((await fetch(S.base + "/api/background?id=nobody")).status, 404);
      assert.deepEqual(await (await fetch(S.base + "/api/chat?id=sage")).json(), { id: "sage", lines: [] });
      assert.equal((await fetch(S.base + "/api/chat?id=sage", { method: "POST" })).status, 405);
      const t0 = tree(root);
      for (const h of [{ origin: "http://evil.example" }, { cookie: "" }]) assert.equal((await post(S, "/api/background", { id: "sage", background: "x" }, h)).status, 403);
      assert.deepEqual(tree(root), t0);
      const r = await post(S, "/api/background", { id: "sage", background: "前記者" });
      assert.equal(r.status, 201); assert.equal((await r.json()).background, "前記者");
      assert.match(fs.readFileSync(path.join(root, "agents/sage/IDENTITY.md"), "utf8"), /- 前記者\n/);
    });
  } finally { S.child.kill(); }
}
// ---------- 組織圖分群（team-edit.mjs group；office-orgchart B1 M2）：假部門名，不用真的部門 ----------
const GT = { version: 7, departments: [{ name: "示範部", people: [{ id: "kai", name: "Kai", title: "工程師", does: "寫程式", seat: "A-1" }], note: "keep" }, { name: " 樣品部 ", people: [] }, { name: "重複部", people: [] }, { name: "重複部", people: [] }] };
await ok("setGroup：寫入、改、- 拿掉欄位；其他欄位原樣；寫 log", () => {
  const { P } = fixture(GT);
  assert.deepEqual(setGroup(P, "示範部", "  A 群 "), { dept: "示範部", group: "A 群" });
  assert.deepEqual(team(P).departments[0], { ...GT.departments[0], group: "A 群" });
  assert.deepEqual(setGroup(P, "樣品部", "B 群"), { dept: "樣品部", group: "B 群" });   // 部門名前後空白照 trim 後比對
  assert.equal(team(P).departments[1].name, " 樣品部 ");
  assert.deepEqual(setGroup(P, "示範部", "-"), { dept: "示範部", group: null });
  assert.ok(!("group" in team(P).departments[0]));
  assert.equal(team(P).version, 7);
  const logs = fs.readFileSync(P.log, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.action === "group");
  assert.deepEqual(logs.map(r => [r.dept, r.group, r.by]), [["示範部", "A 群", "atlas"], ["樣品部", "B 群", "atlas"], ["示範部", null, "atlas"]]);
});
await ok("setGroup：太長、空白、控制字元、換行、找不到部門、部門重名、沒寫部門 → 失敗而且整棵樹沒變", () => {
  const { root, P } = fixture(GT); const t0 = tree(root);
  throws(() => setGroup(P, "示範部", "一二三四五六七八九十一二三"), 400, /最多 12/);
  throws(() => setGroup(P, "示範部", "   "), 400, /不能是空的/);
  throws(() => setGroup(P, "示範部", ""), 400, /不能是空的/);
  throws(() => setGroup(P, "示範部", "A\u0007群"), 400, /控制字元/);
  throws(() => setGroup(P, "示範部", "A\n群"), 400, /控制字元/);
  throws(() => setGroup(P, "沒這部", "A 群"), 404, /沒有部門/);
  throws(() => setGroup(P, "重複部", "A 群"), 409, /分不出/);
  throws(() => setGroup(P, " ", "A 群"), 400, /部門名/);
  assert.deepEqual(tree(root), t0);
  assert.ok(setGroup(P, "示範部", "一二三四五六七八九十一二"));   // 剛好 12 字可以
});
await ok("team-edit group：成功 exit 0；失敗 exit 1 什麼都沒改；說明印得到 group 那一行（B1 M2 slice）", () => {
  const { root, P } = fixture(GT);
  const r = edit(root, "group", "示範部", "A 群"); assert.equal(r.rc, 0, r.out); assert.deepEqual(JSON.parse(r.out), { dept: "示範部", group: "A 群" });
  const t0 = tree(root);
  const bad = edit(root, "group", "沒這部", "A 群"); assert.equal(bad.rc, 1); assert.match(bad.out, /沒有改任何東西：沒有部門/);
  assert.equal(edit(root, "group", "示範部").rc, 1);
  assert.deepEqual(tree(root), t0);
  const help = edit(root, "bogus"); assert.match(help.out, /team-edit\.mjs group <部門名>/); assert.match(help.out, /成功印 JSON/); assert.doesNotMatch(help.out, /^import/m);
});
// ---------- 回報線、職稱（team-edit.mjs reports-to／title；office-orgchart T1-rev2）：假人名、假部門 ----------
const RT = { departments: [{ name: "示範部", people: [{ id: "kai", name: "Kai", title: "工程師", does: "寫程式", seat: "A-1" }, { id: "lin", name: "Lin", title: "工程師", does: "測試" }] },
  { name: "樣品部", people: [{ id: "ota", name: "Ota", title: "主管", does: "帶隊" }, { id: "pax", name: "Pax", title: "分析師", does: "查資料", note: "keep" }] }] };
const who = (P, id) => team(P).departments.flatMap(d => d.people).find(p => p.id === id);
await ok("setReportsTo：設上司、- 拿掉；其他欄位原樣；寫 log", () => {
  const { P } = fixture(RT);
  assert.deepEqual(setReportsTo(P, "kai", "ota"), { id: "kai", reports_to: "ota" });
  assert.deepEqual(setReportsTo(P, "ota", "pax"), { id: "ota", reports_to: "pax" });   // 三層：kai → ota → pax
  assert.deepEqual(who(P, "kai"), { ...RT.departments[0].people[0], reports_to: "ota" });
  assert.deepEqual(setReportsTo(P, "kai", "-"), { id: "kai", reports_to: null }); assert.ok(!("reports_to" in who(P, "kai")));
  assert.equal(who(P, "pax").note, "keep");
  const logs = fs.readFileSync(P.log, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.action === "reports_to");
  assert.deepEqual(logs.map(r => [r.id, r.reports_to]), [["kai", "ota"], ["ota", "pax"], ["kai", null]]);
});
await ok("setReportsTo：自己、上司不存在、人不存在、迴圈（直接、隔層）、壞 id → 失敗而且整棵樹沒變；名單本來就有迴圈也不會卡住", () => {
  const { root, P } = fixture(RT);
  setReportsTo(P, "kai", "ota"); setReportsTo(P, "ota", "pax");
  const t0 = tree(root);
  throws(() => setReportsTo(P, "kai", "kai"), 400, /自己/);
  throws(() => setReportsTo(P, "kai", "nobody"), 404, /沒有上司/);
  throws(() => setReportsTo(P, "nobody", "kai"), 404, /名單上沒有 nobody/);
  throws(() => setReportsTo(P, "ota", "kai"), 409, /迴圈/);   // kai 在 ota 底下
  throws(() => setReportsTo(P, "pax", "kai"), 409, /迴圈/);   // 隔一層
  for (const bad of ["", "../x", "A", "kai\n"]) throws(() => setReportsTo(P, "lin", bad), 400);
  throws(() => setReportsTo(P, "../x", "kai"), 400);
  assert.deepEqual(tree(root), t0);
  const loop = { departments: [{ name: "示範部", people: [{ id: "kai", name: "Kai", reports_to: "lin" }, { id: "lin", name: "Lin", reports_to: "kai" }, { id: "ota", name: "Ota" }] }] };
  const f2 = fixture(loop); assert.deepEqual(setReportsTo(f2.P, "ota", "kai"), { id: "ota", reports_to: "kai" });
});
await ok("setTitle：改職稱、cleanText；太長、空白、控制字元、人不存在 → 失敗而且整棵樹沒變；寫 log", () => {
  const { root, P } = fixture(RT);
  assert.deepEqual(setTitle(P, "kai", "  主任工程師 "), { id: "kai", title: "主任工程師" }); assert.equal(who(P, "kai").title, "主任工程師");
  assert.ok(setTitle(P, "kai", "x".repeat(32)));
  const t0 = tree(root);
  throws(() => setTitle(P, "kai", "x".repeat(33)), 400, /1–32/);
  throws(() => setTitle(P, "kai", "  "), 400, /1–32/);
  throws(() => setTitle(P, "kai", "A\u0007B"), 400, /控制字元/);
  throws(() => setTitle(P, "kai", "A\nB"), 400, /控制字元/);
  throws(() => setTitle(P, "nobody", "主管"), 404);
  assert.deepEqual(tree(root), t0);
  assert.ok(fs.readFileSync(P.log, "utf8").includes('"action":"title"'));
});
await ok("team-edit reports-to／title：成功 exit 0；自己、上司不存在、迴圈 exit 1 什麼都沒改；說明列得到兩個新指令", () => {
  const { root, P } = fixture(RT);
  const r = edit(root, "reports-to", "kai", "ota"); assert.equal(r.rc, 0, r.out); assert.deepEqual(JSON.parse(r.out), { id: "kai", reports_to: "ota" });
  assert.equal(edit(root, "title", "ota", "部長").rc, 0); assert.equal(who(P, "ota").title, "部長");
  const t0 = tree(root);
  for (const [a, re] of [[["reports-to", "kai", "kai"], /自己/], [["reports-to", "kai", "nobody"], /沒有上司/], [["reports-to", "ota", "kai"], /迴圈/], [["title", "kai", "x".repeat(33)], /1–32/], [["reports-to", "kai"], /group/]]) {
    const x = edit(root, ...a); assert.equal(x.rc, 1, a.join(" ")); assert.match(x.out, re);
  }
  assert.deepEqual(tree(root), t0);
  const help = edit(root, "bogus").out; assert.match(help, /reports-to <id> <上司 id\|->/); assert.match(help, /title <id> <職稱>/);
});
// ---------- 辦公室擴編（office-capacity T1）：上限 30、員工辦公室 O-1～O-12；假名 ----------
const freeSeat = (P, office) => { const o = options(P), taken = c => o.seats.taken[c]; return office ? o.seats.offices.find(c => !taken(c)) : o.seats.islands.flatMap(s => s.seats).find(c => !taken(c)); };
await ok("擴編：20 人時招第 21～30 人都成功（含 O-7～O-12 六間東翼辦公室）；第 31 人 409「最多 30 人」、什麼都沒寫；網頁的 full 跟著變", () => {
  const { root, P } = fixture({ departments: [{ name: "示範部", people: Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, name: "q" })) }] });
  for (let i = 0; i < 10; i++) {
    assert.equal(options(P).full, false, `第 ${21 + i} 人之前不該滿`);
    const office = i < 6, seat = office ? `O-${7 + i}` : freeSeat(P, false);
    const r = hire(P, body({ id: `nw${i}`, name: `Nw${i}`, seat, office })); assert.equal(r.id, `nw${i}`);
    assert.equal(peopleOf(team(P)).find(p => p.id === `nw${i}`).seat, seat);
  }
  assert.equal(peopleOf(team(P)).length, 30); assert.equal(options(P).full, true);
  const t0 = tree(root); throws(() => hire(P, body({ id: "nw99", seat: freeSeat(P, false) })), 409, /最多 30 人/); assert.deepEqual(tree(root), t0);
});
await ok("擴編：O-7～O-12 可以換座位、team-edit seats 列得出來、seat 指定 O-12 → 坐東翼最南那間", () => {
  const { root, P } = fixture();
  assert.deepEqual(moveSeat(P, { id: "kai", seat: "O-12" }), { id: "kai", seat: "O-12" }); assert.equal(peopleOf(team(P))[0].office, true);
  assert.deepEqual(moveSeat(P, { id: "kai", seat: "o7" }), { id: "kai", seat: "O-7" });
  const s = JSON.parse(edit(root, "seats").out); assert.deepEqual(s.offices, ["O-1", "O-2", "O-3", "O-4", "O-5", "O-6", "O-8", "O-9", "O-10", "O-11", "O-12"]);
  assert.equal(edit(root, "seat", "kai", "O-13").rc, 1);
});
console.log(`hire ok（${n} 項）`);
