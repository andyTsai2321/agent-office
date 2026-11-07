#!/usr/bin/env node
// 會議：召集 → 一輪發言（同時、輕量）→ 整理計畫 → 老闆批准 → 照依賴派工。
// 發言的是 Atlas 用 Agent 工具開的唯讀 subagent（workspace/.claude/agents/meeting-speaker.md）：不保留紀錄、只能讀檔。
// 這支只負責寫檔和算帳；真正派工、驗收、寫帳本狀態還是 Atlas 照 agent-dispatch 的流程做。
//
//   node skills/agent-dispatch/scripts/meeting.mjs open    <run_dir> --goal "…" --people a,b,c [--host atlas|owner|<id>] [--why a="理由"]… [--read <路徑>]… [--opening "…"]
//   node skills/agent-dispatch/scripts/meeting.mjs prompt  <run_dir> <id> [--role 發言|開場|整理|追問] [--question "…"]
//   node skills/agent-dispatch/scripts/meeting.mjs said    <run_dir> <id> --file <檔案|-> [--role 發言|開場|整理|追問] [--tokens N]
//   node skills/agent-dispatch/scripts/meeting.mjs plan    <run_dir> --json <plan.json> --md <plan.md> [--tokens N]
//   node skills/agent-dispatch/scripts/meeting.mjs approve <run_dir> --words "老闆的原話"
//   node skills/agent-dispatch/scripts/meeting.mjs next    <run_dir> [--json]
//   node skills/agent-dispatch/scripts/meeting.mjs contract <run_dir> <task_id>
//
// 檔案（runtime/runs/<run>/meeting/）：meta.json、agenda.md、speak-<id>.md、said-<id>.md、transcript.jsonl、plan.md、plan.json
// transcript 每一行：{ ts, who, role, text, tokens: { total, in, cache_write, cache_read, out } , tokens_source, check? }
//   tokens_source：session（從 Atlas 的 session 紀錄讀到 Agent 呼叫的實際用量）｜notification（背景 Agent 的完成通知裡的 subagent_tokens）｜trailer（Atlas 回報的 subagent_tokens）｜this_call（Atlas 自己寫這一行的那次呼叫）｜human（老闆說的話，0）｜unavailable
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..", "..", "..");
export const ROLES = ["開場", "發言", "追問", "整理", "老闆"];
export const FIELDS = ["我負責", "我不做", "我需要先拿到", "我交出去的東西", "風險", "大小", "依據"];
export const MAX_CHARS = 250, MAX_PEOPLE = 4, FOLLOWUP_CHARS = 80;
const VAGUE = ["持續關注", "視情況", "加強溝通", "確保品質", "配合各部門", "密切合作", "持續優化"];
const DONE = new Set(["accepted", "accepted_with_notes"]), STUCK = new Set(["rejected", "blocked", "artifact_failed", "no_evidence", "transport_failed", "caller_timeout", "cancelled"]);

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const readText = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const now = () => new Date().toISOString();
const mdir = run => path.join(run, "meeting");
const fail = (msg, code = 2) => { const e = new Error(msg); e.code = code; throw e; };

// ---------- 名單 ----------
export function teamIds(teamFile = process.env.OFFICE_TEAM_FILE || path.join(ROOT, "team.json")) {
  const d = readJson(teamFile)?.departments;
  return Array.isArray(d) ? [...new Set(d.filter(x => x && Array.isArray(x.people)).flatMap(x => x.people).map(p => p?.id).filter(id => /^[a-z0-9-]+$/.test(id || "")))] : [];
}

// ---------- 帳本（ledger.py 寫的 dispatch-ledger.json） ----------
const ledgerPy = (...a) => execFileSync("python3", [path.join(HERE, "ledger.py"), ...a], { stdio: "pipe" });
export const ledgerStates = run => Object.fromEntries((readJson(path.join(run, "dispatch-ledger.json"))?.tasks || []).filter(t => t && t.task_id).map(t => [t.task_id, t.state]));

// ---------- transcript ----------
export const readTranscript = run => readText(path.join(mdir(run), "transcript.jsonl")).split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
export function appendLine(run, line) {
  if (!line.who || !ROLES.includes(line.role) || !line.tokens || !("total" in line.tokens)) fail("transcript 每一行都要有 who、role、tokens");
  const l = JSON.stringify({ ts: now(), ...line }) + "\n";
  fs.appendFileSync(path.join(mdir(run), "transcript.jsonl"), l);   // ponytail: 一次 append 一行；同時寫的人只有 Atlas，不用鎖
  return line;
}

// ---------- 實際 token：讀 Atlas session 紀錄 ----------
// Agent 工具的結果裡有 toolUseResult.usage（Claude Code 寫的實際用量）；用呼叫時的 description 找到是哪一次
export function sessionFile() {
  if (process.env.OFFICE_SESSION_FILE) return process.env.OFFICE_SESSION_FILE;
  const dir = path.join(os.homedir(), ".claude/projects", path.join(ROOT, "workspace").replace(/[^A-Za-z0-9]/g, "-"));
  try { return fs.readdirSync(dir).filter(n => n.endsWith(".jsonl")).map(n => path.join(dir, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null; } catch { return null; }
}
const records = f => readText(f).split("\n").flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
const pack = u => { const t = { in: u.input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0, cache_read: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 }; return { total: t.in + t.cache_write + t.cache_read + t.out, ...t }; };
export function agentUsage(desc, file = sessionFile()) {
  if (!file) return null;
  const recs = records(file), ids = new Set();
  for (const o of recs) if (o.type === "assistant" && Array.isArray(o.message?.content)) for (const b of o.message.content)
    if (b.type === "tool_use" && (b.name === "Agent" || b.name === "Task") && b.input?.description === desc) ids.add(b.id);
  let found = null;
  for (const o of recs) if (o.type === "user" && Array.isArray(o.message?.content) && o.toolUseResult?.usage)
    for (const b of o.message.content) if (b.type === "tool_result" && ids.has(b.tool_use_id)) found = pack(o.toolUseResult.usage);
  if (found) return found;   // 同一個 description 跑了好幾次：取最後一次
  // 背景（async）的 Agent：結果只有「已啟動」，實際用量在完成通知裡（<tool-use-id>…</tool-use-id> … <subagent_tokens>N</subagent_tokens>），2026-11-08 實測
  for (const o of recs) {
    const t = JSON.stringify(o).replace(/\\n/g, "\n").replace(/\\\//g, "/");   // 同一筆紀錄可能有好幾則通知：只看這次呼叫那一段（到下一個 </usage>）
    for (const id of ids) {
      const at = t.indexOf(`<tool-use-id>${id}</tool-use-id>`); if (at < 0) continue;
      const m = t.slice(at, t.indexOf("</usage>", at) + 8).match(/<subagent_tokens>(\d+)<\/subagent_tokens>/);
      if (m) found = { total: Number(m[1]), source: "notification" };
    }
  }
  return found;
}
// Atlas 自己寫的那一行（開場、整理）：發出這個指令的那一次呼叫的用量
export function thisCallUsage(marker, file = sessionFile()) {
  if (!file) return null;
  const recs = records(file);
  for (let i = recs.length - 1; i >= 0; i--) {
    const o = recs[i];
    if (o.type === "assistant" && o.message?.usage && (o.message.content || []).some(b => b.type === "tool_use" && String(b.input?.command || "").includes(marker))) return pack(o.message.usage);
  }
  return null;
}
const tokensFor = (desc, given) => {
  const u = agentUsage(desc);
  if (u) { const { source, ...tokens } = u; return { tokens, tokens_source: source === "notification" ? "notification" : "session" }; }
  if (Number.isFinite(given)) return { tokens: { total: given }, tokens_source: "trailer" };
  fail(`找不到「${desc}」這次 Agent 呼叫的用量：Agent 的 description 要寫成這個字串；真的找不到就用 --tokens 帶上結果裡的 subagent_tokens`);
};

// ---------- 發言格式檢查（純字串規則，不呼叫模型） ----------
export function checkSpeech(text, { people = [], team = [], root = ROOT, followup = false } = {}) {
  const t = String(text || "").trim(), errs = [], warns = [];
  if (followup) { if (t.length > FOLLOWUP_CHARS) errs.push(`追問的回答超過 ${FOLLOWUP_CHARS} 字（${t.length}）`); return { ok: !errs.length, errs, warns }; }
  const val = {};
  for (const f of FIELDS) { const m = t.match(new RegExp(`^\\s*${f}[：:]\\s*(.*)$`, "m")); val[f] = m ? m[1].trim() : null; if (!val[f]) errs.push(`缺「${f}」`); }
  const body = FIELDS.reduce((n, f) => n + (val[f]?.length || 0), 0);
  if (body > MAX_CHARS) errs.push(`超過 ${MAX_CHARS} 字（${body}）`);
  if (val["依據"]) {
    const paths = val["依據"].split(/[、，,；;\s]+/).map(s => s.replace(/^[`「（(]+|[`」）)。]+$/g, "")).filter(s => /[/.]/.test(s));
    if (!paths.some(p => fs.existsSync(path.isAbsolute(p) ? p : path.join(root, p)))) errs.push("「依據」沒有一個真的存在的檔案路徑");
  }
  const need = val["我需要先拿到"];
  if (need && !/^無/.test(need) && ![...people, ...team, "atlas", "owner"].some(id => need.includes(id))) errs.push("「我需要先拿到」要寫部門 id");
  for (const f of ["我負責", "風險"]) for (const w of VAGUE) if (val[f]?.includes(w)) warns.push(`「${f}」有空話：${w}`);
  return { ok: !errs.length, errs, warns, fields: val };
}

// ---------- 計畫 ----------
export function validatePlan(plan, team) {
  const errs = [];
  if (!plan || !Array.isArray(plan.tasks) || !plan.tasks.length) return ["plan.json 要有 tasks"];
  const ids = plan.tasks.map(t => t?.id);
  if (new Set(ids).size !== ids.length) errs.push("task id 重複");
  for (const t of plan.tasks) {
    if (!t || typeof t.id !== "string" || !/^[A-Za-z][A-Za-z0-9-]*$/.test(t.id) || t.id.startsWith("M1-")) { errs.push(`task id 不合法：${t?.id}`); continue; }
    if (!team.includes(t.owner)) errs.push(`${t.id} 的負責人不在 team.json：${t.owner}`);
    if (!Array.isArray(t.acceptance) || !t.acceptance.filter(Boolean).length) errs.push(`${t.id} 沒有驗收標準`);
    if (!Array.isArray(t.depends_on)) errs.push(`${t.id} 的 depends_on 要是陣列（沒有就 []）`);
    else for (const d of t.depends_on) if (!ids.includes(d)) errs.push(`${t.id} 依賴不存在的 ${d}`);
  }
  const cyc = findCycle(plan.tasks);
  if (cyc) errs.push(`依賴繞成一圈：${cyc.join(" → ")}`);
  return errs;
}
export function findCycle(tasks) {
  const deps = Object.fromEntries(tasks.filter(t => t?.id).map(t => [t.id, Array.isArray(t.depends_on) ? t.depends_on : []])), mark = {}, stack = [];
  const dfs = id => {
    if (mark[id] === 1) return [...stack.slice(stack.indexOf(id)), id];
    if (mark[id] === 2 || !deps[id]) return null;
    mark[id] = 1; stack.push(id);
    for (const d of deps[id]) { const c = dfs(d); if (c) return c; }
    stack.pop(); mark[id] = 2; return null;
  };
  for (const id of Object.keys(deps)) { const c = dfs(id); if (c) return c; }
  return null;
}
// 現在可以派哪些、誰在等誰。沒批准 → ready 一律是空的
export function nextTasks(plan, states) {
  const out = { approved: !!plan?.approved, ready: [], waiting: [], running: [], done: [], stuck: [] };
  for (const t of plan?.tasks || []) {
    const st = states[t.id];
    if (st) { (DONE.has(st) ? out.done : STUCK.has(st) ? out.stuck : out.running).push({ id: t.id, owner: t.owner, state: st }); continue; }
    const wait = (t.depends_on || []).filter(d => !DONE.has(states[d]));
    if (!wait.length) { if (out.approved) out.ready.push({ id: t.id, owner: t.owner, title: t.title }); else out.waiting.push({ id: t.id, owner: t.owner, on: [], why: "還沒批准" }); }
    else out.waiting.push({ id: t.id, owner: t.owner, on: wait.map(d => ({ id: d, owner: plan.tasks.find(x => x.id === d)?.owner, state: states[d] || "還沒派" })), why: wait.some(d => STUCK.has(states[d])) ? "上游卡住" : "等上游" });
  }
  return out;
}

// ---------- 給畫面用：最新一場會議 ----------
export function meetingView(runsDir) {
  let best = null;
  for (const n of (() => { try { return fs.readdirSync(runsDir); } catch { return []; } })()) {
    const meta = readJson(path.join(runsDir, n, "meeting", "meta.json"));
    if (meta && (!best || meta.created_at > best.meta.created_at)) best = { run: path.join(runsDir, n), meta };
  }
  if (!best) return null;
  const { run, meta } = best, states = ledgerStates(run), plan = readJson(path.join(mdir(run), "plan.json"));
  const people = meta.people.map(id => ({ id, task: `M1-${id}`, state: states[`M1-${id}`] || null, speaking: ["planned", "sent", "working"].includes(states[`M1-${id}`]) }));
  const status = plan?.approved ? "已批准" : plan ? "等批准" : "進行中";
  return { run_id: path.basename(run), goal: meta.goal, host: meta.host, status, people, lines: readTranscript(run),
    plan: plan ? { approved: !!plan.approved, tasks: plan.tasks, next: nextTasks(plan, states) } : null };
}
// 所有已批准、還沒做完的計畫裡「在等上游」的人：{ owner: [{ task, on: [{ id, owner }] }] }（泡泡用）
export function planWaits(runsDir) {
  const out = {};
  for (const n of (() => { try { return fs.readdirSync(runsDir); } catch { return []; } })()) {
    const run = path.join(runsDir, n), plan = readJson(path.join(run, "meeting", "plan.json"));
    if (!plan?.approved) continue;
    for (const w of nextTasks(plan, ledgerStates(run)).waiting) (out[w.owner] ??= []).push({ task: w.id, on: w.on });
  }
  return out;
}

// ---------- 子指令 ----------
const host = meta => meta.host || "atlas";
function cmdOpen(run, o) {
  const team = teamIds(), people = String(o.people || "").split(",").map(s => s.trim()).filter(Boolean), h = o.host || "atlas";
  if (!o.goal) fail("要給 --goal");
  if (people.length < 2 || people.length > MAX_PEOPLE) fail(`參與者要 2～${MAX_PEOPLE} 位（現在 ${people.length}）`);
  for (const p of people) if (!team.includes(p)) fail(`參與者不在 team.json：${p}`);
  if (h !== "atlas" && h !== "owner" && !team.includes(h)) fail(`主持人要是 atlas、owner 或 team.json 裡的 id：${h}`);
  const reads = [].concat(o.read || []);
  if (reads.length > 3) fail("必讀最多 3 個路徑");
  for (const r of reads) if (!fs.existsSync(path.isAbsolute(r) ? r : path.join(ROOT, r))) fail(`必讀檔不存在：${r}`);
  if (fs.existsSync(path.join(mdir(run), "meta.json"))) fail("這個 run 已經開過會了（一個 run 一場會）");
  if ((h === "atlas" || h === "owner") && !o.opening) fail("主持人是 atlas 或 owner 時要給 --opening（開場的話；owner 主持就照老闆原話）");
  if (!fs.existsSync(path.join(run, "dispatch-ledger.json"))) ledgerPy("init", run, "--objective", o.goal);
  fs.mkdirSync(mdir(run), { recursive: true });
  const why = Object.fromEntries([].concat(o.why || []).map(s => { const i = s.indexOf("="); return [s.slice(0, i), s.slice(i + 1)]; }));
  const meta = { goal: o.goal, host: h, people, why, reads, created_at: now() };
  fs.writeFileSync(path.join(mdir(run), "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  const agenda = [`# 會議議程`, ``, `- 目標：${o.goal}`, `- 主持人：${h}`, `- 參與者：`, ...people.map(p => `  - ${p}：${why[p] || "（理由未填）"}`),
    `- 必讀：${reads.length ? reads.join("、") : "無"}`, `- 限制：一輪、同時發言、只讀不改檔、每人 ≤ ${MAX_CHARS} 字；有衝突只追問一個人一次（≤ ${FOLLOWUP_CHARS} 字）`, ``,
    `## 發言格式（7 欄都要有）`, ``, ...FIELDS.map(f => `${f}：…`), ``, `- 「我需要先拿到」寫「<部門 id> 的 <檔名或內容>」，沒有就寫「無」。`, `- 「依據」寫這次真的讀過的路徑，至少 1 個。`, ``].join("\n");
  fs.writeFileSync(path.join(mdir(run), "agenda.md"), agenda);
  for (const p of people) {
    fs.writeFileSync(path.join(mdir(run), `speak-${p}.md`), `會議發言\n\n- 會議：${path.basename(run)}\n- 你：${p}\n- 為什麼找你：${why[p] || "—"}\n- 議程：meeting/agenda.md\n\n照議程的 7 欄格式回答，只讀、不改檔。\n`);
    ledgerPy("update", run, `M1-${p}`, "sent", "--worker", p, "--title", "會議發言", "--contract", `meeting/speak-${p}.md`);
  }
  if (h === "atlas") { const u = thisCallUsage(`meeting.mjs open ${run}`) || thisCallUsage("meeting.mjs open"); appendLine(run, { who: "atlas", role: "開場", text: o.opening, ...(u ? { tokens: u, tokens_source: "this_call" } : { tokens: { total: null }, tokens_source: "unavailable" }) }); }
  else if (h === "owner") appendLine(run, { who: "owner", role: "開場", text: o.opening, tokens: { total: 0 }, tokens_source: "human" });
  return `已開會：${path.relative(ROOT, mdir(run))}\n下一步：${h === "atlas" || h === "owner" ? "" : `先讓主持人 ${h} 開場（prompt --role 開場），再`}對每位參與者跑 prompt，在同一則訊息裡發出 ${people.length} 個 Agent 呼叫（description 寫「會議發言 ${path.basename(run)} <id>」）`;
}
const fileOr = p => p ? readText(p).slice(0, 3000) : "";
function cmdPrompt(run, id, o) {
  const meta = readJson(path.join(mdir(run), "meta.json")) || fail("這個 run 還沒開會");
  const role = o.role || "發言", ag = path.join(ROOT, "agents", id);
  if (role === "發言" && !meta.people.includes(id)) fail(`${id} 不是這場會的參與者`);
  if ((role === "開場" || role === "整理") && host(meta) !== id) fail(`${role} 由主持人做（主持人是 ${host(meta)}）`);
  const persona = ["IDENTITY.md", "SOUL.md", "MEMORY.md", "NOW.md"].map(f => `### ${f}\n${fileOr(path.join(ag, f)) || "（沒有）"}`).join("\n\n");
  const nowAge = (() => { try { return (Date.now() - fs.statSync(path.join(ag, "NOW.md")).mtimeMs) / 864e5; } catch { return null; } })();
  const said = meta.people.map(p => `### ${p}\n${readText(path.join(mdir(run), `said-${p}.md`)) || "（還沒發言）"}`).join("\n\n");
  const task = role === "發言" ? `照議程的 7 欄格式回答（每欄一行，「欄名：內容」，總共 ≤ ${MAX_CHARS} 字）。只輸出這 7 行。`
    : role === "追問" ? `主持人只問你一個問題：「${o.question || fail("追問要給 --question")}」。用 ≤ ${FOLLOWUP_CHARS} 字回答，只輸出回答。`
    : role === "開場" ? `你是這場會議的主持人。寫一段 ≤ 150 字的開場：目標、為什麼找這幾位、限制。只輸出開場。`
    : `你是這場會議的主持人。讀完下面每個人的發言，整理成計畫。只輸出一個 JSON（plan.json 格式：{"goal","tasks":[{"id":"T1","owner":"<部門 id>","title","depends_on":[],"tier":"🟡","acceptance":["…"]}]}），再空一行，接一段給人看的 plan.md（任務表、依賴、待老闆決定的事）。依賴不能繞圈。`;
  return [`你是 ${id}，正在參加一場會議。你是唯讀的分身：不保留紀錄、不能改檔、不能派工。可以用 Read／Grep／Glob 查必讀檔和你自己的資料夾 ${ag}。`,
    nowAge !== null && nowAge > 7 ? `（注意：你的 NOW.md 已經 ${Math.floor(nowAge)} 天沒更新，現況可能過時，發言時說一聲。）` : "",
    `## 你自己\n\n${persona}`, `## 議程\n\n${readText(path.join(mdir(run), "agenda.md"))}`,
    meta.reads.length ? `## 必讀（絕對路徑）\n\n${meta.reads.map(r => "- " + (path.isAbsolute(r) ? r : path.join(ROOT, r))).join("\n")}` : "",
    role === "整理" || role === "追問" ? `## 大家的發言\n\n${said}` : "", `## 你要做的事\n\n${task}`].filter(Boolean).join("\n\n");
}
function cmdSaid(run, id, o) {
  const meta = readJson(path.join(mdir(run), "meta.json")) || fail("這個 run 還沒開會");
  const role = o.role || "發言", text = (o.file === "-" ? fs.readFileSync(0, "utf8") : readText(o.file || fail("要給 --file"))).trim();
  if (!text) fail("發言是空的");
  if (role === "發言" && !meta.people.includes(id)) fail(`${id} 不是這場會的參與者`);
  if (role === "追問" && readTranscript(run).some(l => l.role === "追問")) fail("一場會只能追問一次");
  if (role === "開場" && host(meta) !== id) fail("開場由主持人做");
  const desc = `會議${role} ${path.basename(run)} ${id}`;
  const tk = tokensFor(desc, o.tokens !== undefined ? Number(o.tokens) : NaN);
  const chk = role === "發言" || role === "追問" ? checkSpeech(text, { people: meta.people, team: teamIds(), followup: role === "追問" }) : null;
  if (role === "發言") fs.writeFileSync(path.join(mdir(run), `said-${id}.md`), text + "\n");
  appendLine(run, { who: id, role, text, ...tk, ...(chk ? { check: chk.ok ? (chk.warns.length ? "警告：" + chk.warns.join("；") : "ok") : "不合格：" + chk.errs.join("；") } : {}) });
  if (role === "發言") ledgerPy("update", run, `M1-${id}`, "submitted", "--reason", chk.ok ? "發言合格" : "發言不合格：" + chk.errs.join("；"));
  return `${role}已記錄（${tk.tokens.total ?? "?"} tokens，${tk.tokens_source}）${chk ? `；檢查：${chk.ok ? "ok" : "不合格 " + chk.errs.join("；")}` : ""}`;
}
function cmdPlan(run, o) {
  const meta = readJson(path.join(mdir(run), "meta.json")) || fail("這個 run 還沒開會");
  const plan = readJson(o.json || fail("要給 --json")) || fail("plan.json 讀不出來");
  const md = readText(o.md || fail("要給 --md"));
  const errs = validatePlan(plan, teamIds());
  if (errs.length) fail("計畫不合格：\n- " + errs.join("\n- "));
  if (readJson(path.join(mdir(run), "plan.json"))?.approved) fail("計畫已經批准過了；要改就開新的 run");
  const out = { goal: plan.goal || meta.goal, host: host(meta), approved: false, tasks: plan.tasks };
  fs.writeFileSync(path.join(mdir(run), "plan.json"), JSON.stringify(out, null, 2) + "\n");
  fs.writeFileSync(path.join(mdir(run), "plan.md"), md.trim() + "\n");
  const h = host(meta), summary = `計畫 ${plan.tasks.length} 件：` + plan.tasks.map(t => `${t.id} ${t.owner}${t.depends_on.length ? `（等 ${t.depends_on.join("、")}）` : ""}`).join("、");
  let tk;
  if (h === "atlas" || h === "owner") { const u = thisCallUsage(`meeting.mjs plan ${run}`) || thisCallUsage("meeting.mjs plan"); tk = u ? { tokens: u, tokens_source: "this_call" } : { tokens: { total: null }, tokens_source: "unavailable" }; }
  else tk = tokensFor(`會議整理 ${path.basename(run)} ${h}`, o.tokens !== undefined ? Number(o.tokens) : NaN);
  appendLine(run, { who: h === "owner" ? "atlas" : h, role: "整理", text: h === "owner" ? `（主持人是老闆：計畫由 Atlas 代為起草）${summary}` : summary, ...tk });
  const lines = readTranscript(run), total = lines.reduce((n, l) => n + (l.tokens?.total || 0), 0);
  return `計畫已寫好，等老闆批准。這場會到目前用了 ${total} tokens（${lines.length} 行）。\n` + nextText(nextTasks(out, ledgerStates(run)));
}
function cmdApprove(run, o) {
  const f = path.join(mdir(run), "plan.json"), plan = readJson(f) || fail("還沒有計畫");
  if (!o.words) fail("要給 --words（老闆批准的原話）");
  if (plan.approved) fail("已經批准過了");
  Object.assign(plan, { approved: true, approved_at: now(), approved_words: o.words });
  fs.writeFileSync(f, JSON.stringify(plan, null, 2) + "\n");
  appendLine(run, { who: "owner", role: "老闆", text: o.words, tokens: { total: 0 }, tokens_source: "human" });
  return "已批准。\n" + nextText(nextTasks(plan, ledgerStates(run)));
}
function nextText(n) {
  if (!n.approved) return "還沒批准：一件都不能派。";
  const who = x => `${x.id}（${x.owner}）`;
  return [n.ready.length ? `現在可以派：${n.ready.map(who).join("、")}` : "現在沒有可以派的。",
    ...n.waiting.map(w => `${who(w)} 在等 ${w.on.map(d => `${d.id}（${d.owner}，${d.state}）`).join("、")}${w.why === "上游卡住" ? " ← 上游卡住，告訴老闆" : ""}`),
    n.running.length ? `進行中：${n.running.map(x => `${who(x)} ${x.state}`).join("、")}` : "", n.stuck.length ? `卡住：${n.stuck.map(x => `${who(x)} ${x.state}`).join("、")}` : "",
    n.done.length ? `完成：${n.done.map(who).join("、")}` : ""].filter(Boolean).join("\n");
}
function cmdContract(run, id) {
  const plan = readJson(path.join(mdir(run), "plan.json")) || fail("還沒有計畫");
  if (!plan.approved) fail("還沒批准：不能寫派工單");
  const t = plan.tasks.find(x => x.id === id) || fail(`計畫裡沒有 ${id}`);
  if (!nextTasks(plan, ledgerStates(run)).ready.some(x => x.id === id)) fail(`${id} 現在還不能派（依賴沒完成，或已經派過）`);
  const said = fs.existsSync(path.join(mdir(run), `said-${t.owner}.md`)) ? `meeting/said-${t.owner}.md` : null;
  const file = path.join(run, `task-${id}.md`);
  const lines = [`# ${id} — ${t.title}`, "", `- run：${path.basename(run)}・派給：${t.owner}・tier：${t.tier || "🟡"}`, `- 來自會議：meeting/plan.md（老闆批准：「${plan.approved_words}」）`,
    ...(said ? [`- 你在會議上說過的話：${said}（先讀，接得上你當時說的）`] : []), `- 依賴：${t.depends_on.length ? t.depends_on.join("、") + "（都已驗收）" : "無"}`,
    "", "## 要做的事", "", t.title, "", "## 驗收標準", "", ...t.acceptance.map(a => `- ${a}`), ""];
  fs.writeFileSync(file, lines.join("\n"));
  return `已寫 ${path.relative(ROOT, file)}。照 agent-dispatch 派出（ledger.py update ${id} planned／sent，--contract task-${id}.md --worker ${t.owner}）。`;
}

export function main(argv) {
  const [cmd, run0, ...rest] = argv, o = {}, pos = [];
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--")) { pos.push(rest[i]); continue; }
    const k = rest[i].slice(2), v = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true;
    o[k] = k === "why" || k === "read" ? [].concat(o[k] || [], v) : v;
  }
  if (!cmd || !run0) fail("用法見檔頭註解");
  const run = path.resolve(run0);
  switch (cmd) {
    case "open": return cmdOpen(run, o);
    case "prompt": return cmdPrompt(run, pos[0] || fail("要給 <id>"), o);
    case "said": return cmdSaid(run, pos[0] || fail("要給 <id>"), o);
    case "plan": return cmdPlan(run, o);
    case "approve": return cmdApprove(run, o);
    case "next": { const plan = readJson(path.join(mdir(run), "plan.json")) || fail("還沒有計畫"); const n = nextTasks(plan, ledgerStates(run)); if (o.json) return JSON.stringify(n, null, 2); const t = nextText(n); if (!n.approved) fail(t, 3); return t; }
    case "contract": return cmdContract(run, pos[0] || fail("要給 <task_id>"));
    default: fail(`不認識的指令：${cmd}`);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(main(process.argv.slice(2))); }
  catch (e) { console.error("meeting：" + e.message); process.exit(typeof e.code === "number" ? e.code : 1); }
}
