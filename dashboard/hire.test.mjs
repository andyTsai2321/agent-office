// node dashboard/hire.test.mjs — 招人、換座位、離職的寫入（hire.mjs、team-store.mjs）和網頁的寫入關卡（server.mjs）。
// 每條都在暫存資料夾裡做（OFFICE_ROOT）；「什麼都沒改」用整棵資料夾樹的 hash 比對。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.dirname(HERE);
process.env.NODE_ENV = "test";
const { hire, moveSeat, removePerson, options, storePaths, cleanText } = await import("./hire.mjs");
const { safeWrite, withLock } = await import("./team-store.mjs");
const { setWarn } = await import("./layout.mjs");
setWarn(() => {});

let n = 0;
const ok = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("✗ " + name); throw e; } };
const LOOK = { head: "female-c", body: "male-a", outfit: 2, skin: 1 };
const body = (o = {}) => ({ role: "researcher", id: "mia", name: "Mia", dept: "研究部", title: "研究員", does: "查資料、寫摘要", not: "不寫程式", soul: "好奇", look: LOOK, seat: "B-3", ...o });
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
  assert.deepEqual(r, { id: "mia", say: "幫 Mia 做新人訓練" });
  const A = path.join(P.agents, "mia");
  assert.ok(fs.lstatSync(path.join(A, ".claude/skills")).isSymbolicLink());
  for (const f of ["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md", "HEARTBEAT.md", "TOOLS.md"]) assert.doesNotMatch(fs.readFileSync(path.join(A, f), "utf8"), /<填|<名字>|<部門>|<職稱>|<id>/, f);
  for (const f of ["USER.md", "MEMORY.md", "NOW.md"]) assert.ok(fs.existsSync(path.join(A, f)), f);
  assert.match(fs.readFileSync(path.join(A, "AGENTS.md"), "utf8"), /^- 查資料、寫摘要$/m);
  assert.match(fs.readFileSync(path.join(A, "IDENTITY.md"), "utf8"), /\| 名字 \| Mia \|/);
  const after = team(P), added = after.departments[1].people[0];
  assert.deepEqual(added, { id: "mia", name: "Mia", title: "研究員", does: "查資料、寫摘要", look: LOOK, seat: "B-3", office: false, hired_at: "2026-11-08T10:00:00+08:00" });
  assert.equal(after.departments[1].name, "研究部");
  after.departments.pop(); assert.deepEqual(after, before);   // 額外的頂層 key、人員欄位都還在（M2）
  assert.ok(!fs.existsSync(P.lock) && !fs.existsSync(P.tmp));
  assert.match(fs.readFileSync(P.log, "utf8"), /"action":"hire".*"id":"mia"/);
  assert.equal(fs.readdirSync(P.agents).filter(n => n.startsWith(".hire-")).length, 0);
});
await ok("同部門：加在那個部門的 people 最後", () => {
  const { P } = fixture(); hire(P, body({ dept: "開發部", seat: "A-2" }));
  assert.deepEqual(team(P).departments[0].people.map(p => p.id), ["kai", "mia"]);
});
await ok("沒有 team.json（第一次）：建一份", () => { const { P } = fixture(null); hire(P, body({ seat: "A-2" })); assert.equal(team(P).departments[0].people[0].id, "mia"); });

// ---------- 每一步失敗都回復（錯誤注入） ----------
for (const step of [4, 5, 6, 7]) await ok(`第 ${step} 步失敗：agents/ 底下沒有多出 mia 或 .hire-*，team.json 位元組不變，鎖已放掉`, () => {
  const { root, P } = fixture(), t0 = tree(root);
  withFail(step, () => throws(() => hire(P, body()), undefined, /注入/));
  assert.deepEqual(tree(root), t0);
});
await ok("第 8 步（log）失敗：照樣成功", () => { const { P } = fixture(); withFail(8, () => hire(P, body())); assert.ok(fs.existsSync(path.join(P.agents, "mia"))); assert.ok(!fs.existsSync(P.log)); });
await ok("錯誤注入只在 NODE_ENV=test 而且有 OFFICE_ROOT 時生效（m5）", () => {
  const { P } = fixture(); process.env.NODE_ENV = "production";
  try { withFail(4, () => hire(P, body())); } finally { process.env.NODE_ENV = "test"; }
  assert.ok(fs.existsSync(path.join(P.agents, "mia")));
});

// ---------- 409：不覆蓋 ----------
await ok("同一個 id 招兩次：第二次 409，第一次的資料夾和名單沒變", () => {
  const { root, P } = fixture(); hire(P, body()); const t0 = tree(root);
  throws(() => hire(P, body({ seat: "B-4" })), 409, /已經有 mia/);
  assert.deepEqual(tree(root), t0);
});
await ok("M1：_離職/data-lead-20261101 在 → 招 data-lead 409、招 data 成功", () => {
  const { P } = fixture(); fs.mkdirSync(path.join(P.gone, "data-lead-20261101"), { recursive: true });
  throws(() => hire(P, body({ id: "data-lead" })), 409);
  hire(P, body({ id: "data" }));
  assert.ok(options(P).ids.includes("data-lead"));
});
await ok("已有 agents/<id> 資料夾但不在名單上（含空資料夾）：409 說明原因，資料夾沒被取代；options 列在 orphans", () => {
  const { root, P } = fixture(); fs.mkdirSync(path.join(P.agents, "mia")); const t0 = tree(root);
  throws(() => hire(P, body()), 409, /不在名單上/);
  assert.deepEqual(tree(root), t0);
  assert.deepEqual(options(P).orphans, ["mia"]);
});
await ok("座位被搶 → 409「剛被坐走了」；畫面上沒畫的桌島（C，只用到 A）→ 400；滿 20 人 → 409", () => {
  const { P } = fixture(); throws(() => hire(P, body({ seat: "A-1" })), 409, /坐走/); throws(() => hire(P, body({ seat: "C-3" })), 400);
  const big = { departments: [{ name: "X", people: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: "p" })) }] };
  const f = fixture(big); throws(() => hire(f.P, body()), 409, /最多 20 人/);
  assert.equal(options(f.P).full, true);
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
await ok("白名單：多帶的欄位不寫進檔案；O1 正規化成 O-1、office 由座位碼推出（m7）", () => {
  const { P } = fixture(); hire(P, body({ x: 1, hired_at: "fake", seat: "O1", office: true }));
  const p = team(P).departments[1].people[0];
  assert.equal(p.x, undefined); assert.notEqual(p.hired_at, "fake"); assert.equal(p.seat, "O-1"); assert.equal(p.office, true);
});
await ok("文字：控制字元去掉、換行變空白；| < > 換全形；$& 不會被展開（m3）", () => {
  const { P } = fixture(); hire(P, body({ name: "a$&b|<填：x>\u0007", does: "一\n二", soul: "好奇\n\n細心" }));
  const id = fs.readFileSync(path.join(P.agents, "mia/IDENTITY.md"), "utf8");
  assert.match(id, /\| 名字 \| a\$&b｜＜填：x＞ \|/);
  assert.match(fs.readFileSync(path.join(P.agents, "mia/AGENTS.md"), "utf8"), /^- 一 二$/m);
  assert.match(fs.readFileSync(path.join(P.agents, "mia/SOUL.md"), "utf8"), /^好奇\n細心$/m);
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
  moveSeat(P, { id: "mia", seat: "o2" });
  const after = team(P); assert.equal(after.departments[1].people[0].seat, "O-2"); assert.equal(after.departments[1].people[0].office, true);
  after.departments[1].people[0].seat = "B-3"; after.departments[1].people[0].office = false; assert.deepEqual(after, before);
  throws(() => moveSeat(P, { id: "mia", seat: "A-1" }), 409);
  throws(() => moveSeat(P, { id: "mia", seat: "O-2" }), 409);   // 自己現在的座位也算有人
  throws(() => moveSeat(P, { id: "nobody", seat: "B-1" }), 404);
  throws(() => moveSeat(P, { id: "mia", seat: "B-1", office: true }), 400);
  const t0 = fs.readFileSync(P.team); withFail(7, () => throws(() => moveSeat(P, { id: "mia", seat: "B-1" }))); assert.deepEqual(fs.readFileSync(P.team), t0);
});

// ---------- 離職（team-edit.mjs remove） ----------
await ok("離職：資料夾搬到 _離職/<id>-YYYYMMDD、從名單移除（部門空了也移除）；之後同 id 不能再招；第 7 步失敗 → 搬回來", () => {
  const { root, P } = fixture(); hire(P, body());
  const t0 = tree(root); withFail(7, () => throws(() => removePerson(P, "mia", { today: new Date(2026, 10, 8) }))); assert.deepEqual(tree(root), t0);
  assert.deepEqual(removePerson(P, "mia", { today: new Date(2026, 10, 8) }), { id: "mia", moved: path.join("agents", "_離職", "mia-20261108") });
  assert.ok(fs.existsSync(path.join(P.gone, "mia-20261108/AGENTS.md")) && !fs.existsSync(path.join(P.agents, "mia")));
  assert.equal(team(P).departments.length, 1);
  throws(() => hire(P, body()), 409);
});

// ---------- 只寫允許的地方 ----------
await ok("safeWrite：專案外、不在白名單的路徑、symlink 都拒絕（m4）", () => {
  const { root, P } = fixture();
  for (const p of [path.join(root, "../x"), path.join(root, "README.md"), path.join(root, "workspace/USER.md"), path.join(root, "agents/_template/AGENTS.md")]) assert.throws(() => safeWrite(P, p, "x"), /不允許/);
  fs.mkdirSync(path.join(P.agents, "mia")); fs.symlinkSync("/tmp/hire-test-target", path.join(P.agents, "mia/evil.md"));
  assert.throws(() => safeWrite(P, path.join(P.agents, "mia/evil.md"), "x"), /symlink/);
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
  assert.equal(seats.islands[1].dept, "空桌島"); assert.deepEqual(seats.offices, ["O-1", "O-2", "O-3", "O-4"]);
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
await ok("B5 n1：add - 從 stdin 讀 JSON，名字和說明裡有 ' 照樣正確", () => {
  const { root, P } = fixture();
  const r = editIn(root, JSON.stringify({ ...body(), id: "obrien", name: "O'Brien", does: "doesn't guess", seat: "A-3" }), "add", "-");
  assert.equal(r.rc, 0, r.out);
  const p = team(P).departments[1].people[0]; assert.equal(p.name, "O'Brien"); assert.equal(p.does, "doesn't guess");
  assert.match(fs.readFileSync(path.join(P.agents, "obrien/IDENTITY.md"), "utf8"), /\| 名字 \| O'Brien \|/);
});
await ok("B5 n3：離職資料夾用本地日期（凌晨 1 點也算當天）", () => {
  const { P } = fixture(); hire(P, body());
  assert.equal(removePerson(P, "mia", { today: new Date(2026, 10, 8, 1, 0) }).moved, path.join("agents", "_離職", "mia-20261108"));
});

// ---------- 網頁的寫入關卡（server.mjs，§8） ----------
async function startServer(root, env = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, NODE_ENV: "test", OFFICE_ROOT: root, OFFICE_PORT: String(port), OFFICE_SESSION_FILE: path.join(root, "none.jsonl"), HOME: root, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((res, rej) => { child.stdout.on("data", d => String(d).includes("辦公室畫面") && res()); child.on("exit", c => rej(new Error("server 結束 " + c))); setTimeout(() => rej(new Error("server 沒起來")), 8000); });
  const base = `http://127.0.0.1:${port}`, html = await (await fetch(base + "/")).text();
  return { child, port, base, token: /<meta name="office-token" content="([0-9a-f]*)">/.exec(html)?.[1] };
}
const post = (S, url, data, h = {}) => fetch(S.base + url, { method: "POST", headers: { origin: S.base, "content-type": "application/json", "x-office-token": S.token, ...h }, body: typeof data === "string" ? data : JSON.stringify(data) });
{
  const { root } = fixture(), S = await startServer(root);
  try {
    await ok("/ 的 HTML 帶 64 字的 token，Cache-Control: no-store", async () => {
      assert.equal(S.token.length, 64);
      assert.equal((await fetch(S.base + "/")).headers.get("cache-control"), "no-store");
    });
    await ok("關卡：每一種都被拒絕，而且什麼都沒寫", async () => {
      const t0 = tree(root), b = body();
      const cases = [
        [{ origin: "http://evil.example" }, 403], [{ origin: "" }, 403], [{ origin: `http://127.0.0.1:${S.port + 1}` }, 403],
        [{ "x-office-token": "" }, 403], [{ "x-office-token": "f".repeat(64) }, 403], [{ "x-office-token": "abc" }, 403],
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
      const host = await new Promise(res => { import("node:http").then(({ request }) => { const r = request({ host: "127.0.0.1", port: S.port, path: "/api/hire", method: "POST", headers: { host: "attacker.com", origin: S.base, "content-type": "application/json", "x-office-token": S.token } }, x => res(x.statusCode)); r.end(JSON.stringify(b)); }); });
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
      assert.equal(S.token, "");
      assert.equal((await post(S, "/api/hire", body())).status, 403);
      assert.equal((await post(S, "/api/seat", { id: "kai", seat: "B-1" })).status, 403);
      assert.equal((await (await fetch(S.base + "/api/hire/options")).json()).readonly, true);
      assert.deepEqual(tree(root), t0);
    });
  } finally { S.child.kill(); }
}
console.log(`hire ok（${n} 項）`);
