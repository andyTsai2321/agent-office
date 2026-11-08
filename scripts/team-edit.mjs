#!/usr/bin/env node
// 總經理改 team.json 一律用這支（不要手動建鎖或直接改檔）：跟辦公室網頁共用同一把鎖和同一套寫入（dashboard/hire.mjs）。
//   node scripts/team-edit.mjs seats                       列出現在的空位（座位碼）
//   node scripts/team-edit.mjs add '<json>'                招人：建 agents/<id>/ 並加進 team.json（欄位同網頁的招人卡，look 可省略＝用職缺的預設外型）
//   node scripts/team-edit.mjs seat <id> <座位碼>          換座位
//   node scripts/team-edit.mjs remove <id>                 離職：agents/<id> 搬到 agents/_離職/<id>-YYYYMMDD，從 team.json 移除
// 成功印 JSON、exit 0；失敗印原因、exit 1，什麼都沒改。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hire, moveSeat, removePerson, options, storePaths } from "../dashboard/hire.mjs";

const ROOT = process.env.OFFICE_ROOT ? path.resolve(process.env.OFFICE_ROOT) : path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const P = storePaths(ROOT);
const [cmd, ...args] = process.argv.slice(2);
try {
  let out;
  if (cmd === "seats") { const o = options(P); out = { free: [...o.seats.islands.flatMap(s => s.seats), ...o.seats.offices].filter(c => !o.seats.taken[c]), full: o.full, orphans: o.orphans }; }
  else if (cmd === "add" && args[0]) {
    const body = JSON.parse(args[0]);
    if (body.look == null) { const roles = JSON.parse(fs.readFileSync(P.roles, "utf8")); body.look = (roles.find(r => r.key === body.role) || roles.find(r => r.key === "_defaults"))?.look; }
    out = hire(P, body, { owner: "atlas" });
  }
  else if (cmd === "seat" && args.length === 2) out = moveSeat(P, { id: args[0], seat: args[1] }, { owner: "atlas" });
  else if (cmd === "remove" && args.length === 1) out = removePerson(P, args[0], { owner: "atlas" });
  else { console.error(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 7).map(l => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(1); }
  console.log(JSON.stringify(out, null, 2));
} catch (e) {
  console.error(`沒有改任何東西：${e.message}`);
  process.exit(1);
}
