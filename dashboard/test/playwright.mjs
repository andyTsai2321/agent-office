// e2e 共用：repo 沒有 package.json、不加依賴，playwright 用 Playwright MCP 在 npx 快取裡的那一份（挑版本最新的；可用 PLAYWRIGHT_PATH 指定），找不到就失敗。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

function findPlaywright() {
  if (process.env.PLAYWRIGHT_PATH) return process.env.PLAYWRIGHT_PATH;
  const base = path.join(os.homedir(), ".npm/_npx");
  const found = (fs.existsSync(base) ? fs.readdirSync(base) : []).map(d => path.join(base, d, "node_modules/playwright"))
    .filter(d => fs.existsSync(path.join(d, "package.json")))
    .map(d => ({ d, v: JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8")).version }))
    .sort((a, b) => b.v.localeCompare(a.v, "en", { numeric: true }));
  if (!found.length) { console.error("找不到 playwright（~/.npm/_npx/*/node_modules/playwright）。先讓 Playwright MCP 跑過一次，或設 PLAYWRIGHT_PATH"); process.exit(1); }
  return found[0].d;
}
const pw = findPlaywright();
console.log(`playwright: ${pw} (${JSON.parse(fs.readFileSync(path.join(pw, "package.json"), "utf8")).version})`);
export const { chromium } = await import(pathToFileURL(path.join(pw, "index.mjs")).href);
