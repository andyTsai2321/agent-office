// 辦公室畫面的本機 server（Claude Desktop 版）：讀 Atlas 與各部門 Desktop session 的紀錄（JSONL），轉成事件用 SSE 推給網頁。
// 只綁 127.0.0.1，不連任何外部服務。
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const PORT = Number(process.env.OFFICE_PORT || 4545);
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
  if (file && tails.get(d)?.file !== file) {   // 第一次看到這個 session：看最後一段紀錄判斷他是不是正在回話
    let busy = false;
    for (const o of tailRecords(file)) { if (isTurnStart(o)) busy = true; else if (o.type === "assistant" && o.message?.stop_reason === "end_turn") busy = false; }
    for (const e of busyEvent(d, busy, "處理中", new Date().toISOString())) push(e);
  }
  follow(d, file, o => deptEvents(d, o));
}
const ATLAS_DIR = projOf(path.join(ROOT, "workspace"));   // Atlas 的 Desktop session 開在 workspace/
function poll() {
  follow("atlas", process.env.OFFICE_SESSION_FILE || latest(ATLAS_DIR), derive);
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

export const server = http.createServer((req, res) => {
  if (!isLocalHost(req.headers.host)) return res.writeHead(403).end();
  if (req.url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ kind: "replay", events, online })}\n\n`);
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
    return res.end(JSON.stringify({ departments: readTeam() }));
  }
  if (req.url === "/lineup") {   // 角色選單：看全部 Kenney 角色長怎樣
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return fs.createReadStream(path.join(HERE, "lineup.html")).pipe(res);
  }
  if (req.url === "/" || req.url.startsWith("/?")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return fs.createReadStream(path.join(HERE, "index.html")).pipe(res);
  }
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1", () => console.log(`辦公室畫面：http://127.0.0.1:${PORT}`));
