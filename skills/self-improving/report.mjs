#!/usr/bin/env node
// 每週自我改進報告：讀每個 agent 的 self-improving/corrections.md 和 archive/，
// 用事件行的日期算數字（不讓 LLM 數），印出要傳給老闆的那則訊息。Atlas 的 HEARTBEAT 每週一早上跑，沒跑到就下一次健檢補發。
// 加上 runtime/runs/*/dispatch-ledger.json 的分級（三級各幾件、出包幾件；這段期間有分級的 task 才印）。
// 用法：node skills/self-improving/report.mjs [--since YYYY-MM-DD] [--now <ISO 時間>] [--root <專案根目錄>]
//   範圍是「--since 之後的隔天」到「今天」（Asia/Taipei），兩端都算；--since 是上次報告的日期，所以同一天不會算兩次。
//   沒給 --since 就是最近 7 天（今天往前 6 天）。--now 讓測試固定時間。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DAY = 86400000;
// 老闆時區的日期（YYYY-MM-DD）
export const taipeiDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: process.env.REPORT_TZ || "Asia/Taipei" }).format(d);
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const md = (ymd) => ymd.slice(5).replace("-", "/");

const HEAD = /^### (C\d+) · (\d{4}-\d{2}-\d{2}) · (.+)$/;
const EVENT = /^- (再犯|升級|套用|淘汰) (\d{4}-\d{2}-\d{2})\b/;
const EVENT_WORD = /^- (再犯|升級|套用|淘汰)/;

// 一個 agent 的 self-improving 資料夾 → 條目清單；格式錯的行放進 bad
export function parseAgent(dir, rel, bad) {
  const files = [path.join(dir, "corrections.md")];
  const arch = path.join(dir, "archive");
  if (fs.existsSync(arch)) for (const f of fs.readdirSync(arch).sort()) if (f.endsWith(".md")) files.push(path.join(arch, f));
  const entries = [];
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    let cur = null;
    fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      const where = `${path.relative(rel, f)}:${i + 1}`;
      if (line.startsWith("### ")) {
        const m = line.match(HEAD);
        if (!m) { bad.push(where); cur = null; return; }
        cur = { id: m[1], date: m[2], context: m[3], events: [] };
        entries.push(cur);
      } else if (EVENT_WORD.test(line)) {
        const m = line.match(EVENT);
        if (!m || !cur) { bad.push(where); return; }
        cur.events.push({ kind: m[1], date: m[2] });
      }
    });
  }
  return entries;
}

// 所有 agent：workspace/ 叫 Atlas，agents/<id>/ 用 id
export function collect(root) {
  const bad = [], agents = [];
  const add = (name, dir) => { if (fs.existsSync(dir)) agents.push({ name, entries: parseAgent(dir, root, bad) }); };
  add("Atlas", path.join(root, "workspace", "self-improving"));
  const ad = path.join(root, "agents");
  if (fs.existsSync(ad)) for (const id of fs.readdirSync(ad).sort()) add(id, path.join(ad, id, "self-improving"));
  return { agents, bad, tasks: collectTasks(root) };
}

// 派工帳本 → 每個 (run, task) 一筆：分級（ledger.py --tier）、狀態變化的日期、有沒有出包（被退件 rejected 或要求修改 revision_required）。
// 讀不了的帳本跳過，不讓報告跟著壞。
const SLIP = new Set(["rejected", "revision_required"]);
export function collectTasks(root) {
  const runs = path.join(root, "runtime", "runs"), tasks = [];
  if (!fs.existsSync(runs)) return tasks;
  for (const run of fs.readdirSync(runs).sort()) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(runs, run, "dispatch-ledger.json"), "utf8")); } catch { continue; }
    for (const t of Array.isArray(d?.tasks) ? d.tasks : []) {
      const h = Array.isArray(t?.state_history) ? t.state_history : [];
      tasks.push({ run, id: t?.task_id, tier: ["🟢", "🟡", "🔴"].includes(t?.tier) ? t.tier : null,
        dates: h.filter((x) => typeof x?.ts === "string").map((x) => taipeiDate(new Date(x.ts))), slipped: h.some((x) => SLIP.has(x?.to)) });
    }
  }
  return tasks;
}

// 分級那一行；這段期間沒有分級的 task → null
export function tierLine(tasks, inRange) {
  const n = { "🟢": 0, "🟡": 0, "🔴": 0 }, oops = [];
  for (const t of tasks) {
    if (!t.tier || !t.dates.some(inRange)) continue;
    n[t.tier]++;
    if (t.slipped) oops.push(`${t.run}/${t.id}`);
  }
  if (!n["🟢"] && !n["🟡"] && !n["🔴"]) return null;
  return `- 分級：🟢 ${n["🟢"]} 件、🟡 ${n["🟡"]} 件、🔴 ${n["🔴"]} 件；出包 ${oops.length} 件${oops.length ? "（" + oops.slice(0, 3).join("、") + (oops.length > 3 ? " 等" : "") + "）" : ""}`;
}

export function report({ agents, bad, tasks = [] }, since, today) {
  const from = addDays(since, 1);
  const inRange = (d) => d > since && d <= today;   // ponytail: YYYY-MM-DD 字串比較就是日期比較
  const neu = [], used = [], again = [], promoted = [], retired = [], decide = [];
  for (const a of agents) for (const e of a.entries) {
    const tag = `${a.name} ${e.id}`;
    if (inRange(e.date)) neu.push(`${tag}「${e.context}」`);
    const n = (k) => e.events.filter((v) => v.kind === k && inRange(v.date)).length;
    if (n("套用")) used.push(`${tag} 套用 ${n("套用")} 次`);
    if (n("再犯")) {
      again.push(n("再犯"));
      // 最後一次再犯之後有升級 → 已升級；沒有 → 要老闆決定（通常是跟老闆的規則衝突，所以沒升級）
      const last = e.events.filter((v) => v.kind === "再犯").at(-1);
      const up = e.events.some((v) => v.kind === "升級" && v.date >= last.date);
      (up ? promoted : decide).push(up ? `${tag} 已升級成規則` : `${tag} 再犯但沒有升級（看那一條的回覆）`);
    }
    if (n("淘汰")) retired.push(tag);
  }
  const range = `${md(from)}–${md(today)}`;
  const tiers = tierLine(tasks, inRange);
  const lines = [];
  if (!neu.length && !used.length && !again.length && !retired.length) {
    lines.push(`這週沒有新的糾正，也沒有再犯（${range}）`);
    if (tiers) lines.push(tiers);
  } else {
    const again_n = again.reduce((x, y) => x + y, 0);
    lines.push(`這週學到什麼（${range}）`);
    lines.push(`- 新教訓 ${neu.length} 條${neu.length ? "：" + neu.join("、") : ""}`);
    lines.push(`- 有用到：${used.length ? used.join("、") : "無"}`);
    lines.push(`- 再犯：${again_n} 次${promoted.length ? " → " + promoted.join("、") : ""}`);
    lines.push(`- 淘汰：${retired.length}${retired.length ? "（" + retired.join("、") + "）" : ""}`);
    if (tiers) lines.push(tiers);
    lines.push(`- 需要你決定：${decide.length ? decide.join("、") : "無"}`);
  }
  if (bad.length) lines.push(`格式有問題：${bad.join("、")}`);
  return lines.join("\n");
}

function main(argv) {
  const opt = { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..") };   // skills/self-improving/ → 專案根目錄
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, "");
    if (!["since", "now", "root"].includes(k) || argv[i + 1] === undefined) { console.error(`不認識的參數：${argv[i]}`); process.exit(2); }
    opt[k] = argv[i + 1];
  }
  const today = taipeiDate(opt.now ? new Date(opt.now) : new Date());
  const since = opt.since && opt.since !== "never" ? opt.since : addDays(today, -7);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) { console.error(`--since 要是 YYYY-MM-DD：${since}`); process.exit(2); }
  console.log(report(collect(path.resolve(opt.root)), since, today));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
