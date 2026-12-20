// 交件預覽、任務詳情（R2 ①②、T3）：唯讀。只能讀 runtime/runs/<run>/artifacts/ 底下的檔案和 run 底下的派工單（task-*.md）。
// 路徑檢查沿用 meeting.mjs 的 safeReadPath：擋 ..、絕對路徑、~、機密檔名（.env、金鑰…）、symlink 跳出去、超過 1MB。純函式：server 和 node 測試共用
import fs from "node:fs";
import path from "node:path";
import { safeReadPath, listMeetings } from "../skills/agent-dispatch/scripts/meeting.mjs";
import { loadTasks } from "./work.mjs";

const RUN_ID = /^[A-Za-z0-9_-]+$/;
// 辦公室裡預覽得了的檔案：文字一律用 text/plain 回（不用 text/html，瀏覽器就不會把內容當網頁跑），圖片照類型；SVG 不收（裡面可以有 script）
export const PREVIEW = { ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".json": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
// → { status: 200, type, file } 或 { status: 4xx, msg }
export function artifactFile(runsDir, run, rel) {
  run = String(run ?? ""); rel = String(rel ?? "");
  if (!RUN_ID.test(run)) return { status: 400, msg: "run 不對" };
  const runDir = path.join(runsDir, run);
  if (!fs.existsSync(runDir)) return { status: 404, msg: "沒有這個 run" };
  let root, sub;
  if (rel.startsWith("artifacts/")) { root = path.join(runDir, "artifacts"); sub = rel.slice("artifacts/".length); }   // 根目錄就是 artifacts：symlink 指到 run 裡其他地方也算跳出去
  else if (/^task-[A-Za-z0-9_.-]+\.md$/.test(rel)) { root = runDir; sub = rel; }   // 派工單：帳本 contracts[] 列的那些
  else return { status: 404, msg: "只能看交件（artifacts/）和派工單" };
  const type = PREVIEW[path.extname(sub).toLowerCase()];
  if (!type) return { status: 415, msg: "這種檔案不在辦公室裡預覽" };
  const s = safeReadPath(sub, root);
  if (s.big) return { status: 413, msg: "檔案超過 1MB，不在辦公室裡預覽" };   // 只有真的在 root 底下、不是機密檔才回 413；symlink 指到外面一律 404（審查 office-polish B4 N4）
  if (!s.ok) return { status: 404, msg: "檔案不存在或不能看" };
  return { status: 200, type, file: path.join(fs.realpathSync(root), s.rel) };
}

// 任務詳情（R2 ②）：全部來自帳本。版本＝每份派工單一版；每版的「下一步」＝下一次派工之前最後一個狀態；花了多久＝第一次 sent 到收下（還沒收下就算到現在）
// 不放 token、Steps（帳本沒有這些資料，J1）
const DONE = new Set(["accepted", "accepted_with_notes"]);
export function taskDetail(runsDir, run, taskId, now = Date.now()) {
  if (!RUN_ID.test(String(run ?? "")) || typeof taskId !== "string" || !/^[A-Za-z0-9_.-]{1,40}$/.test(taskId)) return null;
  const all = loadTasks(runsDir), t = all.find(x => path.basename(x.runDir) === run && x.task_id === taskId) || all.find(x => x.run_id === run && x.task_id === taskId);   // 資料夾名（書架）或帳本的 run_id（頭上任務卡的 ref）
  if (!t) return null;
  let L = null; try { L = JSON.parse(fs.readFileSync(path.join(t.runDir, "dispatch-ledger.json"), "utf8")); } catch {}
  const raw = (L?.tasks || []).find(x => x?.task_id === taskId) || {};
  const contracts = (Array.isArray(raw.contracts) ? raw.contracts : raw.contract ? [raw.contract] : []).filter(c => typeof c === "string");
  let plan = null; try { plan = JSON.parse(fs.readFileSync(path.join(t.runDir, "meeting", "plan.json"), "utf8")); } catch {}
  const sent = t.history.map((h, i) => [h, i]).filter(([h]) => h.to === "sent");
  const versions = (contracts.length ? contracts : sent.map(() => null)).map((c, i) => {
    const from = sent[i]?.[1] ?? -1, to = sent[i + 1]?.[1] ?? t.history.length, after = t.history.slice(from + 1, to);
    return { contract: c, sent_at: sent[i]?.[0].ts || null, next: after.length ? after.at(-1) : null };
  });
  const t0 = Date.parse(sent[0]?.[0].ts), done = [...t.history].reverse().find(h => DONE.has(h.to)), t1 = done ? Date.parse(done.ts) : now;
  const files = t.artifacts.map(p => { let st = null; try { st = fs.statSync(path.join(t.runDir, p)); } catch {} return st?.isFile() ? { path: p, size: st.size, kind: PREVIEW[path.extname(p).toLowerCase()]?.startsWith("image/") ? "image" : PREVIEW[path.extname(p).toLowerCase()] ? "text" : "other" } : null; }).filter(Boolean);
  const mtg = listMeetings(runsDir).find(m => m.run_id === path.basename(t.runDir));   // 會議標題跟會議清單同一個來源（meta／request）
  return { run_id: path.basename(t.runDir), meeting: mtg?.title || plan?.title || plan?.goal || L?.objective || "", is_meeting: !!mtg, task_id: t.task_id, title: t.title, worker: t.worker, state: t.state, reason: t.reason,
    history: t.history, versions, files, took: Number.isFinite(t0) ? { from: sent[0][0].ts, to: done?.ts || null, min: Math.max(0, Math.round((t1 - t0) / 60000)) } : null };
}
