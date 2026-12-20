// node dashboard/meeting-api.test.mjs — 會議室的 API（server.mjs）：讀取、四支寫入的關卡、必讀路徑（H2）、rev、批准的句子（N1）、log（N5）
// 每條都在暫存資料夾裡做（OFFICE_ROOT）；「什麼都沒改」用整個 runtime 資料夾的 hash 比對。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "meeting-api-")), RUNS = path.join(root, "runtime", "runs"), TEAM = path.join(root, "team.json");
fs.mkdirSync(RUNS, { recursive: true });
fs.writeFileSync(TEAM, JSON.stringify({ departments: [{ name: "開發部", people: [{ id: "dev", name: "Ben" }, { id: "qa", name: "Kim" }] }, { name: "產品部", people: [{ id: "pm", name: "Amy" }] }] }));
fs.writeFileSync(path.join(root, "README.md"), "# readme\n");
fs.writeFileSync(path.join(root, ".env"), "SECRET=1\n");
// dev、pm 做過新人訓練（有 session 紀錄）；qa 沒有
for (const id of ["dev", "pm"]) {
  const dir = path.join(root, ".claude/projects", path.join(root, "agents", id).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "s.jsonl"), JSON.stringify({ type: "user", message: { content: "hi" }, timestamp: new Date().toISOString() }) + "\n");
}
process.env.OFFICE_TEAM_FILE = TEAM; process.env.OFFICE_SESSION_FILE = path.join(root, "none.jsonl");
const { main } = await import("../skills/agent-dispatch/scripts/meeting.mjs");

let n = 0;
const ok = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("✗ " + name); throw e; } };
function tree(d) {
  const out = {};
  const walk = x => { for (const f of fs.readdirSync(x)) { const p = path.join(x, f), st = fs.lstatSync(p); if (st.isDirectory()) { out[p] = "dir"; walk(p); } else out[p] = crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex"); } };
  walk(d); return out;
}
async function startServer(env = {}) {
  const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, NODE_ENV: "test", OFFICE_ROOT: root, OFFICE_PORT: "0", OFFICE_TEAM_FILE: TEAM, HOME: root, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let err = ""; child.stderr.on("data", d => { err += d; });
  const port = await new Promise((res, rej) => { child.stdout.on("data", d => { const m = /辦公室畫面：http:\/\/127\.0\.0\.1:(\d+)/.exec(String(d)); if (m) res(Number(m[1])); }); child.on("exit", c => rej(new Error("server 結束 " + c + "\n" + err))); setTimeout(() => rej(new Error("server 沒起來")), 8000); });
  const base = `http://127.0.0.1:${port}`, r = await fetch(base + "/"), html = await r.text(), setCookie = r.headers.get("set-cookie") || "";
  return { child, port, base, html, setCookie, token: new RegExp(`^office_${port}=([0-9a-f]{64});`).exec(setCookie)?.[1] || "" };   // A1：token 在 HttpOnly cookie
}
const post = (S, url, data, h = {}) => fetch(S.base + url, { method: "POST", headers: { origin: S.base, "content-type": "application/json", cookie: `office_${S.port}=${S.token}`, ...h }, body: JSON.stringify(data) });
const get = async (S, url) => { const r = await fetch(S.base + url); return { status: r.status, body: await r.json() }; };
const W = ["/api/meeting/request", "/api/meeting/plan", "/api/meeting/approve", "/api/meeting/end", "/api/meeting/start", "/api/meeting/reply"];
const EV = path.join(root, "runtime", "office-events.log"), events = () => { try { return fs.readFileSync(EV, "utf8"); } catch { return ""; } };
const log = () => { try { return fs.readFileSync(path.join(root, "runtime", "meeting-log.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const PLAN = { goal: "g", tasks: [
  { id: "T1", owner: "pm", title: "寫規格", depends_on: [], tier: "🟡", acceptance: ["有 spec.md"] },
  { id: "T2", owner: "dev", title: "實作", depends_on: ["T1"], tier: "🟡", acceptance: ["測試過"] }] };

const S = await startServer();
process.env.OFFICE_PORT = String(S.port);   // CLI（main）的 --from-request、--from-reply 向這個 server 核對（F1）
try {
  await ok("讀取：/api/meetings 一開始是空的；?run= 用 pathname 比對（H7）；不合法 400、不存在 404", async () => {
    assert.deepEqual((await get(S, "/api/meetings")).body, []);
    assert.equal((await get(S, "/api/meeting")).body, null);
    assert.equal((await get(S, "/api/meeting?run=..%2Fx")).status, 400);
    assert.equal((await get(S, "/api/meeting?run=nope")).status, 404);
    assert.equal((await get(S, "/api/meeting/live")).body, null);
  });
  await ok("六支寫入的關卡（R16）：沒帶 token、Origin 不對、Content-Type 不對、GET → 403／415／405，runtime 一個位元組都沒變", async () => {
    const t0 = tree(path.join(root, "runtime"));
    for (const u of W) {
      for (const [h, code] of [[{ cookie: "" }, 403], [{ cookie: `office_${S.port}=${"f".repeat(64)}` }, 403], [{ cookie: "", "x-office-token": S.token }, 403], [{ origin: "http://evil.example" }, 403], [{ "content-type": "text/plain" }, 415]])
        assert.equal((await post(S, u, { run: "x", goal: "g", people: ["dev", "pm"] }, h)).status, code, `${u} ${JSON.stringify(h)}`);
      assert.equal((await fetch(S.base + u)).status, 405, u);
    }
    assert.deepEqual(tree(path.join(root, "runtime")), t0);
  });
  await ok("發起：必讀是絕對路徑或 .env → 400，訊息相同（H2），沒有建 run；沒做新人訓練的人 → 400（R19）", async () => {
    const t0 = tree(path.join(root, "runtime"));
    const msgs = [];
    for (const r of ["/etc/hosts", ".env", "../x", "nope.md"]) {
      const res = await post(S, W[0], { title: "t", goal: "g", host: "atlas", people: ["dev", "pm"], reads: [r] }), b = await res.json();
      assert.equal(res.status, 400, r); assert.equal(b.errors[0].field, "reads.0"); msgs.push(b.errors[0].msg.split("：")[0]);
    }
    assert.deepEqual([...new Set(msgs)], ["檔案不存在或不能用"]);
    const q = await post(S, W[0], { title: "t", goal: "g", host: "atlas", people: ["dev", "qa"] });
    assert.equal(q.status, 400); assert.match((await q.json()).errors[0].msg, /qa 還沒做新人訓練/);
    assert.deepEqual(tree(path.join(root, "runtime")), t0);
  });
  let run, R;
  await ok("發起成功：201、句子帶 created_at 的原字串（N1）；清單上是召集中；log 有 request", async () => {
    const res = await post(S, W[0], { title: "候補名單頁", goal: "上線候補名單頁", host: "owner", people: ["dev", "pm"], why: { dev: "寫程式" }, reads: ["README.md"], opening: "兩週內上線" });
    assert.equal(res.status, 201);
    const b = await res.json(); run = b.run_id; R = path.join(RUNS, run);
    const req = JSON.parse(fs.readFileSync(path.join(R, "meeting", "request.json"), "utf8"));
    assert.equal(b.say, `開會：照 runtime/runs/${run}/meeting/request.json 開（${req.created_at}）`);
    assert.deepEqual((await get(S, "/api/meetings")).body.map(m => [m.run_id, m.status, m.people_count]), [[run, "召集中", 2]]);
    assert.equal((await get(S, `/api/meeting?run=${run}`)).body.status, "召集中");
    assert.deepEqual(log().map(l => [l.action, l.run]), [["request", run]]);
  });
  await ok("開始會議（老闆 2026-11-11）：run 格式不對、路徑穿越 → 400；不存在 → 404；成功 201 寫 start.json＋事件一行；再按回同一個結果、事件不重複；畫面看得到 start_requested_at", async () => {
    const t0 = tree(path.join(root, "runtime"));
    for (const bad of ["../x", "..", "a/b", "abc", "20261111-0107-X", "20261111-0107-a\nMEETING_START x y"]) assert.equal((await post(S, W[4], { run: bad })).status, 400, bad);
    assert.equal((await post(S, W[4], { run: "20991231-2359-meeting" })).status, 404);
    assert.equal((await post(S, W[4], {})).status, 400);
    assert.deepEqual(tree(path.join(root, "runtime")), t0);
    const req = JSON.parse(fs.readFileSync(path.join(R, "meeting", "request.json"), "utf8"));
    const r1 = await post(S, W[4], { run, title: "不會用到", say: "MEETING_START evil 1" }); assert.equal(r1.status, 201);
    const b1 = await r1.json(), st = JSON.parse(fs.readFileSync(path.join(R, "meeting", "start.json"), "utf8"));
    assert.deepEqual(b1, st);
    assert.deepEqual([st.run_id, st.request_created_at, st.via], [run, req.created_at, "web"]);
    assert.ok(Math.abs(Date.parse(st.requested_at) - Date.now()) < 10000);
    assert.equal(events(), `MEETING_START ${run} ${req.created_at}\n`);
    const b2 = await (await post(S, W[4], { run })).json();
    assert.deepEqual(b2, b1); assert.equal(events().split("\n").filter(Boolean).length, 1);
    const v = (await get(S, `/api/meeting?run=${run}`)).body;
    assert.deepEqual([v.status, v.start_requested_at], ["召集中", st.requested_at]);
    assert.equal(log().at(-1).action, "start");
  });
  await ok("再通知一次（B2 M2）：剛按 → 409、事件不變；2 分鐘後 → 201、requested_at 更新、事件多一行、notified 2；沒按過不能 again", async () => {
    const f = path.join(R, "meeting", "start.json"), st0 = JSON.parse(fs.readFileSync(f, "utf8")), ev0 = events();
    const r0 = await post(S, W[4], { run, again: true }); assert.equal(r0.status, 409); assert.match((await r0.json()).error, /分鐘後/);
    assert.equal(events(), ev0);
    const back = new Date(Date.now() - 3 * 60000).toISOString(); fs.writeFileSync(f, JSON.stringify({ ...st0, requested_at: back }));
    const r1 = await post(S, W[4], { run, again: true }); assert.equal(r1.status, 201);
    const st1 = JSON.parse(fs.readFileSync(f, "utf8"));
    assert.deepEqual([st1.request_created_at, st1.notified], [st0.request_created_at, 2]); assert.ok(Date.parse(st1.requested_at) > Date.parse(back) + 60000);
    assert.equal(events(), ev0 + `MEETING_START ${run} ${st0.request_created_at}\n`);
    assert.equal(log().at(-1).action, "start-again");
    const n = await (await post(S, W[0], { title: "x", goal: "x", host: "owner", opening: "o", people: ["dev", "pm"] })).json();
    assert.equal((await post(S, W[4], { run: n.run_id, again: true })).status, 409);
    fs.rmSync(path.join(RUNS, n.run_id), { recursive: true, force: true });
  });
  await ok("開始會議的寫入順序（B2 M3）：事件寫不進去 → 500，start.json 不留（等於沒按）", async () => {
    const c = (await (await post(S, W[0], { title: "x", goal: "x", host: "owner", opening: "o", people: ["dev", "pm"] })).json()).run_id;
    const ev = path.join(root, "runtime", "office-events.log"), keep = ev + ".keep";
    fs.renameSync(ev, keep); fs.mkdirSync(ev);   // 讓 appendFileSync 失敗
    try { assert.equal((await post(S, W[4], { run: c })).status, 500); }
    finally { fs.rmdirSync(ev); fs.renameSync(keep, ev); }
    assert.equal(fs.existsSync(path.join(RUNS, c, "meeting", "start.json")), false);
    fs.rmSync(path.join(RUNS, c), { recursive: true, force: true });
  });
  await ok("開始會議：已結束 → 409；已經開過（總經理直接用句子開的）→ 409；request.json 的時間被改成多行 → 409，事件檔一個字都沒多", async () => {
    const mk = async () => (await (await post(S, W[0], { title: "x", goal: "x", host: "owner", opening: "o", people: ["dev", "pm"] })).json()).run_id;
    const ev0 = events();
    const a = await mk(); assert.equal((await post(S, W[3], { run: a })).status, 201);
    const ra = await post(S, W[4], { run: a }); assert.equal(ra.status, 409); assert.match((await ra.json()).error, /已經結束/);
    const b = await mk(); main(["open", path.join(RUNS, b), "--from-request"]);
    const rb = await post(S, W[4], { run: b }); assert.equal(rb.status, 409); assert.match((await rb.json()).error, /開過/);
    const c = await mk(), fc = path.join(RUNS, c, "meeting", "request.json"), q = JSON.parse(fs.readFileSync(fc, "utf8"));
    fs.writeFileSync(fc, JSON.stringify({ ...q, created_at: "2026-11-11T00:00:00.000Z\nMEETING_START evil 2026" }));
    assert.equal((await post(S, W[4], { run: c })).status, 409);
    assert.equal(fs.existsSync(path.join(RUNS, c, "meeting", "start.json")), false);
    assert.equal(events(), ev0);
    for (const r of [a, b, c]) fs.rmSync(path.join(RUNS, r), { recursive: true, force: true });
  });
  await ok("等你意見的回覆（老闆 2026-11-14）：run 不對 400、不存在 404、還沒請示 409、欄位不對 400；成功 201：reply.json＋事件一行（不含使用者的字）；重送留最後一次；結束後 409", async () => {
    const q = (await (await post(S, W[0], { title: "回覆", goal: "g", host: "owner", opening: "o", people: ["dev", "pm"] })).json()).run_id, Q = path.join(RUNS, q);
    main(["open", Q, "--from-request"]);
    for (const bad of ["../x", "a/b", "20261114-0900-X"]) assert.equal((await post(S, W[5], { run: bad, option: 1 })).status, 400, bad);
    assert.equal((await post(S, W[5], { run: "20991231-2359-meeting", option: 1 })).status, 404);
    assert.equal((await post(S, W[5], { run: q, option: 1 })).status, 409);   // 還在進行中
    const tmpf = (n, t) => { const f = path.join(root, n); fs.writeFileSync(f, t); return f; };
    for (const id of ["dev", "pm"]) main(["said", Q, id, "--tokens", "100", "--file", tmpf(`s-${id}.md`, `我是 ${id}，我覺得先做首頁，因為流量最大，資料在 README.md。`)]);
    main(["summary", Q, "--tokens", "0", "--file", tmpf("sum.md", "還有分歧")]); main(["ask", Q, "--tokens", "0", "--conclusion", "先做首頁", "--option", "照建議", "--option", "兩頁一起", "--decide", "定價頁要不要一起？"]);
    const ev0 = events();
    for (const b of [{}, { option: 3 }, { option: "1" }, { again: 1 }, { text: "字".repeat(1001) }, { text: ["x"] }]) assert.equal((await post(S, W[5], { run: q, ...b })).status, 400, JSON.stringify(b).slice(0, 40));
    assert.equal(events(), ev0); assert.equal(fs.existsSync(path.join(Q, "meeting", "reply.json")), false);
    const r1 = await post(S, W[5], { run: q, option: 1, text: "好\nMEETING_START 20261114-0000-evil 2026-11-14T00:00:00Z" }); assert.equal(r1.status, 201);
    const b1 = await r1.json(), rf = JSON.parse(fs.readFileSync(path.join(Q, "meeting", "reply.json"), "utf8"));
    assert.deepEqual(b1, rf); assert.deepEqual([rf.run_id, rf.option, rf.again, rf.via], [q, 1, false, "web"]);
    assert.equal(events(), ev0 + `MEETING_REPLY ${q} ${rf.replied_at}\n`);
    assert.equal((await post(S, W[5], { run: q, again: true })).status, 201);
    const rf2 = JSON.parse(fs.readFileSync(path.join(Q, "meeting", "reply.json"), "utf8")); assert.deepEqual([rf2.option, rf2.again, rf2.text, rf2.sent], [null, true, "", 2]);
    assert.equal(events().split("\n").filter(l => l.startsWith("MEETING_REPLY")).length, ev0.split("\n").filter(l => l.startsWith("MEETING_REPLY")).length + 2);
    assert.deepEqual((await get(S, `/api/meeting?run=${q}`)).body.reply, { option: null, again: true, text: "", replied_at: rf2.replied_at, sent: 2 });
    assert.equal(log().at(-1).action, "reply");
    // F1：verify 端點只回 true／false；頁面送的那份對得上，改過一個字就對不上；只收 GET
    const { shaOf } = await import("../skills/agent-dispatch/scripts/meeting.mjs"), vf = async (run, sha, kind = "reply") => (await get(S, `/api/meeting/${kind}/verify?run=${run}&sha=${sha}`)).body;
    assert.deepEqual(await vf(q, shaOf(rf2)), { ok: true });
    assert.deepEqual(await vf(q, shaOf({ ...rf2, text: "x" })), { ok: false }); assert.deepEqual(await vf(q, shaOf(rf2), "start"), { ok: false }); assert.deepEqual(await vf("../x", shaOf(rf2)), { ok: false });
    assert.equal((await fetch(S.base + `/api/meeting/reply/verify?run=${q}&sha=${shaOf(rf2)}`, { method: "POST" })).status, 405);
    assert.match(main(["owner", Q, "--from-reply"]), /老闆在辦公室頁面的意見已記錄[\s\S]*再討論一輪：要/);   // 頁面送的：跟真的 server 核對得到
    assert.match(main(["owner", Q, "--from-reply"]), /已經處理過/);
    assert.equal((await post(S, W[3], { run: q })).status, 201);
    assert.equal((await post(S, W[5], { run: q, option: 1 })).status, 409);
    fs.rmSync(Q, { recursive: true, force: true });
  });
  await ok("總經理照請求開會、整理計畫 → 進行中、待批准；/api/meeting/live 只在進行中時有值", async () => {
    main(["open", R, "--from-request"]);
    { const f = path.join(R, "meeting", "meta.json"), m = JSON.parse(fs.readFileSync(f, "utf8")); delete m.v; delete m.round; fs.writeFileSync(f, JSON.stringify(m)); }   // 舊格式（直接寫計畫）：v2 的流程在 meeting.test 測
    assert.equal((await get(S, "/api/meeting/live")).body.run_id, run);
    fs.writeFileSync(path.join(root, "p.json"), JSON.stringify(PLAN)); fs.writeFileSync(path.join(root, "p.md"), "# 計畫\n");
    main(["plan", R, "--json", path.join(root, "p.json"), "--md", path.join(root, "p.md"), "--summary", "先規格再實作"]);
    const v = (await get(S, `/api/meeting?run=${run}`)).body;
    assert.deepEqual([v.status, v.plan.rev, v.plan.summary], ["待批准", 1, "先規格再實作"]);
    assert.equal((await get(S, "/api/meeting/live")).body, null);
  });
  await ok("改計畫：rev 不對 409；繞圈 400 帶兩件；新的 id 400；run 不合法 400、不存在 404；成功 201 rev 2，log 有 plan（N5）", async () => {
    const pj = () => fs.readFileSync(path.join(R, "meeting", "plan.json"));
    const b0 = pj();
    const r409 = await post(S, W[1], { run, rev: 0, tasks: [{ id: "T1", title: "x" }] }); assert.equal(r409.status, 409); assert.match((await r409.json()).error, /總經理剛更新了計畫/);
    const cyc = await post(S, W[1], { run, rev: 1, tasks: [{ id: "T1", depends_on: ["T2"] }] }); assert.equal(cyc.status, 400);
    assert.deepEqual((await cyc.json()).errors.map(e => e.task).sort(), ["T1", "T2"]);
    assert.match((await (await post(S, W[1], { run, rev: 1, tasks: [{ id: "T7", title: "新" }] })).json()).error, /不能新增任務/);
    assert.equal((await post(S, W[1], { run: "../x", rev: 1 })).status, 400);
    assert.equal((await post(S, W[1], { run: "nope", rev: 1 })).status, 404);
    assert.deepEqual(pj(), b0);
    const good = await post(S, W[1], { run, rev: 1, tasks: [{ id: "T2", owner: "qa", minutes: 60 }] });
    assert.equal(good.status, 201); assert.deepEqual(await good.json(), { rev: 2, changed: 2 });
    assert.equal(log().at(-1).action, "plan");
  });
  await ok("批准：rev 不對 409；對了 → 201，句子的 rev 和時間跟 plan.json 的 approved_rev、approved_at 原字串一樣（N1）；之後改計畫、結束都 409；帳本沒有派工", async () => {
    assert.equal((await post(S, W[2], { run, rev: 1 })).status, 409);
    const res = await post(S, W[2], { run, rev: 2 }); assert.equal(res.status, 201);
    const b = await res.json(), plan = JSON.parse(fs.readFileSync(path.join(R, "meeting", "plan.json"), "utf8"));
    assert.equal(b.say, `開工：run ${run} 已在辦公室批准（rev ${plan.approved_rev}，${plan.approved_at}）`);
    assert.deepEqual([plan.approved_via, plan.approved_rev, plan.approved_words, b.approved_at], ["web", 2, "批准並開工（辦公室頁面）", plan.approved_at]);
    assert.deepEqual(b.ready.map(t => t.id), ["T1"]);
    assert.equal((await post(S, W[1], { run, rev: 3, tasks: [{ id: "T1", title: "x" }] })).status, 409);
    assert.equal((await post(S, W[3], { run })).status, 409);
    const ledger = JSON.parse(fs.readFileSync(path.join(R, "dispatch-ledger.json"), "utf8"));
    assert.deepEqual(ledger.tasks.map(t => t.task_id).filter(id => !id.startsWith("M1-")), []);
    assert.deepEqual(log().filter(l => l.run === run).map(l => l.action), ["request", "start", "start-again", "plan", "approve"]);
  });
  await ok("結束會議：召集中的請求可以結束（201），再按一次 409；log 有 end", async () => {
    const b = await (await post(S, W[0], { title: "第二場", goal: "第二場", host: "atlas", people: ["dev", "pm"] })).json();
    assert.equal((await post(S, W[3], { run: b.run_id })).status, 201);
    assert.equal((await post(S, W[3], { run: b.run_id })).status, 409);
    assert.equal((await get(S, `/api/meeting?run=${b.run_id}`)).body.status, "已結束");
    assert.equal(log().at(-1).action, "end");
  });
} finally { S.child.kill(); }

const RO = await startServer({ OFFICE_READONLY: "1" });
try {
  await ok("OFFICE_READONLY=1：首頁沒有 token；五支寫入都 403，runtime 沒變", async () => {
    assert.equal(RO.token, "");
    const t0 = tree(path.join(root, "runtime"));
    for (const u of W) assert.equal((await post(RO, u, { run: "x", goal: "g", people: ["dev", "pm"] })).status, 403, u);
    assert.deepEqual(tree(path.join(root, "runtime")), t0);
  });
} finally { RO.child.kill(); fs.rmSync(root, { recursive: true, force: true }); }
console.log(`meeting-api ok（${n} 項）`);
