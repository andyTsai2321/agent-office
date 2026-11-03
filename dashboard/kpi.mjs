// 「績效」分頁的計算：讀 runtime 裡的派工帳本（ledger）、dept 派工紀錄與交卷結果，照 PRD（runs/20261025-0555-kpi-report/artifacts/prd-kpi-tab.md）§4–§5 算數字。
// 純函式、同步 fs、讀不到就當空的；server.mjs 每次請求現讀現算，node 測試直接 import。
// 時間一律用台北時間（+08:00，台灣沒有夏令時間）。dept 寫的 tsv 與結果檔名是本機時間，前提是這台 Mac 的時區是台北。
import fs from "node:fs";
import path from "node:path";

// 畫面順序（PRD §3）。server 的部門清單也從這裡來，名單只有一份；名字、職稱由前端從 AGENTS 取（Q1）
export const PEOPLE = ["atlas", "dev-agent", "review-agent", "bond", "lucy"];
export const EPOCH = "2026-10-25";            // 只算這天 00:00 之後的派工
// Atlas 建的 run：手寫的 ledger 是 "atlas"；init_ledger.py 沒帶 --created-by 時是預設的 "agent:main"（F2）
export const OFFICE_CREATORS = ["atlas", "agent:main"];
const TZ = 8 * 3600e3, DAY = 864e5, STUCK_MS = DAY, MATCH_MS = 2000;
export const SCORE_MAX = 5, COMMENT_MAX = 1000;

// ---------- 時間 ----------
// "+0800" → "+08:00"；沒有時區的視為台北時間；解析失敗回 null（不讓 NaN 一路傳下去）
export function parseTs(s) {
  if (typeof s !== "string" || !s) return null;
  let t = s.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  if (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)) t += "+08:00";
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}
const ymd = ms => new Date(ms + TZ).toISOString().slice(0, 10);
const dayMs = d => Date.parse(d + "T00:00:00+08:00");
export const localIso = (ms, withMs = false) => new Date(ms + TZ).toISOString().replace(/(\.\d{3})?Z$/, m => (withMs ? m.slice(0, 4) : "") + "+08:00");

export function periodStart(range, ms) {
  const d = new Date(ms + TZ);
  if (range === "month") return ymd(ms).slice(0, 8) + "01";
  return ymd(ms - ((d.getUTCDay() + 6) % 7) * DAY);   // 週一
}
export function nextStart(range, start) {
  if (range === "week") return ymd(dayMs(start) + 7 * DAY);
  const [y, m] = start.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}
const prevStart = (range, start) => periodStart(range, dayMs(start) - DAY);
export const bounds = (range, now) => ({ min: periodStart(range, dayMs(EPOCH)), max: periodStart(range, now) });
export function validPeriod(range, start, now) {
  if (range !== "week" && range !== "month") return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || "") || Number.isNaN(dayMs(start)) || periodStart(range, dayMs(start)) !== start) return false;
  const b = bounds(range, now);
  return start >= b.min && start <= b.max;
}

// ---------- 讀資料 ----------
// dept 的鎖記著 dept 與 claude 的 pid；有一個還活著才算在忙（程式被砍、Mac 重開機留下的鎖不算）。server.mjs 也用這支
export function lockAlive(lock) {
  const pids = ["pid", "claude.pid"].flatMap(f => { try { return [Number(fs.readFileSync(path.join(lock, f), "utf8"))]; } catch { return []; } });
  return pids.some(p => { try { return p > 1 && process.kill(p, 0); } catch (e) { return e.code === "EPERM"; } });
}
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const ls = d => { try { return fs.readdirSync(d); } catch { return []; } };

// dept 的派工紀錄（tsv）配上交卷結果（<stamp>.json，時間 ∈ [tsv−2 秒, tsv]，取最接近的）
function loadDispatches(runtime, depts) {
  const repo = path.dirname(runtime), out = [];
  for (const dept of depts) {
    const dir = path.join(runtime, "depts", dept);
    const results = ls(dir).filter(n => /^\d{8}-\d{6}\.json$/.test(n))
      .map(n => ({ file: path.join(dir, n), t: parseTs(`${n.slice(0, 4)}-${n.slice(4, 6)}-${n.slice(6, 8)}T${n.slice(9, 11)}:${n.slice(11, 13)}:${n.slice(13, 15)}`) }));
    let lockTask = null;   // 正在跑的那件（鎖還活著才算）
    try { if (lockAlive(path.join(dir, "lock"))) lockTask = path.resolve(repo, fs.readFileSync(path.join(dir, "lock", "task"), "utf8").trim()); } catch {}
    let tsv = "";
    try { tsv = fs.readFileSync(path.join(dir, "dispatches.tsv"), "utf8"); } catch {}
    for (const line of tsv.split("\n")) {
      const [when, , task] = line.split("\t");
      const t = parseTs(when);
      if (t === null || !task) continue;
      const file = path.resolve(repo, task.trim());   // 舊資料有相對路徑，以 repo 根目錄解析
      const r = results.filter(x => x.t !== null && x.t <= t && x.t >= t - MATCH_MS).sort((a, b) => b.t - a.t)[0];
      let result = null;
      if (r) {
        let size = 0; try { size = fs.statSync(r.file).size; } catch {}
        const j = size ? readJson(r.file) : null;
        // 0 bytes：dept 正在跑這件（鎖活著、而且是它）就是還在跑；否則就是 claude 中途掛了（F6b）。非空但讀不出來也當錯誤
        result = size === 0 ? { running: lockTask === file, is_error: lockTask !== file, duration_ms: null }
          : { running: false, is_error: !j || j.is_error === true, duration_ms: typeof j?.duration_ms === "number" ? j.duration_ms : null };
      }
      out.push({ dept, t, file, result });
    }
  }
  return out;
}

const CATEGORY = {
  done: ["accepted", "accepted_with_notes"],
  failed: ["rejected", "blocked", "artifact_failed", "no_evidence", "transport_failed", "caller_timeout"],
  cancelled: ["cancelled"],
};
export const categoryOf = state => Object.keys(CATEGORY).find(k => CATEGORY[k].includes(state)) || "active";
// verdict 舊資料是自由文字："pass_with_notes (F1-F5 minor)"、"pass（附 notes）" → 取第一個字（Q7）
export const verdictWord = v => typeof v === "string" ? v.trim().split(/[\s(（,，]/)[0].toLowerCase() : null;
const hist = task => Array.isArray(task.state_history) ? task.state_history : [];

// 交付物：相對路徑以 run 資料夾為基準；在 runs/ 底下才給連結，url 每一段都 encode（F7）
function artifactsOf(task, runDir, runsDir) {
  return (Array.isArray(task.expected_artifacts) ? task.expected_artifacts : []).filter(a => a && typeof a.path === "string").map(a => {
    // 存在的檔案用 realpath 判斷（跟 server 的 /runs/ 一樣），指到 runs 外面的 symlink 不給連結（F7）
    let abs = path.resolve(runDir, a.path), exists = false;
    try { abs = fs.realpathSync(abs); exists = fs.statSync(abs).isFile(); } catch {}
    const inRuns = abs.startsWith(runsDir + path.sep);
    exists &&= inRuns;
    return { name: path.basename(a.path), path: a.path, in_runs: inRuns, exists,   // 名稱用 ledger 寫的，不透露 symlink 指到哪
      url: inRuns && exists ? "/runs/" + path.relative(runsDir, abs).split(path.sep).map(encodeURIComponent).join("/") : null };
  });
}

// 所有 ledger 任務，附上派工時間、分類、卡住、花的時間等
export function loadTasks(runtime, now) {
  runtime = path.resolve(runtime);
  let runsDir = path.join(runtime, "runs");
  try { runsDir = fs.realpathSync(runsDir); } catch {}
  const dispatches = loadDispatches(runtime, PEOPLE.filter(p => p !== "atlas"));
  const runs = [];
  for (const name of ls(runsDir).sort()) {
    const runDir = path.join(runsDir, name), ledger = readJson(path.join(runDir, "dispatch-ledger.json"));
    if (!ledger || !Array.isArray(ledger.tasks)) continue;
    const run = { run_id: ledger.run_id || name, ledger, created_at: parseTs(ledger.created_at), tasks: [] };
    for (const task of ledger.tasks) {
      if (!task || typeof task !== "object") continue;
      // 修訂後用新的 contract 續做時，ledger 在 contracts 列出全部路徑（含原本的 contract），每一筆派工都算這件的（F3）
      const contracts = new Set([task.contract, ...(Array.isArray(task.contracts) ? task.contracts : [])].filter(c => typeof c === "string").map(c => path.resolve(runDir, c)));
      const ds = dispatches.filter(d => contracts.has(d.file)).sort((a, b) => a.t - b.t);
      const sentTs = hist(task).filter(h => h?.to === "sent").map(h => parseTs(h.ts)).find(t => t !== null) ?? null;
      const dispatchedAt = ds[0]?.t ?? sentTs ?? run.created_at;
      const category = categoryOf(task.state);
      const histTs = hist(task).map(h => parseTs(h?.ts)).filter(t => t !== null);
      const lastActivity = Math.max(dispatchedAt ?? -Infinity, ...histTs, ...ds.map(d => d.t));   // 下限是派工時間（F6a）
      const last = ds.at(-1)?.result;
      const stuck = category === "active" && (last?.is_error === true || (Number.isFinite(lastActivity) && now - lastActivity > STUCK_MS));
      const durations = ds.map(d => d.result?.duration_ms).filter(x => typeof x === "number");
      run.tasks.push({
        run, task, task_id: task.task_id, owner: task.worker?.executed || task.worker?.planned || null,
        dispatchedAt, category, stuck, duration: durations.length ? durations.reduce((a, b) => a + b, 0) : null,
        artifacts: artifactsOf(task, runDir, runsDir),
      });
    }
    for (const t of run.tasks) t.reworked = hist(t.task).some(h => h?.to === "revision_required") || run.tasks.some(o => o !== t && o.task.revision_of === t.task_id);
    runs.push(run);
  }
  return runs;
}

const counted = t => t.dispatchedAt !== null && t.dispatchedAt >= dayMs(EPOCH);
const avg = xs => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;

function taskRow(t) {
  const shown = t.stuck ? "stuck" : t.category;
  const verdict = t.category === "done" || t.category === "failed"
    ? (t.task.state_reason || (t.owner === "review-agent" && t.task.verdict) || null) : null;
  return { run_id: t.run.run_id, task_id: t.task_id, title: t.task.title || t.task_id, dispatched_at: localIso(t.dispatchedAt),
    category: shown, state: t.task.state ?? null, artifacts: t.artifacts, verdict_text: verdict };
}

// 一次就通過 Bert：同一個 run、負責人是 review-agent、review_of 指到它、有 verdict、是程式審查（review_kind 缺 = code），取派工時間最早的那次（F1、F2）
function firstPass(tomTasks) {
  let pass = 0, total = 0;
  for (const t of tomTasks) {
    const reviews = t.run.tasks.filter(r => r.owner === "review-agent" && r.task.review_of === t.task_id && r.task.verdict
      && (r.task.review_kind ?? "code") === "code").sort((a, b) => (a.dispatchedAt ?? Infinity) - (b.dispatchedAt ?? Infinity));
    if (!reviews.length) continue;
    total++;
    if (["pass", "pass_with_notes"].includes(verdictWord(reviews[0].task.verdict))) pass++;
  }
  return { pass, total };
}

function personKpi(id, runs, from, to) {
  const all = runs.flatMap(r => r.tasks).filter(t => t.owner === id && counted(t) && t.dispatchedAt >= from && t.dispatchedAt < to)
    .sort((a, b) => b.dispatchedAt - a.dispatchedAt);
  const live = all.filter(t => t.category !== "cancelled");   // 取消不算進任何數字，清單照列
  const metrics = {
    received: live.length,
    done: live.filter(t => t.category === "done").length,
    reworked: live.filter(t => t.reworked).length,
    failed_or_stuck: live.filter(t => t.category === "failed" || t.stuck).length,
    avg_ms: avg(live.filter(t => t.category === "done" && t.duration !== null).map(t => t.duration)),
  };
  if (id === "dev-agent") metrics.first_pass = firstPass(live);
  return { id, metrics, tasks: all.map(taskRow) };
}

function atlasKpi(runs, from, to) {
  const mine = runs.filter(r => OFFICE_CREATORS.includes(r.ledger.created_by) && r.created_at !== null && r.created_at >= dayMs(EPOCH)
    && r.created_at >= from && r.created_at < to).sort((a, b) => b.created_at - a.created_at);
  // final_state 還沒結案（沒寫、planned、sent…）就看任務：全部完成或取消、至少一件完成（F2）
  const open = r => !r.ledger.final_state || categoryOf(r.ledger.final_state) === "active";
  const runCancelled = r => r.ledger.final_state === "cancelled" || (open(r) && r.tasks.length > 0 && r.tasks.every(t => t.category === "cancelled"));
  const runDone = r => r.ledger.final_state === "accepted" || (open(r) && r.tasks.length > 0
    && r.tasks.every(t => t.category === "done" || t.category === "cancelled") && r.tasks.some(t => t.category === "done"));
  const runBad = r => categoryOf(r.ledger.final_state) === "failed" || r.tasks.some(t => t.category === "failed" || t.stuck);
  // 完成的 run 花多久：created_at → 完成任務最後一次 accepted 的時間；任何一件完成任務缺 ts，整個 run 不算（Q5）
  const runDuration = r => {
    const done = r.tasks.filter(t => t.category === "done");
    const ends = done.map(t => hist(t.task).filter(h => h?.to === "accepted" || h?.to === "accepted_with_notes").map(h => parseTs(h.ts)).at(-1) ?? null);
    return done.length && ends.every(e => e !== null) ? Math.max(...ends) - r.created_at : null;
  };
  const incomplete = t => !t.task.worker?.session_key || !hist(t.task).length || hist(t.task).some(h => parseTs(h?.ts) === null) || !t.task.state_reason;
  const live = mine.filter(r => !runCancelled(r));   // 取消的 run 清單照列，不算進數字（F8，跟任務一致）
  const metrics = {
    received: live.length,
    done: live.filter(runDone).length,
    reworked: live.reduce((n, r) => n + r.tasks.reduce((m, t) => m + hist(t.task).filter(h => h?.to === "revision_required").length + (t.task.revision_of ? 1 : 0), 0), 0),
    failed_or_stuck: live.filter(runBad).length,
    avg_ms: avg(live.filter(runDone).map(runDuration).filter(x => x !== null)),
    ledger_incomplete: live.reduce((n, r) => n + r.tasks.filter(t => t.category !== "active" && incomplete(t)).length, 0),
  };
  const tasks = mine.map(r => ({
    run_id: r.run_id, title: r.ledger.objective || r.run_id, dispatched_at: localIso(r.created_at),
    category: runCancelled(r) ? "cancelled" : runDone(r) ? "done" : runBad(r) ? (r.tasks.some(t => t.category === "failed") ? "failed" : "stuck") : "active",
    tasks: r.tasks.map(t => ({ task_id: t.task_id, owner: t.owner, category: t.stuck ? "stuck" : t.category, state: t.task.state ?? null })),
    verdict_text: r.ledger.final_decision?.note || null,
  }));
  return { id: "atlas", metrics, tasks };
}

// ---------- 評分檔 ----------
// 壞掉的 JSON 回 { error }：GET 照常給數字（F8），PUT 回 500 且不覆寫
export function readScores(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { return e.code === "ENOENT" ? { data: {} } : { error: e.message }; }
  try { const d = JSON.parse(text); return d && typeof d === "object" && !Array.isArray(d) ? { data: d } : { error: "not an object" }; }
  catch (e) { return { error: e.message }; }
}
// 同步讀、改、寫 tmp、rename，一次做完（中間不 await，連按兩張卡片也不會互相覆蓋）
export function writeScore(file, key, person, entry) {
  const s = readScores(file);
  if (s.error) throw Object.assign(new Error("scores.json 讀不出來：" + s.error), { status: 500 });
  (s.data[key] ??= {})[person] = entry;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(s.data, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
}
// PUT body 驗證：回錯誤訊息字串，或 null 表示合格
export function scoreError(b, now) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return "body 要是 JSON 物件";
  if (!validPeriod(b.range, b.start, now)) return "range／start 不合法";
  if (!PEOPLE.includes(b.person)) return "person 不合法";
  if (!(b.score === null || (Number.isInteger(b.score) && b.score >= 1 && b.score <= SCORE_MAX))) return `score 要是 1–${SCORE_MAX} 的整數或 null`;
  if (typeof b.comment !== "string" || b.comment.length > COMMENT_MAX) return `comment 要是字串，最多 ${COMMENT_MAX} 字`;
  return null;
}

// ---------- GET /api/kpi 的回應 ----------
export function kpiReport(runtime, now, range = "week", start = null) {
  start ??= periodStart(range, now);
  const b = bounds(range, now), from = dayMs(start), next = nextStart(range, start), to = dayMs(next);
  const runs = loadTasks(runtime, now);
  const scores = readScores(path.join(runtime, "kpi", "scores.json"));
  const key = `${range}:${start}`;
  const people = PEOPLE.map(id => {
    const p = id === "atlas" ? atlasKpi(runs, from, to) : personKpi(id, runs, from, to);
    p.score = scores.data?.[key]?.[id] ?? null;
    return p;
  });
  return {
    range, start, end: ymd(to - DAY), min_start: b.min, max_start: b.max,
    prev_start: start > b.min ? prevStart(range, start) : null, next_start: start < b.max ? next : null,
    current: { week: periodStart("week", now), month: periodStart("month", now) },
    ...(scores.error ? { scores_error: true } : {}),
    people,
  };
}
