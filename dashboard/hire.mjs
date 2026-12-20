// 招人、換座位、離職的實際寫入（J5 §6）。網頁（server.mjs）和總經理（scripts/team-edit.mjs）都呼叫這裡。
// 每一步失敗都會回復成「什麼都沒改」；只刪自己這次建的東西。不呼叫任何外部指令。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { planOffice, normSeat, validLook, DEPT_MAX, MAX_PEOPLE, MODELS, OUTFIT_COLORS, SKIN_TONES } from "./layout.mjs";
import { HttpError, storePaths, failAt, withLock, readTeamRaw, peopleOf, writeTeam, safeWrite, assertWritable, log } from "./team-store.mjs";

export { HttpError, storePaths };
export const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const RESERVED = new Set(["atlas", "owner"]);
export const ROLE_FILES = ["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md", "HEARTBEAT.md", "TOOLS.md"];
export const FIELDS = { name: [1, 24], dept: [1, DEPT_MAX], title: [1, 32], does: [1, 120], not: [0, 120], soul: [0, 200], background: [0, 300] };
// 多行欄位與行數上限；其他欄位的換行會換成空白
export const LINES = { soul: 5, background: 6 };
const LABEL = { soul: "個性", background: "背景" };
const TEMP_MAX_AGE = 10 * 60_000;

// ---------- 文字 ----------
// 去控制字元；multiline（LINES 裡的欄位）保留換行，其他欄位換行換成空白
export function cleanText(v, multiline = false) {
  let s = String(v ?? "").replace(/\r\n?/g, "\n");
  s = multiline ? s.split("\n").map(l => l.replace(/\p{Cc}/gu, "").trim()).filter(Boolean).join("\n") : s.replace(/\n/g, " ").replace(/\p{Cc}/gu, "").trim();
  return s;
}
// 寫進 Markdown：| 會拆壞表格、< > 會被當成佔位字、@ 會被 Claude Code 當成 @路徑 匯入（把別的檔載進部門 context）→ 換全形
export const md = s => String(s).replace(/\|/g, "｜").replace(/</g, "＜").replace(/>/g, "＞").replace(/@/g, "＠");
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
    roles, heads: MODELS,
    depts: [...new Set(raw.departments.filter(d => d && typeof d === "object" && typeof d.name === "string" && d.name.trim()).map(d => d.name.trim()))],   // trim：server 存之前也 trim，前後有空白的部門才對得上（B1 N2）   // 招人卡的部門下拉：team.json 的全部部門，照名單順序（沒人的部門也列）
    bodies: MODELS, outfits: OUTFIT_COLORS, skins: SKIN_TONES,
    seats: {
      islands: L.islands.map(s => ({ id: s.letter, dept: s.depts[0]?.name?.trim() || null, seats: s.seats.map(q => q.code) })),   // dept trim：跟 depts 一樣，招人卡才找得到原本的桌島（審查 hire-tags B1-rev1 R1）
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
    const v = cleanText(body[k], k in LINES);
    if (len(v) < lo || len(v) > hi) throw new HttpError(400, `${k} 要 ${lo} 到 ${hi} 字`);
    if (k in LINES && v.split("\n").length > LINES[k]) throw new HttpError(400, `${LABEL[k]}最多 ${LINES[k]} 行`);
    out[k] = v;
  }
  if (role?.key === "cto" && out.background) throw new HttpError(400, "CTO 已經有自己的人設檔，背景請直接寫進 agents/cto/IDENTITY.md");   // CTO 不建資料夾，背景會寫不進去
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
  if (ppl.some(p => p.id === h.id) || goneIds(P).includes(h.id)) throw new HttpError(409, `已經有 ${h.id} 了，換一個英文代號`);   // 顯示文字跟招人卡一樣叫「英文代號」（B1 N1）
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
      // 背景只寫進 IDENTITY.md，不進 team.json（名單只放辦公室畫面要用的欄位）
      "<填：背景，例如學歷、經歷、專長；沒有就寫「（未填）」>": h.background ? h.background.split("\n").map(l => `- ${md(l)}`).join("\n") : "- （未填）",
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
    try { fs.mkdirSync(dest); made = true; } catch (e) { if (e.code === "EEXIST") throw new HttpError(409, `已經有 ${h.id} 了，換一個英文代號`); throw e; }   // 先佔名字（B4 m2）
    fs.renameSync(tmp, dest); moved = true;   // 搬到自己剛建的空資料夾上
    failAt(6);
  } catch (e) { undo(); throw e; }
  return undo;
}

function addToTeam(raw, h, now) {
  const person = { id: h.id, name: h.name, title: h.title, does: h.does, look: h.look, seat: h.seat, office: h.office, hired_at: now };
  let d = raw.departments.find(x => x && typeof x === "object" && typeof x.name === "string" && x.name.trim() === h.dept && Array.isArray(x.people));   // h.dept 已經 trim 過；team.json 裡前後有空白的同名部門也算同一個（B1 N2）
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

// ---------- 背景：資訊卡看與編輯（hire-background T1 #6） ----------
// 只動 IDENTITY.md 的「## 背景」一節（沒有就加在最後），其他內容一個字都不碰。
// CTO 的 agents/cto/ 是 git 追蹤的公開範本：背景寫到 IDENTITY.local.md（不進 git，CLAUDE.md 有 @IDENTITY.local.md），老闆的私人設定才不會被 commit 出去
export const BG_NOTE = "- 這是人設設定。對老闆說話時可以用這個背景定位自己，但它不是真實的學歷、資歷或執照，不能拿來替建議背書（例如不能說「我有執照，所以建議你買」）。";
const isNote = l => l === BG_NOTE || /^- 這是人設設定。對 ?\S{1,20}? ?說話時可以用這個背景定位自己/.test(l);   // 舊版的說明行寫的是老闆的名字：一樣當成說明，不算背景
const BG_HEAD = /^## 背景(（|\s*$)/;   // 只認「## 背景」「## 背景（…）」；「## 背景故事」是別的節，不能蓋掉（審查 B1 N2）
const bgPath = (P, id) => path.join(P.agents, id, id === "cto" ? "IDENTITY.local.md" : "IDENTITY.md");
function bgSection(text) {   // [開始行, 結束行)；沒有這節回 null
  const lines = text.split("\n"), i = lines.findIndex(l => BG_HEAD.test(l));
  if (i < 0) return null;
  let j = i + 1; while (j < lines.length && !/^#{1,2} /.test(lines[j])) j++;
  return { lines, i, j };
}
export const bgBlock = background => ["## 背景（選填）", "", background ? background.split("\n").map(l => `- ${md(l)}`).join("\n") : "- （未填）", "", BG_NOTE].join("\n");
function bgPerson(P, id) {
  if (!ID_RE.test(String(id ?? ""))) throw new HttpError(400, "id 不對");
  let raw; try { raw = readTeamRaw(P); } catch { raw = { departments: [] }; }
  if (!peopleOf(raw).some(p => p.id === id)) throw new HttpError(404, `名單上沒有 ${id}`);
  const dir = path.join(P.agents, id);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(404, `沒有 agents/${id} 資料夾`);   // lstat：資料夾是 symlink 也不算
  return bgPath(P, id);
}
// GET /api/background?id=…：條列項目（不含人設說明那一行、「（未填）」）
export function readBackground(P, id) {
  const f = bgPerson(P, id);
  let text = ""; try { text = fs.readFileSync(f, "utf8"); } catch { /* 還沒有 */ }
  const sec = bgSection(text);
  const items = sec ? sec.lines.slice(sec.i + 1, sec.j).filter(l => /^- /.test(l) && !isNote(l) && l !== "- （未填）").map(l => l.slice(2)) : [];
  return { id, background: items.join("\n"), file: path.relative(P.root, f).split(path.sep).join("/") };
}
// POST /api/background {id, background}：同招人卡的規則；同一把鎖
export function writeBackground(P, body, { owner = "web" } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "格式不對");
  if (body.background !== undefined && typeof body.background !== "string") throw new HttpError(400, "background 要是字串");
  const v = cleanText(body.background, true), [lo, hi] = FIELDS.background;
  if (len(v) < lo || len(v) > hi) throw new HttpError(400, `背景要 ${lo} 到 ${hi} 字`);
  if (v.split("\n").length > LINES.background) throw new HttpError(400, `背景最多 ${LINES.background} 行`);
  return withLock(P, owner, () => {
    const f = bgPerson(P, body.id);
    let text = ""; try { text = fs.readFileSync(f, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
    const sec = bgSection(text), block = bgBlock(v);
    let out;
    if (sec) { const before = sec.lines.slice(0, sec.i), after = sec.lines.slice(sec.j); out = [...before, ...block.split("\n"), ...(after.length ? ["", ...after] : [""])].join("\n"); }
    else out = (text.trimEnd() ? text.trimEnd() + "\n\n" : "") + block + "\n";
    // 先寫暫存檔再改名：寫到一半中斷，人設檔不會只剩半截（審查 B1 N3）
    const tmp = `${f}.tmp-${crypto.randomBytes(4).toString("hex")}`;
    try { safeWrite(P, tmp, out, { sync: true }); fs.renameSync(tmp, assertWritable(P, f)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    log(P, { action: "background", by: owner, id: body.id, ok: true });
    return readBackground(P, body.id);
  });
}

// ---------- 閒聊台詞：agents/<id>/CHAT.md（hire-background T1 #7） ----------
// 每行一句；空行、# 標題、> 說明、<!-- 註解 --> 都略過（範本 CHAT.example.md 只有說明，招進來的人一開始等於沒有台詞）。只讀這個檔，不碰其他人設
export const CHAT_MAX = 40, CHAT_LEN = 60, CHAT_BYTES = 64 * 1024;
export function readChat(P, id) {
  if (!ID_RE.test(String(id ?? ""))) throw new HttpError(400, "id 不對");
  let raw; try { raw = readTeamRaw(P); } catch { raw = { departments: [] }; }
  if (!peopleOf(raw).some(p => p.id === id)) return { id, lines: [] };
  let text = "";
  try {   // 只讀前 64 KB：40 句 × 60 字綽綽有餘，檔案再大也不會卡住 server（審查 B1 N4）
    const f = path.join(P.agents, id, "CHAT.md");
    if (fs.lstatSync(f).isFile()) { const fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW), buf = Buffer.alloc(CHAT_BYTES); try { text = buf.subarray(0, fs.readSync(fd, buf, 0, CHAT_BYTES, 0)).toString("utf8"); } finally { fs.closeSync(fd); } }
  } catch { /* 沒有檔：用通用台詞 */ }
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^(#|>|<!--)/.test(l))
    .map(l => cleanText(l.replace(/^[-*]\s+/, ""))).filter(Boolean).map(l => ([...l].length > CHAT_LEN ? [...l].slice(0, CHAT_LEN - 1).join("") + "…" : l));
  return { id, lines: lines.slice(0, CHAT_MAX) };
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
    if (s.person && s.person !== p.id) throw new HttpError(409, "這個位子剛被坐走了，請重選");   // 自己現在的位子可以（照樣寫回）（B3 G1）
    p.seat = seat; p.office = office;
    writeTeam(P, raw);
    log(P, { action: "seat", by: owner, id: p.id, seat, ok: true });
    return { id: p.id, seat };
  });
}

// ---------- 組織圖分群（只給 team-edit.mjs group）：部門上的選填欄位 group；"-" 拿掉欄位 ----------
export const GROUP_MAX = 12;
export function setGroup(P, dept, group, { owner = "atlas" } = {}) {
  const name = cleanText(dept), input = String(group ?? "");
  if (!name) throw new HttpError(400, "要寫部門名");
  if (/\p{Cc}/u.test(input)) throw new HttpError(400, "分群不能有換行或控制字元");
  const g = input.trim() === "-" ? null : cleanText(input);
  if (g === "") throw new HttpError(400, "分群不能是空的（要拿掉分群用 -）");
  if (g && len(g) > GROUP_MAX) throw new HttpError(400, `分群最多 ${GROUP_MAX} 個字`);
  return withLock(P, owner, () => {
    const raw = readTeamRaw(P), hit = raw.departments.filter(d => d && typeof d === "object" && typeof d.name === "string" && d.name.trim() === name);
    if (hit.length !== 1) throw new HttpError(hit.length ? 409 : 404, hit.length ? `有 ${hit.length} 個部門叫「${name}」，分不出是哪一個` : `沒有部門叫「${name}」`);
    if (g) hit[0].group = g; else delete hit[0].group;
    writeTeam(P, raw);
    log(P, { action: "group", by: owner, dept: name, group: g, ok: true });
    return { dept: name, group: g };
  });
}

// ---------- 回報線（只給 team-edit.mjs reports-to）：人身上的選填欄位 reports_to＝上司的 id；沒有＝向總經理回報 ----------
export function setReportsTo(P, id, boss, { owner = "atlas" } = {}) {
  const b = String(boss ?? "");   // 不 trim：帶換行、空白的 id 直接擋
  if (!ID_RE.test(id || "")) throw new HttpError(400, "id 不對");
  if (b !== "-" && !ID_RE.test(b)) throw new HttpError(400, "上司的 id 不對（要拿掉回報線用 -）");
  if (b === id) throw new HttpError(400, "不能向自己回報");
  return withLock(P, owner, () => {
    const raw = readTeamRaw(P), people = peopleOf(raw), p = people.find(x => x.id === id);
    if (!p) throw new HttpError(404, `名單上沒有 ${id}`);
    if (b === "-") delete p.reports_to;
    else {
      if (!people.some(x => x.id === b)) throw new HttpError(404, `名單上沒有上司 ${b}`);
      // 從上司往上走：走回 id 就是迴圈。seen 防止名單裡本來就有的迴圈讓這裡跑不完
      for (let cur = b, seen = new Set(); cur && !seen.has(cur); seen.add(cur), cur = people.find(x => x.id === cur)?.reports_to)
        if (cur === id) throw new HttpError(409, `${b} 已經在 ${id} 底下，這樣會變成迴圈`);
      p.reports_to = b;
    }
    writeTeam(P, raw);
    log(P, { action: "reports_to", by: owner, id, reports_to: b === "-" ? null : b, ok: true });
    return { id, reports_to: b === "-" ? null : b };
  });
}

// ---------- 改職稱（只給 team-edit.mjs title）：長度跟招人卡一樣 ----------
export function setTitle(P, id, title, { owner = "atlas" } = {}) {
  if (!ID_RE.test(id || "")) throw new HttpError(400, "id 不對");
  const input = String(title ?? "");
  if (/\p{Cc}/u.test(input)) throw new HttpError(400, "職稱不能有換行或控制字元");
  const t = cleanText(input), [min, max] = FIELDS.title;
  if (len(t) < min || len(t) > max) throw new HttpError(400, `職稱要 ${min}–${max} 個字`);
  return withLock(P, owner, () => {
    const raw = readTeamRaw(P), p = peopleOf(raw).find(x => x.id === id);
    if (!p) throw new HttpError(404, `名單上沒有 ${id}`);
    p.title = t;
    writeTeam(P, raw);
    log(P, { action: "title", by: owner, id, title: t, ok: true });
    return { id, title: t };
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
