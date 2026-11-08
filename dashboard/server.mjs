// 辦公室畫面的本機 server（Claude Desktop 版）：讀 Atlas 與各部門 Desktop session 的紀錄（JSONL），轉成事件用 SSE 推給網頁。
// 只綁 127.0.0.1，不連任何外部服務。
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { officeData, directTurns } from "./work.mjs";
import { meetingView } from "../skills/agent-dispatch/scripts/meeting.mjs";
import { hire, moveSeat, options, storePaths, HttpError } from "./hire.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.OFFICE_ROOT ? path.resolve(process.env.OFFICE_ROOT) : path.dirname(HERE);   // 測試用：整個專案根目錄指到暫存資料夾
const PORT = Number(process.env.OFFICE_PORT || 4545);
const RUNTIME = process.env.OFFICE_RUNTIME ? path.resolve(process.env.OFFICE_RUNTIME) : path.join(ROOT, "runtime");   // 測試用：指到 fixture
const KEEP = 200;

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

// 「查筆記庫」：讀檔類工具（Read、Grep、Glob）都算；Bash 不算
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
    if (text && !text.trimStart().startsWith("<")) return [{ kind: "prompt", from: "Desktop", text: short(text, 400), ts }];
    return [];
  }
  if (o.type === "assistant" && Array.isArray(c)) {
    const out = [];
    for (const b of c) {
      if (b.type === "thinking") out.push({ kind: "thinking", ts });
      else if (b.type === "text" && b.text.trim()) out.push({ kind: "text", text: short(b.text, 160), ts });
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

// ---------- 卡住泡泡：Atlas 在等權限／等老闆 ----------
// 判斷規則搬自 pixel-agents（https://github.com/pixel-agents-hq/pixel-agents，MIT License，Copyright (c) pixel-agents contributors）
//   server/src/transcriptParser.ts、timerManager.ts、constants.ts：PERMISSION_TIMER_DELAY_MS = 7000、TEXT_IDLE_DELAY_MS = 5000、
//   permissionExemptTools = Task／Agent／AskUserQuestion。只搬規則，沒搬它的 timer 架構：這裡每次 poll 用時間差算。
// 多加一條：session 的 permission-mode 是 bypassPermissions 就不會等權限，不判「等權限」。
export const PERMISSION_WAIT_MS = 7000, TEXT_IDLE_MS = 5000;
const PERM_EXEMPT = new Set(["Task", "Agent", "AskUserQuestion"]);
export const newWait = () => ({ pending: new Map(), text: false, at: 0, bypass: false });
// 吃一筆 jsonl 紀錄，更新等待狀態（at = 這筆的時間，ms）
export function trackWait(w, o, at) {
  if (!o || o.isSidechain) return w;
  if (o.type === "permission-mode") { w.bypass = o.permissionMode === "bypassPermissions"; return w; }
  const c = o.message?.content;
  if (o.type === "assistant" && Array.isArray(c)) {
    const tools = c.filter(b => b.type === "tool_use");
    if (tools.length) { for (const b of tools) w.pending.set(b.id, b.name); w.text = false; }
    else if (c.some(b => b.type === "text" && b.text?.trim())) w.text = true;
    else return w;   // 只有 thinking：不算動靜的終點
    w.at = at;
  } else if (o.type === "user" && !o.isMeta) {
    const results = Array.isArray(c) ? c.filter(b => b.type === "tool_result") : [];
    if (results.length) for (const b of results) w.pending.delete(b.tool_use_id);
    else { w.pending.clear(); w.text = false; }   // 新的一句話：新的一輪
    w.at = at;
  }
  return w;
}
// "perm"（有非豁免工具超過 7 秒沒結果）、"owner"（最後是文字回覆、5 秒沒動靜）、null（正常）
export function waitState(w, now) {
  if (!w.bypass && [...w.pending.values()].some(n => !PERM_EXEMPT.has(n)) && now - w.at >= PERMISSION_WAIT_MS) return "perm";
  if (w.text && !w.pending.size && now - w.at >= TEXT_IDLE_MS) return "owner";
  return null;
}
const atlasWait = { file: null, w: newWait(), value: null };
function pollWait(file) {
  const v = file ? waitState(atlasWait.w, Date.now()) : null;
  if (v !== atlasWait.value) { atlasWait.value = v; push({ kind: "wait", value: v, ts: new Date().toISOString() }); }
}

// ---------- 部門 context 大小（K tokens）：最後一筆主對話 assistant 紀錄的 input + cache_read + cache_creation ----------
export function ctxK(records) {
  for (let i = records.length - 1; i >= 0; i--) {
    const o = records[i], u = o?.message?.usage;
    if (o?.type !== "assistant" || o.isSidechain || !u) continue;
    return Math.round(((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)) / 1000);
  }
  return null;
}

// Desktop 版：部門是側欄裡一直開著的 session。收到一則訊息（user 紀錄）就是開工，回完（end_turn）就是交卷
const isTurnStart = o => o?.type === "user" && !o.isMeta && !o.isSidechain
  && !(Array.isArray(o.message?.content) && o.message.content.some(b => b.type === "tool_result"));
const textOf = o => { const c = o.message?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.filter(b => b.type === "text").map(b => b.text).join(" ") : ""; };
const deptBusy = new Map();   // 部門 → 上次發出的忙碌狀態；只在變化時發事件
function busyEvent(agent, value, desc, ts) {
  if ((deptBusy.get(agent) ?? false) === value) return [];
  deptBusy.set(agent, value);
  return [value ? { kind: "dept_busy", agent, value, desc, ts } : { kind: "dept_busy", agent, value, ok: true, ts }];
}
export function deptEvents(agent, o) {
  const ts = o.timestamp || new Date().toISOString();
  if (isTurnStart(o)) return busyEvent(agent, true, short(textOf(o).replace(/<[^>]+>/g, " ").replace(/^\s*ATLAS 派工（[^）]*）/, ""), 60) || "處理訊息", ts);
  return derive(o).flatMap(e => e.kind === "tool" ? [{ kind: "dept_tool", agent, name: e.name, summary: e.summary, vault: e.vault, ts: e.ts }]
    : e.kind === "done" ? busyEvent(agent, false, "", ts) : []);
}
export const resetDeptBusy = () => deptBusy.clear();   // 測試用

// 每個資料夾最新的 session 紀錄就是目前那個 session（Desktop 不會告訴我們 session id）
function latest(dir) {
  try {
    return fs.readdirSync(dir).filter(n => n.endsWith(".jsonl")).map(n => path.join(dir, n))
      .reduce((a, f) => (!a || fs.statSync(f).mtimeMs > fs.statSync(a).mtimeMs ? f : a), null);
  } catch { return null; }
}
function tailRecords(file, bytes = 256 * 1024) {
  try {
    const size = fs.statSync(file).size, fd = fs.openSync(file, "r"), buf = Buffer.alloc(Math.min(size, bytes));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length); fs.closeSync(fd);
    return buf.toString("utf8").split("\n").flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
  } catch { return []; }
}

// 跟著 session 檔讀新增的行：Atlas 一份，每個部門各一份（部門以自己的工作區為 cwd，紀錄在另一個 projects 資料夾）
// 部門名單：Atlas 建部門時寫進 <專案根目錄>/team.json；每次輪詢重讀，新部門不用重開 server
const TEAM_FILE = process.env.OFFICE_TEAM_FILE || path.join(ROOT, "team.json");   // 測試用：指到 fixture
// 總經理的名字：workspace/IDENTITY.md 表格的「名字」那一列（使用者自己取；沒有就讀範本，再沒有就是 Atlas）
const IDENTITY_FILE = process.env.OFFICE_IDENTITY_FILE || path.join(ROOT, "workspace", "IDENTITY.md");
export function gmName(file = IDENTITY_FILE) {
  for (const f of [file, file.replace(/\.md$/, ".example.md")]) {
    try { const m = fs.readFileSync(f, "utf8").match(/^\|\s*名字\s*\|\s*([^|\n]{1,24}?)\s*\|/m); if (m && !/^<填/.test(m[1])) return m[1].replace(/[<>&"]/g, ""); } catch {}
  }
  return "Atlas";
}
export function readTeam() {
  // 壞掉的 team.json（語法錯、departments 不是陣列、裡面混了 null）一律當成「沒有部門」或略過那一筆，不讓頁面跟著壞
  try { const d = JSON.parse(fs.readFileSync(TEAM_FILE, "utf8")).departments; return Array.isArray(d) ? d.filter(x => x && typeof x === "object") : []; } catch { return []; }
}
const deptIds = () => [...new Set(readTeam().flatMap(d => Array.isArray(d.people) ? d.people : []).map(p => p?.id).filter(id => /^[a-z0-9-]+$/.test(id || "")))];
// Claude Code（CLI 和 Desktop 都一樣）把 session 的 cwd 每個非英數字元換成 "-" 當資料夾名稱（2026-11-03 實測：172 個 Desktop session，加上含中文、空白、｜ 的路徑）
export const projOf = cwd => path.join(os.homedir(), ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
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
function pollDept(d) {
  const file = latest(projOf(path.join(ROOT, "agents", d)));
  if (file && tails.get(d)?.file !== file) {   // 第一次看到這個 session：通知畫面馬上重讀（新人訓練完 5 秒內變亮），再看最後一段紀錄判斷他是不是正在回話
    push({ kind: "session", agent: d, ts: new Date().toISOString() });
    let busy = false;
    for (const o of tailRecords(file)) { if (isTurnStart(o)) busy = true; else if (o.type === "assistant" && o.message?.stop_reason === "end_turn") busy = false; }
    for (const e of busyEvent(d, busy, "處理中", new Date().toISOString())) push(e);
  }
  follow(d, file, o => deptEvents(d, o));
}
const ATLAS_DIR = projOf(path.join(ROOT, "workspace"));   // Atlas 的 Desktop session 開在 workspace/
function poll() {
  const file = process.env.OFFICE_SESSION_FILE || latest(ATLAS_DIR);
  if (atlasWait.file !== file) Object.assign(atlasWait, { file, w: newWait() });
  follow("atlas", file, o => (trackWait(atlasWait.w, o, Date.parse(o?.timestamp) || Date.now()), derive(o)));
  pollWait(file);
  deptIds().forEach(pollDept);
}
setInterval(poll, 500);
poll();

// Desktop 版沒有常駐程式可查：找得到 Atlas 的 session 紀錄就算在線
setInterval(() => {
  const now = !!(process.env.OFFICE_SESSION_FILE || latest(ATLAS_DIR));
  if (now !== online) { online = now; push({ kind: "online", value: online, ts: new Date().toISOString() }); }
}, 3000);

// 只接受本機網址：擋掉 DNS rebinding（惡意網頁把自己的網域指到 127.0.0.1 來讀事件流）
const isLocalHost = h => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h || "");


// ---------- 寫入（招人、換座位；J5 §8）----------
// 預設開啟；OFFICE_READONLY=1 關掉。寫入的 API 三道 CSRF 檢查都要過：Origin 完全相等、Content-Type 是 application/json（跨站要先預檢，
// 我們不回任何 CORS 標頭）、X-Office-Token（每次啟動隨機產生，只放在 / 回傳的 HTML 裡）。body 上限 16 KB。
const READONLY = process.env.OFFICE_READONLY === "1";
const TOKEN = crypto.randomBytes(32).toString("hex");
const STORE = storePaths(ROOT, TEAM_FILE);
const BODY_MAX = 16 * 1024;
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const sameToken = t => { const a = Buffer.from(String(t || "")), b = Buffer.from(TOKEN); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const json = (res, status, obj, extra = {}) => res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }).end(JSON.stringify(obj));
function writeApi(req, res, fn) {
  if (req.method !== "POST") return json(res, 405, { error: "只接受 POST" }, { Allow: "POST" });
  if (READONLY) return json(res, 403, { error: "這個辦公室設成唯讀（OFFICE_READONLY=1）" });
  const deny = () => json(res, 403, { error: `請從 http://localhost:${PORT} 開辦公室再試` });
  if (!ORIGINS.has(req.headers.origin)) return deny();
  if (!sameToken(req.headers["x-office-token"])) return deny();
  if (String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json") return json(res, 415, { error: "Content-Type 要是 application/json" });
  const chunks = []; let size = 0, over = false;
  req.on("data", c => {
    if (over) return;
    size += c.length;
    if (size > BODY_MAX) {   // 先回 413 再斷線（B4 m11）
      over = true; req.pause();
      res.on("finish", () => req.destroy());
      return json(res, 413, { error: "資料太大（上限 16 KB）" }, { Connection: "close" });
    }
    chunks.push(c);
  });
  req.on("end", () => {
    if (over) return;
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "格式不對" }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "格式不對" });
    try { return json(res, 201, fn(body)); }
    catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.message });
      console.error("寫入失敗：", e);
      return json(res, 500, { error: "建檔失敗，什麼都沒改。詳情在 runtime/hire-log.jsonl" });
    }
  });
}

export const server = http.createServer((req, res) => {
  if (!isLocalHost(req.headers.host)) return res.writeHead(403).end();
  if (req.url === "/api/hire") return writeApi(req, res, b => hire(STORE, b, { owner: "web" }));
  if (req.url === "/api/seat") return writeApi(req, res, b => moveSeat(STORE, b, { owner: "web" }));
  if (req.url === "/api/hire/options") return json(res, 200, options(STORE, { readonly: READONLY }));
  if (req.url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ kind: "replay", events, online, wait: atlasWait.value })}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  // 靜態檔：/assets/ → dashboard/assets（辦公室用的 Kenney 模型）；/packs/ → kenney-packs（下載的整套角色包，給圖鑑用）
  const STATIC = { "/assets/": path.join(HERE, "assets"), "/packs/": path.join(ROOT, "kenney-packs") };
  const prefix = Object.keys(STATIC).find(p => req.url.startsWith(p));
  if (prefix) {
    let f;
    try { f = path.join(STATIC[prefix], decodeURIComponent(req.url.split("?")[0].slice(prefix.length))); } catch { return res.writeHead(400).end(); }
    if (!f.startsWith(STATIC[prefix] + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404).end();
    const type = { ".glb": "model/gltf-binary", ".png": "image/png" }[path.extname(f)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "max-age=3600" });
    return fs.createReadStream(f).pipe(res);
  }
  if (req.url === "/team.json") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ departments: readTeam(), gm: { name: gmName() } }));
  }
  if (req.url === "/ctx") {   // 每個部門目前 session 的 context（K）；沒有 session 是 null。資訊卡打開時才讀
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(Object.fromEntries(deptIds().map(d => { const f = latest(projOf(path.join(ROOT, "agents", d))); return [d, f ? ctxK(tailRecords(f)) : null]; }))));
  }
  if (["/layout.mjs", "/avatar.mjs", "/hire-ui.mjs"].includes(req.url)) {   // 版面（瀏覽器和 node 測試共用同一份）、外型組合、招人畫面
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
    return fs.createReadStream(path.join(HERE, req.url.slice(1))).pipe(res);
  }
  if (req.url === "/api/office") {   // 泡泡、書架、工作狀態、合作次數（work.mjs）；頁面每 15 秒讀一次
    const now = Date.now(), sessions = {};
    for (const d of deptIds()) {
      const f = latest(projOf(path.join(ROOT, "agents", d)));
      if (!f) continue;
      const recs = tailRecords(f);
      sessions[d] = { at: fs.statSync(f).mtimeMs, ctxK: ctxK(recs), direct: directTurns(recs, now) };
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    try { return res.end(JSON.stringify(officeData({ runtime: RUNTIME, agentsDir: path.join(ROOT, "agents"), ids: deptIds(), sessions, now, gm: gmName() }))); }
    catch (e) { return res.end(JSON.stringify({ error: String(e.message || e), people: {}, shelf: [] })); }
  }
  if (req.url === "/api/meeting") {   // 最新一場會議（meeting.mjs 寫的 meeting/ 加上帳本）：狀態、主持人、誰在發言、transcript、計畫
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    try { return res.end(JSON.stringify(meetingView(path.join(RUNTIME, "runs")))); } catch (e) { return res.end("null"); }
  }
  if (req.url === "/lineup") {   // 角色選單：看全部 Kenney 角色長怎樣
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return fs.createReadStream(path.join(HERE, "lineup.html")).pipe(res);
  }
  if (req.url === "/" || req.url.startsWith("/?")) {   // token 只放在這裡（meta），不快取
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(path.join(HERE, "index.html"), "utf8").replace("</head>", `<meta name="office-token" content="${READONLY ? "" : TOKEN}">\n</head>`));
  }
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1", () => console.log(`辦公室畫面：http://127.0.0.1:${PORT}`));
