// 績效分頁測試共用：把 kpi-fixture/runtime 複製到暫存資料夾（<tmp>/runtime，<tmp> 就是假的 repo 根目錄），
// 把 tsv 與 lock 裡的 __ROOT__ 換成真的路徑，再放一個指到 runtime 外面的 symlink（F4）。repo 裡的 fixture 不會被寫到。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "kpi-fixture", "runtime");
export const NOW = "2026-10-28T12:00:00+08:00";
export const RUN_A = "20261026-0900-alpha";

export function makeRuntime() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kpi-")));
  const runtime = path.join(root, "runtime");
  fs.cpSync(FIXTURE, runtime, { recursive: true });
  for (const f of fs.readdirSync(path.join(runtime, "depts"), { recursive: true }).map(p => path.join(runtime, "depts", p))) {
    if (/dispatches\.tsv$|lock\/task$/.test(f)) fs.writeFileSync(f, fs.readFileSync(f, "utf8").replaceAll("__ROOT__", root));
  }
  fs.writeFileSync(path.join(runtime, "depts", "dev-agent", "lock", "pid"), String(process.pid));   // 活著的鎖：B.T7 還在跑
  fs.writeFileSync(path.join(root, "secret.txt"), "secret\n");
  fs.symlinkSync(path.join(root, "secret.txt"), path.join(runtime, "runs", RUN_A, "artifacts", "leak.md"));
  return { root, runtime, scores: path.join(runtime, "kpi", "scores.json"), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// 在這個 process 裡起 server（跟 derive.test.mjs 一樣），port 由系統挑
export async function startServer(runtime) {
  process.env.OFFICE_RUNTIME = runtime;
  process.env.OFFICE_NOW = NOW;
  process.env.OFFICE_PORT = "0";
  const { server } = await import("../server.mjs");
  await new Promise(r => server.listening ? r() : server.once("listening", r));
  return server.address().port;
}
