#!/usr/bin/env node
// 辦公室事件監看（老闆 2026-11-11）：給總經理用 Claude Code 的 Monitor 掛，stdout 每一行就是一則通知。
//   node skills/agent-dispatch/scripts/office-events.mjs [runtime/office-events.log]
// 從啟動當下的檔尾開始看（舊事件不重送）；檔案還不存在就等它出現；被截短或換掉就從頭讀新的。
// 只輸出完全符合「MEETING_START|MEETING_REPLY <run_id> <UTC 時間>」或「HIRE_SUGGEST <id> <UTC 時間>」的行，其他（假行、多欄、夾帶的文字）全部丟掉。
// 收到之後怎麼核對、能不能開會，照 workspace/AGENTS.md「開會」，這支不做判斷。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const EVENT_RE = /^(MEETING_(START|REPLY) \d{8}-\d{4}-[a-z0-9-]+|HIRE_SUGGEST \d{8}-\d{6}-[0-9a-f]{6}) \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;   // REPLY：等你意見在頁面回覆了（老闆 2026-11-14）；HIRE_SUGGEST：招人卡要 AI 建議（2026-11-15）
// 一段新讀到的文字 → [要輸出的行, 還沒收到換行的尾巴]
export function pick(buf, chunk) {
  const parts = (buf + chunk).split("\n"), rest = parts.pop();
  // 尾巴太長（沒有換行的垃圾）就丟掉，留一個 \0：這一行之後接上的部分開頭是 \0，一定不合格，到下一個換行才重新判斷（審查 meeting-start B2 M1）
  return [parts.filter(l => EVENT_RE.test(l)), rest.length > 4096 ? "\0" : rest];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = path.resolve(process.argv[2] || path.join(HERE, "..", "..", "..", "runtime", "office-events.log"));
  const size = () => { try { const st = fs.statSync(file); return { n: st.size, ino: st.ino }; } catch { return null; } };
  let s0 = size(), pos = s0?.n ?? 0, ino = s0?.ino, buf = "";
  // ponytail: 每秒 stat 一次（fs.watch 在 macOS 漏事件、檔案還不存在也掛不上）；事件一天幾次，1 秒延遲夠用
  setInterval(() => {
    const s = size();
    if (!s) return;
    if (s.ino !== ino || s.n < pos) { ino = s.ino; pos = 0; buf = ""; }   // 新檔或被截短：從頭讀
    if (s.n === pos) return;
    const fd = fs.openSync(file, "r"), b = Buffer.alloc(s.n - pos);
    try { fs.readSync(fd, b, 0, b.length, pos); } finally { fs.closeSync(fd); }
    pos = s.n;
    const [out, rest] = pick(buf, b.toString("utf8")); buf = rest;
    for (const l of out) process.stdout.write(l + "\n");
  }, 1000);
}
