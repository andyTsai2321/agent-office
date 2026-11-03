// node dashboard/kpi.e2e.mjs [截圖資料夾] — 績效分頁的畫面與互動（Playwright，用系統的 Chrome）。fixture 跑在暫存複本上，不碰真的 runtime 與 4545。
// playwright 的來源見 test/playwright.mjs。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeRuntime, startServer } from "./test/kpi-setup.mjs";
import { chromium } from "./test/playwright.mjs";

const SHOTS = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const env = makeRuntime();
const port = await startServer(env.runtime);
const URL0 = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
const ac = async (name, fn) => {
  try { await fn(); results.push([name, "ok"]); console.log("ok  ", name); }
  catch (e) { results.push([name, "FAIL"]); console.log("FAIL", name, "\n", e.message); }
};
const scores = () => JSON.parse(fs.readFileSync(env.scores, "utf8"));

async function open(page) {
  await page.goto(URL0);
  await page.waitForFunction(() => typeof document.querySelector('.tab[data-v="kpi"]').onclick === "function");
  await page.getByRole("tab", { name: "績效" }).click();
  await page.locator(".kcard").first().waitFor();
}
const card = (page, name) => page.locator(".kcard", { has: page.locator(".n", { hasText: new RegExp(`^${name}$`) }) });
const nums = async c => Object.fromEntries(await c.locator(".knums .kpi").evaluateAll(els => els.map(e => [e.querySelector(".k").textContent, e.querySelector(".v").textContent])));
const label = page => page.locator("#kLabel");

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await ac("AC1 績效分頁", async () => {
    await open(page);
    assert.ok(await page.locator("#v-kpi").isVisible());
    for (const id of ["v-office", "v-thoughts", "v-stats"]) assert.equal(await page.locator("#" + id).isVisible(), false, id);
  });
  await ac("AC2 預設本週", async () => {
    assert.equal(await page.locator('[data-range="week"]').getAttribute("aria-pressed"), "true");
    assert.equal(await label(page).textContent(), "2026-10-26 – 11-01");
  });
  await ac("AC6 5 張卡片、名字職稱順序（從 AGENTS 取）", async () => {
    const got = await page.locator(".kcard").evaluateAll(els => els.map(e => [e.querySelector(".n").textContent, e.querySelector(".t").textContent]));
    assert.deepEqual(got, [["Atlas", "總經理"], ["Tom", "開發部"], ["Bert", "開發部（Tech Lead）"], ["Nora", "產品部"], ["Linda", "行政部"]]);   // 寫死精確的張數和順序
  });
  await ac("AC7 數字欄位", async () => {
    const base = ["接了", "完成", "退回重做", "失敗或卡住", "平均花多久"];
    for (const name of ["Atlas", "Tom", "Bert", "Nora", "Linda"]) {
      const want = name === "Tom" ? [...base, "一次通過 Bert"] : name === "Atlas" ? [...base, "帳本不完整"] : base;
      assert.deepEqual(Object.keys(await nums(card(page, name))), want, name);
    }
  });
  await ac("AC8／AC9 數字與時間格式", async () => {
    assert.deepEqual(await nums(card(page, "Tom")), { 接了: "8", 完成: "4", 退回重做: "2", 失敗或卡住: "3", 平均花多久: "15 分", "一次通過 Bert": "2/3（67%）" });
    assert.deepEqual(await nums(card(page, "Atlas")), { 接了: "4", 完成: "3", 退回重做: "2", 失敗或卡住: "1", 平均花多久: "2 小時 30 分", 帳本不完整: "2" });
    assert.equal((await nums(card(page, "Bert"))).平均花多久, "31 分");
    assert.equal((await nums(card(page, "Linda"))).平均花多久, "1 小時 15 分");
    assert.deepEqual(await nums(card(page, "Linda")), { 接了: "3", 完成: "1", 退回重做: "0", 失敗或卡住: "2", 平均花多久: "1 小時 15 分" });
  });
  await ac("AC10 沒有任務的人", async () => {
    const c = card(page, "Nora");
    assert.deepEqual(await nums(c), { 接了: "0", 完成: "0", 退回重做: "0", 失敗或卡住: "0", 平均花多久: "—" });
    assert.equal(await c.locator(".kempty").textContent(), "這段期間沒有任務");
    assert.equal(await c.locator("details").count(), 0);
  });
  await ac("AC11 任務清單", async () => {
    const tom = card(page, "Tom"), d = tom.locator("details");
    assert.equal(await d.evaluate(e => e.open), false);
    assert.equal(await tom.locator("summary").textContent(), "任務 8 件");
    await tom.locator("summary").click();
    assert.equal(await tom.locator(".ktasks li").count(), 8);
    // 取消的照列但不算進數字（PRD §5.1）：摘要直接說明，該列淡化加刪除線（F4、F8）
    const j = card(page, "Atlas"); await j.locator("summary").click();
    assert.equal(await j.locator("summary").textContent(), "任務 5 件（含取消 1 件，不計入數字）");
    assert.equal(await j.locator(".ktasks li").count(), 5); assert.equal((await nums(j)).接了, "4");
    const s = card(page, "Linda"); assert.equal(await s.locator("summary").textContent(), "任務 5 件（含取消 2 件，不計入數字）");
    assert.equal((await nums(s)).接了, "3");
    await s.locator("summary").click();
    const row = s.locator("li.kcancel");
    assert.equal(await row.count(), 2);
    for (const t of await row.locator(".kt-title").evaluateAll(es => es.map(e => getComputedStyle(e).textDecorationLine))) assert.equal(t, "line-through");
  });
  await ac("AC12 交付物連結", async () => {
    const row = card(page, "Tom").locator("li", { hasText: "建登入頁" });
    const links = row.locator("a");
    assert.deepEqual(await links.evaluateAll(as => as.map(a => [a.textContent, a.target])), [["report.md", "_blank"], ["notes#1 中文.md", "_blank"]]);
    for (const href of await links.evaluateAll(as => as.map(a => a.href))) assert.equal((await page.request.get(href)).status(), 200, href);
    const text = await row.locator(".kt-row").first().textContent();
    assert.match(text, /missing\.md（尚未產出）/); assert.match(text, /\/etc\/hosts/);
    assert.match(text, /artifacts\/leak\.md/);   // 指到外面的 symlink：只顯示路徑，不是連結（F7）
  });
  await ac("AC14 驗收結論", async () => {
    const tom = card(page, "Tom");
    assert.match(await tom.locator("li", { hasText: "建登入頁" }).textContent(), /驗收結論做得好/);
    assert.match(await tom.locator("li", { hasText: "加功能（還在跑）" }).textContent(), /驗收結論—/);
    assert.match(await card(page, "Atlas").locator("li", { hasText: "20261026-0900-alpha" }).textContent(), /結論登入頁上線/);
  });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "kpi-desktop.png"), fullPage: true });
  await ac("AC4 期間邊界＋上一期（含 AC14 的未記錄）", async () => {
    assert.equal(await page.locator("#kNext").isDisabled(), true);
    await page.locator("#kPrev").click();
    await page.waitForFunction(() => document.getElementById("kLabel").textContent === "2026-10-19 – 10-25");
    assert.equal(await page.locator("#kPrev").isDisabled(), true);
    const jes = card(page, "Nora"); await jes.locator("summary").click();
    assert.match(await jes.locator("li", { hasText: "寫 PRD" }).textContent(), /驗收結論（未記錄）/);   // G.T1 沒有 state_reason
    assert.doesNotMatch(await jes.locator("li", { hasText: "查資料" }).textContent(), /驗收結論（未記錄）/);   // G.T2 有記錄
    await page.locator("#kNext").click();
    await page.waitForFunction(() => document.getElementById("kLabel").textContent === "2026-10-26 – 11-01");
  });
  await ac("AC3 切到月", async () => {
    const req = page.waitForRequest(r => r.url().endsWith("/api/kpi?range=month&start=2026-10-01"));
    await page.locator('[data-range="month"]').click();
    await req;
    await page.waitForFunction(() => document.getElementById("kLabel").textContent === "2026 年 10 月");
    assert.equal(await page.locator('[data-range="month"]').getAttribute("aria-pressed"), "true");
    await page.locator('[data-range="week"]').click();
    await page.waitForFunction(() => document.getElementById("kLabel").textContent === "2026-10-26 – 11-01");
  });
  let first;
  await ac("AC15 打分並儲存", async () => {
    const tom = card(page, "Tom");
    assert.equal(await tom.locator(".kstatus").textContent(), "尚未評分");
    assert.equal(await tom.locator("[data-save]").isDisabled(), true);
    await tom.getByRole("radio", { name: "4" }).click();
    await tom.locator("textarea").fill("交付穩，測試完整");
    assert.equal(await tom.locator(".kstatus").textContent(), "未儲存");
    await tom.locator("[data-save]").click();
    await tom.locator(".kstatus", { hasText: /^已儲存 \d\d\/\d\d \d\d:\d\d$/ }).waitFor();
    first = scores()["week:2026-10-26"]["dev-agent"];
    assert.equal(first.score, 4); assert.equal(first.comment, "交付穩，測試完整");
    assert.equal(await tom.locator("[data-save]").isDisabled(), true);
  });
  await ac("AC16 重新載入後還在、改了再存會覆蓋", async () => {
    await open(page);
    const tom = card(page, "Tom");
    assert.equal(await tom.getByRole("radio", { name: "4" }).getAttribute("aria-checked"), "true");
    assert.equal(await tom.locator("textarea").inputValue(), "交付穩，測試完整");
    await tom.getByRole("radio", { name: "3" }).click();
    await tom.locator("[data-save]").click();
    await tom.locator(".kstatus", { hasText: /^已儲存/ }).waitFor();
    const s = scores()["week:2026-10-26"]["dev-agent"];
    assert.equal(s.score, 3); assert.notEqual(s.updated_at, first.updated_at);
    await tom.getByRole("radio", { name: "3" }).click();   // 再按一次已選的就取消
    assert.equal(await tom.locator('[aria-checked="true"]').count(), 0);
    await tom.getByRole("radio", { name: "3" }).click();
    assert.equal(await tom.locator(".kstatus").textContent(), "已儲存 " + s.updated_at.slice(5, 7) + "/" + s.updated_at.slice(8, 10) + " " + s.updated_at.slice(11, 16));
  });
  await ac("AC17 週和月分開", async () => {
    await page.locator('[data-range="month"]').click();
    await page.waitForFunction(() => document.getElementById("kLabel").textContent === "2026 年 10 月");
    const tom = card(page, "Tom");
    assert.equal(await tom.locator('[aria-checked="true"]').count(), 0);
    assert.equal(await tom.locator("textarea").inputValue(), "");
    assert.equal(await tom.locator(".kstatus").textContent(), "尚未評分");
  });
  await ac("AC18 沒存就離開會問", async () => {
    const tom = card(page, "Tom");
    await tom.locator("textarea").fill("還沒存");
    let asked = null;
    page.once("dialog", d => { asked = d.message(); d.dismiss(); });
    await page.locator('[data-range="week"]').click();
    await page.waitForTimeout(300);
    assert.equal(asked, "有未儲存的評分，確定離開？");
    assert.equal(await label(page).textContent(), "2026 年 10 月");
    assert.equal(await tom.locator("textarea").inputValue(), "還沒存");
    asked = null;
    page.once("dialog", d => { asked = d.message(); d.dismiss(); });
    await page.getByRole("tab", { name: "統計" }).click();   // 換分頁也會問
    await page.waitForTimeout(300);
    assert.equal(asked, "有未儲存的評分，確定離開？");
    assert.ok(await page.locator("#v-kpi").isVisible());
    // 已經在績效分頁，再點一次「績效」：不重新載入，內容不能不見（Bert code review F1）
    asked = null;
    page.once("dialog", d => { asked = d.message(); d.dismiss(); });
    await tom.getByRole("radio", { name: "2" }).click();
    await page.getByRole("tab", { name: "績效" }).click();
    await page.waitForTimeout(300);
    page.removeAllListeners("dialog");
    assert.equal(asked, null);
    assert.equal(await tom.locator("textarea").inputValue(), "還沒存");
    assert.equal(await tom.getByRole("radio", { name: "2" }).getAttribute("aria-checked"), "true");
  });
  await ac("AC19 儲存失敗時保留內容", async () => {
    await page.route("**/api/kpi/score", r => r.fulfill({ status: 500, body: "{}" }));
    const tom = card(page, "Tom");
    await tom.locator("[data-save]").click();
    await tom.locator(".kstatus", { hasText: "儲存失敗，請再試一次" }).waitFor();
    assert.equal(await tom.locator("textarea").inputValue(), "還沒存");
    assert.equal(await tom.locator("[data-save]").isDisabled(), false);
    await page.unroute("**/api/kpi/score");
    assert.equal(scores()["month:2026-10-01"], undefined);
  });
  await ac("F5 儲存中換期間，失敗訊息不能出現在別期的卡片", async () => {
    await page.route("**/api/kpi/score", r => setTimeout(() => r.fulfill({ status: 500, body: "{}" }).catch(() => {}), 1000));
    const tom = card(page, "Tom");
    await tom.locator("[data-save]").click();   // 月的卡片，內容是「還沒存」
    page.once("dialog", d => d.accept());
    await page.locator('[data-range="week"]').click();
    await page.waitForFunction(() => document.getElementById("kLabel").textContent === "2026-10-26 – 11-01");
    await page.waitForTimeout(1500);   // 等 PUT 失敗回來
    assert.match(await card(page, "Tom").locator(".kstatus").textContent(), /^已儲存/);   // 週的卡片是 AC16 存過的狀態
    await page.unroute("**/api/kpi/score");
  });
  await ac("F8 評分檔壞掉：數字照常、不能存", async () => {
    const good = fs.readFileSync(env.scores, "utf8");
    fs.writeFileSync(env.scores, "{壞掉");
    page.once("dialog", d => d.accept());
    await open(page);
    assert.match(await page.locator("#kMsg").textContent(), /評分檔讀取失敗/);
    const tom = card(page, "Tom");
    assert.equal((await nums(tom)).接了, "8");
    await tom.getByRole("radio", { name: "5" }).click();
    assert.equal(await tom.locator("[data-save]").isDisabled(), true);
    fs.writeFileSync(env.scores, good);
  });
  await ac("AC23 沒有圖表、排序、總分", async () => {
    await open(page);
    assert.equal(await page.locator("#v-kpi canvas, #v-kpi svg, #v-kpi select").count(), 0);
    assert.equal(await page.locator("#v-kpi").getByText(/總分|平均分|排序|排名/).count(), 0);
  });
  await ac("AC24 其他分頁照舊", async () => {
    for (const [tab, id] of [["辦公室", "v-office"], ["思考紀錄", "v-thoughts"], ["統計", "v-stats"]]) {
      await page.getByRole("tab", { name: tab }).click();
      assert.ok(await page.locator("#" + id).isVisible(), id);
      assert.equal(await page.locator("#v-kpi").isVisible(), false);
    }
  });

  await ac("AC22 手機 375×812", async () => {
    const m = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await open(m);
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth) <= 375);
    const boxes = await m.locator(".kcard").evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.width]; }));
    assert.ok(boxes.every(([x, w]) => x === boxes[0][0] && w === boxes[0][1]), "卡片要單欄：" + JSON.stringify(boxes));
    for (const b of await m.locator(".kstars button").evaluateAll(els => els.map(e => e.getBoundingClientRect())))
      assert.ok(b.width >= 44 && b.height >= 44, JSON.stringify(b));
    const bar = await m.locator(".kbar h2, .kbar [data-range], #kPrev, #kLabel, #kNext").evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
    for (let i = 0; i < bar.length; i++) for (let j = i + 1; j < bar.length; j++) {
      const [a, b] = [bar[i], bar[j]];
      assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `期間列重疊：${i} ${j}`);
    }
    await card(m, "Tom").locator("summary").click();
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth) <= 375, "展開任務後也不能橫向捲動");
    if (SHOTS) await m.screenshot({ path: path.join(SHOTS, "kpi-375.png"), fullPage: true });
    await m.close();
  });
} finally {
  await browser.close();
  env.cleanup();
  const bad = results.filter(r => r[1] !== "ok");
  console.log(bad.length ? `e2e FAIL：${bad.map(r => r[0]).join("、")}` : `e2e ok（${results.length} 項）`);
  process.exit(bad.length ? 1 : 0);
}
