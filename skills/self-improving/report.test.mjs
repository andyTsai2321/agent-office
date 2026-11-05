// node --test skills/self-improving/report.test.mjs — 每週自我改進報告：fixture 有 3 個 agent、跨週的各種事件、archive、格式錯的行、台北和 UTC 不同天的邊界
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "report.mjs");
// 路徑用變數組：gate 的死連結檢查會把字面上的 workspace/、agents/ 路徑當成 repo 裡的檔
const WS = "workspace", AG = "agents";
const run = (...args) => execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" }).trimEnd();

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "si-report-"));
  for (const [p, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), body);
  }
  return root;
}

const FULL = {
  [`${WS}/self-improving/corrections.md`]: `# Corrections Log

### C1 · 2026-11-04 · 部門說找不到時
- 原話：「你沒抽查」
- 錯在：直接轉給老闆
- 下次：先抽查再轉
- 狀態：active
- 套用 2026-11-10 r1/T2：抽查了 GitHub
### C2 · 2026-10-20 · 每輪交付
- 原話：「沒對回原始需求」
- 錯在：x
- 下次：對回原始需求
- 狀態：rule
- 再犯 2026-11-05：「又沒對回」
- 升級 2026-11-05 → memory.md Rules R1
`,
  [`${AG}/scout/self-improving/corrections.md`]: `# Corrections Log

### C1 · 2026-11-03 · 回報找不到時
- 原話：「GitHub 就有」
- 狀態：active
- 套用 2026-11-03 r0/T1：上週的，不算
- 套用 2026-11-06 r2/T1：查了 GitHub
- 套用 2026-11-07 r3/T1：查了 changelog
### Cx 這行格式錯
- 再犯 11/06：日期格式錯
`,
  [`${AG}/writer/self-improving/corrections.md`]: `# Corrections Log

### C1 · 2026-10-01 · 推薦時
- 原話：「只推一個就好」
- 狀態：active
- 再犯 2026-11-08：「又推三個」
### C3 · 2026-10-01 · 升級過、撤回後又再犯
- 狀態：active
- 再犯 2026-10-02：「上個月那次」
- 升級 2026-10-02 → memory.md Rules R1
- 撤回 2026-10-10：老闆說先不要
- 再犯 2026-11-08：「這週又犯」
`,
  [`${AG}/writer/self-improving/archive/2026-11.md`]: `### C2 · 2026-09-01 · 舊的教訓
- 狀態：retired
- 淘汰 2026-11-09：老闆說不用了 → archive/
`,
  [`${AG}/helper/self-improving/corrections.md`]: "# Corrections Log\n",
};

test("完整的一週：數字跟 fixture 一致（台北時間 11/10 00:30，UTC 還是 11/09）", () => {
  const root = fixture(FULL);
  assert.equal(run("--root", root, "--since", "2026-11-03", "--now", "2026-11-09T16:30:00Z"), [
    "這週學到什麼（11/04–11/10）",
    "- 新教訓 1 條：Atlas C1「部門說找不到時」",
    "- 有用到：Atlas C1 套用 1 次、scout C1 套用 2 次",
    "- 再犯：3 次 → Atlas C2 已升級成規則",
    "- 淘汰：1（writer C2）",
    "- 需要你決定：writer C1 再犯但沒有升級（看那一條的回覆）、writer C3 再犯但沒有升級（看那一條的回覆）",
    `格式有問題：${AG}/scout/self-improving/corrections.md:9、${AG}/scout/self-improving/corrections.md:10`,
  ].join("\n"));
});

test("空的一週也印一行", () => {
  const root = fixture({ [`${AG}/helper/self-improving/corrections.md`]: "# Corrections Log\n", [`${WS}/self-improving/corrections.md`]: "# Corrections Log\n" });
  assert.equal(run("--root", root, "--since", "2026-12-01", "--now", "2026-12-08T01:00:00Z"), "這週沒有新的糾正，也沒有再犯（12/02–12/08）");
});

test("沒給 --since（或 never）：最近 7 天；補發時涵蓋 --since 到今天", () => {
  const root = fixture(FULL);
  // 週三補發，上次是 9 天前
  assert.match(run("--root", root, "--since", "2026-11-02", "--now", "2026-11-11T03:00:00+08:00"), /^這週學到什麼（11\/03–11\/11）/);
  assert.match(run("--root", root, "--now", "2026-11-10T09:05:00+08:00"), /^這週學到什麼（11\/04–11\/10）/);
  assert.match(run("--root", root, "--since", "never", "--now", "2026-11-10T09:05:00+08:00"), /^這週學到什麼（11\/04–11\/10）/);
});

test("壞參數 exit 2", () => {
  assert.throws(() => run("--since", "11/03"), (e) => e.status === 2);
  assert.throws(() => run("--bogus", "x"), (e) => e.status === 2);
});

// 分級：一件 = (run, task)；tier 是 ledger.py --tier 寫的欄位；出包 = 狀態變過 rejected 或 revision_required；壞帳本跳過；沒分級不算
const ledger = (tasks) => JSON.stringify({ schema_version: "agent-office-ledger/1", tasks });
const T = (task_id, tier, ...hist) => ({ task_id, ...(tier ? { tier } : {}), state_history: hist.map(([to, ts]) => ({ to, ts })) });
const LEDGERS = {
  "runtime/runs/r1/dispatch-ledger.json": ledger([
    T("T1", "🟡", ["sent", "2026-11-05T21:08:12+08:00"], ["accepted", "2026-11-05T22:00:00+08:00"]),
    T("T2", "🔴", ["sent", "2026-11-05T21:10:00+08:00"], ["revision_required", "2026-11-06T09:00:00+08:00"], ["accepted", "2026-11-06T12:00:00+08:00"]),
    T("T3", null, ["sent", "2026-11-05T21:20:00+08:00"], ["rejected", "2026-11-05T21:30:00+08:00"]),
  ]),
  "runtime/runs/r2/dispatch-ledger.json": ledger([
    T("J1", "🟢", ["planned", "2026-11-04T23:30:00Z"]),   // 台北 11/05
    T("J2", "🟡", ["sent", "2026-11-05T10:00:00+08:00"], ["rejected", "2026-11-05T11:00:00+08:00"]),
    T("OLD", "🔴", ["rejected", "2026-10-01T10:00:00+08:00"]),   // 期間外
  ]),
  "runtime/runs/r3/dispatch-ledger.json": "{壞掉",
};

test("分級行：計數、出包、沒分級不算、壞帳本跳過，放在「需要你決定」前面", () => {
  const root = fixture({ ...FULL, ...LEDGERS });
  const lines = run("--root", root, "--since", "2026-11-03", "--now", "2026-11-09T16:30:00Z").split("\n");
  const tier = "- 分級：🟢 1 件、🟡 2 件、🔴 1 件；出包 2 件（r1/T2、r2/J2）";
  assert.equal(lines.indexOf(tier), lines.findIndex((l) => l.startsWith("- 需要你決定")) - 1);
});

test("空的一週有分級也印；沒有分級就維持一行；出包超過 3 個只列 3 個", () => {
  const empty = { [`${WS}/self-improving/corrections.md`]: "# Corrections Log\n" };
  const many = ledger(Array.from({ length: 4 }, (_, i) => T(`T${i}`, "🔴", ["rejected", "2026-11-05T10:00:00+08:00"])));
  assert.equal(run("--root", fixture({ ...empty, "runtime/runs/x/dispatch-ledger.json": many }), "--since", "2026-11-03", "--now", "2026-11-09T01:00:00Z"),
    "這週沒有新的糾正，也沒有再犯（11/04–11/09）\n- 分級：🟢 0 件、🟡 0 件、🔴 4 件；出包 4 件（x/T0、x/T1、x/T2 等）");
  assert.equal(run("--root", fixture({ ...empty, "runtime/runs/x/dispatch-ledger.json": "{壞\n" }), "--since", "2026-11-03", "--now", "2026-11-09T01:00:00Z"),
    "這週沒有新的糾正，也沒有再犯（11/04–11/09）");
});
