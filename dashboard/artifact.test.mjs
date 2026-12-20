// node dashboard/artifact.test.mjs — 交件預覽 API（R2 ①、T3）：路徑穿越、symlink、機密檔名、超大檔各一個測試；任務詳情的版本；server 的回應標頭
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { artifactFile, taskDetail } from "./artifact.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url));
let n = 0; const ok = async (name, fn) => { await fn(); n++; };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "artifact-")), runs = path.join(root, "runs"), run = path.join(runs, "r1"), art = path.join(run, "artifacts");
fs.mkdirSync(path.join(art, "shots"), { recursive: true });
fs.writeFileSync(path.join(art, "report.md"), "# 報告\n<script>alert(1)</script>");
fs.writeFileSync(path.join(art, "shots", "a.png"), Buffer.from([137, 80, 78, 71]));
fs.writeFileSync(path.join(art, "page.html"), "<script>alert(1)</script>");
fs.writeFileSync(path.join(art, ".env"), "TOKEN=x"); fs.writeFileSync(path.join(art, "id_rsa.txt"), "key");
fs.writeFileSync(path.join(art, "big.log"), Buffer.alloc(1024 * 1024 + 1, 97));
fs.writeFileSync(path.join(run, "task-T1.md"), "# 派工單");
fs.writeFileSync(path.join(run, "secret.md"), "run 底下、artifacts 外面");
fs.writeFileSync(path.join(root, "outside.md"), "外面");
fs.symlinkSync(path.join(root, "outside.md"), path.join(art, "link.md"));          // symlink 指到 runs 外面
fs.symlinkSync(path.join(run, "secret.md"), path.join(art, "link2.md"));           // symlink 指到 run 裡、artifacts 外面
fs.writeFileSync(path.join(root, "outside-big.log"), Buffer.alloc(1024 * 1024 + 1, 97));
fs.symlinkSync(path.join(root, "outside-big.log"), path.join(art, "lbig.log"));   // symlink 指到外面的大檔（B4 N4）
fs.writeFileSync(path.join(art, "id_rsa-big.txt"), Buffer.alloc(1024 * 1024 + 1, 97));   // 機密檔名的大檔
fs.writeFileSync(path.join(run, "dispatch-ledger.json"), JSON.stringify({ run_id: "r1", objective: "示範", tasks: [{ task_id: "T2", title: "主圖", state: "accepted", worker: { executed: "design" },
  contracts: ["task-T2.md", "task-T2-rev1.md"], expected_artifacts: [{ path: "artifacts/report.md" }, { path: "artifacts/missing.md" }],
  state_history: [{ to: "sent", ts: "2026-11-09T14:35:00+08:00" }, { to: "submitted", ts: "2026-11-09T15:00:00+08:00" }, { to: "revision_required", ts: "2026-11-09T15:33:00+08:00", reason: "缺 375" },
    { to: "sent", ts: "2026-11-09T16:00:00+08:00" }, { to: "submitted", ts: "2026-11-09T21:00:00+08:00" }, { to: "accepted", ts: "2026-11-09T22:29:00+08:00" }] }] }));
const st = (r, p) => artifactFile(runs, r, p).status;

await ok("可以讀：artifacts 裡的 .md、子資料夾的圖片、run 底下的派工單；文字用 text/plain、圖片照類型", () => {
  const a = artifactFile(runs, "r1", "artifacts/report.md"); assert.equal(a.status, 200); assert.equal(a.type, "text/plain; charset=utf-8");
  assert.equal(artifactFile(runs, "r1", "artifacts/shots/a.png").type, "image/png");
  assert.equal(st("r1", "task-T1.md"), 200);
});
await ok("路徑穿越：..、編碼過的 ..、絕對路徑、~、run 是 ../、只能讀 artifacts 和派工單", () => {
  for (const p of ["artifacts/../task-T1.md", "artifacts/../../../outside.md", "artifacts/shots/../../secret.md", "/etc/hosts", "artifacts//etc/hosts", "~/.ssh/id_rsa", "secret.md", "dispatch-ledger.json", "task-T1.md/../secret.md"])
    assert.notEqual(st("r1", p), 200, p);
  for (const r of ["..", "../r1", "r1/..", "", "r1%2F..", "R1;rm"]) assert.equal(st(r, "artifacts/report.md"), r === "" || /[^A-Za-z0-9_-]/.test(r) ? 400 : 404, r);
});
await ok("symlink：指到 runs 外面、指到 run 裡 artifacts 外面，都擋", () => {
  assert.equal(st("r1", "artifacts/link.md"), 404); assert.equal(st("r1", "artifacts/link2.md"), 404);
});
await ok("機密檔名：.env、金鑰類檔名擋；HTML、SVG 這類檔案不預覽（415）", () => {
  assert.equal(st("r1", "artifacts/.env"), 415);   // 副檔名不在清單（就算在也會被機密檔名擋）
  assert.equal(st("r1", "artifacts/id_rsa.txt"), 404);
  assert.equal(st("r1", "artifacts/page.html"), 415);
  fs.writeFileSync(path.join(art, ".env.md"), "x"); assert.equal(st("r1", "artifacts/.env.md"), 404);
});
await ok("超大檔：超過 1MB 回 413，不讀內容；symlink 指到外面的大檔、機密檔名的大檔都是 404（B4 N4：不能拿來判斷檔案在不在）", () => {
  assert.equal(st("r1", "artifacts/big.log"), 413); assert.equal(st("r1", "artifacts/lbig.log"), 404); assert.equal(st("r1", "artifacts/id_rsa-big.txt"), 404);
});
await ok("任務詳情：版本數＝派工單數、每版的下一步、花多久、只列存在的交件、不放 token", () => {
  const t = taskDetail(runs, "r1", "T2", Date.parse("2026-11-10T00:00:00+08:00"));
  assert.equal(t.versions.length, 2);
  assert.deepEqual(t.versions.map(v => [v.contract, v.next?.to, v.next?.reason || ""]), [["task-T2.md", "revision_required", "缺 375"], ["task-T2-rev1.md", "accepted", ""]]);
  assert.deepEqual(t.took, { from: "2026-11-09T14:35:00+08:00", to: "2026-11-09T22:29:00+08:00", min: 474 });
  assert.deepEqual(t.files.map(f => f.path), ["artifacts/report.md"]);
  assert.ok(!JSON.stringify(t).match(/token/i));
  assert.equal(taskDetail(runs, "r1", "T9"), null); assert.equal(taskDetail(runs, "../r1", "T2"), null);
});
await ok("server：/api/artifact 文字回 text/plain＋nosniff＋CSP sandbox；擋下的回 JSON 錯誤；只能 GET", async () => {
  const port = 21000 + Math.floor(Math.random() * 9000), team = path.join(root, "team.json"); fs.writeFileSync(team, JSON.stringify({ departments: [] }));
  const sv = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, NODE_ENV: "test", OFFICE_PORT: String(port), OFFICE_RUNTIME: root, OFFICE_TEAM_FILE: team, OFFICE_READONLY: "1", HOME: root }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise((res, rej) => { sv.stdout.on("data", d => String(d).includes("辦公室畫面") && res()); setTimeout(() => rej(new Error("server 沒起來")), 8000); });
    const base = `http://127.0.0.1:${port}/api/artifact?run=r1&path=`;
    let r = await fetch(base + "artifacts/report.md");
    assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8"); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-security-policy"), /sandbox/); assert.match(await r.text(), /<script>/);   // 原文照給，前端負責跳脫
    for (const p of ["artifacts/../../outside.md", "artifacts/link.md", "artifacts/big.log", "artifacts/page.html"]) { r = await fetch(base + encodeURIComponent(p)); assert.ok(r.status >= 400, p); assert.equal((await r.json()).ok, false); }
    r = await fetch(base + "artifacts/report.md", { method: "POST" }); assert.equal(r.status, 405);
    r = await fetch(`http://127.0.0.1:${port}/api/task?run=r1&task=T2`); assert.equal((await r.json()).versions.length, 2);
    for (const u of ["/api/task?run=r1&task=T2", "/api/wait"]) { r = await fetch(`http://127.0.0.1:${port}${u}`, { method: "POST" }); assert.equal(r.status, 405, u); assert.equal(r.headers.get("allow"), "GET"); }   // B4 N6、wait B1 N5
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/wait`)).status, 200);
  } finally { sv.kill(); }
});
fs.rmSync(root, { recursive: true, force: true });
console.log(`artifact ok（${n} 項）`);
