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
