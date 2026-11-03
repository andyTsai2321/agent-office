// node dashboard/derive.test.mjs
import assert from "node:assert/strict";
process.env.OFFICE_PORT = "0";
const { derive } = await import("./server.mjs");

const ts = "2026-10-24T12:00:00Z";
assert.deepEqual(derive({ type: "user", timestamp: ts, message: { content: '<channel source="plugin:discord:discord" chat_id="1">幫我查課表</channel>' } }),
  [{ kind: "prompt", from: "Discord", text: "幫我查課表", ts }]);
assert.deepEqual(derive({ type: "user", timestamp: ts, message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } }),
  [{ kind: "tool_result", ts }]);
assert.deepEqual(derive({ type: "user", timestamp: ts, message: { content: "<system-reminder>x</system-reminder>" } }), []);
assert.deepEqual(derive({ type: "user", isSidechain: true, timestamp: ts, message: { content: "hi" } }), []);

const [tool] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "Grep", input: { pattern: "x" } }] } });
assert.equal(tool.kind, "tool"); assert.equal(tool.vault, true);
const [bash] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }] } });
assert.equal(bash.vault, false);
const [reply] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "mcp__plugin_discord_discord__reply", input: { text: "好" } }] } });
assert.deepEqual(reply, { kind: "reply", text: "好", ts });
const [disp] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "Explore", description: "找檔案" } }] } });
assert.deepEqual(disp, { kind: "dispatch", agent: "Explore", desc: "找檔案", ts });
const done = derive({ type: "assistant", timestamp: ts, message: { stop_reason: "end_turn", content: [{ type: "text", text: "完成" }] } });
assert.deepEqual(done.map(e => e.kind), ["text", "done"]);
const { deptEvents, lockAlive } = await import("./server.mjs");
assert.deepEqual(deptEvents("dev-agent", { type: "user", timestamp: ts, message: { content: "ATLAS 派工（task contract：/x/task-T1.md）\n\n加搜尋功能" } }), []);
assert.deepEqual(deptEvents("dev-agent", { type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "/r/a.js" } }] } }),
  [{ kind: "dept_tool", agent: "dev-agent", name: "Edit", summary: "a.js", vault: false, ts }]);
// 忙碌看 pid：活著的才算，被砍掉留下的鎖不算
const fs = await import("node:fs"), os = await import("node:os"), pathm = await import("node:path");
const lock = fs.mkdtempSync(pathm.join(os.tmpdir(), "lock-"));
fs.writeFileSync(pathm.join(lock, "pid"), "999999"); assert.equal(lockAlive(lock), false);
fs.writeFileSync(pathm.join(lock, "claude.pid"), String(process.pid)); assert.equal(lockAlive(lock), true);
assert.equal(lockAlive(pathm.join(lock, "nope")), false);
fs.rmSync(lock, { recursive: true });
console.log("derive ok");

// server：擋外來 Host、壞掉的網址不能讓程序掛掉
const { server } = await import("./server.mjs");
await new Promise(r => server.listening ? r() : server.once("listening", r));
const port = server.address().port;
const http = await import("node:http");
// fetch 不能改 Host，所以用 http.request
const get = (p, host) => new Promise((ok, bad) => http.get({ port, path: p, headers: host ? { host } : {} }, r => { r.resume(); ok(r.statusCode); }).on("error", bad));
assert.equal(await get("/", "evil.example.com"), 403);
assert.equal(await get("/assets/%E0"), 400);
assert.equal(await get("/assets/../server.mjs"), 404);
assert.equal(await get("/"), 200);

// 辦公室互動：資訊卡與傳訊息。寫入只接受辦公室頁面自己發的請求（CSRF）
const { officeWrite } = await import("./server.mjs");
const H = { host: "localhost:4545", origin: "http://localhost:4545", "x-office": "1", "content-type": "application/json" };
assert.equal(officeWrite({ method: "POST", headers: H }), true);
assert.equal(officeWrite({ method: "POST", headers: { ...H, "sec-fetch-site": "same-origin" } }), true);
assert.equal(officeWrite({ method: "GET", headers: H }), false, "只收 POST");
assert.equal(officeWrite({ method: "POST", headers: { ...H, "x-office": undefined } }), false, "缺自訂標頭");
assert.equal(officeWrite({ method: "POST", headers: { ...H, "content-type": "text/plain" } }), false, "表單類型（不觸發 preflight）不收");
assert.equal(officeWrite({ method: "POST", headers: { ...H, origin: "https://evil.example" } }), false, "別的網站");
assert.equal(officeWrite({ method: "POST", headers: { ...H, origin: "http://localhost:9999" } }), false, "別的本機 port");
assert.equal(officeWrite({ method: "POST", headers: { ...H, origin: undefined } }), false, "沒有 Origin");
assert.equal(officeWrite({ method: "POST", headers: { ...H, "sec-fetch-site": "cross-site" } }), false, "跨站");
const post = (body, headers) => new Promise((ok, bad) => {
  const r = http.request({ port, path: "/api/message", method: "POST", headers }, res => { let d = ""; res.on("data", c => d += c); res.on("end", () => ok([res.statusCode, d])); });
  r.on("error", bad); r.end(body);
});
const good = { "content-type": "application/json", "x-office": "1", origin: `http://localhost:${port}`, host: `localhost:${port}` };
assert.equal((await post('{"to":"lucy","text":"hi"}', { "content-type": "text/plain" }))[0], 403);
assert.equal((await post('{"to":"lucy","text":"hi"}', { ...good, origin: "https://evil.example" }))[0], 403);
assert.equal((await post('{"to":"nobody","text":"hi"}', good))[0], 400);
assert.equal((await post(JSON.stringify({ to: "lucy", text: "x".repeat(4001) }), good))[0], 400);
assert.equal((await post('{"to":"lucy","text":"   "}', good))[0], 400);
assert.equal((await post("not json", good))[0], 400);
assert.equal(await get("/api/person?id=nobody"), 404);
assert.equal(await get("/api/person?id=lucy"), 200);
console.log("office api ok");
console.log("server ok");

// 背景音樂：音訊 Content-Type、Range（206／416／截斷／忽略）、讀檔串流不能讓 server 掛掉
const { parseRange } = await import("./server.mjs");
assert.deepEqual(parseRange("bytes=0-99999999", 100), { start: 0, end: 99 });   // 終點超過檔尾 → 截斷
assert.deepEqual(parseRange("bytes=-99999999", 100), { start: 0, end: 99 });    // suffix 比檔案大 → 整個檔
assert.equal(parseRange("bytes=100-50", 1000), "unsatisfiable"); assert.equal(parseRange("bytes=-0", 100), "unsatisfiable");
assert.equal(parseRange("bytes=100-", 100), "unsatisfiable");
for (const h of ["bytes=abc", "items=0-1", "bytes=0-1,3-4", "bytes=-", "bytes=99999999999999999999-", undefined]) assert.equal(parseRange(h, 100), null, String(h));
const crypto = await import("node:crypto");
const MP3 = "/assets/music/holizna-poor-but-happy.mp3", mp3 = fs.readFileSync(new URL("./assets/music/holizna-poor-but-happy.mp3", import.meta.url));
const fetchRaw = (p, headers = {}) => new Promise((ok, bad) => http.get({ port, path: p, headers }, r => {
  const c = []; r.on("data", d => c.push(d)); r.on("end", () => ok({ status: r.statusCode, h: r.headers, body: Buffer.concat(c) }));
}).on("error", bad));
let r = await fetchRaw(MP3);
assert.equal(r.status, 200); assert.equal(r.h["content-type"], "audio/mpeg"); assert.equal(r.h["accept-ranges"], "bytes");
assert.equal(+r.h["content-length"], mp3.length); assert.ok(r.body.equals(mp3));
assert.equal(crypto.createHash("sha256").update(r.body).digest("hex"), "813e975208dfebca5ef09254aeed3115b503067b2db39d38eabfb7d91ac80169");   // 跟法務 memo 一致
r = await fetchRaw(MP3, { range: "bytes=0-99" });
assert.equal(r.status, 206); assert.equal(r.h["content-range"], `bytes 0-99/${mp3.length}`); assert.ok(r.body.equals(mp3.subarray(0, 100)));
r = await fetchRaw(MP3, { range: "bytes=-100" });
assert.equal(r.status, 206); assert.ok(r.body.equals(mp3.subarray(mp3.length - 100)));
r = await fetchRaw(MP3, { range: "bytes=5000000-99999999" });
assert.equal(r.status, 206); assert.equal(r.h["content-range"], `bytes 5000000-${mp3.length - 1}/${mp3.length}`); assert.equal(r.body.length, mp3.length - 5000000);
r = await fetchRaw(MP3, { range: `bytes=${mp3.length}-` });
assert.equal(r.status, 416); assert.equal(r.h["content-range"], `bytes */${mp3.length}`);
assert.equal((await fetchRaw(MP3, { range: "bytes=abc" })).status, 200);
r = await fetchRaw("/assets/music/omfgdude-lofi-hip-hop-loop.ogg", { range: "bytes=0-3" });
assert.equal(r.status, 206); assert.equal(r.h["content-type"], "audio/ogg"); assert.equal(r.body.toString("latin1"), "OggS");
assert.equal(crypto.createHash("sha256").update((await fetchRaw("/assets/music/omfgdude-lofi-hip-hop-loop.ogg")).body).digest("hex"), "e57ba821d4db8d66783ca984a2778ec68d1439e862239ec36407344ef3bd1eab");
assert.equal((await fetchRaw("/assets/kenney/characters/character-male-a.glb")).h["content-type"], "model/gltf-binary");   // 原本的類型不變
assert.equal((await fetchRaw("/assets/music/../../server.mjs")).status, 404);
// 讀檔失敗（stat 過了但讀不了）→ 500，server 不能掛（F5）。檔案放在暫存資料夾，用 sendFile 起一個小 server 測，不寫進 repo（N-d）
const { sendFile } = await import("./server.mjs");
const tmp = fs.mkdtempSync(pathm.join(os.tmpdir(), "sendfile-")), bad = pathm.join(tmp, "unreadable.mp3");
fs.writeFileSync(bad, "x"); fs.chmodSync(bad, 0o000);
const mini = http.createServer((req, res) => sendFile(req, res, bad, { "Content-Type": "audio/mpeg" })).listen(0);
await new Promise(r => mini.once("listening", r));
try {
  const st = await new Promise((ok, bad2) => http.get({ port: mini.address().port, path: "/" }, r => { r.resume(); ok(r.statusCode); }).on("error", bad2));
  assert.equal(st, 500);
  assert.equal((await fetchRaw(MP3, { range: "bytes=0-0" })).status, 206);   // server 還活著
} finally { mini.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
// client 中途斷線：讀檔串流要跟著關掉，開著的 fd 不能增加（N-a；.pipe 會漏）
const fds = () => fs.readdirSync("/dev/fd").length;
const abortAfter = n => new Promise(ok => {
  const rq = http.get({ port, path: MP3, agent: false }, r => { let got = 0; r.on("data", d => { got += d.length; if (got >= n) rq.destroy(); }); r.on("close", ok); });
  rq.on("error", () => ok()); rq.on("close", ok);
});
await abortAfter(1000); await new Promise(r => setTimeout(r, 200));   // 先暖身一次（第一次會開 server 自己的東西）
const before = fds();
for (let i = 0; i < 20; i++) await abortAfter(1000);
await new Promise(r => setTimeout(r, 500));
assert.ok(fds() <= before + 2, `斷線後 fd 增加了：${before} → ${fds()}`);
// 播放清單（S1）：只回傳白名單裡存在的檔案。暫存資料夾裡放 2 首 → 2 首；再放第 3 首 → 3 首；白名單外的檔案不列
const { musicTracks } = await import("./server.mjs");
const mdir = fs.mkdtempSync(pathm.join(os.tmpdir(), "music-"));
try {
  for (const f of ["holizna-poor-but-happy.mp3", "omfgdude-lofi-hip-hop-loop.ogg", "not-in-allowlist.mp3"]) fs.writeFileSync(pathm.join(mdir, f), "x");
  fs.mkdirSync(pathm.join(mdir, "local", "extra.ogg"), { recursive: true });   // 同名但是資料夾 → 不算
  fs.writeFileSync(pathm.join(mdir, "extra.ogg"), "x");   // 放錯位置（不在 local/）→ 不算
  assert.deepEqual(musicTracks(mdir).map(t => t.url), ["/assets/music/holizna-poor-but-happy.mp3", "/assets/music/omfgdude-lofi-hip-hop-loop.ogg"]);
  fs.rmdirSync(pathm.join(mdir, "local", "extra.ogg"));
  fs.writeFileSync(pathm.join(mdir, "local", "extra.ogg"), "x");
  assert.deepEqual(musicTracks(mdir).map(t => t.url), ["/assets/music/holizna-poor-but-happy.mp3", "/assets/music/omfgdude-lofi-hip-hop-loop.ogg", "/assets/music/local/extra.ogg"]);
  assert.deepEqual(musicTracks(pathm.join(mdir, "nope")), []);
} finally { fs.rmSync(mdir, { recursive: true, force: true }); }
const live = JSON.parse((await fetchRaw("/api/music")).body.toString());   // 真的 server：跟這台機器的 assets/music 一致
const has3 = fs.existsSync(new URL("./assets/music/local/extra.ogg", import.meta.url));
// 本機限定的資料夾一定要被 git 排除、而且沒有任何檔案被追蹤（刪掉 .gitignore 那行或 git add -f 都會讓這裡失敗，N4）
{
  const { spawnSync } = await import("node:child_process"), { fileURLToPath } = await import("node:url");
  const repo = fileURLToPath(new URL("..", import.meta.url));
  for (const p of ["dashboard/assets/music/local/", "dashboard/assets/music/local/extra.ogg", "dashboard/assets/music/local/anything-else.mp3"]) {
    assert.equal(spawnSync("git", ["check-ignore", "-q", p], { cwd: repo }).status, 0, `git 沒有排除 ${p}`);
  }
  assert.equal(spawnSync("git", ["ls-files", "dashboard/assets/music/local"], { cwd: repo, encoding: "utf8" }).stdout, "", "local/ 底下有檔案被 git 追蹤");
}
assert.equal(live.tracks.length, has3 ? 3 : 2);
assert.ok(live.tracks.every(t => t.url.startsWith("/assets/music/") && t.type.startsWith("audio/")));
if (has3) {
  const r3 = await fetchRaw(live.tracks[2].url);
  assert.equal(r3.status, 200); assert.equal(r3.h["content-type"], "audio/ogg");
  assert.equal(crypto.createHash("sha256").update(r3.body).digest("hex"), "575835755b43731e74307b08c946b94f4f46c1c78036ea07a9dfc482888af920");
}
console.log("music ok");
process.exit(0);
