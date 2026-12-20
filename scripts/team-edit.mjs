#!/usr/bin/env node
// 總經理改 team.json 一律用這支（不要手動建鎖或直接改檔）：跟辦公室網頁共用同一把鎖和同一套寫入（dashboard/hire.mjs）。
//   node scripts/team-edit.mjs seats                       列出空位：每座桌島是哪個部門、還有哪些空位（第一個就是建議的位子）；辦公室空幾間
//   node scripts/team-edit.mjs add - <<'EOF' … EOF         招人（JSON 從 stdin 讀，文字裡有 ' 也沒問題）：建 agents/<id>/ 並加進 team.json
//                                                         欄位同網頁的招人卡（background 選填，只寫進 IDENTITY.md）；look 可省略＝用職缺的預設外型。也接受 add '<json>'
//   node scripts/team-edit.mjs seat <id> <座位碼>          換座位（桌島 A-1～D-8；辦公室 O-1～O-12，O-7～O-12 在東翼）
//   node scripts/team-edit.mjs remove <id>                 離職：agents/<id> 搬到 agents/_離職/<id>-YYYYMMDD，從 team.json 移除
//   node scripts/team-edit.mjs group <部門名> <分群|->     組織圖分群（最多 12 字）；- 是拿掉分群（歸到「其他」）
//   node scripts/team-edit.mjs reports-to <id> <上司 id|->  回報線：上司要在名單上、不能是自己、不能繞成迴圈；- 是改回向總經理回報
//   node scripts/team-edit.mjs title <id> <職稱>           改職稱（1–32 字）
// 成功印 JSON、exit 0；失敗印原因、exit 1，什麼都沒改。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hire, moveSeat, removePerson, setGroup, setReportsTo, setTitle, options, storePaths } from "../dashboard/hire.mjs";

const ROOT = process.env.OFFICE_ROOT ? path.resolve(process.env.OFFICE_ROOT) : path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const P = storePaths(ROOT);
const [cmd, ...args] = process.argv.slice(2);
try {
  let out;
  if (cmd === "seats") {
    const o = options(P), free = c => !o.seats.taken[c];
    out = { islands: o.seats.islands.map(s => ({ id: s.id, dept: s.dept || "空桌島", free: s.seats.filter(free) })), offices: o.seats.offices.filter(free), full: o.full, orphans: o.orphans };
  }
  else if (cmd === "add" && args[0]) {
    const body = JSON.parse(args[0] === "-" ? fs.readFileSync(0, "utf8") : args[0]);
    if (body.seat == null) throw new Error("要寫 seat（座位碼）：先跑 node scripts/team-edit.mjs seats 看空位");
    if (body.look == null) { const roles = JSON.parse(fs.readFileSync(P.roles, "utf8")); body.look = (roles.find(r => r.key === body.role) || roles.find(r => r.key === "_defaults"))?.look; }
    out = hire(P, body, { owner: "atlas" });
  }
  else if (cmd === "seat" && args.length === 2) out = moveSeat(P, { id: args[0], seat: args[1] }, { owner: "atlas" });
  else if (cmd === "remove" && args.length === 1) out = removePerson(P, args[0], { owner: "atlas" });
  else if (cmd === "group" && args.length === 2) out = setGroup(P, args[0], args[1], { owner: "atlas" });
  else if (cmd === "reports-to" && args.length === 2) out = setReportsTo(P, args[0], args[1], { owner: "atlas" });
  else if (cmd === "title" && args.length === 2) out = setTitle(P, args[0], args[1], { owner: "atlas" });
  else { console.error(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1).filter((l, i, a) => a.slice(0, i + 1).every(x => x.startsWith("//"))).map(l => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(1); }
  console.log(JSON.stringify(out, null, 2));
} catch (e) {
  console.error(`沒有改任何東西：${e.message}`);
  process.exit(1);
}
