// team.json 的寫入：鎖、嚴格讀取、原子寫入。網頁（server.mjs 的 /api/hire、/api/seat）和總經理（scripts/team-edit.mjs）共用這一份。
// 規則（J5 §6、§8，B4 M2／M3／m4）：
// - 鎖：team.json.lock 用 "wx" 建；超過 30 秒視為殘留（大家都透過這支程式拿鎖，只會持有幾毫秒）。殘留鎖先 rename 成別的名字再刪，避免刪到別人剛建的新鎖。
// - 讀：寫入前一律用 readTeamRaw，壞掉的檔（解析失敗、departments 不是陣列）直接丟錯，什麼都不寫；在原始物件上改，其他 key、欄位原樣保留。
// - 寫：寫 team.json.tmp、fsync，複製舊檔成 team.json.bak，再 rename 成 team.json。
// - 只寫允許的路徑（safeWrite），不跟著 symlink 走。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; if (extra) this.extra = extra; } }   // extra：例如 { errors: [{ field, msg }] }，會合併進回應
export const STALE_MS = 30_000;

export function storePaths(root, teamFile = path.join(root, "team.json")) {
  return { root, team: teamFile, lock: teamFile + ".lock", bak: teamFile + ".bak", tmp: teamFile + ".tmp",
    agents: path.join(root, "agents"), gone: path.join(root, "agents", "_離職"), template: path.join(root, "agents", "_template"),
    log: path.join(root, "runtime", "hire-log.jsonl"), roles: path.join(root, "templates", "roles.json") };
}

// 錯誤注入（測試用）：NODE_ENV=test 而且有設 OFFICE_ROOT 才生效（B4 m5）
export function failAt(step) {
  if (process.env.NODE_ENV === "test" && process.env.OFFICE_ROOT && process.env.OFFICE_HIRE_FAIL === String(step)) throw new Error(`測試注入的錯誤（第 ${step} 步）`);
}

// ---------- 鎖 ----------
export function withLock(P, owner, fn) {
  const nonce = crypto.randomBytes(8).toString("hex");
  const take = () => { const fd = fs.openSync(P.lock, "wx"); fs.writeSync(fd, JSON.stringify({ owner, pid: process.pid, ts: new Date().toISOString(), nonce })); fs.closeSync(fd); };
  try { take(); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    let age = 0; try { age = Date.now() - fs.statSync(P.lock).mtimeMs; } catch { /* 剛好被放掉 */ }
    if (age <= STALE_MS) throw new HttpError(409, "有人正在改名單，稍後再試");
    // 殘留鎖：先 rename 走，再確認搬走的真的是舊的（B5 n4）。兩個程序同時判定殘留時，後到的那個可能搬到對方剛建的新鎖：
    // 這時 mtime 是新的 → 搬回去、回 409。仍有極小的空檔（搬回去之前對方剛好要放鎖），因為鎖只持有幾毫秒，接受。
    const moved = `${P.lock}.stale-${nonce}`;
    try {
      fs.renameSync(P.lock, moved);
      if (Date.now() - fs.statSync(moved).mtimeMs <= STALE_MS) { try { fs.renameSync(moved, P.lock); } catch { fs.rmSync(moved, { force: true }); } throw new HttpError(409, "有人正在改名單，稍後再試"); }
      fs.unlinkSync(moved);
    } catch (e2) { if (e2 instanceof HttpError) throw e2; /* 別人先清掉了 */ }
    try { take(); } catch (e2) { if (e2.code === "EEXIST") throw new HttpError(409, "有人正在改名單，稍後再試"); throw e2; }
  }
  try { return fn(); } finally {
    try { if (JSON.parse(fs.readFileSync(P.lock, "utf8")).nonce === nonce) fs.unlinkSync(P.lock); } catch { /* 已經不在 */ }
  }
}

// ---------- 讀 ----------
export function readTeamRaw(P) {
  let raw;
  try { raw = fs.existsSync(P.team) ? JSON.parse(fs.readFileSync(P.team, "utf8")) : { departments: [] }; }
  catch { throw new HttpError(500, "team.json 格式壞了，什麼都沒改。請總經理先修好 team.json"); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.departments)) throw new HttpError(500, "team.json 格式不對（departments 不是陣列），什麼都沒改");
  return raw;
}
export const peopleOf = raw => raw.departments.flatMap(d => (d && typeof d === "object" && Array.isArray(d.people) ? d.people : []).filter(p => p && typeof p === "object"));

// ---------- 只寫允許的地方，不跟 symlink ----------
function allowed(P, p) {
  const rel = path.relative(P.root, p).split(path.sep);
  if (rel[0] === ".." || path.isAbsolute(path.relative(P.root, p))) return false;
  if ([P.team, P.bak, P.tmp, P.lock, P.log].includes(p)) return true;
  return rel[0] === "agents" && rel.length >= 2 && (rel[1].startsWith(".hire-") || /^[a-z][a-z0-9-]{1,23}$/.test(rel[1]) || rel[1] === "_離職");
}
export function assertWritable(P, p) {
  p = path.resolve(p);
  if (!allowed(P, p)) throw new Error(`不允許寫入 ${p}`);
  const dir = fs.realpathSync(path.dirname(p)), root = fs.realpathSync(P.root);
  if (dir !== root && !dir.startsWith(root + path.sep)) throw new Error(`父資料夾在專案外面：${p}`);
  try { if (fs.lstatSync(p).isSymbolicLink()) throw new Error(`不寫 symlink：${p}`); } catch (e) { if (e.code !== "ENOENT") throw e; }
  return p;
}
export function safeWrite(P, p, text, { append = false, sync = false } = {}) {
  p = assertWritable(P, p);
  const fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | (append ? fs.constants.O_APPEND : fs.constants.O_TRUNC), 0o644);
  try { fs.writeSync(fd, text); if (sync) fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

// ---------- 寫 team.json（原子） ----------
export function writeTeam(P, raw) {
  fs.mkdirSync(path.dirname(P.team), { recursive: true });
  safeWrite(P, P.tmp, JSON.stringify(raw, null, 2) + "\n", { sync: true });
  try { failAt(7); if (fs.existsSync(P.team)) safeWrite(P, P.bak, fs.readFileSync(P.team)); }   // 備份放在最後才寫：失敗時連 .bak 都不留
  catch (e) { fs.rmSync(P.tmp, { force: true }); throw e; }
  fs.renameSync(P.tmp, P.team);
}

export function log(P, rec) {
  try { failAt(8); fs.mkdirSync(path.dirname(P.log), { recursive: true }); safeWrite(P, P.log, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + "\n", { append: true }); }
  catch (e) { console.warn("hire-log 沒寫進去：" + e.message); }
}
