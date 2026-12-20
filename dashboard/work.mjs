// 辦公室的真資料：頭上泡泡、書架（最近交件）、工作狀態、合作次數。全部從公開版自己的檔案算：
//   派工帳本 runtime/runs/<run>/dispatch-ledger.json（skills/agent-dispatch/scripts/ledger.py 寫的）
//   交件 runtime/runs/<run>/artifacts/
//   糾正 agents/<id>/self-improving/corrections.md
//   context、session 活動：server.mjs 讀 Claude Desktop 的 session 紀錄後傳進來
// 沒有的資料（評分）不編：stars 一律是空的。同步 fs、讀不到就當空的。
import fs from "node:fs";
import path from "node:path";
import { mood, parseCorrections, OPEN, DAY } from "./mood.mjs";
import { planWaits } from "../skills/agent-dispatch/scripts/meeting.mjs";

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const ls = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const ms = s => { const t = Date.parse(s); return Number.isNaN(t) ? null : t; };
const CLOSED_RUN = new Set(["accepted", "accepted_with_notes", "rejected", "cancelled", "artifact_failed", "no_evidence", "transport_failed", "caller_timeout"]);
const DONE = new Set(["accepted", "accepted_with_notes"]);
export const FRESH = 14 * DAY;   // 泡泡只看 14 天內有動靜的任務（很久以前的 blocked 不會一直掛在頭上）

// 所有帳本的任務，攤平成一筆一筆
export function loadTasks(runsDir) {
  const out = [];
  for (const e of ls(runsDir)) {
    if (!e.isDirectory()) continue;
    const runDir = path.join(runsDir, e.name), L = readJson(path.join(runDir, "dispatch-ledger.json"));
    if (!L || !Array.isArray(L.tasks)) continue;
    const planTitle = new Map((readJson(path.join(runDir, "meeting", "plan.json"))?.tasks || []).filter(t => t && typeof t.id === "string" && typeof t.title === "string").map(t => [t.id, t.title]));   // 帳本沒寫 title：退回會議計畫的同 id 任務名（R1 #5）
    for (const t of L.tasks) {
      if (!t || typeof t !== "object" || typeof t.task_id !== "string") continue;
      const history = (Array.isArray(t.state_history) ? t.state_history : []).filter(h => h && typeof h.to === "string").map(h => ({ to: h.to, ts: h.ts, reason: h.reason || "" }));
      out.push({ run_id: L.run_id || e.name, run_open: !CLOSED_RUN.has(L.final_state), runDir, task_id: t.task_id, title: t.title || planTitle.get(t.task_id) || "", state: t.state ?? null,
        reason: t.state_reason || "", worker: t.worker?.executed || t.worker?.planned || null, revision_of: t.revision_of || null, history,
        last: Math.max(...history.map(h => ms(h.ts) ?? -Infinity)),
        artifacts: (Array.isArray(t.expected_artifacts) ? t.expected_artifacts : []).map(a => a?.path).filter(p => typeof p === "string") });
    }
  }
  return out;
}

// 頭上泡泡：卡住 > 做事中 > 等上游（會議計畫的依賴）> 等驗收；只看還沒結案的 run、14 天內有動靜的任務
// waits：planWaits() 給這個人的 [{ task, on: [{ id, owner }] }]
// ★2 任務卡（R1）：另外給 task_id、title、rev（修改中）、reason，畫面自己排；text 留著給資訊卡、名冊用
export function bubbleFor(tasks, now, waits = [], gm = "Atlas") {
  const live = tasks.filter(t => t.run_open && now - t.last <= FRESH).sort((a, b) => b.last - a.last);
  const name = t => `${t.task_id}${t.title ? " " + t.title : ""}`;
  const b = live.find(t => t.state === "blocked");
  if (b) return { kind: "blocked", text: `等老闆拍板 ${b.task_id}：${b.reason || b.title || "沒寫原因"}`, ref: `${b.run_id}/${b.task_id}`, task_id: b.task_id, title: b.title, reason: b.reason };
  const w = live.find(t => OPEN.has(t.state));
  if (w) return { kind: "work", text: (w.state === "revision_required" ? "修改 " : "") + name(w), ref: `${w.run_id}/${w.task_id}`, task_id: w.task_id, title: w.title, rev: w.state === "revision_required" };
  if (waits.length) { const w = waits[0]; return { kind: "wait", text: "等 " + w.on.map(d => `${d.id}（${d.owner}）`).join("、"), wait_on: w.on.map(d => ({ id: d.id, owner: d.owner })), ref: w.task }; }   // 畫面上把 owner id 換成名字
  const s = live.find(t => t.state === "submitted");
  if (s) return { kind: "wait", text: `等 ${gm} 驗收 ${s.task_id}`, ref: `${s.run_id}/${s.task_id}` };
  return null;
}

// 書架：各 run 的 artifacts/ 裡的檔案（兩層內），最新的 n 件；對到帳本的 expected_artifacts 就知道誰交的、有沒有收下
const ASK = new Set(["blocked", "transport_failed", "caller_timeout"]);   // 要老闆出手的狀態（meeting.mjs 的 stuckKind b 同一組）
export function shelf(runsDir, tasks, n = 20) {
  const owner = new Map();
  for (const t of tasks) for (const p of t.artifacts) owner.set(path.resolve(t.runDir, p), t);
  const files = [];
  for (const e of ls(runsDir)) {
    if (!e.isDirectory()) continue;
    const walk = (dir, depth) => { for (const f of ls(dir)) {
      const p = path.join(dir, f.name);
      if (f.isDirectory() && depth < 2) walk(p, depth + 1);
      else if (f.isFile() && !f.name.startsWith(".")) { let st; try { st = fs.statSync(p); } catch { continue; } files.push({ p, run_id: e.name, mtime: st.mtimeMs }); }
    } };
    walk(path.join(runsDir, e.name, "artifacts"), 1);
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, n).map(f => {
    const t = owner.get(f.p);
    return { name: path.basename(f.p), run_id: f.run_id, path: path.relative(path.join(runsDir, f.run_id), f.p).split(path.sep).join("/"), task_id: t?.task_id ?? null, who: t?.worker ?? null, date: new Date(f.mtime).toISOString(), accepted: !!t && DONE.has(t.state) };   // path：給交件預覽（/api/artifact）
  });
}

// 合作次數（近 30 天）：老闆 ↔ 員工 = 派給他的任務數＋老闆在他 session 裡直接說話的次數；同事之間 = 一起出現在同一個 run 的次數
// ponytail: 公開版帳本沒有「誰依賴誰、誰審誰」的欄位，同事之間先用「同一個 run」近似；帳本加了 review_of／depends_on 再改
export function collab(tasks, id, now, directTurns = 0) {
  const since = now - 30 * DAY, first = t => ms(t.history[0]?.ts);
  const mine = tasks.filter(t => t.worker === id && first(t) !== null && first(t) >= since);
  const runs = new Set(mine.map(t => t.run_id)), peers = {};
  for (const t of tasks) if (t.worker && t.worker !== id && runs.has(t.run_id) && first(t) !== null && first(t) >= since) (peers[t.worker] ??= new Set()).add(t.run_id);
  return { month: mine.length + directTurns, tasks: mine.length, direct: directTurns,
    peers: Object.entries(peers).map(([p, s]) => ({ id: p, n: s.size })).sort((a, b) => b.n - a.n || a.id.localeCompare(b.id)) };
}

// 老闆在部門 session 裡直接說的話（不是 Atlas 派工）：近 30 天的 user 紀錄
export function directTurns(records, now) {
  return records.filter(o => o?.type === "user" && !o.isMeta && !o.isSidechain && now - (ms(o.timestamp) ?? -Infinity) <= 30 * DAY).filter(o => {
    const c = o.message?.content, text = typeof c === "string" ? c : Array.isArray(c) ? (c.some(b => b.type === "tool_result") ? null : c.filter(b => b.type === "text").map(b => b.text).join(" ")) : "";
    return text && !text.trimStart().startsWith("<") && !/ATLAS 派工/.test(text);
  }).length;
}

// GET /api/office 的回應。sessions：{ id: { at: 最後活動 ms, ctxK, direct } }，沒有 session 的人不在裡面
export function officeData({ runtime, agentsDir, ids, sessions = {}, now = Date.now(), gm = "Atlas" }) {
  const runsDir = path.join(runtime, "runs"), tasks = loadTasks(runsDir), people = {}, waits = planWaits(runsDir);
  for (const id of ids) {
    const mine = tasks.filter(t => t.worker === id), s = sessions[id] || null;
    let corrections = [];
    try { corrections = parseCorrections(fs.readFileSync(path.join(agentsDir, id, "self-improving", "corrections.md"), "utf8")); } catch {}
    const open = mine.filter(t => t.run_open && OPEN.has(t.state)).length;
    people[id] = {
      session: !!s, onDuty: !!s && (now - s.at <= 30 * 60e3 || open > 0), open,
      bubble: bubbleFor(mine, now, waits[id] || [], gm),
      mood: mood({ tasks: mine, corrections, stars: [], ctxK: s?.ctxK ?? null, now }),
      collab: collab(tasks, id, now, s?.direct ?? 0),
    };
  }
  // 等你處理（R2 ③）：還沒結案的 run 裡，要老闆出手的任務（等你拍板、等你重開 session、等你看一下進度；跟會議膠囊的「等你看」同一組）
  const ask = tasks.filter(t => t.run_open && ASK.has(t.state)).map(t => ({ run_id: path.basename(t.runDir), task_id: t.task_id, title: t.title, worker: t.worker, state: t.state, reason: t.reason, at: t.history.at(-1)?.ts || null }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { now: new Date(now).toISOString(), people, shelf: shelf(runsDir, tasks), ask };
}
