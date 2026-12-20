// node dashboard/music.e2e.mjs [截圖資料夾] — 背景音樂（從舊版辦公室搬過來）：預設關、播放／暫停、音量與開關的保存、自動播放被擋時等互動、換曲、讀不到時改放別首、手機版面、/api/music 與 Range。
// fixture 跑在暫存資料夾的 server 上，不碰真的 runtime 與 4545。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "./test/playwright.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "music-e2e-"));
fs.writeFileSync(path.join(tmp, "team.json"), JSON.stringify({ departments: [] }));
const sv = spawn(process.execPath, [path.join(HERE, "server.mjs")], { env: { ...process.env, OFFICE_PORT: "0", OFFICE_TEAM_FILE: path.join(tmp, "team.json"), OFFICE_SESSION_FILE: path.join(tmp, "none.jsonl"), OFFICE_RUNTIME: path.join(tmp, "runtime"), OFFICE_IDENTITY_FILE: path.join(tmp, "IDENTITY.md") }, stdio: ["ignore", "pipe", "pipe"] });
let serr = ""; sv.stderr.on("data", d => { serr += d; });
const port = await new Promise((ok, bad) => { sv.stdout.on("data", d => { const m = /辦公室畫面：http:\/\/127\.0\.0\.1:(\d+)/.exec(String(d)); if (m) ok(m[1]); }); sv.on("exit", c => bad(new Error(`server exit ${c}\n${serr.slice(-2000)}`))); });
const URL0 = `http://127.0.0.1:${port}/`;
const E2E_MAX_MIN = Number(process.env.E2E_MAX_MIN) > 0 ? Number(process.env.E2E_MAX_MIN) : 20;
setTimeout(() => { console.log(`music e2e FAIL：超過 ${E2E_MAX_MIN} 分鐘上限`); sv.kill("SIGKILL"); process.exit(124); }, E2E_MAX_MIN * 60000).unref();
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
const ONLY = process.env.E2E_ONLY;
const ac = async (name, fn) => {
  if (ONLY && !name.includes(ONLY)) return;
  try { await fn(); results.push([name, "ok"]); console.log("ok  ", name); }
  catch (e) { results.push([name, "FAIL"]); console.log("FAIL", name, "\n", e.message); }
};
// 包住 play()：記錄呼叫次數與最後一個 audio；網址帶 ?reject=N 時前 N 次回 NotAllowedError（模擬瀏覽器擋自動播放，F3）
const PLAY_SPY = () => {
  const reject = Number(new URLSearchParams(location.search).get("reject") || 0);
  window.__play = { calls: 0, reject };
  const orig = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    window.__play.calls++; window.__audio = this;
    if (window.__play.reject > 0) { window.__play.reject--; return Promise.reject(new DOMException("blocked", "NotAllowedError")); }
    return orig.call(this);
  };
};
// 播放清單：預設固定成 repo 裡的兩首，測試不受老闆本機有沒有第 3 首影響；music: "real" 走 server 真的 /api/music，"404" 模擬舊版 server
const TWO = [{ url: "/assets/music/holizna-poor-but-happy.mp3", type: "audio/mpeg" }, { url: "/assets/music/omfgdude-lofi-hip-hop-loop.ogg", type: 'audio/ogg; codecs="vorbis"' }];
async function newPage(viewport = { width: 1280, height: 800 }, { music = TWO } = {}) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(PLAY_SPY);
  if (music === "404") await ctx.route("**/api/music", r => r.fulfill({ status: 404, body: "" }));
  else if (music === "slow") await ctx.route("**/api/music", r => setTimeout(() => r.continue().catch(() => {}), 2500));   // 真的清單，晚 2.5 秒才回
  else if (music !== "real" && music !== "slow") await ctx.route("**/api/music", r => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ tracks: music }) }));
  const page = await ctx.newPage();
  page.musicRequests = [];
  page.on("request", r => { if (r.url().includes("/assets/music/")) page.musicRequests.push(r.url()); });
  return page;
}
const open = async (page, q = "") => {
  const list = page.waitForResponse(r => r.url().endsWith("/api/music"), { timeout: 10000 }).catch(() => null);
  await page.goto(URL0 + q); await page.waitForFunction(() => typeof document.getElementById("mPlay").onclick === "function");
  await list; await page.waitForTimeout(100);   // 等清單套用
};
const btn = page => page.locator("#mPlay");
const st = async page => ({ text: await btn(page).textContent(), state: await btn(page).getAttribute("data-state"), pressed: await btn(page).getAttribute("aria-pressed") });
const playing = page => page.waitForFunction(() => window.__audio && !window.__audio.paused && window.__audio.currentTime > 0.2, null, { timeout: 15000 });
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem("office-music")));
const src = page => page.evaluate(() => window.__audio?.src || "");
const setMusicStorage = (page, v) => page.evaluate(v => localStorage.setItem("office-music", v), v);

try {
  const page = await newPage();
  await ac("預設關、不下載、不呼叫 play", async () => {
    await open(page);
    assert.deepEqual(await st(page), { text: "♪ 音樂：關", state: "off", pressed: "false" });
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => window.__play.calls), 0);
    assert.deepEqual(page.musicRequests, []);
    assert.equal(await page.locator("#mVol").inputValue(), "40");
  });
  await ac("按播放 → 播放中、記住開", async () => {
    await btn(page).click();
    await playing(page);
    assert.deepEqual(await st(page), { text: "❚❚ 播放中", state: "playing", pressed: "true" });
    assert.match(await src(page), /holizna-poor-but-happy\.mp3$/);
    assert.deepEqual(await saved(page), { on: true, vol: 40 });
  });
  await ac("音量即時套用並保存", async () => {
    await page.locator("#mVol").evaluate(e => { e.value = "70"; e.dispatchEvent(new Event("input", { bubbles: true })); });
    assert.equal(await page.evaluate(() => window.__audio.volume), 0.7);
    assert.deepEqual(await saved(page), { on: true, vol: 70 });
  });
  await ac("兩首輪流（ended 換下一首）", async () => {
    await page.evaluate(() => window.__audio.dispatchEvent(new Event("ended")));
    await page.waitForFunction(() => window.__audio.src.endsWith(".ogg") && !window.__audio.paused);
    assert.equal(await page.evaluate(() => window.__audio.loop), false);
    await page.waitForTimeout(300);
    assert.equal((await st(page)).state, "playing");   // 換曲不能讓按鈕跳成關
    await page.evaluate(() => window.__audio.dispatchEvent(new Event("ended")));
    await page.waitForFunction(() => window.__audio.src.endsWith(".mp3") && !window.__audio.paused);
    await page.waitForTimeout(300);
    assert.equal((await st(page)).state, "playing");
  });
  // 第 3 首：只在本機、不進 git（.gitignore）。檔案存在 → 三首輪播；不存在 → 兩首（S1）
  const TRACK3 = new URL("./assets/music/local/omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg", import.meta.url);
  await ac(`真的 /api/music：本機${fs.existsSync(TRACK3) ? "有" : "沒有"}第 3 首 → ${fs.existsSync(TRACK3) ? "三" : "兩"}首輪播（S1）`, async () => {
    const p5 = await newPage(undefined, { music: "real" });
    await open(p5);
    await btn(p5).click(); await playing(p5);
    const seen = [await src(p5)];
    for (let k = 0; k < 3; k++) {
      const prev = seen.at(-1);
      await p5.evaluate(() => window.__audio.dispatchEvent(new Event("ended")));
      await p5.waitForFunction(pv => window.__audio.src !== pv && !window.__audio.paused, prev);
      seen.push(await src(p5));
    }
    const names = seen.map(u => u.split("/").pop());
    const want = fs.existsSync(TRACK3)
      ? ["holizna-poor-but-happy.mp3", "omfgdude-lofi-hip-hop-loop.ogg", "omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg", "holizna-poor-but-happy.mp3"]
      : ["holizna-poor-but-happy.mp3", "omfgdude-lofi-hip-hop-loop.ogg", "holizna-poor-but-happy.mp3", "omfgdude-lofi-hip-hop-loop.ogg"];
    assert.deepEqual(names, want);
    await p5.context().close();
  });
  await ac("清單晚回來、使用者已經先開始聽 → 目前這首繼續播，下一首起照新清單（N3）", async () => {
    const p8 = await newPage(undefined, { music: "slow" });
    await p8.goto(URL0); await p8.waitForFunction(() => typeof document.getElementById("mPlay").onclick === "function");
    await setMusicStorage(p8, JSON.stringify({ on: true, vol: 40 }));
    const listBack = p8.waitForResponse(r => r.url().endsWith("/api/music"), { timeout: 15000 });
    await p8.reload(); await p8.waitForFunction(() => typeof document.getElementById("mPlay").onclick === "function");
    await p8.locator("h1").click();   // 清單還沒回來就互動 → 先用預設的兩首
    await playing(p8);
    const cur = await src(p8);
    await listBack; await p8.waitForTimeout(300);
    assert.equal(await src(p8), cur); assert.equal(await p8.evaluate(() => window.__audio.paused), false);   // 目前這首沒被打斷
    const seen = [];
    for (let k = 0; k < 2; k++) {
      const prev = await src(p8);
      await p8.evaluate(() => window.__audio.dispatchEvent(new Event("ended")));
      await p8.waitForFunction(pv => window.__audio.src !== pv && !window.__audio.paused, prev);
      seen.push((await src(p8)).split("/").pop());
    }
    assert.deepEqual(seen, fs.existsSync(TRACK3) ? ["omfgdude-lofi-hip-hop-loop.ogg", "omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg"] : ["omfgdude-lofi-hip-hop-loop.ogg", "holizna-poor-but-happy.mp3"]);
    await p8.context().close();
  });
  await ac("前端照 API 給的兩首清單播放（S1）", async () => {
    const p6 = await newPage();   // 預設就是兩首的清單
    await open(p6);
    await btn(p6).click(); await playing(p6);
    const a = await src(p6);
    for (const want of [".ogg", ".mp3"]) {
      const prev = await src(p6);
      await p6.evaluate(() => window.__audio.dispatchEvent(new Event("ended")));
      await p6.waitForFunction(([pv, w]) => window.__audio.src !== pv && window.__audio.src.endsWith(w) && !window.__audio.paused, [prev, want]);
    }
    assert.equal(await src(p6), a);
    assert.ok(p6.musicRequests.every(u => !u.includes("lowpass")));
    await p6.context().close();
  });
  await ac("舊版 server（沒有 /api/music）→ 用 repo 的兩首，照常播放（S1）", async () => {
    const p7 = await newPage(undefined, { music: "404" });
    await open(p7);
    await btn(p7).click(); await playing(p7);
    assert.match(await src(p7), /holizna-poor-but-happy\.mp3$/);
    await p7.context().close();
  });
  await ac("外部暫停／播放（媒體鍵、AirPods）會同步按鈕（N-b）", async () => {
    await page.evaluate(() => window.__audio.pause());
    await page.waitForFunction(() => document.getElementById("mPlay").dataset.state === "off");
    assert.equal((await saved(page)).on, false);
    await page.evaluate(() => window.__audio.play());
    await page.waitForFunction(() => document.getElementById("mPlay").dataset.state === "playing");
    assert.equal((await saved(page)).on, true);
    await btn(page).click();   // 外部恢復後，按一次就關（不是要按兩次）
    assert.equal((await st(page)).state, "off");
    await btn(page).click(); await playing(page);
  });
  await ac("換下一首時 play 被擋 → 變成等互動，不假裝在播（N-b）", async () => {
    await page.evaluate(() => { window.__play.reject = 1; window.__audio.dispatchEvent(new Event("ended")); });
    await page.waitForFunction(() => document.getElementById("mPlay").dataset.state === "waiting");
    await page.locator("h1").click();
    await playing(page);
    assert.equal((await st(page)).state, "playing");
  });
  // 模擬 audio.error 的錯誤碼：瀏覽器的 error 是唯讀屬性，用 defineProperty 蓋過去再發 error 事件
  const fakeError = (p, code) => p.evaluate(code => {
    Object.defineProperty(window.__audio, "error", { configurable: true, get: () => ({ code }) });
    window.__audio.dispatchEvent(new Event("error"));
  }, code);
  await ac("網路錯誤（code 2）不會把曲目移出清單（N-c）", async () => {
    const first = await src(page);
    await fakeError(page, 2);   // 這首網路錯誤 → 換下一首，但這首留在清單
    await page.waitForFunction(f => window.__audio.src !== f && !window.__audio.paused, first);
    await page.evaluate(() => { delete window.__audio.error; window.__audio.dispatchEvent(new Event("ended")); });
    await page.waitForFunction(f => window.__audio.src === f && !window.__audio.paused, first);   // 還在清單裡，輪得回來
    assert.equal(await page.evaluate(() => window.__audio.loop), false);
  });
  await ac("解碼／格式錯誤（code 4）才移出清單（N-c）", async () => {
    const first = await src(page);
    await fakeError(page, 4);   // 這首解不了 → 移除 → 只剩另一首，原地循環
    await page.waitForFunction(f => window.__audio.src !== f && window.__audio.loop === true && !window.__audio.paused, first);
    await page.evaluate(() => { delete window.__audio.error; });
  });
  await ac("每一首都連不到 → 無法播放，但清單保留，再按一次會重試（N-c）", async () => {
    const p4 = await newPage();
    await open(p4);
    await btn(p4).click(); await playing(p4);
    // 兩首接連網路錯誤（中間沒有任何一首播起來）
    await p4.evaluate(() => {
      Object.defineProperty(window.__audio, "error", { configurable: true, get: () => ({ code: 2 }) });
      window.__audio.dispatchEvent(new Event("error")); window.__audio.dispatchEvent(new Event("error"));
    });
    await p4.waitForFunction(() => document.getElementById("mPlay").dataset.state === "failed");
    await p4.waitForTimeout(800);
    assert.equal((await st(p4)).state, "failed");   // 晚到的 play 成功不能把它改回播放中
    assert.equal(await p4.evaluate(() => window.__audio.paused), true);
    assert.equal(await p4.evaluate(() => window.__play.calls), 2);   // 沒有無限重試
    await p4.evaluate(() => { delete window.__audio.error; });
    await btn(p4).click();
    await playing(p4);   // 清單還在，可以重試
    assert.equal((await st(p4)).state, "playing");
    await p4.context().close();
  });
  await ac("上次是開：重新整理後不呼叫 play，等第一次互動（點頁面其他地方）", async () => {
    await open(page);
    assert.deepEqual(await st(page), { text: "♪ 點任一處開始播放", state: "waiting", pressed: "true" });
    await page.waitForTimeout(1000);
    assert.equal(await page.evaluate(() => window.__play.calls), 0);   // 不能靠 paused 判斷（F3）
    assert.equal(await page.locator("#mVol").inputValue(), "70");
    await page.locator("h1").click();
    await playing(page);
    assert.equal((await st(page)).state, "playing");
    assert.equal(await page.evaluate(() => window.__audio.volume), 0.7);
  });
  await ac("waiting 時點音樂鈕＝開始播放，再點一次才關（F1）", async () => {
    await open(page);
    assert.equal((await st(page)).state, "waiting");
    await btn(page).click();
    await playing(page);
    assert.equal((await st(page)).state, "playing");
    await btn(page).click();
    assert.deepEqual(await st(page), { text: "♪ 音樂：關", state: "off", pressed: "false" });
    assert.equal(await page.evaluate(() => window.__audio.paused), true);
    assert.deepEqual(await saved(page), { on: false, vol: 70 });
  });
  await ac("第一次 play 被瀏覽器擋 → 第二次互動仍會開始播放（F1、F3）", async () => {
    await setMusicStorage(page, JSON.stringify({ on: true, vol: 50 }));
    await open(page, "?reject=1");
    await page.locator("h1").click();
    await page.waitForFunction(() => window.__play.calls === 1);
    await page.waitForTimeout(300);
    assert.equal((await st(page)).state, "waiting");
    await page.keyboard.press("Space");   // 第二次互動（鍵盤）
    await playing(page);
    assert.equal(await page.evaluate(() => window.__play.calls), 2);
    assert.equal((await st(page)).state, "playing");
  });
  await ac("ogg 讀不到 → 拿掉，只循環 mp3，按鈕仍是播放中（F4）", async () => {
    const p2 = await newPage();
    await p2.route("**/*.ogg", r => r.fulfill({ status: 404, body: "" }));
    await open(p2);
    await btn(p2).click(); await playing(p2);
    await p2.evaluate(() => window.__audio.dispatchEvent(new Event("ended")));   // 換到 ogg → 404 → error
    await p2.waitForFunction(() => window.__audio.src.endsWith(".mp3") && window.__audio.loop === true && !window.__audio.paused, null, { timeout: 15000 });
    assert.equal((await st(p2)).state, "playing");
    await p2.context().close();
  });
  await ac("兩首都讀不到 → 無法播放、記成關（F4）", async () => {
    const p3 = await newPage();
    await p3.route("**/assets/music/*", r => r.fulfill({ status: 404, body: "" }));
    await open(p3);
    await btn(p3).click();
    await p3.waitForFunction(() => document.getElementById("mPlay").dataset.state === "failed", null, { timeout: 15000 });
    assert.deepEqual(await st(p3), { text: "♪ 無法播放", state: "failed", pressed: "false" });
    assert.equal((await saved(p3)).on, false);
    await p3.context().close();
  });
  await ac("localStorage 壞掉或數值不合法 → 用預設值（F6）", async () => {
    for (const bad of ["{壞", JSON.stringify({ on: "yes", vol: "abc" }), JSON.stringify({ on: 1, vol: 150 }), JSON.stringify({ vol: -5 })]) {
      await setMusicStorage(page, bad);
      await open(page);
      assert.equal((await st(page)).state, "off", bad);
      assert.equal(await page.locator("#mVol").inputValue(), "40", bad);
    }
  });
  await ac("其他分頁照常、切分頁不影響播放", async () => {
    await open(page);
    await btn(page).click(); await playing(page);
    for (const [tab, id] of [["思考紀錄", "v-thoughts"], ["統計", "v-stats"], ["辦公室", "v-office"]]) {
      await page.getByRole("tab", { name: tab }).click();
      assert.ok(await page.locator("#" + id).isVisible(), id);
    }
    assert.equal(await page.evaluate(() => window.__audio.paused), false);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "music-desktop.png") });
  });
  await ac("手機 375×812：不橫向捲動、不擋到 header 其他元件", async () => {
    const m = await newPage({ width: 375, height: 812 });
    await open(m);
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth) <= 375);
    const boxes = await m.evaluate(() => {
      const r = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
      const music = document.querySelector(".music");
      return { music: r(music), others: [...document.querySelectorAll("header .brand, header .live, header .kpi, header .wy-w, header .mcap")].map(r) };
    });
    for (const o of boxes.others) {
      const [a, b] = [boxes.music, o];
      assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], "音樂元件重疊：" + JSON.stringify(o));
    }
    const pb = await m.locator("#mPlay").boundingBox();
    assert.ok(pb.height >= 36, JSON.stringify(pb));
    if (SHOTS) { await m.screenshot({ path: path.join(SHOTS, "music-375.png") }); await m.locator("header").screenshot({ path: path.join(SHOTS, "music-header-375.png") }); }
    await m.context().close();
  });
  await ac("/api/music 只列存在的檔；音檔有正確的 Content-Type、支援 Range（Safari）", async () => {
    const TRACK3 = new URL("./assets/music/local/omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg", import.meta.url);
    const d = await (await fetch(URL0 + "api/music")).json();
    assert.deepEqual(d.tracks.map(t => t.url.split("/").pop()), ["holizna-poor-but-happy.mp3", "omfgdude-lofi-hip-hop-loop.ogg", ...(fs.existsSync(TRACK3) ? ["omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg"] : [])]);
    for (const [f, type] of [["holizna-poor-but-happy.mp3", "audio/mpeg"], ["omfgdude-lofi-hip-hop-loop.ogg", "audio/ogg"]]) {
      const r = await fetch(URL0 + "assets/music/" + f, { headers: { Range: "bytes=0-99" } });
      assert.equal(r.status, 206, f); assert.equal(r.headers.get("content-type"), type, f);
      assert.equal(r.headers.get("content-length"), "100", f); assert.match(r.headers.get("content-range"), /^bytes 0-99\/\d+$/, f);
      assert.equal((await r.arrayBuffer()).byteLength, 100, f);
      const full = await fetch(URL0 + "assets/music/" + f, { method: "HEAD" });
      assert.equal(full.headers.get("accept-ranges"), "bytes", f);
    }
    assert.equal((await fetch(URL0 + "assets/music/local/nope.ogg")).status, 404);
    assert.equal((await fetch(URL0 + "assets/music/..%2F..%2Fserver.mjs")).status, 404);   // 不能跳出 assets
  });
  await ac("桌面 1280：音樂元件在頁首、不跟其他元件重疊", async () => {
    const d = await newPage({ width: 1280, height: 800 });
    await open(d);
    const boxes = await d.evaluate(() => {
      const r = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
      return { music: r(document.querySelector("header .music")), others: [...document.querySelectorAll("header .brand, header .live, header .kpi, header .wy-w, header .mcap")].filter(e => e.offsetParent).map(r) };
    });
    for (const b of boxes.others) { const a = boxes.music; assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], "音樂元件重疊：" + JSON.stringify(b)); }
    assert.ok(await d.evaluate(() => document.documentElement.scrollWidth) <= 1280);
    if (SHOTS) await d.locator("header").screenshot({ path: path.join(SHOTS, "music-header-1280.png") });
    await d.context().close();
  });
} finally {
  await browser.close();
  sv.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  const bad = results.filter(r => r[1] !== "ok");
  console.log(bad.length ? `music e2e FAIL：${bad.map(r => r[0]).join("、")}` : `music e2e ok（${results.length} 項）`);
  process.exit(bad.length ? 1 : 0);
}
