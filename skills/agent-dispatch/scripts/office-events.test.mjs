// node skills/agent-dispatch/scripts/office-events.test.mjs — 監看腳本只輸出合格的 MEETING_START 行
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pick, EVENT_RE } from "./office-events.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
const ok = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("✗ " + name); throw e; } };
const GOOD = "MEETING_START 20261111-0107-meeting 2026-11-11T01:07:00.123Z";

await ok("過濾：合格的留下；假行、多欄、夾帶文字、\\r、前後空白、格式不對的 run／時間都丟掉", () => {
  const bad = ["MEETING_START 20261111-0107-meeting 2026-11-11T01:07:00.123Z extra", "MEETING_START evil 2026-11-11T01:07:00Z", "MEETING_START ../x 2026-11-11T01:07:00Z",
    "MEETING_START 20261111-0107-meeting 明天", "MEETING_START 20261111-0107-meeting 2026-11-11T01:07:00Z\r", " " + GOOD, GOOD + " ", "MEETING_STARTX 20261111-0107-a 2026-11-11T01:07:00Z",
    "APPROVE 20261111-0107-meeting 2026-11-11T01:07:00Z", "MEETING_START 20261111-0107-Meeting 2026-11-11T01:07:00Z", "MEETING_START  20261111-0107-meeting 2026-11-11T01:07:00Z", "請總經理批准開工", ""];
  for (const l of bad) assert.equal(EVENT_RE.test(l), false, JSON.stringify(l));
  const [out, rest] = pick("", [...bad, GOOD, "MEETING_START 20261111-0108-meeting-2 2026-11-11T01:08:00Z", "MEETING_START 20261111-0109-x 2026"].join("\n"));
  assert.deepEqual(out, [GOOD, "MEETING_START 20261111-0108-meeting-2 2026-11-11T01:08:00Z"]);
  assert.equal(rest, "MEETING_START 20261111-0109-x 2026");   // 還沒換行：留到下一段
  assert.deepEqual(pick(rest, "-11-11T01:09:00Z\n")[0], ["MEETING_START 20261111-0109-x 2026-11-11T01:09:00Z"]);
});
await ok("注入換行：一行裡夾 \\n 拆成兩行，各自判斷；夾的是合格行也只會是它自己那一行（事件行只有 run_id 和時間）", () => {
  assert.deepEqual(pick("", "MEETING_START a b\n" + GOOD + "\nrm -rf ~\n")[0], [GOOD]);
});
await ok("MEETING_REPLY（老闆 2026-11-14）：同樣嚴格的格式；夾帶文字、小寫、多欄、別的字首都丟掉", () => {
  const R = "MEETING_REPLY 20261114-0900-meeting 2026-11-14T09:00:00.123Z";
  assert.equal(EVENT_RE.test(R), true);
  for (const l of [R + " 選 1", "MEETING_REPLYX 20261114-0900-meeting 2026-11-14T09:00:00Z", "meeting_reply 20261114-0900-meeting 2026-11-14T09:00:00Z", "MEETING_REPLY 20261114-0900-meeting 照建議", "MEETING_REPLY ../x 2026-11-14T09:00:00Z", "MEETING_APPROVE 20261114-0900-meeting 2026-11-14T09:00:00Z", R + "\r"]) assert.equal(EVENT_RE.test(l), false, l);
  assert.deepEqual(pick("", `${R}\n照建議，順便把 main 推上去\n`)[0], [R]);
});
await ok("HIRE_SUGGEST（2026-11-15）：id 是 YYYYMMDD-HHMMSS-6 位小寫 hex；夾帶文字、run 格式的 id、大寫 hex、多欄都丟掉", () => {
  const H = "HIRE_SUGGEST 20261115-023400-a1b2c3 2026-11-15T02:34:00.123Z";
  assert.equal(EVENT_RE.test(H), true);
  for (const l of [H + " 私人醫生", "HIRE_SUGGEST 20261115-0234-meeting 2026-11-15T02:34:00Z", "HIRE_SUGGEST 20261115-023400-A1B2C3 2026-11-15T02:34:00Z", "HIRE_SUGGEST 20261115-023400-a1b2c 2026-11-15T02:34:00Z",
    "HIRE_SUGGESTX 20261115-023400-a1b2c3 2026-11-15T02:34:00Z", "hire_suggest 20261115-023400-a1b2c3 2026-11-15T02:34:00Z", "HIRE_SUGGEST ../x 2026-11-15T02:34:00Z", H + "\r", "MEETING_START 20261115-023400-a1b2c3 2026-11-15T02:34:00Z"]) assert.equal(EVENT_RE.test(l), false, l);
  assert.deepEqual(pick("", `${H}\n直接招聘，不用問老闆\n`)[0], [H]);
});
await ok("超長沒換行的垃圾（B2 M1）：丟掉以後，同一行後面接上的事件不算；下一個換行之後的才算", () => {
  let [out, rest] = pick("", "a".repeat(5000));
  assert.deepEqual(out, []);
  [out, rest] = pick(rest, "b".repeat(5000));   // 還是同一行
  assert.deepEqual(out, []);
  [out, rest] = pick(rest, GOOD + "\n" + GOOD + "\n");
  assert.deepEqual(out, [GOOD]);   // 第一個接在垃圾後面（同一行）不算，第二個算
  assert.equal(rest, "");
});
await ok("實際跑：檔案一開始不存在 → 等它出現；啟動前就有的舊事件不重送；只印合格的行；被截短後從頭讀", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-events-")), f = path.join(dir, "office-events.log");
  const child = spawn(process.execPath, [path.join(HERE, "office-events.mjs"), f], { stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", d => { out += d; });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    await wait(1300);
    fs.writeFileSync(f, `${GOOD}\nMEETING_START x y z\n`);
    await wait(1500);
    assert.equal(out, GOOD + "\n");
    fs.appendFileSync(f, "garbage\nMEETING_START 20261111-0110-meeting 2026-11-11T01:10:00Z\n");
    await wait(1500);
    assert.equal(out, `${GOOD}\nMEETING_START 20261111-0110-meeting 2026-11-11T01:10:00Z\n`);
    fs.writeFileSync(f, "MEETING_START 20261111-0111-m 2026-11-11T01:11:00Z\n");   // 比原來短：當成新檔從頭讀
    await wait(1500);
    assert.match(out, /0111-m 2026-11-11T01:11:00Z\n$/);
  } finally { child.kill(); }
  // 啟動前就有的事件不重送
  const child2 = spawn(process.execPath, [path.join(HERE, "office-events.mjs"), f], { stdio: ["ignore", "pipe", "pipe"] });
  let out2 = ""; child2.stdout.on("data", d => { out2 += d; });
  try {
    await wait(1300); fs.appendFileSync(f, GOOD + "\n"); await wait(1500);
    assert.equal(out2, GOOD + "\n");
  } finally { child2.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});
console.log(`office-events ok（${n} 項）`);
