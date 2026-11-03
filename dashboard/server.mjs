// 辦公室畫面的本機 server：讀 Atlas 的 Claude Code session 紀錄（JSONL），轉成事件用 SSE 推給網頁。
// 只綁 127.0.0.1，不連任何外部服務。
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream";
import { PEOPLE, kpiReport, validPeriod, scoreError, writeScore, localIso, parseTs, lockAlive } from "./kpi.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
// 測試用：OFFICE_RUNTIME 指到 fixture；OFFICE_NOW 固定「現在」（決定本週、卡住 24 小時）
const RUNTIME = process.env.OFFICE_RUNTIME ? path.resolve(process.env.OFFICE_RUNTIME) : path.join(ROOT, "runtime");
const nowMs = () => parseTs(process.env.OFFICE_NOW) ?? Date.now();
const PORT = Number(process.env.OFFICE_PORT || 4321);
const VAULT = process.env.OFFICE_VAULT || ROOT;
const PROJ = path.join(os.homedir(), ".claude/projects", VAULT.replace(/[^A-Za-z0-9]/g, "-"));
const KEEP = 200;
const TMUX = process.env.OFFICE_TMUX || "atlas";   // Atlas 所在的 tmux session（測試時換成別的，免得打字進真的 Atlas）

const events = [];
const clients = new Set();
let online = false;

function push(e) {
  events.push(e);
  if (events.length > KEEP) events.shift();
  const line = `data: ${JSON.stringify(e)}\n\n`;
  for (const res of clients) res.write(line);
}

const short = (s, n = 90) => (s = String(s ?? "").replace(/\s+/g, " ").trim()).length > n ? s.slice(0, n) + "…" : s;

function summarize(name, input = {}) {
  if (input.file_path) return path.basename(input.file_path);
  if (input.command) return short(input.command, 70);
  if (input.pattern) return short(input.pattern, 60);
  if (input.query) return short(input.query, 60);
  if (input.url) return short(input.url, 60);
  if (input.description) return short(input.description, 60);
  if (input.text) return short(input.text, 60);
  return "";
}

// 「查筆記庫」：Atlas 的工作目錄就是筆記庫（OFFICE_VAULT），所以讀檔類工具都算；Bash 不算
const VAULT_TOOL = name => ["Read", "Grep", "Glob"].includes(name);

// 一筆 JSONL 紀錄 → 0 到多個事件
export function derive(o) {
  if (!o || o.isSidechain) return [];
  const ts = o.timestamp || new Date().toISOString();
  const c = o.message?.content;
  if (o.type === "user" && !o.isMeta) {
    if (Array.isArray(c) && c.some(b => b.type === "tool_result")) return [{ kind: "tool_result", ts }];
    const text = typeof c === "string" ? c : Array.isArray(c) ? c.filter(b => b.type === "text").map(b => b.text).join("\n") : "";
    const ch = text.match(/<channel[^>]*source="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/);
    if (ch) return [{ kind: "prompt", from: /discord/.test(ch[1]) ? "Discord" : ch[1].split(":").pop(), text: short(ch[2], 400), ts }];
    const office = /^【辦公室訊息】/.test(text);   // 老闆從辦公室頁面傳給 Atlas 的訊息（見 /api/message）
    if (text && !text.trimStart().startsWith("<")) return [{ kind: "prompt", from: office ? "辦公室" : "終端機", text: short(text.replace(/^【辦公室訊息】\s*/, ""), 400), ts }];
    return [];
  }
  if (o.type === "assistant" && Array.isArray(c)) {
    const out = [];
    for (const b of c) {
      if (b.type === "thinking") out.push({ kind: "thinking", ts });
      else if (b.type === "text" && b.text.trim()) out.push({ kind: "text", text: short(b.text, 160), ...(b.text.length > 160 && { full: short(b.text, 1500) }), ts });
      else if (b.type === "tool_use") {
        const name = b.name, input = b.input || {};
        if (/(discord|fakechat).*__reply$/.test(name)) out.push({ kind: "reply", text: short(input.text, 600), ts });
        else if (name === "Agent" || name === "Task") out.push({ kind: "dispatch", agent: input.subagent_type || "general", desc: short(input.description, 60), ts });   // 臨時 sub-agent；部門走 ./dept
        else out.push({ kind: "tool", name: name.replace(/^mcp__.*__/, ""), summary: summarize(name, input), vault: VAULT_TOOL(name, input), ts });
      }
    }
    if (o.message.stop_reason === "end_turn") out.push({ kind: "done", ts });
    return out;
  }
  return [];
}

// 部門 session 的紀錄 → 辦公室裡的工具泡泡。誰在忙、誰交卷看 dept 的鎖（見 deptBusy）
export function deptEvents(agent, o) {
  return derive(o).filter(e => e.kind === "tool").map(e => ({ kind: "dept_tool", agent, name: e.name, summary: e.summary, vault: e.vault, ts: e.ts }));
}

export { lockAlive };   // 搬到 kpi.mjs（績效也要判斷鎖是不是活的），這裡照舊匯出給測試用
const firstLine = f => { try { return fs.readFileSync(f, "utf8").split("\n").map(l => l.replace(/^[#>\-*\s]+/, "").trim()).find(Boolean) || ""; } catch { return ""; } };
function lastResultOk(dir) {
  try {
    const f = fs.readdirSync(dir).filter(n => n.endsWith(".json")).sort().pop();
    return f ? !JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).is_error : false;
  } catch { return false; }
}

// 跟著 session 檔讀新增的行：Atlas 一份，每個部門各一份（部門以自己的工作區為 cwd，紀錄在另一個 projects 資料夾）
export const DEPTS = PEOPLE.filter(p => p !== "atlas");   // 部門名單只有一份（kpi.mjs）
const projOf = cwd => path.join(os.homedir(), ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
const readId = f => { try { return fs.readFileSync(f, "utf8").trim(); } catch { return null; } };
const tails = new Map();   // 名稱 → { file, offset, partial }
function follow(name, file, toEvents) {
  let t = tails.get(name);
  if (!t || t.file !== file) {
    // 部門 session 第一次被看到時從檔尾開始，不重播舊的工具泡泡；Atlas 從頭讀（只留最後 KEEP 筆）
    const start = name !== "atlas" && file && fs.existsSync(file) ? fs.statSync(file).size : 0;
    tails.set(name, t = { file, offset: start, partial: "" });
  }
  if (!file || !fs.existsSync(file)) return;
  const size = fs.statSync(file).size;
  if (size < t.offset) { t.offset = 0; t.partial = ""; }
  if (size === t.offset) return;
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(size - t.offset);
  fs.readSync(fd, buf, 0, buf.length, t.offset);
  fs.closeSync(fd);
  t.offset = size;
  const lines = (t.partial + buf.toString("utf8")).split("\n");
  t.partial = lines.pop();
  for (const l of lines) {
    if (!l.trim()) continue;
    try { for (const e of toEvents(JSON.parse(l))) push(e); } catch {}
  }
}
const deptBusy = new Map();   // 部門 → 上次看到的狀態 { busy, chat }；只在變化時發事件，所以 server 重啟、程式被砍都會收斂到正確狀態
function pollDept(d) {
  const run = path.join(RUNTIME, "depts", d), lock = path.join(run, "lock");
  const busy = lockAlive(lock), prev = deptBusy.get(d) ?? { busy: false, chat: false };
  if (busy !== prev.busy) {
    const chat = busy && readId(path.join(lock, "kind")) === "chat";   // ./dept chat：老闆直接在跟這個部門聊
    deptBusy.set(d, { busy, chat });
    const ts = new Date().toISOString();
    push(busy ? { kind: "dept_busy", agent: d, value: true, chat, desc: chat ? "跟老闆直接對話" : short(firstLine(readId(path.join(lock, "task")) || ""), 60), ts }
              : { kind: "dept_busy", agent: d, value: false, chat: prev.chat, ok: prev.chat || lastResultOk(run), ts });
  }
  const id = readId(path.join(ROOT, "agents", d, ".session-id"));
  follow(d, id && path.join(projOf(path.join(ROOT, "agents", d)), `${id}.jsonl`), o => deptEvents(d, o));
}
function poll() {
  const id = process.env.OFFICE_SESSION_ID || readId(path.join(ROOT, ".session-id"));
  follow("atlas", id && path.join(PROJ, `${id}.jsonl`), derive);
  DEPTS.forEach(pollDept);
}
setInterval(poll, 500);
poll();

// tmux 裡的 atlas session 還在不在
setInterval(() => execFile("tmux", ["has-session", "-t", TMUX], err => {
  const now = !err;
  if (now !== online) { online = now; push({ kind: "online", value: online, ts: new Date().toISOString() }); }
}), 3000);

// ---------- 靜態檔：Range（Safari 播 <audio> 一定要 206；Chrome 拖進度也要） ----------
// 單一區段 bytes=a-b／a-／-n。回 { start, end } 或 "unsatisfiable"（416）；語法不對、多區段、沒有 Range → null（照常 200 全檔）
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  const a = m[1] === "" ? null : Number(m[1]), b = m[2] === "" ? null : Number(m[2]);
  if ((a !== null && !Number.isSafeInteger(a)) || (b !== null && !Number.isSafeInteger(b))) return null;
  if (a === null) return b === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(0, size - b), end: size - 1 };   // 最後 b bytes
  if (a >= size || (b !== null && a > b)) return "unsatisfiable";
  return { start: a, end: b === null ? size - 1 : Math.min(b, size - 1) };   // 終點超過檔尾就截斷
}
// 送檔一律用 pipeline：client 中途斷線時會關掉讀檔串流（.pipe 只 unpipe，fd 會一直開著）；讀檔出錯時也會關掉回應，不讓 server 掛掉
const streamTo = (res, rs) => pipeline(rs, res, () => {});
export function sendFile(req, res, f, headers) {
  // 先開檔再送 header：檔案在檢查之後不見或讀不了 → 乾淨的 500；傳到一半才出錯 → 斷線
  let fd; try { fd = fs.openSync(f, "r"); } catch { return res.writeHead(500).end(); }
  const size = fs.fstatSync(fd).size, r = parseRange(req.headers.range, size);
  headers = { ...headers, "Accept-Ranges": "bytes" };
  if (r === "unsatisfiable") { fs.closeSync(fd); return res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` }).end(); }
  if (r) res.writeHead(206, { ...headers, "Content-Range": `bytes ${r.start}-${r.end}/${size}`, "Content-Length": r.end - r.start + 1 });
  else res.writeHead(200, { ...headers, "Content-Length": size });
  streamTo(res, fs.createReadStream(null, { fd, ...(r || {}) }));
}

// ---------- 績效分頁 API（數字的定義見 kpi.mjs） ----------
const sendJson = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(body));
function kpiGet(req, res) {
  const q = new URL(req.url, "http://127.0.0.1").searchParams, now = nowMs();
  const range = q.get("range") || "week", start = q.get("start");
  if (range !== "week" && range !== "month") return sendJson(res, 400, { error: "range 要是 week 或 month" });
  if (start !== null && !validPeriod(range, start, now)) return sendJson(res, 400, { error: "start 不是可用的期間第一天" });
  try { sendJson(res, 200, kpiReport(RUNTIME, now, range, start)); }
  catch (e) { sendJson(res, 500, { error: e.message }); }
}
// 存分數：只收本機頁面送來的 JSON（Origin 要完全等於這個 server 的網址；Host 已由 isLocalHost 擋過）
const KPI_BODY_MAX = 16 * 1024;
function kpiPut(req, res) {
  // PUT 一定會先發 CORS preflight，別的網站送不過來；有帶 Origin 就要是這個 server（跟傳訊息用同一個檢查）
  if (req.headers.origin !== undefined && !sameOrigin(req)) return sendJson(res, 403, { error: "Origin 不允許" });
  if ((req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json") return sendJson(res, 400, { error: "Content-Type 要是 application/json" });
  const chunks = []; let size = 0, done = false;
  req.on("data", c => {
    if (done) return;
    size += c.length;
    if (size > KPI_BODY_MAX) { done = true; chunks.length = 0; sendJson(res, 413, { error: "body 太大" }); return; }   // 之後的資料丟掉不存
    chunks.push(c);
  });
  req.on("end", () => {
    if (done) return;
    let b; try { b = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return sendJson(res, 400, { error: "body 不是 JSON" }); }
    const err = scoreError(b, nowMs());
    if (err) return sendJson(res, 400, { error: err });
    const updated_at = localIso(Date.now(), true);   // 用真的時間（OFFICE_NOW 固定時，改分數也要看得出有更新）
    try { writeScore(path.join(RUNTIME, "kpi", "scores.json"), `${b.range}:${b.start}`, b.person, { score: b.score, comment: b.comment, updated_at }); }
    catch (e) { return sendJson(res, e.status || 500, { error: e.message }); }
    sendJson(res, 200, { updated_at });
  });
}

// 只接受本機網址：擋掉 DNS rebinding（惡意網頁把自己的網域指到 127.0.0.1 來讀事件流）
const isLocalHost = h => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h || "");

// ---------- 辦公室互動：點員工看資訊卡、傳訊息給員工 ----------
// 傳訊息會讓全權限的 agent 開始工作，所以寫入請求一定要確定是辦公室頁面自己發的（防 CSRF）：
// 1. 一定要帶自訂標頭 X-Office 與 JSON 內容：別的網站要這樣送，瀏覽器會先發 CORS preflight，這裡不回允許，請求就被擋下
// 2. Origin 必須就是這個 server（瀏覽器的 POST 一定帶 Origin）；Sec-Fetch-Site 有帶就必須是 same-origin
// Origin 是不是就是這個 server（Host 已由 isLocalHost 擋過）；Sec-Fetch-Site 有帶就必須是 same-origin
export function sameOrigin(req) {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin") return false;
  try {
    const o = new URL(req.headers.origin || ""), port = (req.headers.host || "").split(":")[1] || "80";
    return o.protocol === "http:" && isLocalHost(o.host) && (o.port || "80") === port;   // localhost 與 127.0.0.1 視為同一台
  } catch { return false; }
}
export function officeWrite(req) {
  if (req.method !== "POST" || req.headers["x-office"] !== "1") return false;
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return false;
  return sameOrigin(req);
}
const MSG_MAX = 4000;
function readJson(req, limit = 16 * 1024) {
  return new Promise((ok, bad) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { bad(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { ok(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { bad(e); } });
    req.on("error", bad);
  });
}

// 資訊卡：部門的忙碌狀態、最近派工、最近一次結果
function personInfo(id) {
  if (id === "atlas") return { id, online, sessionId: readId(path.join(ROOT, ".session-id")) };
  const run = path.join(RUNTIME, "depts", id), lock = path.join(run, "lock");
  const busy = lockAlive(lock), label = busy ? readId(path.join(lock, "task")) || "" : "";
  let dispatches = [];
  try {
    dispatches = fs.readFileSync(path.join(run, "dispatches.tsv"), "utf8").trim().split("\n").slice(-5).reverse().map(l => {
      const [at, , task] = l.split("\t");
      return { at, task: short(task && task.startsWith("/") ? firstLine(task) || path.basename(task) : task, 80) };
    });
  } catch {}
  let last = null;
  try {
    const f = fs.readdirSync(run).filter(n => n.endsWith(".json")).sort().pop();
    if (f) {
      const d = JSON.parse(fs.readFileSync(path.join(run, f), "utf8"));
      last = { at: f.replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/, "$1-$2-$3 $4:$5"), ok: !d.is_error, text: short(d.result, 600) };
    }
  } catch {}
  return { id, busy, task: label.startsWith("/") ? short(firstLine(label), 80) : label, sessionId: readId(path.join(ROOT, "agents", id, ".session-id")), dispatches, last };
}

// 傳給部門：寫成訊息檔，用 ./dept ask 在背景跑一輪，回覆用 SSE 推回頁面
function messageDept(dept, text) {
  if (lockAlive(path.join(RUNTIME, "depts", dept, "lock"))) return { code: 409, body: { error: "busy" } };
  const dir = path.join(RUNTIME, "office-messages");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${dept}-${crypto.randomUUID().slice(0, 8)}.md`);
  fs.writeFileSync(file, text);
  push({ kind: "dm", agent: dept, from: "owner", text: short(text, 1000), ts: new Date().toISOString() });
  execFile(path.join(ROOT, "dept"), ["ask", dept, file], { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    const lines = String(stdout || "").split("\n");
    const reply = (lines[0].startsWith("session_key:") ? lines.slice(1) : lines).join("\n").trim();
    const busy = err && err.code === 3;
    push({ kind: "dm", agent: dept, from: dept, ok: !err, ts: new Date().toISOString(),
           text: short(busy ? "我正在處理別的工作，等我做完再傳一次。" : reply || String(stderr || "").trim() || "（沒有回覆）", 2000) });
  });
  return { code: 202, body: { ok: true } };
}

// 傳給 Atlas：打進正在跑的 Atlas（tmux），開頭標【辦公室訊息】讓 Atlas 知道來源；回覆照 session 紀錄顯示
function messageAtlas(text) {
  if (!online) return { code: 503, body: { error: "offline" } };
  const line = "【辦公室訊息】" + text.replace(/\s*\n\s*/g, " ");   // 換行會被當成送出，先攤平
  execFile("tmux", ["send-keys", "-t", `${TMUX}:claude`, "-l", line], err => {
    if (!err) setTimeout(() => execFile("tmux", ["send-keys", "-t", `${TMUX}:claude`, "Enter"], () => {}), 300);
  });
  return { code: 202, body: { ok: true } };
}

// 背景音樂的播放清單：固定的白名單，只回傳磁碟上真的有的檔案。
// 第 3 首是選用的：把自己的音樂放成 assets/music/local/extra.ogg（整個 local/ 資料夾被 .gitignore 排除，不會進 git）。
// 沒有這個檔，清單就是 repo 裡的兩首。
export const MUSIC_TRACKS = [
  ["holizna-poor-but-happy.mp3", "audio/mpeg"],
  ["omfgdude-lofi-hip-hop-loop.ogg", 'audio/ogg; codecs="vorbis"'],
  ["local/extra.ogg", 'audio/ogg; codecs="vorbis"'],   // 本機限定
];
export const musicTracks = (dir = path.join(HERE, "assets", "music")) =>
  MUSIC_TRACKS.filter(([f]) => { try { return fs.statSync(path.join(dir, f)).isFile(); } catch { return false; } })
    .map(([file, type]) => ({ url: "/assets/music/" + file.split("/").map(encodeURIComponent).join("/"), type }));

async function api(req, res, url) {
  if (url.pathname === "/api/music" && req.method === "GET") return sendJson(res, 200, { tracks: musicTracks() });
  if (url.pathname === "/api/person" && req.method === "GET") {
    const id = url.searchParams.get("id");
    if (id !== "atlas" && !DEPTS.includes(id)) return sendJson(res, 404, { error: "unknown" });
    return sendJson(res, 200, personInfo(id));
  }
  if (url.pathname === "/api/message") {
    if (!officeWrite(req)) return sendJson(res, 403, { error: "forbidden" });
    let body;
    try { body = await readJson(req); } catch { return sendJson(res, 400, { error: "bad json" }); }
    const to = body?.to, text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text || text.length > MSG_MAX) return sendJson(res, 400, { error: "text" });
    if (to !== "atlas" && !DEPTS.includes(to)) return sendJson(res, 400, { error: "to" });
    const r = to === "atlas" ? messageAtlas(text) : messageDept(to, text);
    return sendJson(res, r.code, r.body);
  }
  return sendJson(res, 404, { error: "not found" });
}

export const server = http.createServer((req, res) => {
  if (!isLocalHost(req.headers.host)) return res.writeHead(403).end();
  if (req.url.split("?")[0] === "/api/kpi" && req.method === "GET") return kpiGet(req, res);
  if (req.url === "/api/kpi/score" && req.method === "PUT") return kpiPut(req, res);
  if (req.url.startsWith("/api/")) {
    let url;
    try { url = new URL(req.url, "http://localhost"); } catch { return res.writeHead(400).end(); }
    return void api(req, res, url).catch(() => sendJson(res, 500, { error: "server" }));
  }
  if (req.url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ kind: "replay", events, online })}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  // 靜態檔：/assets/ → dashboard/assets（辦公室用的 Kenney 模型）；/packs/ → kenney-packs（下載的整套角色包，給圖鑑用）；/runs/ → 各任務的交付物（績效分頁的連結）
  const STATIC = { "/assets/": path.join(HERE, "assets"), "/packs/": path.join(ROOT, "kenney-packs"), "/runs/": path.join(RUNTIME, "runs") };
  const prefix = Object.keys(STATIC).find(p => req.url.startsWith(p));
  if (prefix) {
    let f;
    try { f = path.join(STATIC[prefix], decodeURIComponent(req.url.split("?")[0].slice(prefix.length))); } catch { return res.writeHead(400).end(); }
    if (!f.startsWith(STATIC[prefix] + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404).end();
    if (prefix === "/runs/") {
      // 交付物是 agent 寫的：解開 symlink 後還要在 runs/ 裡；只給純文字／圖片類型，sandbox 讓檔案不能以同源身分跑 script
      let real; try { real = fs.realpathSync(f); } catch { return res.writeHead(404).end(); }
      if (!real.startsWith(fs.realpathSync(STATIC[prefix]) + path.sep)) return res.writeHead(404).end();
      const type = { ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".json": "application/json", ".png": "image/png" }[path.extname(real).toLowerCase()] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" });
      return streamTo(res, fs.createReadStream(real));
    }
    const type = { ".glb": "model/gltf-binary", ".png": "image/png", ".mp3": "audio/mpeg", ".ogg": "audio/ogg" }[path.extname(f).toLowerCase()] || "application/octet-stream";
    return sendFile(req, res, f, { "Content-Type": type, "Cache-Control": "max-age=3600" });
  }
  if (req.url === "/lineup") {   // 角色選單：看全部 Kenney 角色長怎樣
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return streamTo(res, fs.createReadStream(path.join(HERE, "lineup.html")));
  }
  if (req.url === "/" || req.url.startsWith("/?")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return streamTo(res, fs.createReadStream(path.join(HERE, "index.html")));
  }
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1", () => console.log(`辦公室畫面：http://127.0.0.1:${PORT}`));
