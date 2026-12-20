// 窗外景縮圖（R4）：node dashboard/views/thumbs.mjs <repo> <輸出資料夾>，再 sips -Z 320 縮成 320×200 放 dashboard/assets/views/。每個主題白天一張，鏡頭對著西北角牆外；不帶名牌、名冊、小地圖
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn } from "node:child_process";
const [W, OUT] = process.argv.slice(2), { chromium } = await import(path.join(W, "dashboard/test/playwright.mjs"));
fs.mkdirSync(OUT, { recursive: true });
const rt = fs.mkdtempSync(path.join(os.tmpdir(), "t5th-")); fs.mkdirSync(path.join(rt, "runs"), { recursive: true });
const team = path.join(rt, "team.json"); fs.writeFileSync(team, JSON.stringify({ departments: [] }));
const sv = spawn(process.execPath, [path.join(W, "dashboard/server.mjs")], { env: { ...process.env, OFFICE_PORT: "4614", OFFICE_TEAM_FILE: team, OFFICE_RUNTIME: rt, OFFICE_READONLY: "1", OFFICE_ROOT: W }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(ok => sv.stdout.on("data", d => String(d).includes("辦公室畫面") && ok()));
const b = await chromium.launch({ channel: "chrome" });
for (const id of ["C1", "C2", "A", "B"]) {
  const p = await b.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  p.on("pageerror", e => console.log("pageerror", e.message));
  await p.goto(`http://127.0.0.1:4614/?view=${id}&t=day`); await p.waitForFunction(id => window.office?.view?.() === id, id, { timeout: 20000 }); await p.waitForTimeout(2500);
  await p.addStyleTag({ content: ".labels, .rail, .minimap, .hint, .hire-btn, .mcap, #toast { display: none !important; }" });
  // 鏡頭照預設角度，對準西北角往外一點、拉近：畫面上半是牆外的景
  await p.evaluate(() => { const { camera, controls, PLAN, THREE_V } = window.office, F = PLAN.floor, off = camera.position.clone().sub(controls.target);
    controls.target.set(F.x0 - 7, 0, F.z0 - 7); camera.position.copy(controls.target).add(off); camera.zoom = 1.5; camera.updateProjectionMatrix(); controls.update(); });
  await p.waitForTimeout(800);
  const r = await p.evaluate(() => { const b = document.querySelector("#view canvas").getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; });
  await p.screenshot({ path: path.join(OUT, `${id}.png`), clip: { x: r[0] + (r[2] - 640) / 2, y: r[1] + (r[3] - 400) / 2, width: 640, height: 400 } });
  console.log("thumb", id);
  await p.close();
}
await b.close(); sv.kill();
