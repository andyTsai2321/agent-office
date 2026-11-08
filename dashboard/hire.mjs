// 招人、換座位、離職的實際寫入（J5 §6）。網頁（server.mjs）和總經理（scripts/team-edit.mjs）都呼叫這裡。
// 每一步失敗都會回復成「什麼都沒改」；只刪自己這次建的東西。不呼叫任何外部指令。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { planOffice, normSeat, validLook, MAX_PEOPLE, MODELS, OUTFIT_COLORS, SKIN_TONES } from "./layout.mjs";
import { HttpError, storePaths, failAt, withLock, readTeamRaw, peopleOf, writeTeam, safeWrite, assertWritable, log } from "./team-store.mjs";

export { HttpError, storePaths };
export const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const RESERVED = new Set(["atlas", "owner"]);
export const ROLE_FILES = ["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md", "HEARTBEAT.md", "TOOLS.md"];
const FIELDS = { name: [1, 24], dept: [1, 16], title: [1, 32], does: [1, 120], not: [0, 120], soul: [0, 200] };
const TEMP_MAX_AGE = 10 * 60_000;

// ---------- 文字 ----------
// 去控制字元；soul 保留換行（最多 5 行），其他欄位換行換成空白
export function cleanText(v, multiline = false) {
  let s = String(v ?? "").replace(/\r\n?/g, "\n");
  s = multiline ? s.split("\n").map(l => l.replace(/\p{Cc}/gu, "").trim()).filter(Boolean).join("\n") : s.replace(/\n/g, " ").replace(/\p{Cc}/gu, "").trim();
  return s;
}
// 寫進 Markdown：| 會拆壞表格、< > 會被當成佔位字 → 換全形
export const md = s => String(s).replace(/\|/g, "｜").replace(/</g, "＜").replace(/>/g, "＞");
const len = s => [...s].length;

function loadRoles(P) {
  try { const r = JSON.parse(fs.readFileSync(P.roles, "utf8")); return Array.isArray(r) ? r.filter(x => x && typeof x.key === "string") : []; } catch { return []; }
}

// 離職區：agents/_離職/<id>-YYYYMMDD（B4 M1：id 本身可能含 -，只去掉結尾的日期）
const goneIds = P => { try { return fs.readdirSync(P.gone).map(n => /^(.+)-\d{8}$/.exec(n)?.[1]).filter(Boolean); } catch { return []; } };
const dirIds = P => { try { return fs.readdirSync(P.agents).filter(n => ID_RE.test(n)); } catch { return []; } };
const exists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };

// ---------- GET /api/hire/options ----------
export function options(P, { readonly = false } = {}) {
  let raw; try { raw = readTeamRaw(P); } catch { raw = { departments: [] }; }
  const L = planOffice(raw.departments), team = peopleOf(raw).map(p => p.id);
  const ctoFree = exists(path.join(P.agents, "cto")) && !team.includes("cto");
  const roles = loadRoles(P).filter(r => r.key !== "cto" || ctoFree);
  return {
    roles, heads: MODELS, bodies: MODELS, outfits: OUTFIT_COLORS, skins: SKIN_TONES,
    seats: {
      islands: L.islands.map(s => ({ id: s.letter, dept: s.depts[0]?.name || null, seats: s.seats.map(q => q.code) })),
      offices: L.seats.filter(q => q.code.startsWith("O-")).map(q => q.code),
      taken: Object.fromEntries(L.seats.filter(q => q.person && !q.code.startsWith("L-")).map(q => [q.code, q.person])),
    },
    ids: [...new Set([...team, ...dirIds(P), ...goneIds(P)])],
    orphans: dirIds(P).filter(id => !team.includes(id) && id !== "cto"),
    full: Object.keys(L.people).length >= MAX_PEOPLE, readonly,
  };
}

// ---------- 驗證（格式；不看目前的名單） ----------
export function validateHire(body, roles) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "格式不對");
  const role = body.role === "custom" ? null : roles.find(r => r.key === body.role && r.key !== "_defaults");
  if (body.role !== "custom" && !role) throw new HttpError(400, "沒有這個職缺");
  const id = typeof body.id === "string" ? body.id : "";
  if (!ID_RE.test(id)) throw new HttpError(400, "id 只能用小寫英文、數字和 -，2 到 24 字");
  if (RESERVED.has(id)) throw new HttpError(400, `id 不能用 ${id}`);
  if (role?.key === "cto" && id !== "cto") throw new HttpError(400, "CTO 的 id 一定是 cto");   // B4 m6
  const out = { role: role?.key || "custom", id };
  for (const [k, [lo, hi]] of Object.entries(FIELDS)) {
    const v = cleanText(body[k], k === "soul");
    if (len(v) < lo || len(v) > hi) throw new HttpError(400, `${k} 要 ${lo} 到 ${hi} 字`);
    if (k === "soul" && v.split("\n").length > 5) throw new HttpError(400, "個性最多 5 行");
    out[k] = v;
  }
  const look = validLook(body.look);
  if (!look) throw new HttpError(400, "外型不在選項裡");
  out.look = look;
  const seat = normSeat(body.seat);
  if (!seat) throw new HttpError(400, "沒有這個座位");
  out.seat = seat; out.office = seat.startsWith("O-");
  if (body.office != null && body.office !== out.office) throw new HttpError(400, "座位和「要獨立辦公室」對不上");   // B4 m7
  return out;
}

// 拿到鎖之後：清掉超過 10 分鐘的暫存資料夾（上次當掉留下的，B4 m1）
function sweepTemps(P) {
  try {
    for (const n of fs.readdirSync(P.agents)) if (n.startsWith(".hire-")) {
      const p = path.join(P.agents, n);
      if (Date.now() - fs.lstatSync(p).mtimeMs > TEMP_MAX_AGE) fs.rmSync(assertWritable(P, p), { recursive: true, force: true });
    }
  } catch { /* 沒有 agents/ */ }
}

// 檢查目前的名單（第 3 步）
function checkFree(P, raw, h) {
  const ppl = peopleOf(raw), L = planOffice(raw.departments);
  if (Object.keys(L.people).length >= MAX_PEOPLE || ppl.length >= MAX_PEOPLE) throw new HttpError(409, `辦公室最多 ${MAX_PEOPLE} 人`);
  if (ppl.some(p => p.id === h.id) || goneIds(P).includes(h.id)) throw new HttpError(409, `已經有 ${h.id} 了，換一個 id`);
  if (h.role === "cto") { if (!fs.statSync(path.join(P.agents, "cto"), { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(409, "找不到 agents/cto"); }
  else if (exists(path.join(P.agents, h.id))) throw new HttpError(409, `已有 agents/${h.id} 資料夾但不在名單上，請總經理處理`);
  const s = L.seats.find(q => q.code === h.seat);   // 只接受畫面上有畫的座位（options 給的值）
  if (!s) throw new HttpError(400, "沒有這個座位");
  if (s.person) throw new HttpError(409, "這個位子剛被坐走了，請重選");
}

// 範本的佔位字 → 內容。line：整行換掉；inline：只換佔位字（J6-r1 對照表）
function fillers(h, role) {
  const bullets = a => (Array.isArray(a) ? a : [a]).map(x => `- ${md(cleanText(x))}`).join("\n");
  const steps = a => (Array.isArray(a) ? a : [a]).map((x, i) => `${i + 1}. ${md(cleanText(x))}`).join("\n");
  return {
    line: {
      "<填：這個人負責的事，條列>": `- ${md(h.does)}`,
      "<填：不負責、要交回 Atlas 的事>": `- ${md(h.not || cleanText(role.not))}`,
      "<填：拿到任務後的步驟>": steps(role.steps),
      "<填：三到四個關鍵字>": md(h.soul || cleanText(role.soul, true)),
      "<填：其他做事的原則，條列>": bullets(role.principles),
      "<填：說話風格>": md(cleanText(role.style)),
      "<填：定期要做的事；沒有就寫「無」>": md(cleanText(role.heartbeat)),
      "<填：例如 網頁搜尋、瀏覽器、測試指令>": bullets(role.tools),
      "<填：這台電腦上這個部門要知道的路徑或指令；沒有就寫「無」>": `- ${md(cleanText(role.local_notes))}`,
    },
    inline: {
      "<填：一個 emoji>": md(cleanText(role.emoji)), "<填：例如 繁體中文>": md(cleanText(role.lang)), "<填：兩三個小習慣或口頭禪>": md(cleanText(role.habit)),
      "<名字>": md(h.name), "<部門>": md(h.dept), "<職稱>": md(h.title), "<id>": h.id,
    },
  };
}
export function fill(text, F) {
  let lines = text.split("\n");
  for (const [ph, v] of Object.entries(F.line)) lines = lines.map(l => (l.includes(ph) ? v : l));
  let s = lines.join("\n");
  for (const [ph, v] of Object.entries(F.inline)) s = s.replaceAll(ph, () => v);   // 用函式：使用者文字裡的 $& 不會被展開（B4 m3）
  return s;
}

// 第 4–6 步：暫存資料夾 → 填好 → 佔名字 → 搬過去。失敗會回復，回傳「怎麼撤銷」
function buildFolder(P, h, role) {
  const tmp = path.join(P.agents, `.hire-${h.id}-${crypto.randomBytes(3).toString("hex")}`), dest = path.join(P.agents, h.id);
  if (path.dirname(path.resolve(dest)) !== path.resolve(P.agents)) throw new HttpError(400, "id 不合法");
  let made = false, moved = false;
  const undo = () => {
    if (moved) { try { fs.renameSync(dest, tmp); } catch { /* 留給下面 */ } }
    if (made && !moved) { try { fs.rmdirSync(dest); } catch { /* 不是空的就不刪 */ } }
    fs.rmSync(assertWritable(P, tmp), { recursive: true, force: true });
  };
  try {
    fs.cpSync(P.template, assertWritable(P, tmp), { recursive: true, verbatimSymlinks: true });
    failAt(4);
    const F = fillers(h, role);
    for (const f of fs.readdirSync(tmp)) {
      const p = path.join(tmp, f);
      if (!f.endsWith(".md") || fs.lstatSync(p).isSymbolicLink()) continue;
      safeWrite(P, p, fill(fs.readFileSync(p, "utf8"), F));
      if (f.endsWith(".example.md")) { const real = path.join(tmp, f.replace(".example.md", ".md")); if (!exists(real)) safeWrite(P, real, fs.readFileSync(p, "utf8")); }   // 同 init-local.sh
    }
    const left = ROLE_FILES.filter(f => exists(path.join(tmp, f)) && /<填[：:]|<名字>|<部門>|<職稱>|<id>/.test(fs.readFileSync(path.join(tmp, f), "utf8")));
    if (left.length) throw new Error(`範本還有沒填的佔位字：${left.join("、")}`);
    failAt(5);
    try { fs.mkdirSync(dest); made = true; } catch (e) { if (e.code === "EEXIST") throw new HttpError(409, `已經有 ${h.id} 了，換一個 id`); throw e; }   // 先佔名字（B4 m2）
    fs.renameSync(tmp, dest); moved = true;   // 搬到自己剛建的空資料夾上
    failAt(6);
  } catch (e) { undo(); throw e; }
  return undo;
}

function addToTeam(raw, h, now) {
  const person = { id: h.id, name: h.name, title: h.title, does: h.does, look: h.look, seat: h.seat, office: h.office, hired_at: now };
  let d = raw.departments.find(x => x && typeof x === "object" && x.name === h.dept && Array.isArray(x.people));
  if (!d) raw.departments.push(d = { name: h.dept, people: [] });
  d.people.push(person);
}

// ---------- POST /api/hire（也給 team-edit.mjs add 用） ----------
export function hire(P, body, { owner = "web", now = new Date().toISOString() } = {}) {
  const roles = loadRoles(P), h = validateHire(body, roles);
  const role = roles.find(r => r.key === h.role) || roles.find(r => r.key === "_defaults") || {};
  return withLock(P, owner, () => {
    sweepTemps(P);
    const raw = readTeamRaw(P);
    checkFree(P, raw, h);
    const undo = h.role === "cto" ? () => {} : buildFolder(P, h, role);   // CTO：資料夾已經在，不動角色檔（G4）
    try { addToTeam(raw, h, now); writeTeam(P, raw); } catch (e) { undo(); throw e; }
    log(P, { action: "hire", by: owner, id: h.id, seat: h.seat, ok: true });
    return { id: h.id, say: `幫 ${h.name} 做新人訓練` };
  });
}

// ---------- POST /api/seat ----------
export function moveSeat(P, body, { owner = "web" } = {}) {
  if (!body || typeof body !== "object" || !ID_RE.test(body.id || "")) throw new HttpError(400, "id 不對");
  const seat = normSeat(body.seat);
  if (!seat) throw new HttpError(400, "沒有這個座位");
  const office = seat.startsWith("O-");
  if (body.office != null && body.office !== office) throw new HttpError(400, "座位和「要獨立辦公室」對不上");
  return withLock(P, owner, () => {
    const raw = readTeamRaw(P), p = peopleOf(raw).find(x => x.id === body.id);
    if (!p) throw new HttpError(404, `名單上沒有 ${body.id}`);
    const s = planOffice(raw.departments).seats.find(q => q.code === seat);
    if (!s) throw new HttpError(400, "沒有這個座位");
    if (s.person) throw new HttpError(409, "這個位子剛被坐走了，請重選");
    p.seat = seat; p.office = office;
    writeTeam(P, raw);
    log(P, { action: "seat", by: owner, id: p.id, seat, ok: true });
    return { id: p.id, seat };
  });
}

// ---------- 離職（只給 team-edit.mjs；網頁 v1 不做）：資料夾搬到 agents/_離職/<id>-YYYYMMDD，從名單移除 ----------
export function removePerson(P, id, { owner = "atlas", today = new Date() } = {}) {
  if (!ID_RE.test(id || "")) throw new HttpError(400, "id 不對");
  return withLock(P, owner, () => {
    const raw = readTeamRaw(P);
    const d = raw.departments.find(x => Array.isArray(x?.people) && x.people.some(p => p?.id === id));
    if (!d) throw new HttpError(404, `名單上沒有 ${id}`);
    const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`, src = path.join(P.agents, id), dest = path.join(P.gone, `${id}-${ymd}`);   // ymd 用本地日期（B5 n3）
    let moved = false, madeGone = false;
    if (id !== "cto" && exists(src)) {   // CTO 的資料夾在 git 裡，不搬，只從名單移除
      if (exists(dest)) throw new HttpError(409, `agents/_離職/${id}-${ymd} 已經存在`);
      if (!exists(P.gone)) { fs.mkdirSync(P.gone); madeGone = true; }
      fs.renameSync(src, assertWritable(P, dest)); moved = true;
    }
    d.people = d.people.filter(p => p?.id !== id);
    if (!d.people.length) raw.departments = raw.departments.filter(x => x !== d);
    try { writeTeam(P, raw); } catch (e) { if (moved) fs.renameSync(dest, src); if (madeGone) fs.rmdirSync(P.gone); throw e; }
    log(P, { action: "remove", by: owner, id, ok: true });
    return { id, moved: moved ? path.relative(P.root, dest) : null };
  });
}
