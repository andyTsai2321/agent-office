// node dashboard/office.e2e.mjs [截圖資料夾] — 辦公室的玻璃房與繞路：人物不穿牆、空座位沒有人、各部門的地毯各自會亮。
// 繞路檢查用的是頁面裡同一份 ROOMS／route（網址帶 ?test 才會掛到 window.__office）。playwright 來源見 test/playwright.mjs。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeRuntime, startServer } from "./test/kpi-setup.mjs";
import { chromium } from "./test/playwright.mjs";

const SHOTS = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const env = makeRuntime();
process.env.OFFICE_SESSION_ID = "office-e2e-no-session";   // 不讀真的 Atlas 紀錄，免得 Atlas 在測試中被事件移動
const port = await startServer(env.runtime);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
const ac = async (name, fn) => {
  try { await fn(); results.push([name, "ok"]); console.log("ok  ", name); }
  catch (e) { results.push([name, "FAIL"]); console.log("FAIL", name, "\n", e.message); }
};

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const warnings = [];
  page.on("console", m => { if (m.type() === "warning" && m.text().includes("office route")) warnings.push(m.text()); });
  page.on("pageerror", e => warnings.push("pageerror: " + e.message));
  await page.goto(`http://127.0.0.1:${port}/?test`);
  await page.waitForFunction(() => window.__office && window.__office.state.atlas && window.__office.state.admin, null, { timeout: 30000 });
  // 共用的幾何判斷（每一項都用同一份）：在房間裡、線段相交、離門口多遠、這一步有沒有碰到某間房的牆
  await page.evaluate(() => {
    const inRect = (p, r) => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.z0 && p[1] < r.z1;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const onSeg = (p, a, b) => Math.min(a[0], b[0]) - 1e-9 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-9 && Math.min(a[1], b[1]) - 1e-9 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-9;
    const touches = (p, q, a, b) => {   // 線段 pq 與 ab 相交或相碰
      const d1 = cross(a, b, p), d2 = cross(a, b, q), d3 = cross(p, q, a), d4 = cross(p, q, b);
      if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) return true;
      return (Math.abs(d1) <= 1e-9 && onSeg(p, a, b)) || (Math.abs(d2) <= 1e-9 && onSeg(q, a, b)) || (Math.abs(d3) <= 1e-9 && onSeg(a, p, q)) || (Math.abs(d4) <= 1e-9 && onSeg(b, p, q));
    };
    const nearDoor = (m, r) => {   // m 到門內點↔門外點線段的距離
      const [a, b] = [r.door.in, r.door.out], dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((m[0] - a[0]) * dx + (m[1] - a[1]) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(m[0] - a[0] - t * dx, m[1] - a[1] - t * dz) < 0.5;
    };
    // 實際移動的一步 q→p 進出了房間 r：必須在門口附近，而且這一步不能碰到 r 的任何一面牆（N1：不能只信門的資料）
    const badCrossing = (q, p, r) => inRect(q, r) !== inRect(p, r) && (!nearDoor([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], r) || r.walls.some(([a, b]) => touches(q, p, a, b)));
    const angle = a => Math.atan2(Math.sin(a), Math.cos(a));
    const segIn = (p, q, b) => window.__office.segHits(p, q, b.furn || b, 0);   // 線段 p→q 有沒有進到桌子（桌島用 furn：桌面到椅子前緣）；用頁面同一份 segHits（Bert N4）
    // 凍結所有人，等走動的人都停下來（最多 10 秒），再多等 1 秒讓轉身完成（F-a）。回傳「已經連續停住超過 1 秒」的人，朝向只檢查這些人。
    // 每 50ms 重新設一次 chat=true：進行中的閒聊結束時會把 chat 設回 false，要再凍住。
    // Atlas 和老闆有自己的閒晃計時器，不看 chat，所以不等他們；他們剛好停住超過 1 秒才會被檢查。
    // 等到 10 秒還有人在走（橫越整層樓可能要將近 20 秒）不算失敗：照樣只檢查停住超過 1 秒的人，「至少檢查到 N 人」的斷言防止變成空測試。walking＝還在走的人，印出來方便看。
    const settle = async (maxMs = 10000) => {
      const { state } = window.__office, t0 = Date.now(), lastMove = {}, own = new Set(["atlas", "owner"]);
      const tick = () => { for (const [id, s] of Object.entries(state)) { s.chat = true; if (s.moving || !(id in lastMove)) lastMove[id] = s.moving ? Date.now() : (lastMove[id] ?? 0); } };
      let ok = false;
      while (Date.now() - t0 < maxMs) {
        tick();
        if (Object.entries(state).every(([id, s]) => own.has(id) || !s.moving)) { ok = true; break; }
        await new Promise(r => setTimeout(r, 50));
      }
      for (const t1 = Date.now(); Date.now() - t1 < 1000;) { tick(); await new Promise(r => setTimeout(r, 50)); }
      tick();
      const still = new Set(Object.keys(state).filter(id => !state[id].moving && Date.now() - lastMove[id] >= 1000));
      return { ok, still, walking: Object.keys(state).filter(id => state[id].moving) };
    };
    window.__geom = { inRect, touches, nearDoor, badCrossing, angle, settle, segIn };
  });

  // 長條桌島（D1-rev4）：放在最前面，趁大家還沒開始閒晃時檢查座位朝向
  await ac("長條桌島：兩個桌島跟牆平行、桌子緊貼；正式畫面上的人把座位坐滿（面向鏡頭那排有人）；座位不重複、坐在自己部門的格子；面向隔板，人物真的面向隔板", async () => {
    const r = await page.evaluate(async () => {
      const { PODS, AGENTS, state, SEAT, CELLS } = window.__office, { angle, settle } = window.__geom, out = [], checked = [];
      const { still } = await settle();   // 先凍結、等大家停下來轉完身，才看實際朝向（N4、F-a）
      const same = (a, b) => Math.abs(a - b) < 1e-6;
      if (PODS.length !== 3) out.push(`桌島上的部門數 ${PODS.length}`);   // 開發部、產品部、行政部
      const shown = Object.keys(state).map(id => AGENTS[id].home);   // 空位只算畫面上真的會出現的人（state 裡有的）
      const banks = [...new Set(PODS.map(p => p.bank))];
      if (banks.length !== 2) out.push(`桌島數 ${banks.length}`);
      for (const b of banks) {
        const ps = PODS.filter(p => p.bank === b), cells = ps.flatMap(p => p.cells);
        if (ps.some(p => !same(p.cz, ps[0].cz))) out.push(`${b} 島的部門不在同一條中心線上（不跟牆平行）`);
        const xs = [...new Set(cells.map(c => c[0].toFixed(3)))].map(Number).sort((p, q) => p - q);
        for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > 1.6 + 1e-6) out.push(`${b} 島的桌子沒有緊貼：x ${xs[i - 1]}→${xs[i]}`);   // 老闆：桌子一張接一張
        for (const [, x, sd, dept] of CELLS.filter(c => same(c[0], ps[0].cz))) {   // 有部門的格子要有人坐；空位（部門是 null）不能有人坐
          const seat = [x, ps[0].cz + sd * SEAT], sat = shown.some(h => same(h[0], seat[0]) && same(h[1], seat[1]));
          if (dept && !sat) out.push(`${b} 島 ${sd < 0 ? "北側" : "南側"} x ${x}（${dept}）沒有人坐`);
          if (!dept && sat) out.push(`${b} 島 ${sd < 0 ? "北側" : "南側"} x ${x} 是空位，卻有人坐`);
        }
      }
      for (const p of PODS) {   // 同部門的格子要相鄰（同一欄對坐，或同一排並排）
        const c = p.cells; if (c.length === 2 && !((same(c[0][0], c[1][0]) && c[0][1] !== c[1][1]) || (c[0][1] === c[1][1] && Math.abs(c[0][0] - c[1][0]) < 1.6 + 1e-6))) out.push(`${p.name} 的兩格不相鄰`);
        for (const [x, z, ry] of p.seats) if (!same(Math.abs(z - p.cz), SEAT) || !same(angle(ry), angle(z < p.cz ? 0 : Math.PI))) out.push(`${p.name} 的座位 ${x},${z} 不是面向隔板`);
      }
      const seatKeys = Object.entries(AGENTS).map(([id, a]) => [id, `${a.home[0].toFixed(3)},${a.home[1].toFixed(3)}`]);
      for (const [id, k] of seatKeys) { const dup = seatKeys.filter(([, k2]) => k2 === k).map(([i]) => i); if (dup.length > 1 && dup[0] === id) out.push(`座位重複：${dup.join("、")}`); }
      for (const p of PODS) {
        const who = Object.entries(AGENTS).filter(([, a]) => p.seats.some(t => same(t[0], a.home[0]) && same(t[1], a.home[1])));
        if (!who.length) out.push(`${p.name} 沒有人`);
        if (who.length > p.seats.length) out.push(`${p.name} 坐了 ${who.length} 個人`);
        for (const [id, a] of who) {
          const seat = p.seats.find(t => same(t[0], a.home[0]) && same(t[1], a.home[1]));
          if ((a.zone || id) !== p.name) out.push(`${id} 坐在 ${p.name} 的格子，但他屬於 ${a.zone || id}`);
          if (!same(angle(a.home[2] ?? 0), angle(seat[2]))) out.push(`${id} 的朝向 ${a.home[2]} 不是面向隔板`);
          const s = state[id], atHome = s && still.has(id) && Math.hypot(s.root.position.x - a.home[0], s.root.position.z - a.home[1]) < 1e-6;
          if (atHome) checked.push(id);
          if (atHome && Math.abs(angle(s.root.rotation.y - seat[2])) > 0.05) out.push(`${id} 實際朝向 ${s.root.rotation.y.toFixed(2)}，應該是 ${seat[2].toFixed(2)}`);
        }
      }
      const seated = Object.entries(AGENTS).filter(([id]) => id in state && !["atlas", "owner"].includes(id));   // Atlas、老闆坐自己的辦公室
      for (const [id, a] of seated) if (!PODS.some(p => p.seats.some(t => same(t[0], a.home[0]) && same(t[1], a.home[1])))) out.push(`${id} 不在任何桌島的座位上`);
      // 部門標示不能壓在有人坐的座位上（Bert F1）
      // 所有房間標示、圖例都不能壓在座位上（包括空座位：新增部門時會有人坐進去）
      for (const t of window.__office.ROOM_TAGS) for (const [id, h] of [...Object.entries(AGENTS).map(([k, a]) => [k, a.home]), ...Object.entries(window.__office.SPARE)]) if (Math.hypot(t.o.position.x - h[0], t.o.position.z - h[1]) < 0.6) out.push(`標示「${t.text}」離 ${id} 的座位不到 0.6`);
      if (window.__office.ROOM_TAGS.length < 6) out.push(`ROOM_TAGS 只有 ${window.__office.ROOM_TAGS.length} 塊，沒收集到全部的標示`);
      // R2（Atlas Q2）：Discord 不再是浮動標示，改成寫在看板螢幕上
      if (window.__office.ROOM_TAGS.some(t => /Discord/.test(t.text))) out.push("Discord 還是浮動標示");
      if (!window.__office.HUB_TEXT?.material?.map?.image) out.push("Discord 看板上沒有字");
      // 空座位：兩張單人桌和書櫃區的桌子要在 BANKS 裡，solo 座位就是 SPARE 的座位，而且沒有人坐
      const SP = window.__office.SPARE;
      for (const [bid, key] of [["soloDesk1", "soloDesk1"], ["soloDesk2", "soloDesk2"], ["libDesk", "libDesk"]]) {
        const d = window.__office.BANKS.find(x => x.id === bid);
        if (!d || !d.solo || !same(d.solo.seat[0], SP[key][0]) || !same(d.solo.seat[1], SP[key][1])) out.push(`${bid} 的座位不是 SPARE.${key}`);
        if (Object.values(AGENTS).some(a => same(a.home[0], SP[key][0]) && same(a.home[1], SP[key][1]))) out.push(`${bid} 應該是空座位`);
      }
      // 單人桌 2：桌子不能壓到 meeting2、跟單人桌 1 之間要有走道、不能伸進休息區（x ≥ 5.6）
      const vd = window.__office.BANKS.find(b => b.id === "soloDesk2");
      if (vd) {
        const P = window.__office.PAD, m2 = window.__office.SPOT.meeting2;
        if (m2[0] > vd.x0 - P && m2[0] < vd.x1 + P && m2[1] > vd.z0 - P && m2[1] < vd.z1 + P) out.push("soloDesk2（含邊距）壓到 meeting2");
        const dd2 = window.__office.BANKS.find(b => b.id === "soloDesk1"); if (dd2 && vd.x0 - P < dd2.x1 + P && dd2.z0 < vd.z1 && vd.z0 < dd2.z1) out.push("soloDesk2 跟 soloDesk1 之間沒有走道");
        if (vd.x1 + P > 5.6) out.push("soloDesk2（含邊距）伸進休息區");
      }
      // 4 個部門的 type、名字、英文職稱，跟績效分頁、dept 用的 id 一致
      for (const [id, type, name, title] of [["dev", "dev-agent", "Tom", "Software Engineer"], ["review", "review-agent", "Bert", "Tech Lead"], ["product", "bond", "Nora", "Product Manager"], ["admin", "lucy", "Linda", "Executive Assistant"]]) {
        const a = AGENTS[id];
        if (!a || a.type !== type || a.name !== name || a.title !== title) out.push(`${id} 應該是 ${name}／${title}／${type}，現在是 ${a && [a.name, a.title, a.type].join("／")}`);
        if (!(id in state)) out.push(`${name} 沒有出現在畫面上`);
      }
      if (Object.keys(AGENTS).sort().join() !== "admin,atlas,dev,owner,product,review") out.push(`AGENTS 應該只有 5 個角色加老闆，現在是 ${Object.keys(AGENTS).join("、")}`);
      // MR1 E-MR2：文件櫃搬到 B 島第 3 欄南側，不能壓到任何座位或出入點
      const cab = window.__office.BANKS.find(b => b.id === "cabinets"), inR = (p, r) => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.z0 && p[1] < r.z1;
      for (const P of PODS) for (const [x, z] of P.seats) { const ex = [x, P.cz + Math.sign(z - P.cz) * window.__office.EXIT]; if (cab && (inR([x, z], cab) || inR(ex, cab))) out.push(`文件櫃壓到 ${P.name} 的座位或出入點`); }
      // 每個桌島部門的名字都要出現在自己桌島的圖例裡
      for (const P of PODS) { const lg = window.__office.ROOM_TAGS.find(t => t.o.position.x === P.tag[0] && t.o.position.z === P.tag[1]); if (!lg || !lg.text.includes(window.__office.DEPT_TITLE[P.name])) out.push(`${P.name} 不在自己桌島的圖例裡（${lg && lg.text}）`); }
      for (const s of Object.values(state)) s.chat = false;
      return { out, checked };
    });
    assert.deepEqual(r.out, []);
    // 門檻：桌島座位上有 4 人，至少檢查到 3 人（留 1 人的餘裕給剛好走開的人）
    assert.ok(r.checked.length >= 3, `只檢查到 ${r.checked.length} 個人的實際朝向（${r.checked.join("、")}），至少要 3 個`);
    console.log(`     實際朝向檢查到 ${r.checked.length} 人`);
  });
  await ac("所有地點兩兩之間的路徑都不穿玻璃牆、不穿過桌島、不出地板、只從門口進出房間", async () => {
    const bad = await page.evaluate(() => {
      const { ROOMS, FLOOR, route, SPOT, AGENTS, CHAT_SPOTS, BANKS, PODS } = window.__office;
      const pts = [...Object.entries(SPOT).filter(([k]) => !/^chat[AB]$/.test(k)).map(([k, v]) => [k, [v[0], v[1]]]),
        ...Object.entries(AGENTS).map(([k, a]) => ["home:" + k, a.home]),
        ...CHAT_SPOTS.flatMap((pair, i) => pair.map((p, j) => [`chat${i}${j}`, p])),
        // 剛起身（離座位 0.1，還在桌島的障礙物範圍裡）就被叫去別處（F-d 的情況）：從這裡出發也要找得到路，不能有「找不到路」的警告
        ...PODS.flatMap(P => P.seats.map(([x, z], j) => [`lane:${P.name}${j}`, [x, z + Math.sign(z - P.cz) * 0.1]])),
        // 被推了一下、x 不完全對齊座位（Bert N3）：只要落在桌島範圍裡，也要從最近的出入點出去
        ...PODS.flatMap(P => P.seats.map(([x, z], j) => [`nudge:${P.name}${j}`, [x + 0.05, z + Math.sign(z - P.cz) * 0.1]])),
        // 剛起身、已經走出桌島範圍、還沒到出入點（中心線 ±1.5～±1.9；Bert rev4 N6）
        ...PODS.flatMap(P => P.seats.map(([x, z], j) => [`out:${P.name}${j}`, [x, z + Math.sign(z - P.cz) * 0.45]])),
        // 單人座位：剛起身、被推了一下、走到一半
        ...BANKS.filter(b => b.solo).flatMap(({ id, solo: { seat, exit } }) => [0.1, 0.3, 0.45].flatMap(k => [[`solo:${id}${k}`, [seat[0], seat[1] + Math.sign(exit[1] - seat[1]) * k]], [`solonudge:${id}${k}`, [seat[0] + 0.05, seat[1] + Math.sign(exit[1] - seat[1]) * k]]]))];
      const eq = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
      const { inRect, touches, segIn } = window.__geom;
      const entersRoom = (p, q, r) => { for (let k = 1; k < 40; k++) { const t = k / 40; if (inRect([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], r)) return true; } return false; };
      const out = [];
      // 剛起身、已經走出桌島範圍但還沒到出入點（中心線 ±1.5～±1.9）：也要先回到自己座位的出入點（Bert rev4 N6）
      const { seatExit, EXIT } = window.__office;
      for (const P of PODS) for (const [x, z] of P.seats) for (const k of [0.2, 0.45, 0.54]) {
        const p = [x, z + Math.sign(z - P.cz) * k], e = seatExit(p), want = [x, P.cz + Math.sign(z - P.cz) * EXIT];
        if (!e || !eq(e, want)) out.push(`起身 ${k} 的位置 ${p.map(v => v.toFixed(2))} 沒有對到自己座位的出入點（得到 ${e}）`);
      }
      for (const { id, solo } of BANKS.filter(b => b.solo)) for (const k of [0, 0.2, 0.45, 0.54]) {   // 單人座位：起身到出入點之前，都要對到它的出入點
        const p = [solo.seat[0], solo.seat[1] + Math.sign(solo.exit[1] - solo.seat[1]) * k], e = seatExit(p);
        if (!e || !eq(e, solo.exit)) out.push(`${id} 起身 ${k} 的位置沒有對到出入點（得到 ${e}）`);
      }
      for (const [na, a] of pts) for (const [nb, b] of pts) {
        if (na === nb || eq(a, b)) continue;
        const poly = [a, ...route(a, b)];
        if (!eq(poly.at(-1), b)) out.push(`${na}→${nb}: 終點不是 b`);
        for (const p of poly) if (p[0] < FLOOR.x0 || p[0] > FLOOR.x1 || p[1] < FLOOR.z0 || p[1] > FLOOR.z1) out.push(`${na}→${nb}: 點 ${p} 在地板外`);   // (a)
        for (let i = 0; i + 1 < poly.length; i++) {
          const p = poly[i], q = poly[i + 1];
          for (const b of BANKS) if (segIn(p, q, b)) out.push(`${na}→${nb}: ${p}→${q} 穿過 ${b.id}`);   // (e) 不穿過桌島、文件櫃、看板
          for (const r of ROOMS) if (r.desk && segIn(p, q, r.desk)) out.push(`${na}→${nb}: ${p}→${q} 穿過 ${r.id} 的桌子`);   // R1（Bert review-plan-R1 F3）：辦公室裡也不穿過桌子
          for (const r of ROOMS) {
            for (const [wa, wb] of r.walls) if (touches(p, q, wa, wb)) out.push(`${na}→${nb}: ${p}→${q} 穿過 ${r.id} 的玻璃牆`);   // (b)
            const doorPair = (eq(p, r.door.in) && eq(q, r.door.out)) || (eq(p, r.door.out) && eq(q, r.door.in));
            const inside = (inRect(p, r) || eq(p, r.door.in)) && (inRect(q, r) || eq(q, r.door.in));
            if (entersRoom(p, q, r) && !doorPair && !inside) out.push(`${na}→${nb}: ${p}→${q} 從門口以外進到 ${r.id}`);   // (c)
          }
        }
        if (out.length > 20) return out;
      }
      return out;
    });
    assert.deepEqual(bad, []);
  });
  // F1（Bert review-code-D1）：從座位出發、走回座位，或在兩個地點之間走，路線都不能經過其他坐著的人身邊 0.35 以內（起點、終點那個人除外）
  await ac("所有地點兩兩之間的路徑都不經過其他坐著的人身邊（0.35 以內）", async () => {
    const r = await page.evaluate(() => {
      const { route, SPOT, AGENTS, CHAT_SPOTS, PODS, BANKS } = window.__office, R = 0.35;
      const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
      const seats = [...PODS.flatMap(p => p.seats), ...BANKS.filter(b => b.solo).map(b => b.solo.seat)];   // 桌島＋單人座位
      const seated = Object.entries(AGENTS).filter(([, a]) => seats.some(t => same(t, a.home))).map(([id, a]) => [id, a.home]);
      const pts = [...Object.entries(SPOT).filter(([k]) => !/^chat[AB]$/.test(k)).map(([k, v]) => [k, [v[0], v[1]]]),
        ...Object.entries(AGENTS).map(([k, a]) => ["home:" + k, a.home]), ...CHAT_SPOTS.flatMap((pair, i) => pair.map((p, j) => [`chat${i}${j}`, p]))];
      const dist = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz); };
      const out = []; let trips = 0;
      for (const [na, a] of pts) for (const [nb, b] of pts) {
        if (na === nb || same(a, b)) continue;
        const poly = [a, ...route(a, b)]; trips++;
        for (let i = 0; i + 1 < poly.length; i++) for (const [id, s] of seated)
          if (!same(s, a) && !same(s, b) && dist(s, poly[i], poly[i + 1]) < R) { out.push(`${na}→${nb}：${poly[i].map(v => v.toFixed(2))}→${poly[i + 1].map(v => v.toFixed(2))} 經過 ${id}`); break; }
        if (out.length > 20) return { out, trips, seated: seated.map(([id]) => id) };   // 跳出兩層迴圈（Bert rev4 N8）
      }
      return { out, trips, seated: seated.map(([id]) => id) };
    });
    assert.deepEqual(r.out, []);
    assert.ok(r.seated.length >= 4 && ["dev", "review", "product", "admin"].every(id => r.seated.includes(id)), "坐著的人太少：" + r.seated.join("、"));   // 桌島上的 4 個人
    console.log(`     檢查了 ${r.trips} 條路線、${r.seated.length} 個坐著的人`);
  });
  // 書櫃和文件櫃的邊距連在一起時，B 島南側的人往東、往前方都要先繞過整個 B 島（路線合法、其他項目都抓不到）。
  // B 島有人坐的座位到東邊和前方常去的閒晃點，實際路線不能超過直線的 1.6 倍
  // 書櫃區的入口不能被桌子堵住：玻璃房 A、B、總經理室門外點和書櫃區桌子的出入點，到書櫃和茶水間也一樣 ≤ 1.6 倍
  // （從門外點量，不從座位量：座位在玻璃房裡，先走出自己的門本來就會比直線長）
  await ac("B 島的人、單人桌和後排辦公室走到東邊、前方、書櫃區常去的地方不繞遠路（路線 ≤ 直線 × 1.6）", async () => {
    const r = await page.evaluate(() => {
      const { route, AGENTS, SPOT, ROOMS, BANKS, CELLS, SEAT, SPARE } = window.__office, K = 1.6, out = []; let worst = 0;
      const door = id => ROOMS.find(r => r.id === id).door.out, libs = ["lib1", "lib2", "lib3", "shelf"];
      const bankB = window.__office.PODS.filter(p => p.bank === "B").flatMap(p => p.seats.map((t, i) => [`${p.name}${i}`, [t[0], t[1]]]));   // B 島有人坐的座位（空位沒有出入點，新增部門後才會在 PODS 裡）
      const pairs = [...["soloDesk1", "soloDesk2"].flatMap(id => ["kitchen", "lib1", "meeting2"].map(k => [id, SPARE[id], k])),
        ...bankB.flatMap(([id, a]) => ["lib1", "lib2", "lib3", "shelf", "meeting2", "pool", "kitchen", "beanbag", "pingpong"].map(k => [id, a, k])),
        ...["officeA", "officeB", "atlas"].flatMap(id => [...libs, "kitchen"].map(k => [`${id}門外`, door(id), k])),
        ...[...libs, "kitchen"].map(k => ["書櫃區桌子出入點", BANKS.find(b => b.id === "libDesk").solo.exit, k])];
      for (const [id, a, k] of pairs) {
        const t = [SPOT[k][0], SPOT[k][1]], pts = route(a, t);
        let L = 0, q = a; for (const x of pts) { L += Math.hypot(x[0] - q[0], x[1] - q[1]); q = x; }
        const d = Math.hypot(t[0] - a[0], t[1] - a[1]); worst = Math.max(worst, L / d);
        if (L > K * d) out.push(`${id}→${k}：路線 ${L.toFixed(1)}，直線 ${d.toFixed(1)}（${(L / d).toFixed(2)} 倍）`);
      }
      return { out, worst };
    });
    assert.deepEqual(r.out, []);
    console.log(`     最大 ${r.worst.toFixed(2)} 倍`);
  });
  await ac("繞路節點都在地板內、不在任何障礙物（含邊距）裡", async () => {   // (d)
    const bad = await page.evaluate(() => {
      const { NODES, OBSTACLES, FLOOR, PAD } = window.__office;
      const inR = (p, r, m) => p[0] > r.x0 - m && p[0] < r.x1 + m && p[1] > r.z0 - m && p[1] < r.z1 + m;
      return NODES.filter(p => p[0] < FLOOR.x0 || p[0] > FLOOR.x1 || p[1] < FLOOR.z0 || p[1] > FLOOR.z1 || OBSTACLES.some(r => inR(p, r, PAD)));
    });
    assert.deepEqual(bad, []);
  });
  await ac("後排四間主管辦公室在繞路時是同一塊障礙物", async () => {
    const r = await page.evaluate(() => {   // 用 ROOMS 的範圍判斷，不寫死座標
      const { ROOMS, OBSTACLES } = window.__office;
      const covers = (o, r) => o.x0 <= r.x0 && o.x1 >= r.x1 && o.z0 <= r.z0 && o.z1 >= r.z1;
      return { merged: OBSTACLES.filter(o => o.rooms.length).map(o => [...o.rooms].sort().join(",")), all: ROOMS.every(r => OBSTACLES.some(o => covers(o, r))) };
    });
    assert.deepEqual(r.merged, ["atlas,ceo,officeA,officeB"]); assert.ok(r.all);
  });
  // R1
  await ac("後排辦公室在同一條牆線：一間接一間沒有空隙、門在前牆朝開放區、玻璃房 B 比 A 大、前方沒有獨立辦公室", async () => {
    const out = await page.evaluate(() => {
      const { ROOMS } = window.__office, out = [], B = -8.8, eq = (a, b) => Math.abs(a - b) < 1e-9;
      const ids = ROOMS.map(r => r.id).sort().join(","); if (ids !== "atlas,ceo,officeA,officeB") out.push(`ROOMS 是 ${ids}`);
      const rs = [...ROOMS].sort((a, b) => a.x0 - b.x0);
      for (const r of rs) {
        if (!eq(r.z0, B) || !eq(r.z1, rs[0].z1)) out.push(`${r.id} 的 z ${r.z0}～${r.z1} 跟其他間不在同一條牆線`);
        if (!(r.door.in[1] < r.z1 && r.door.out[1] > r.z1 && eq(r.door.in[0], r.door.out[0]))) out.push(`${r.id} 的門不在前牆（in ${r.door.in}、out ${r.door.out}）`);
        if (r.z0 > 0 || r.z1 > 0) out.push(`${r.id} 在前方`);
        if (!r.desk || !(r.via || []).length) out.push(`${r.id} 沒有 desk 或 via`);
      }
      for (let i = 1; i < rs.length; i++) if (!eq(rs[i - 1].x1, rs[i].x0)) out.push(`${rs[i - 1].id} 和 ${rs[i].id} 中間不相連（${rs[i - 1].x1}→${rs[i].x0}）`);
      const area = id => { const r = ROOMS.find(x => x.id === id); return (r.x1 - r.x0) * (r.z1 - r.z0); };
      if (!(area("officeB") > area("officeA"))) out.push(`玻璃房 B ${area("officeB")} 沒有比 A ${area("officeA")} 大`);
      return out;
    });
    assert.deepEqual(out, []);
  });
  // 台詞分 life／work，兩類都抽得到、每一則都抽得到；長度（全形 1、半形 0.5）≤ 22
  await ac("台詞：每個人都有生活和專業台詞，每句不會太長；先抽類別再抽台詞，兩類、每一則都抽得到，某一類沒得抽時退回另一類", async () => {
    const out = await page.evaluate(() => {
      const { CHATS, pickChat, AGENTS } = window.__office, out = [];
      if (CHATS.some(c => !["life", "work"].includes(c.kind) || !Array.isArray(c.lines))) out.push("有台詞沒有 kind 或 lines");
      for (const id of Object.keys(AGENTS)) if (id !== "owner") {
        const w = CHATS.filter(c => c.a === id && c.kind === "work").length, l = CHATS.filter(c => c.a === id && c.kind === "life").length;
        if (w < 5 || l < 2) out.push(`${id}：work ${w} 則、life ${l} 則`);
      }
      if (CHATS.filter(c => !c.a && c.kind === "work").length < 6) out.push("跨部門的 work 台詞不到 6 則");
      const width = t => [...t].reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? 0.5 : 1), 0);
      for (const c of CHATS) for (const t of c.lines) if (width(t) > 22) out.push(`太長：${t}`);
      const seq = vals => { let i = 0; return () => vals[i++ % vals.length]; };
      for (const [kind, k0] of [["work", 0.1], ["life", 0.9]]) {
        const all = CHATS.filter(c => c.kind === kind), seen = new Set();
        for (let i = 0; i < all.length; i++) { const c = pickChat(seq([k0, (i + 0.5) / all.length]), () => true); if (c.kind !== kind) out.push(`要 ${kind} 卻抽到 ${c.kind}`); seen.add(c); }
        if (seen.size !== all.length) out.push(`${kind} 只抽得到 ${seen.size}／${all.length} 則`);
      }
      // 沒有人有空：專屬台詞都不能用，只剩不指定 a 的台詞，不能回傳 null
      const c = pickChat(seq([0.1, 0.5]), () => false);
      if (!c || c.a) out.push(`沒有人有空時抽到 ${JSON.stringify(c)}`);
      // 退回另一類：暫時把不指定 a 的 work 台詞都指定給老闆，沒有人有空時 work 一則都不能用，要退回 life，不能回傳 null
      const anon = CHATS.filter(c => c.kind === "work" && !c.a); let fb;
      try { anon.forEach(c => c.a = "owner"); fb = pickChat(seq([0.1, 0.5]), () => false); } finally { anon.forEach(c => delete c.a); }   // 主頁面的 CHATS 一定要還原（Bert R2-CR N5）
      if (!fb || fb.kind !== "life") out.push(`work 都沒得抽時沒有退回 life：${JSON.stringify(fb)}`);
      return out;
    });
    assert.deepEqual(out, []);
  });
  await ac("玻璃房 A、B 沒有人坐；閒晃、閒聊的地點都不在房間裡（CEO 室的 inbox／meet 除外），也不在任何 pod 的地毯上、任何桌島和家具的範圍裡；書櫃只有後牆 5 個、原本書櫃島的位置沒有障礙物；前方留白", async () => {
    const r = await page.evaluate(() => {
      const { ROOMS, SPOT, AGENTS, CHAT_SPOTS, PODS } = window.__office;
      const inRect = (p, r) => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.z0 && p[1] < r.z1;
      const offices = ROOMS.filter(x => ["officeA", "officeB"].includes(x.id));
      const spots = [...Object.entries(SPOT).filter(([k]) => !["inbox", "meet", "chatA", "chatB"].includes(k)), ...CHAT_SPOTS.flat().map((p, i) => ["chat" + i, p])];
      const inBank = spots.filter(([, p]) => window.__office.BANKS.some(b => p[0] > b.x0 - window.__office.PAD && p[0] < b.x1 + window.__office.PAD && p[1] > b.z0 - window.__office.PAD && p[1] < b.z1 + window.__office.PAD)).map(([k]) => k);   // 閒晃點、閒聊點不在書櫃區的桌子、書櫃、會議桌（含邊距）裡
      const B = id => window.__office.BANKS.find(b => b.id === id), front = ["libDesk", "shelvesBack", "meetTable"].filter(id => !B(id));   // 書櫃區和會議區的家具都要是障礙物
      if (B("libDesk") && !inRect(window.__office.SPARE.libDesk, B("libDesk"))) front.push("書櫃區桌子的座位不在 libDesk 範圍裡");
      // lib-shelves：只有後牆一排 5 個書櫃，每一個都在 shelvesBack 的範圍裡；
      // 中間原本書櫃島的那一塊（x 7.65–9.65、z −6.85…−5.75）不能再有任何障礙物
      const shelves = window.__office.LIB_SHELVES || [];
      if (shelves.length !== 5) front.push(`書櫃有 ${shelves.length} 個（應該是後牆 5 個）`);
      for (const [x, z] of shelves) if (!(B("shelvesBack") && x > B("shelvesBack").x0 && x < B("shelvesBack").x1 && z > B("shelvesBack").z0 && z < B("shelvesBack").z1)) front.push(`書櫃 (${x}, ${z}) 不在後牆 shelvesBack 的範圍裡`);
      if (B("shelvesIsland")) front.push("還有 shelvesIsland 障礙物");
      for (const b of window.__office.BANKS) if (b.x1 > 7.65 && b.x0 < 9.65 && b.z1 > -6.85 && b.z0 < -5.75) front.push(`原本書櫃島的位置還有障礙物 ${b.id}`);
      // 前方留白的地方沒有家具障礙物（B 島東端到 −3.85，所以留白區從 x −3.7 開始）
      for (const b of window.__office.BANKS) if (b.x1 > -3.7 && b.x0 < 0.6 && b.z1 > 4.8 && b.z0 < 8.8) front.push(`前方留白的地方有 ${b.id}`);
      return { front, inBank, offices: offices.length, others: Object.entries(AGENTS).filter(([, a]) => offices.some(r => inRect(a.home, r))).map(([k]) => k),
        inside: spots.filter(([, p]) => ROOMS.some(r => inRect(p, r))).map(([k]) => k),
        onPod: spots.filter(([, p]) => PODS.some(r => inRect(p, r))).map(([k]) => k) };   // 座位（home）不在 spots 裡，所以只會抓到閒晃點、閒聊點
    });
    assert.equal(r.offices, 2); assert.deepEqual(r.others, []); assert.deepEqual(r.inside, []); assert.deepEqual(r.onPod, []); assert.deepEqual(r.inBank, []); assert.deepEqual(r.front, [], "書櫃區、會議區的家具或前方留白有問題");
  });
  // 實際移動：呼叫頁面真正的 moveTo（含繞路接線），每 30ms 取樣位置；只要進出任何玻璃房的地方不是那間房的門口，就算穿牆
  const walk = (id, where, start) => page.evaluate(async ([id, where, start]) => {
    const { state, ROOMS, SPOT, AGENTS, BANKS } = window.__office, s = state[id];
    if (start) { s.root.position.set(start[0], 0, start[1]); s.target = null; s.wp = null; s.moving = false; }
    s.chat = true;   // 閒晃和閒聊都會跳過 chat 中的人，免得測試中被叫去別處（「暫停」鈕會把整個畫面停住，不能用）
    const talk0 = s.talkUntil; if (id === "owner") s.talkUntil = Date.now() + 60000;   // 老闆不看 chat：Atlas 閒晃去桌球時會叫他去 pingpong2，用頁面原本的 talkUntil 擋住（R1）
    window.office.moveTo(id, where);
    const goal = where === "home" ? AGENTS[id].home : SPOT[where];
    const { badCrossing, segIn } = window.__geom;
    const pts = [[s.root.position.x, s.root.position.z]];
    for (let i = 0; i < 1000 && s.moving; i++) { await new Promise(r => setTimeout(r, 30)); pts.push([s.root.position.x, s.root.position.z]); }
    const bad = [];
    for (let i = 1; i < pts.length; i++) for (const r of ROOMS) if (badCrossing(pts[i - 1], pts[i], r)) bad.push(`${r.id} @ ${pts[i].map(v => v.toFixed(2))}`);
    for (let i = 1; i < pts.length; i++) for (const b of BANKS) if (segIn(pts[i - 1], pts[i], b)) bad.push(`穿過 ${b.id} @ ${pts[i].map(v => v.toFixed(2))}`);
    for (let i = 1; i < pts.length; i++) for (const r of ROOMS) if (r.desk && segIn(pts[i - 1], pts[i], { x0: r.desk.x0 - 0.1, x1: r.desk.x1 + 0.1, z0: r.desk.z0 - 0.1, z1: r.desk.z1 + 0.1 })) bad.push(`穿過 ${r.id} 的桌子 @ ${pts[i].map(v => v.toFixed(2))}`);   // R1（Bert review-plan-R1 F3）
    s.chat = false; s.talkUntil = talk0;
    const end = pts.at(-1);
    return { arrived: !s.moving && Math.hypot(end[0] - goal[0], end[1] - goal[1]) < 1e-6, bad, samples: pts.length };
  }, [id, where, start]);
  const walks = [
    ["Linda 從玻璃房 B 外走回座位", "admin", "home", [3.0, -2.5]],
    ["Linda 從座位走去茶水間", "admin", "kitchen", null],
    ["Linda 從茶水間回座位", "admin", "home", null],
    ["Nora 從玻璃房 A 外走回座位", "product", "home", [-1.5, -2.5]],
    ["Nora 從座位走去茶水間", "product", "kitchen", null],
    ["Nora 從茶水間回座位", "product", "home", null],
    ["Atlas 從總經理室走到 CEO 室的 inbox", "atlas", "inbox", null],
    ["Atlas 從 inbox 回總經理室", "atlas", "home", null],
    ["Tom 從白板走到書櫃區的 shelf", "dev", "shelf", [-12.3, 1.35]],
    ["Tom 從 shelf 走到茶水間", "dev", "kitchen", null],
    ["Nora 從座位走到書櫃區的書櫃", "product", "lib1", null],
    ["Nora 從書櫃回座位", "product", "home", null],
    ["Bert 從座位走去茶水間", "review", "kitchen", null],
    ["Bert 從茶水間回座位", "review", "home", null],
    ["Atlas 從總經理室走到書櫃區的書櫃（查筆記庫）", "atlas", "lib1", null],
    ["Atlas 從書櫃回總經理室", "atlas", "home", null],
    ["老闆從 CEO 室外走回座位", "owner", "home", [-8.8, -3.0]],
  ];
  for (const [name, id, where, start] of walks)
    await ac(`實際移動不穿牆、不穿過桌島和辦公室的桌子：${name}`, async () => { const r = await walk(id, where, start); assert.deepEqual(r.bad, []); assert.ok(r.arrived, JSON.stringify(r)); });

  // 閒晃 60 秒：不暫停、不設 chat，讓閒晃和閒聊照常跑；每 50ms 取樣所有人
  await ac("閒晃 60 秒：沒有人穿牆、穿過桌島或走出地板，而且至少 3 個人真的走動過", async () => {
    const r = await page.evaluate(async () => {
      const { state, ROOMS, FLOOR, AGENTS, BANKS, kickWander } = window.__office, { badCrossing, angle, segIn } = window.__geom;
      kickWander();
      const last = {}, moved = {}, bad = [];
      const t0 = Date.now();
      while (Date.now() - t0 < 60000) {
        for (const [id, s] of Object.entries(state)) {
          const p = [s.root.position.x, s.root.position.z], q = last[id];
          if (p[0] < FLOOR.x0 - 0.3 || p[0] > FLOOR.x1 + 0.3 || p[1] < FLOOR.z0 - 0.4 || p[1] > FLOOR.z1 + 0.3) bad.push(`${id} 走出地板 ${p.map(v => v.toFixed(2))}`);
          if (q) {
            if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) moved[id] = true;
            for (const r of ROOMS) if (badCrossing(q, p, r)) bad.push(`${id} 穿過 ${r.id} 的牆 @ ${p.map(v => v.toFixed(2))}`);
            for (const b of BANKS) if (segIn(q, p, b)) bad.push(`${id} 穿過 ${b.id} @ ${p.map(v => v.toFixed(2))}`);
          }
          last[id] = p;
        }
        await new Promise(r => setTimeout(r, 50));
      }
      // 閒晃結束：凍結後，主動叫「走動過、座位朝向不是 0 的人」回座位，等大家停下來再多等 1 秒，檢查 moveTo("home") 有沒有套用 home[2]（確定性，不靠剛好有人走回來）
      // 只挑座位朝向不是 0 的人（桌島南側：Bert）：朝向是 0 的座位（北側、Atlas、老闆），漏掉 home[2] 時看不出來
      const { settle } = window.__geom, go = window.office.moveTo;
      const podIds = Object.keys(state).filter(id => Math.abs(angle(AGENTS[id].home[2] ?? 0)) > 1e-6);
      await settle();
      let back = podIds.filter(id => moved[id]);
      if (!back.length) { back = [podIds[0]]; go(back[0], "meeting"); await settle(30000); }   // ponytail: 60 秒內這幾個人都沒走動（極少見）就自己叫一個人出去再回來
      for (const id of back) go(id, "home");
      await settle(30000);   // 橫越整層樓要將近 20 秒
      for (const id of back) {
        const s = state[id], h = AGENTS[id].home;
        if (s.moving || Math.hypot(s.root.position.x - h[0], s.root.position.z - h[1]) > 1e-6) { bad.push(`${id} 叫回座位 30 秒還沒到`); continue; }
        if (Math.abs(angle(s.root.rotation.y - h[2])) > 0.1) bad.push(`${id} 回座位後朝向 ${s.root.rotation.y.toFixed(2)}，應該是 ${h[2].toFixed(2)}`);
      }
      for (const s of Object.values(state)) s.chat = false;
      return { bad: bad.slice(0, 20), movers: Object.keys(moved), checked: back };
    });
    assert.deepEqual(r.bad, []);
    assert.ok(r.checked.length >= 1);
    console.log("     叫回座位後檢查朝向：" + r.checked.join("、"));
    assert.ok(r.movers.length >= 3, "60 秒內走動的人太少：" + r.movers.join(","));
    console.log("     走動過的人：" + r.movers.join("、"));
  });
  // 椅子穿模：每個坐在座位上、旁邊有辦公椅（chairDesk）的人，在「人的朝向」座標系（往前、高、側邊）用實際的頂點量：
  // (a) 椅背在人的背後（原本椅子多轉了 180°，椅背在胸前）；(b) 人和頭的頂點沒有穿到椅背前緣的後面（椅背的高度、寬度範圍內，容許 0.02）；
  // (c) 大腿底部貼在椅面上（−0.03～+0.1：不沉進椅面、不飄起來）。人物的頂點用 SkinnedMesh.getVertexPosition，有套到坐姿動畫
  await ac("坐下時人和椅子不互相穿透：椅背在背後、身體和頭不穿過椅背、大腿貼在椅面上（桌島，以及總經理室、CEO 室的主管皮椅）", async () => {
    const r = await page.evaluate(async () => {
      const { scene, THREE: T, state, AGENTS } = window.__office, out = [], seen = [];
      const atHome = (id, s) => { const h = AGENTS[id].home; return !s.moving && Math.hypot(s.root.position.x - h[0], s.root.position.z - h[1]) < 1e-6; };
      // 叫大家回座位，包括 Atlas 和老闆（主管皮椅是 1.1 倍高，要一起量）：Atlas 只在 idle／done 時閒晃，暫時標成 working；
      // 老闆只會跟著 Atlas 去打桌球，用 talkUntil 擋住。量完還原
      const keep = { atlasS: state.atlas.s, ownerTalk: state.owner.talkUntil };
      state.atlas.s = "working"; state.owner.talkUntil = Date.now() + 120000;
      for (const t0 = Date.now(); Date.now() - t0 < 40000;) {
        for (const [id, s] of Object.entries(state)) { s.chat = true; if (!atHome(id, s) && !s.moving) window.office.moveTo(id, "home"); }
        if (Object.entries(state).every(([id, s]) => atHome(id, s))) break;
        await new Promise(res => setTimeout(res, 50));
      }
      await new Promise(res => setTimeout(res, 1500));   // 坐下時人物的高度是漸進的（每幀往 SEAT_Y 靠近），等它到位
      const chairs = []; scene.traverse(x => { if (x.userData.furn === "chairDesk") chairs.push(x); });
      const verts = root => { const pts = [], v = new T.Vector3(); root.updateMatrixWorld(true);
        root.traverse(m => { if (!m.isMesh) return; const pos = m.geometry.attributes.position;
          for (let i = 0; i < pos.count; i++) { if (m.isSkinnedMesh) m.getVertexPosition(i, v); else v.fromBufferAttribute(pos, i); v.applyMatrix4(m.matrixWorld); pts.push([v.x, v.y, v.z]); } });
        return pts; };
      for (const [id, s] of Object.entries(state)) {
        if (!atHome(id, s) || !["sit", "typing", "sit_talk"].includes(s.cur)) continue;
        const p = s.root.position;
        const near = chairs.map(c => { const m = new T.Box3().setFromObject(c).getCenter(new T.Vector3()); return [c, Math.hypot(m.x - p.x, m.z - p.z)]; }).sort((a, b) => a[1] - b[1])[0];
        if (!near || near[1] > 0.6) { out.push(`${id} 坐著，但 0.6 以內沒有辦公椅`); continue; }
        const fx = Math.sin(s.root.rotation.y), fz = Math.cos(s.root.rotation.y);
        const loc = ([x, y, z]) => [(x - p.x) * fx + (z - p.z) * fz, y, -(x - p.x) * fz + (z - p.z) * fx];   // [往前, 高, 側邊]
        const cv = verts(near[0]).map(loc), body = verts(s.obj).map(loc);
        const H = Math.max(...cv.map(v => v[1])), back = cv.filter(v => v[1] > 0.6 * H);   // 椅子 0.6 H 以上是椅背（椅面在 0.58 H）
        const seatTop = Math.max(...cv.filter(v => v[1] < 0.6 * H && v[0] > -0.1).map(v => v[1]));
        const f1 = Math.max(...back.map(v => v[0])), b0 = Math.min(...back.map(v => v[1])), sw = Math.max(...back.map(v => Math.abs(v[2])));
        if (!(f1 < 0)) out.push(`${id}：椅背在人的前面（椅背前緣 ${f1.toFixed(2)}，應該 < 0）`);
        const pen = body.filter(v => v[1] > b0 && v[1] < H && Math.abs(v[2]) < sw && v[0] < f1 - 0.02);
        if (pen.length) out.push(`${id}：${pen.length} 個頂點穿過椅背，最深 ${Math.max(...pen.map(v => f1 - v[0])).toFixed(2)}`);
        const thigh = Math.min(...body.filter(v => v[0] > 0 && v[0] < 0.2 && Math.abs(v[2]) < 0.15).map(v => v[1]));
        if (thigh < seatTop - 0.03 || thigh > seatTop + 0.1) out.push(`${id}：大腿底部 ${thigh.toFixed(2)}，椅面 ${seatTop.toFixed(2)}（要在 −0.03～+0.1 之間）`);
        seen.push(id);
      }
      for (const s of Object.values(state)) s.chat = false;
      state.atlas.s = keep.atlasS; state.owner.talkUntil = keep.ownerTalk;
      return { out, seen };
    });
    assert.deepEqual(r.out, []);
    assert.ok(["dev", "review", "product", "admin", "atlas", "owner"].every(id => r.seen.includes(id)), "量到的人太少，或少了桌島上的人／Atlas／老闆（主管皮椅）：" + r.seen.join("、"));
    console.log("     量了 " + r.seen.length + " 個坐著的人：" + r.seen.join("、"));
  });

  // 地毯：在暫存的 runtime 建 lock（pid 是這個測試自己，活著），server 會發 dept_busy，頁面點亮對應的地毯
  const lock = dept => path.join(env.runtime, "depts", dept, "lock");
  const ZONES = ["dev", "product", "admin", "library"];
  const zones = () => page.evaluate(Z => Object.fromEntries(Z.map(z => [z, window.__office.zones[z].target])), ZONES);
  const busy = dept => { fs.mkdirSync(lock(dept), { recursive: true }); fs.writeFileSync(path.join(lock(dept), "pid"), String(process.pid)); };
  const free = dept => fs.rmSync(lock(dept), { recursive: true, force: true });
  const waitZones = want => page.waitForFunction(([w, Z]) => Z.every(z => window.__office.zones[z].target === (w[z] ?? 0)), [want, ZONES], { timeout: 10000 });
  // 開頁前就存在的鎖（fixture 裡 dev-agent 的活鎖：B.T7 還在跑）是歷史事件：Tom 算在忙，但不會點亮地毯；之後的派工才會亮
  await ac("Linda 被派工 → 亮行政部地毯，其他不亮；交卷就關", async () => {
    assert.deepEqual(await zones(), { dev: 0, product: 0, admin: 0, library: 0 });
    busy("lucy"); await waitZones({ admin: 0.32 });
    await page.waitForTimeout(1500); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "office-linda-busy.png") });
    free("lucy"); await waitZones({});
  });
  await ac("Nora 被派工 → 亮產品部地毯，其他不亮；交卷就關", async () => {
    busy("bond"); await waitZones({ product: 0.32 });
    free("bond"); await waitZones({});
  });
  // Bert 坐在開發部（zone: "dev"），跟 Tom 共用一塊地毯：同一塊地毯還有人在忙就不關
  await ac("Bert 被派工 → 亮開發部地毯；Tom 還在忙時 Bert 交卷不會關掉；兩個都沒事才關", async () => {
    busy("review-agent"); await waitZones({ dev: 0.32 });
    free("review-agent"); await page.waitForTimeout(3000); assert.equal((await zones()).dev, 0.32, "Tom 還在忙，Bert 交卷就把開發部地毯關掉了");
    const tom = path.join(lock("dev-agent"), "pid"), pid = fs.readFileSync(tom, "utf8");
    fs.writeFileSync(tom, "999999"); await waitZones({});   // Tom 的鎖死掉 → 都沒事 → 關
    fs.writeFileSync(tom, pid); await waitZones({ dev: 0.32 }); fs.writeFileSync(tom, "999999"); await waitZones({});   // Tom 自己被派工也會亮；結束後恢復全暗
    await page.waitForTimeout(1500); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "office-idle.png") });
  });
  // library 地毯：Atlas 查筆記庫時亮；其他工具和 stop 會關（新增部門把 zone 設成 "library" 時，兩個條件是 OR）
  await ac("書櫃區地毯：Atlas 查筆記庫時亮，呼叫一般工具或結束時關", async () => {
    const send = e => page.evaluate(e => window.__office.onLive({ ts: Date.now(), ...e }, false), e);
    await send({ kind: "tool", name: "Read", summary: "筆記", vault: true }); await waitZones({ library: 0.32 });
    await send({ kind: "tool", name: "Bash", summary: "ls", vault: false }); await waitZones({});
    await send({ kind: "tool", name: "Read", summary: "筆記", vault: true }); await waitZones({ library: 0.32 });
    await send({ kind: "done" }); await waitZones({});
  });
  // F1-b（D1 遺留 N3）：飄帶的擺動用 dt 累加，按暫停之後要停住；放開之後繼續動
  await ac("飄帶：暫停時不動，放開後繼續擺動", async () => {
    const r = await page.evaluate(async () => {
      const { ribbonPhase, setPaused } = window.__office, wait = ms => new Promise(res => setTimeout(res, ms));
      setPaused(true); await wait(200); const a = ribbonPhase(); await wait(600); const b = ribbonPhase();
      setPaused(false); await wait(600); const c = ribbonPhase();
      return { a, b, c };
    });
    assert.ok(Math.abs(r.a - r.b) < 1e-9, `暫停時飄帶還在動：${r.a} → ${r.b}`);
    assert.ok(Math.abs(r.b - r.c) > 1e-4, `放開暫停後飄帶沒有動：${r.b} → ${r.c}`);
  });
  // 名牌和部門標示不重疊（Bert review-plan-D1 F1、Atlas D1-rev1）：375px、1280px 各開一頁，叫大家回座位、停住 1.5 秒再量 DOM。
  // 不在座位上的人（Atlas、老闆會自己閒晃）不量
  const HEAD_OK = new Set();   // 沒有例外
  // 量名牌和標示：叫大家回座位、停住 1.5 秒，量重疊和「名牌離本人的頭最近」。375／1280／2560 的頁面和大螢幕都用同一份
  const MEASURE = async () => {
          const { state, AGENTS } = window.__office, { camera } = window.office;
          const home = id => { const s = state[id], hm = AGENTS[id].home; return !s.moving && Math.hypot(s.root.position.x - hm[0], s.root.position.z - hm[1]) < 1e-6; };
          const t0 = Date.now(); let quiet = null;
          while (Date.now() - t0 < 40000) {
            for (const [id, s] of Object.entries(state)) { s.chat = true; if (!home(id) && !s.moving) window.office.moveTo(id, "home"); }
            if (Object.keys(state).filter(id => !["atlas", "owner"].includes(id)).every(home)) { if ((quiet ??= Date.now()) < Date.now() - 1500) break; } else quiet = null;   // Atlas、老闆自己會閒晃，不等（Bert N3）
            await new Promise(res => setTimeout(res, 50));
          }
          await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
          const stage = document.querySelector(".stage").getBoundingClientRect(), items = [];
          for (const el of document.querySelectorAll(".tag")) { const n = el.querySelector(".name") || el, b = n.getBoundingClientRect(); if (el.offsetParent && b.width && (!el.dataset.id || home(el.dataset.id))) items.push(["name:" + (el.dataset.id || n.textContent), b]); }
          for (const el of document.querySelectorAll(".room-tag")) { const b = el.getBoundingClientRect(); if (el.offsetParent && b.width) items.push(["room:" + el.textContent, b]); }
          const vis = items.filter(([, b]) => b.right > stage.left && b.left < stage.right && b.bottom > stage.top && b.top < stage.bottom), ov = [];
          for (const el of document.querySelectorAll(".room-tag")) { const b = el.getBoundingClientRect(); if (el.offsetParent && b.width && (b.left < stage.left || b.right > stage.right || b.top < stage.top || b.bottom > stage.bottom)) ov.push(`切邊:${el.textContent}`); }   // FB2：房間標示要整塊在畫面裡（休息區、CEO 室在手機版原本會被切掉）
          for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
            const a = vis[i][1], c = vis[j][1], ox = Math.min(a.right, c.right) - Math.max(a.left, c.left), oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
            if (ox > 0 && oy > 0) ov.push(`${vis[i][0]}×${vis[j][0]}`);
          }
          // 名牌是誰的：把每個坐在座位上的人頭頂上方（名牌的錨點，CHAR_H + 0.3 = 1.75）投影到螢幕，名牌文字底部中間要離本人最近
          camera.updateMatrixWorld(); const cv = document.querySelector("#view canvas").getBoundingClientRect();
          const P = camera.projectionMatrix.elements, V = camera.matrixWorldInverse.elements;
          const mul = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
          const scr = p => { const v = mul(V, p), c = mul(P, v.slice(0, 3)); return [cv.left + (c[0] / c[3] + 1) / 2 * cv.width, cv.top + (1 - c[1] / c[3]) / 2 * cv.height]; };
          const heads = Object.fromEntries(Object.entries(state).filter(([id]) => home(id)).map(([id, s]) => [id, scr([s.root.position.x, 1.75, s.root.position.z])]));
          const wrong = [];
          for (const el of document.querySelectorAll(".tag")) {
            const id = el.dataset.id; if (!heads[id]) continue;
            const b = el.querySelector(".name").getBoundingClientRect(), c = [b.left + b.width / 2, b.bottom];
            const d = Object.entries(heads).map(([k, p]) => [k, Math.hypot(c[0] - p[0], c[1] - p[1])]).sort((a, z) => a[1] - z[1]);
            if (d[0][0] !== id) wrong.push(`${id} 的名牌離 ${d[0][0]} 的頭最近（${d[0][1].toFixed(0)}px，離自己 ${d.find(([k]) => k === id)[1].toFixed(0)}px）`);
          }
          for (const s of Object.values(state)) s.chat = false;
          return { ov, wrong, n: vis.length, away: Object.keys(state).filter(id => !home(id)) };
        };
  const openPage = async (w, h, q, tag) => {
    const p2 = await browser.newPage({ viewport: { width: w, height: h } });
    p2.on("console", m => { if (m.type() === "warning" && m.text().includes("office route")) warnings.push(`${tag}：${m.text()}`); });   // Bert N1
    p2.on("pageerror", e => warnings.push(`${tag} pageerror: ${e.message}`));
    await p2.goto(`http://127.0.0.1:${port}/?${q}`);
    await p2.waitForFunction(() => window.__office && window.__office.state.atlas && window.__office.state.admin, null, { timeout: 30000 });
    return p2;
  };
  const judge = (tag, r, out) => {
    for (const k of r.ov) if (!HEAD_OK.has(k) && !HEAD_OK.has(k.split("×").reverse().join("×"))) out.push(`${tag}：${k}`);
    for (const k of r.wrong) out.push(`${tag}：${k}`);
    console.log(`     ${tag}：量了 ${r.n} 個，重疊 ${r.ov.join("、") || "無"}；名牌都離本人最近${r.wrong.length ? "？否：" + r.wrong.join("、") : ""}${r.away.length ? `（不在座位、不量：${r.away.join("、")}）` : ""}`);
  };
  await ac("名牌和標示在 375px、1280px、2560px 都不重疊、房間標示不被畫面切掉，名牌都離本人的頭最近（正式模式和 demo 模式；職稱模式 375／1280／2560／大螢幕；大家坐在座位上；沒有例外）", async () => {
    const out = [];
    // 正式模式和 demo 模式都量（Bert rev4 N1）；另外檢查每個名牌離本人的頭最近（Bert rev4 F1，算法同 bert/rev4/owner.mjs）
    // B1：2560×1440 只跑 3D 的正式和 demo（Bert review-plan-FB B1-a：字和場景等比例放大，1280 那組最擠；這兩頁防「某個 px 忘了乘 --ui」）
    const cases = [];
    for (const q of ["test", "test&demo"]) { for (const [w, h] of [[375, 812], [1280, 800]]) for (const mode of ["3d", "2d"]) cases.push([w, h, mode, q]); cases.push([2560, 1440, "3d", q]); }
    // R2（Atlas Q1）：職稱模式也要不重疊、名牌歸屬正確。手機（≤560px）照 Atlas 的 R2-fix N2 決定 (a)：名牌維持一行、職稱在點名牌時的資訊卡裡顯示，
    // 所以 375 的職稱模式也一樣要完全不重疊
    for (const c of [[375, 812, "3d", "test"], [375, 812, "2d", "test"], [375, 812, "3d", "test&demo"], [1280, 800, "3d", "test"], [1280, 800, "3d", "test&demo"], [2560, 1440, "3d", "test"]]) cases.push([...c, "titles"]);
    cases.push([2560, 1440, "3d", "test", "titles", "big"]);
    for (const [w, h, mode, q, titles, big] of cases) {
      const tag = `${w}px ${mode}${q.includes("demo") ? " demo" : ""}${titles ? " 職稱" : ""}${big ? " 大螢幕" : ""}`;
      const p2 = await openPage(w, h, q, tag);
      try {   // 中途失敗也要關掉頁面，免得它之後的警告算到別的項目（Bert rev4 N7）
        if (titles) await p2.click("#titles");
        if (big) { await p2.click("#big"); await p2.waitForTimeout(600); }
        if (mode === "2d") await p2.click('button[data-mode="2d"]');
        judge(tag, await p2.evaluate(MEASURE), out);
      } finally { await p2.close(); }
    }
    assert.deepEqual(out, []);
  });
  // R2：每塊標示 (a) 在自己的區域裡（圖例離自己的桌島 ≤ 1.0），(b) 不在別的區域裡、也不會比較靠近別的區域，
  // (c) 不在家具上、不在地板外、離閒晃點和閒聊點 ≥ 1.0（CEO 室的 inbox／meet 在 CEO 室裡、Atlas 去報告用的，不算）、不在辦公室前面的走道、離座位 ≥ 0.6
  const SIGN_RULES = () => {
    const { ROOM_TAGS, ROOMS, SPOT, CHAT_SPOTS, AGENTS, BANKS, FLOOR } = window.__office, out = [];
    const dRect = (p, r) => Math.hypot(Math.max(r.x0 - p[0], 0, p[0] - r.x1), Math.max(r.z0 - p[1], 0, p[1] - r.z1));
    const dOwn = (p, rs) => Math.min(...rs.map(r => dRect(p, r)));
    const inR = (p, r, m = 0) => p[0] > r.x0 + m && p[0] < r.x1 - m && p[1] > r.z0 + m && p[1] < r.z1 - m;
    const within = (a, r) => a.x0 >= r.x0 - 0.3 && a.x1 <= r.x1 + 0.3 && a.z0 >= r.z0 - 0.3 && a.z1 <= r.z1 + 0.3;
    const regions = ROOM_TAGS.map(t => ({ text: t.text, rs: t.owner.map(x => ROOMS.find(r => within(x, r)) || x) }));   // 房間的 zone 就是那間房間
    for (const r of ROOMS) if (!regions.some(g => g.rs.includes(r))) regions.push({ text: "房間 " + r.id, rs: [r] });
    const spots = [...Object.entries(SPOT).filter(([k]) => !["inbox", "meet", "chatA", "chatB"].includes(k)).map(([k, v]) => [k, v]), ...CHAT_SPOTS.flat().map((v, i) => ["chat" + i, v])];
    ROOM_TAGS.forEach((t, i) => {
      const p = [t.o.position.x, t.o.position.z], own = regions[i].rs, d = dOwn(p, own), name = `標示「${t.text}」`;
      if (!own.length) out.push(`${name} 沒有所屬區域`);
      else if (t.near ? (d > t.near || own.some(r => inR(p, r))) : !own.some(r => inR(p, r, 0.3))) out.push(`${name} 不在自己的區域裡（距離 ${d.toFixed(2)}）`);
      for (const g of regions) if (g !== regions[i]) { if (g.rs.some(r => inR(p, r))) out.push(`${name} 在 ${g.text} 裡`); else if (dOwn(p, g.rs) < d) out.push(`${name} 比較靠近 ${g.text}`); }
      if (BANKS.some(r => inR(p, { x0: r.x0 - 0.15, x1: r.x1 + 0.15, z0: r.z0 - 0.15, z1: r.z1 + 0.15 }))) out.push(`${name} 在家具上`);
      if (p[0] < FLOOR.x0 + 0.2 || p[0] > FLOOR.x1 - 0.2 || p[1] < FLOOR.z0 + 0.2 || p[1] > FLOOR.z1 - 0.2) out.push(`${name} 在地板外`);
      for (const [k, v] of spots) if (Math.hypot(v[0] - p[0], v[1] - p[1]) < 1.0) out.push(`${name} 離閒晃點 ${k} 不到 1.0`);
      if (p[0] > -12.8 && p[0] < 5.6 && p[1] > -4.1 && p[1] < -3.4) out.push(`${name} 在辦公室前面的走道上`);
      for (const [id, a] of Object.entries(AGENTS)) if (Math.hypot(a.home[0] - p[0], a.home[1] - p[1]) < 0.6) out.push(`${name} 離 ${id} 的座位不到 0.6`);
    });
    return { out, n: ROOM_TAGS.length };
  };
  await ac("部門標示的位置：在自己的區域裡（圖例貼著自己的桌島）、不像別人的、不在家具和走道上、離閒晃點 ≥ 1.0（正式和 demo）", async () => {
    const out = [];
    for (const q of ["test", "test&demo"]) {
      const p2 = await openPage(1280, 800, q, "標示規則 " + q);
      try { const r = await p2.evaluate(SIGN_RULES); out.push(...r.out.map(x => `${q}：${x}`)); console.log(`     ${q}：檢查了 ${r.n} 塊標示`); } finally { await p2.close(); }
    }
    assert.deepEqual(out, []);
  });
  // R2：在新開的頁面裡測（另一個 context，localStorage 跟主頁面分開，Bert review-plan-R2 N3）
  await ac("部門標示開關：按「部門」或 D 鍵隱藏／恢復全部部門標示，名牌不受影響；重新整理後記住；localStorage 不能用時照常顯示", async () => {
    const out = [], p2 = await openPage(1280, 800, "test", "部門開關");
    try {
      const st = () => p2.evaluate(() => ({ tags: [...document.querySelectorAll(".room-tag")].filter(e => e.offsetParent).length, names: [...document.querySelectorAll(".tag .name")].filter(e => e.offsetParent).length, pressed: document.getElementById("deptTags").getAttribute("aria-pressed") }));
      const s0 = await st(); if (!(s0.tags >= 6 && s0.pressed === "true")) out.push(`一開始：${JSON.stringify(s0)}`);
      await p2.click("#deptTags"); let s1 = await st();
      if (s1.tags !== 0 || s1.names !== s0.names || s1.pressed !== "false") out.push(`按了之後：${JSON.stringify(s1)}（原本 ${JSON.stringify(s0)}）`);   // E1
      await p2.reload(); await p2.waitForFunction(() => window.__office && window.__office.state.admin, null, { timeout: 30000 }); s1 = await st();
      if (s1.tags !== 0 || s1.pressed !== "false") out.push(`關掉後重新整理沒有記住：${JSON.stringify(s1)}`);   // E2
      await p2.keyboard.press("d"); s1 = await st(); if (s1.tags !== s0.tags || s1.pressed !== "true") out.push(`按 D 沒有恢復：${JSON.stringify(s1)}`);   // E4
      await p2.reload(); await p2.waitForFunction(() => window.__office && window.__office.state.admin, null, { timeout: 30000 }); s1 = await st();
      if (s1.tags !== s0.tags) out.push(`打開後重新整理沒有記住：${JSON.stringify(s1)}`);
      await p2.evaluate(() => dispatchEvent(new KeyboardEvent("keydown", { key: "d", repeat: true, bubbles: true }))); s1 = await st();
      if (s1.tags !== s0.tags) out.push("按住 D（repeat）也切換了");   // E4
      await p2.evaluate(() => localStorage.removeItem("office.deptTags"));
    } finally { await p2.close(); }
    // E3：localStorage 讀寫都會丟例外（像封鎖網站資料的瀏覽器）：頁面照常載入，標示顯示，按鈕照樣能切
    const p3 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      p3.on("pageerror", e => out.push(`localStorage 不能用時 pageerror：${e.message}`));
      await p3.addInitScript(() => { for (const k of ["getItem", "setItem", "removeItem"]) Storage.prototype[k] = () => { throw new Error("blocked"); }; });
      await p3.goto(`http://127.0.0.1:${port}/?test`); await p3.waitForFunction(() => window.__office && window.__office.state.admin, null, { timeout: 30000 });
      const a = await p3.evaluate(() => [...document.querySelectorAll(".room-tag")].filter(e => e.offsetParent).length);
      await p3.click("#deptTags");
      const b = await p3.evaluate(() => [...document.querySelectorAll(".room-tag")].filter(e => e.offsetParent).length);
      if (!(a >= 6 && b === 0)) out.push(`localStorage 不能用時：一開始 ${a} 塊，按了之後 ${b} 塊`);
    } finally { await p3.close(); }
    assert.deepEqual(out, []);
  });
  // R2-fix（Atlas N2 (a)）：手機的職稱模式：名牌維持一行（職稱不顯示），點名牌時資訊卡顯示職稱；名牌之間不重疊由上一項的 375 職稱模式頁面檢查
  await ac("手機（375）的職稱模式：名牌一行、不展開；點名牌時資訊卡顯示職稱；2D 的 Discord 看板保留字的發光貼圖", async () => {
    const out = [], p2 = await openPage(375, 812, "test", "手機職稱");
    try {
      await p2.click("#titles");
      const r = await p2.evaluate(() => [...document.querySelectorAll(".tag[data-id] .name .title")].filter(t => getComputedStyle(t).display !== "none").map(t => t.closest(".tag").dataset.id));
      if (r.length) out.push(`手機職稱模式下名牌展開了：${r.join("、")}`);
      await p2.evaluate(() => window.office.moveTo("dev", "home")); await p2.waitForTimeout(300);
      await p2.locator('.tag[data-id="dev"] .name').click({ force: true });
      const card = await p2.evaluate(() => ({ shown: !document.getElementById("person").hidden, role: document.getElementById("pRole").textContent }));
      if (!card.shown || !card.role.includes("Software Engineer")) out.push(`點 Tom 的名牌，資訊卡沒有顯示職稱：${JSON.stringify(card)}`);
      // Bert R2-CR N1：2D 模式的材質要保留 Discord 看板的 emissiveMap，不然整塊發白光、看不到字
      await p2.click('button[data-mode="2d"]'); await p2.waitForTimeout(300);
      if (!(await p2.evaluate(() => !!window.__office.HUB_TEXT.material.emissiveMap))) out.push("2D 模式的 Discord 看板沒有 emissiveMap（字會被白光蓋掉）");
    } finally { await p2.close(); }
    assert.deepEqual(out, []);
  });
  // B1：大螢幕
  await ac("大螢幕：寬螢幕 stage ≥ 90% 視窗；進大螢幕填滿視窗（原生和 CSS 退回都是）；2560 名牌 ≥ 1280 的 1.4 倍；大螢幕裡名牌不重疊、資訊卡和輸入框能用；Esc、F 鍵", async () => {
    const out = [];
    const rectOf = p2 => p2.evaluate(() => { const r = document.querySelector(".stage").getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, big: document.querySelector(".stage").classList.contains("is-big"), full: document.querySelector(".stage").classList.contains("full"), fs: document.fullscreenElement === document.querySelector(".stage"), lock: document.body.classList.contains("big-lock") }; });
    const fills = r => Math.abs(r.l) <= 2 && Math.abs(r.t) <= 2 && Math.abs(r.w - r.vw) <= 2 && Math.abs(r.h - r.vh) <= 2;
    const nameH = p2 => p2.evaluate(() => document.querySelector('.tag[data-id="dev"] .name').getBoundingClientRect().height);
    const p1280 = await openPage(1280, 800, "test", "1280"); const h1280 = await nameH(p1280); await p1280.close();
    for (const [w, h] of [[1920, 1080], [2560, 1440]]) {
      const tag = `${w}×${h}`, p2 = await openPage(w, h, "test", tag);
      try {
        let r = await rectOf(p2);
        if (r.w < 0.9 * r.vw) out.push(`${tag} 不進大螢幕時 stage 只有 ${(r.w / r.vw * 100).toFixed(1)}% 寬`);   // (a)
        if (w === 2560) {
          const hn = await nameH(p2); if (hn < 1.4 * h1280) out.push(`2560 名牌高 ${hn.toFixed(1)}px，不到 1280 的 1.4 倍（${h1280.toFixed(1)}px）`);   // (c)：用畫出來的高度（zoom 不改 computed font-size）
          // 名牌左右錯開的距離也要跟著放大：文字中心離名牌錨點（.tag 的中心）要是 ±16 × --ui（B1-a：這一項只看重疊和歸屬抓不到）
          const sh = await p2.evaluate(() => { const ui = +getComputedStyle(document.querySelector(".stage")).getPropertyValue("--ui"); return [...document.querySelectorAll(".tag[data-tagx]")].map(t => { const a = t.getBoundingClientRect(), n = t.querySelector(".name").getBoundingClientRect(); return [t.dataset.id, (n.left + n.width / 2) - (a.left + a.width / 2), (t.dataset.tagx === "r" ? 1 : -1) * 16 * ui]; }); });
          for (const [id, got, want] of sh) if (Math.abs(got - want) > 2) out.push(`2560 ${id} 的名牌錯開 ${got.toFixed(1)}px，應該是 ${want.toFixed(1)}px（16 × --ui）`);
          // 名牌和氣泡之間的 gap 也跟著 --ui 放大（Bert FB-CR N1：原本另外寫的 gap 被後面的 .tag 規則蓋掉）
          const gap = await p2.evaluate(() => [parseFloat(getComputedStyle(document.querySelector(".tag")).rowGap), 6 * +getComputedStyle(document.querySelector(".stage")).getPropertyValue("--ui")]);
          if (Math.abs(gap[0] - gap[1]) > 0.5) out.push(`2560 .tag 的 gap 是 ${gap[0]}px，應該是 ${gap[1].toFixed(1)}px（6 × --ui）`);
        }
        await p2.click("#big"); await p2.waitForTimeout(600); r = await rectOf(p2);   // (b) 原生 Fullscreen
        if (!r.big || !fills(r)) out.push(`${tag} 進大螢幕沒有填滿：${JSON.stringify(r)}`);
        if (w === 2560) judge(`${tag} 大螢幕`, await p2.evaluate(MEASURE), out);   // (d)
        // (e) 大螢幕裡點名牌：資訊卡在全螢幕元素裡、看得到，輸入框能 focus；輸入框有焦點時按 F 不會離開大螢幕
        await p2.click('.tag[data-id="admin"] .name');
        const card = await p2.evaluate(() => { const c = document.getElementById("person"), root = document.fullscreenElement || document.querySelector(".stage.full"), b = c.getBoundingClientRect(); return { inside: !!root && root.contains(c), shown: !c.hidden && b.width > 0 && b.height > 0 }; });
        if (!card.inside || !card.shown) out.push(`${tag} 大螢幕裡的資訊卡：${JSON.stringify(card)}`);
        await p2.click("#pInput"); await p2.keyboard.press("f"); r = await rectOf(p2);
        if (!r.big) out.push(`${tag} 輸入框有焦點時按 F 卻離開了大螢幕`);
        await p2.click("#pClose"); await p2.click("#bigx"); await p2.waitForTimeout(600); r = await rectOf(p2);   // 再點一次就回原樣
        if (r.big || r.fs || fills(r)) out.push(`${tag} 離開大螢幕沒有回原樣：${JSON.stringify(r)}`);
        // CSS 退回：讓 requestFullscreen 被拒絕（像沒有 allowfullscreen 的 iframe），要改用 .stage.full 蓋滿，並鎖住背景捲動
        await p2.evaluate(() => { HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error("blocked")); });
        await p2.keyboard.press("f"); await p2.waitForTimeout(400); r = await rectOf(p2);
        if (!r.full || !r.big || !fills(r) || !r.lock) out.push(`${tag} CSS 退回沒有蓋滿或沒鎖捲動：${JSON.stringify(r)}`);
        // 按住 F 不放（keydown 會一直 repeat）不能一直切換（Bert FB-CR N3）
        await p2.evaluate(() => dispatchEvent(new KeyboardEvent("keydown", { key: "f", repeat: true, bubbles: true }))); await p2.waitForTimeout(300); r = await rectOf(p2);
        if (!r.big) out.push(`${tag} 按住 F（repeat）時離開了大螢幕`);
        // CSS 退回時只改視窗高度：畫面（標籤層）要跟著變成新的 stage 高度（Bert FB-CR N2）
        await p2.setViewportSize({ width: w, height: h - 200 }); await p2.waitForTimeout(400);
        const lh = await p2.evaluate(() => [parseFloat(document.querySelector(".labels").style.height), document.querySelector(".stage").clientHeight]);
        if (Math.abs(lh[0] - lh[1]) > 2) out.push(`${tag} CSS 退回時視窗變矮，畫面高度 ${lh[0]}px 沒跟上 stage ${lh[1]}px`);
        await p2.setViewportSize({ width: w, height: h }); await p2.waitForTimeout(400);
        await p2.click('.tag[data-id="admin"] .name'); await p2.keyboard.press("Escape"); r = await rectOf(p2);   // Esc：先關資訊卡，大螢幕還在
        const hidden = await p2.evaluate(() => document.getElementById("person").hidden);
        if (!hidden || !r.big) out.push(`${tag} CSS 退回時第一次 Esc 應該只關資訊卡：卡片 hidden=${hidden}，大螢幕=${r.big}`);
        await p2.keyboard.press("Escape"); await p2.waitForTimeout(300); r = await rectOf(p2);
        if (r.big || r.full || r.lock) out.push(`${tag} CSS 退回時第二次 Esc 沒有離開大螢幕：${JSON.stringify(r)}`);
        console.log(`     ${tag}：stage ${(await rectOf(p2)).w}px／視窗 ${w}px，大螢幕、CSS 退回、資訊卡、Esc、F 都檢查過`);
      } finally { await p2.close(); }
    }
    assert.deepEqual(out, []);
  });
  await ac("沒有「找不到路」的警告、沒有頁面錯誤", async () => { assert.deepEqual(warnings, []); });
} catch (e) {   // 頁面沒載起來、某一步丟例外：一定要算 FAIL（原本 finally 的 process.exit 會吞掉例外，印出「ok（0 項）」）
  const msg = String(e?.message ?? e);   // 丟出來的不一定是 Error（Bert rev4 N7）
  results.push([`測試中斷：${msg.split("\n")[0]}`, "FAIL"]); console.log("FAIL 測試中斷", "\n", msg);
} finally {
  for (const d of ["lucy", "bond", "review-agent"]) fs.rmSync(path.join(env.runtime, "depts", d, "lock"), { recursive: true, force: true });
  await browser.close();
  env.cleanup();
  const bad = results.filter(r => r[1] !== "ok");
  console.log(bad.length ? `office e2e FAIL：${bad.map(r => r[0]).join("、")}` : `office e2e ok（${results.length} 項）`);
  process.exit(bad.length ? 1 : 0);
}
