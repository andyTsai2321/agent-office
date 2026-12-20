// 辦公室版面（R6 科技公司風：長條併桌）：純函式，瀏覽器（index.html）和 node 測試（layout.test.mjs）共用同一份。
// 整層暖色橡木地板；4～8 人一座的長條併桌島（一個部門坐一座）；北牆一排 4 間玻璃獨立辦公室：O-1、O-2 給員工，第 3、4 間是老闆（L-1）和總經理（L-2）；
// 西翼（R3 A，老闆 2026-11-10）：整層往西加寬 6m，西牆一排 4 間 6×6m 員工辦公室 O-3～O-6（北→南），門開在東牆南端；
// 東翼（office-capacity，2026-12-19）：整層往東加寬 6m，會議室東邊留 1.2m 走道，東牆一排 6 間 4.8×4m 員工辦公室 O-7～O-12（北→南），門開在西牆南端；
// 東北角 8 人會議室、西北角茶水間、西邊遊戲角＋閱覽角（在西翼東邊，位置沒變）、東邊休息區；前排是白板牆、影印機、咖啡吧。
// 最多 30 人。樓層 48m 寬；南邊界跟著桌島列數縮放，但至少放得下兩翼（1 列：48×24.5m；2 列：48×25m）。每個座位都有固定的座位碼（桌島字母-編號，例如 B-3），
// 位置不看人數（J5 §5）。注意：hire-v1 起座位號改成北 1–4、南 5–8（R6 原本是南北交錯），R6 之後手寫過 seat 的 team.json 會換位子。

export const MAX_PEOPLE = 30, ISLAND_MAX = 8, SEAT_W = 1.8, DEPTH = 1.6, SEAT_OFF = 1.25;
export const GAP_X = 2.4, ROW_PZ = 5.4, PER_ROW = 2, CX = 0, Z_LEAD = -4.4, Z_ROW0 = 0.6;
export const X0 = -24, X1 = 24, Z0 = -13, XW = -18, XE = 19.2;   // XW：西翼辦公室的東牆（擴建前的西牆）；XE：東翼辦公室的西牆（會議室東牆 18 到這裡是走道）
export const OFFICES = [[-10, -5], [-5, 0], [0, 5], [5, 10]], OFF_Z = [-13, -6.5];
export const MEET = { x0: 10, x1: 18, z0: -13, z1: -6.5, cx: 14, tz: -9.35, door: 11.4 };   // tz：圓桌中心
export const COLORS = ["#8b5cf6", "#2f80ed", "#e05297", "#e5603f", "#a0785a", "#16a36a", "#0891b2", "#ca8a04"];
export const EXEC_COLOR = "#4d7c0f";
const ID_OK = /^[a-z0-9-]+$/, RESERVED = new Set(["atlas", "owner"]);
const plain = v => String(v ?? "").replace(/[<>&"]/g, "");
const SIDE = 4;   // 每座桌島一側 4 位
const OFFICE_CODES = Array.from({ length: 12 }, (_, i) => `O-${i + 1}`);   // 員工辦公室：O-1、O-2 在北牆，O-3～O-6 在西翼，O-7～O-12 在東翼；老闆、總經理是 L-1、L-2
// 西翼 4 間（北→南）的 z 範圍；樓層南邊界至少要放得下最南那間（1 列桌島時樓層也是 24.5m 深），6 間辦公室永遠都在
export const WEST_Z = [[-13, -7], [-7, -1], [-1, 5], [5, 11]];
// 東翼 6 間（北→南），跟西翼一樣到 z 11 為止，樓層不用變深
export const EAST_Z = [[-13, -9], [-9, -5], [-5, -1], [-1, 3], [3, 7], [7, 11]];
let warn = m => console.warn("[layout] " + m);
export const setWarn = f => { warn = f; };   // 測試用
// 座位碼正規化：B-3 → B-3、O1／o-1 → O-1、O-3～O-6（西翼）、O-7～O-12（東翼）；不存在的碼（A-9、O-13 起、O-0、O-01）→ null
export function normSeat(v) {
  const m = /^\s*([A-DO])-?([1-9]\d?)\s*$/i.exec(String(v ?? ""));
  if (!m) return null;
  const L = m[1].toUpperCase(), n = +m[2];
  return L === "O" ? (n <= OFFICE_CODES.length ? "O-" + n : null) : n <= 2 * SIDE ? `${L}-${n}` : null;
}
// 4 座桌島的固定格位：第 i 座在第 floor(i/2) 列，左右各一座（x = ±(GAP_X/2 + 3.6)）。fill：自動補位的順序（同一欄先北後南，面對面坐）
export const ISLAND_SLOTS = [0, 1, 2, 3].map(i => {
  const letter = "ABCD"[i], row = Math.floor(i / 2), len = SIDE * SEAT_W, cx = (i % 2 ? 1 : -1) * (GAP_X / 2 + len / 2), cz = +(Z_ROW0 + row * ROW_PZ).toFixed(2);
  const seats = [];
  for (let col = 0; col < SIDE; col++) for (const north of [true, false]) seats.push({ code: `${letter}-${north ? col + 1 : SIDE + col + 1}`,
    at: [+(cx + (col - (SIDE - 1) / 2) * SEAT_W).toFixed(2), +(cz + (north ? -SEAT_OFF : SEAT_OFF)).toFixed(2), north ? 0 : Math.PI], lift: +((SIDE - 1 - col) * 0.5).toFixed(2), north });
  return { id: "island" + letter, letter, i, row, side: SIDE, len, cx, cz, seats, fill: seats.map(q => q.code) };
});
export const SEAT_CODES = [...ISLAND_SLOTS.flatMap(s => s.fill), ...OFFICE_CODES];
// 外型（R7）：Kenney Mini Characters 12 個模型的頭和身體可以任意組合；服裝 8 色、膚色 4 色。畫面和 server 檢查共用這一份
export const MODELS = ["male", "female"].flatMap(g => "abcdef".split("").map(c => `${g}-${c}`));
export const OUTFIT_COLORS = ["#34507a", "#6b9bd1", "#3e7d5e", "#d9a23a", "#c2553f", "#7e5aa8", "#3e434b", "#e9e1d3"];
export const OUTFIT_NAMES = ["海軍藍", "天空藍", "森林綠", "芥末黃", "磚紅", "梅紫", "炭灰", "燕麥白"];
export const SKIN_TONES = ["#f5cdb0", "#e3a87f", "#b57550", "#7a4a32"];
export const SKIN_NAMES = ["淺", "自然", "小麥", "深"];
// 調色盤格子（"列:欄"）：每個模型的皮膚格（頭和身體同一格）、上衣格。逐格驗過（R7）
export const SKIN_SW = { "male-a": "3:6", "male-b": "3:7", "male-c": "3:7", "male-d": "3:7", "male-e": "3:7", "male-f": "3:5",
  "female-a": "3:6", "female-b": "3:7", "female-c": "3:5", "female-d": "3:7", "female-e": "3:7", "female-f": "3:7" };
export const TOP_SW = { "male-a": "2:1", "male-b": "2:4", "male-c": "2:5", "male-d": "3:0", "male-e": "3:4", "male-f": "2:1",
  "female-a": "2:7", "female-b": "2:2", "female-c": "2:5", "female-d": "3:1", "female-e": "3:4", "female-f": "3:0" };
// look = { head, body, outfit 0–7, skin 0–3（選填） }；不合法 → null（畫面退回 model 或輪流分配）
export function validLook(l) {
  if (!l || typeof l !== "object" || !MODELS.includes(l.head) || !MODELS.includes(l.body) || !(Number.isInteger(l.outfit) && l.outfit >= 0 && l.outfit < OUTFIT_COLORS.length)) return null;
  if (l.skin != null && !(Number.isInteger(l.skin) && l.skin >= 0 && l.skin < SKIN_TONES.length)) return null;
  return { head: l.head, body: l.body, outfit: l.outfit, ...(l.skin != null ? { skin: l.skin } : {}) };
}
// 招人卡的部門（T1 hire-tags B1 N3、N4）：server 存部門名前會 trim，最多 DEPT_MAX 字（hire.mjs 的 FIELDS 也用這個）
export const DEPT_MAX = 16;
// → { dept（要送出的名字）, newDept, msg（S1 要顯示的提示；bad: true 就不能下一步） }
// 新部門打的名字跟現有部門同名（trim 後）→ 改選那個現有部門；現有部門名太長 → 照列但提示不能用
export function deptIssue(depts, name, newDept) {
  const n = String(name ?? "").trim(), len = [...n].length;
  if (newDept && n && depts.includes(n)) return { dept: n, newDept: false, msg: `已經有「${n}」，改選它了（會加入這個部門）` };
  if (len > DEPT_MAX) return { dept: n, newDept, msg: `部門名稱最多 ${DEPT_MAX} 字（現在 ${len} 字）${newDept ? "" : "，這個部門不能用來招人：請改選別的部門，或請總經理把部門改短"}`, bad: true };
  return { dept: n, newDept, msg: "" };
}

export function planOffice(team) {
  const depts = (Array.isArray(team) ? team : []).filter(d => d && typeof d === "object");
  const seen = new Set(), people = [];
  depts.forEach((d, di) => { for (const p of Array.isArray(d.people) ? d.people : []) {
    if (!p || typeof p !== "object" || !ID_OK.test(p.id || "") || RESERVED.has(p.id) || seen.has(p.id) || people.length >= MAX_PEOPLE) continue;
    seen.add(p.id); people.push({ ...p, look: validLook(p.look), dept: plain(d.name), deptIndex: di });
  } });
  const who = {}, seats = [];
  // 座位碼（J5 §5、R7）：桌島 A 前排左、B 前排右、C 後排左、D 後排右，每座固定 8 位：北側從西到東 1–4、南側 5–8。
  // 位置和座位碼都不看人數；員工辦公室 O-1、O-2（也接受 O1）。先放有寫 seat 的人（撞號：名單上先出現的拿到），再照名單補沒寫的人。
  const islands = ISLAND_SLOTS.map(s => ({ ...s, seats: s.seats.map(q => ({ ...q })), depts: [], n: 0 }));
  const free = new Map([...islands.flatMap(s => s.seats.map(q => [q.code, null])), ...OFFICE_CODES.map(c => [c, null])]);
  const want = p => { const c = normSeat(p.seat); if (p.seat != null && !c) warn(`座位碼 ${p.seat} 不存在（${p.id}）`); return c; };
  // 舊版「O-3／O-4 改分到 O-1、O-2」的相容規則拿掉了：O-3～O-6 是西翼真的辦公室（R3 A）
  const wantsOffice = p => { const c = normSeat(p.seat); return c ? c.startsWith("O-") : p.office === true; };
  const put = (p, code) => free.set(code, p);
  for (const p of people) { const c = want(p); if (c) { if (free.get(c) === null) put(p, c); else warn(`座位 ${c} 已經有人，${p.id} 改用自動分配`); } }
  const placed = new Set([...free.values()].filter(Boolean));
  // 沒寫（或撞號）的人：想要辦公室的先拿第一間空的；沒有了就坐桌島（第 3 個標 office 的人）
  const rest = people.filter(p => !placed.has(p));
  const autoIsl = rest.filter(p => { if (!wantsOffice(p)) return true; const c = OFFICE_CODES.find(c => free.get(c) === null); if (!c) return true; put(p, c); return false; });
  // 桌島（M4）：① 同部門前一位「沒寫 seat 的人」那一座的第一個空位；② 下一座還沒有「沒寫 seat 的人」的島；③ 照固定順序第一個空位。
  // 島的選擇只看沒寫 seat 的人，所以新增一個自己選空位的人，不會讓任何人換位子（layout.test.mjs 的隨機測試）
  const deptIsl = new Map(), autoUsed = new Set();
  const firstFree = s => s.fill.find(c => free.get(c) === null);
  for (const p of autoIsl) {
    const cands = [deptIsl.get(p.deptIndex), ...islands.filter(s => !autoUsed.has(s.i)), ...islands].filter(s => s && firstFree(s));
    if (!cands.length) continue;   // 32 個位子 ≥ 30 人，不會發生
    put(p, firstFree(cands[0])); deptIsl.set(p.deptIndex, cands[0]); autoUsed.add(cands[0].i);
  }
  // 北牆 4 間：前 2 間給員工（O-1、O-2，沒人就是空辦公室），第 3 間老闆、第 4 間總經理（緊鄰會議室）；西翼 O-3～O-6 在算完樓層南邊界之後排
  const LEADS = [null, null, { id: "owner", code: "L-1", title: "老闆" }, { id: "atlas", code: "L-2", title: "總經理" }];
  const lead = {};
  const rooms = OFFICES.map(([x0, x1], i) => {
    const ld = LEADS[i], code = ld ? ld.code : OFFICE_CODES[i], p = ld ? null : free.get(code), cx = (x0 + x1) / 2;
    const r = { id: ld ? "exec-" + ld.id : p ? "exec-" + p.id : "spare-office" + i, kind: ld || p ? "exec" : "spare", code, x0, x1, z0: OFF_Z[0], z1: OFF_Z[1], cx, side: "N", wall: "glass",
      title: ld ? ld.title : p ? p.dept : "空辦公室", color: ld || p ? EXEC_COLOR : null, ...(ld ? { lead: ld.id } : {}),
      door: { in: [cx + 1.6, OFF_Z[1] - 0.6], out: [cx + 1.6, OFF_Z[1] + 0.6], gap: 0.6, x: cx + 1.6 }, seats: [], aisle: cx + 1.6 };
    const at = [+(cx - 0.6).toFixed(2), OFF_Z[0] + 2.4, 0];
    r.seats = [at];
    seats.push({ code, at, island: null, room: r.id, person: ld ? ld.id : p ? p.id : null });
    if (ld) lead[ld.id] = at;
    if (p) who[p.id] = { ...p, home: at, room: r.id, color: EXEC_COLOR, office: true, seat: code, lift: 0 };
    return r;
  });
  // 畫幾座：畫到最後一座有人的島，再多畫一座空島（最多 4 座；0 人只畫 A）
  const used = islands.filter(s => s.seats.some(q => free.get(q.code))).map(s => s.i);
  islands.length = Math.min(ISLAND_SLOTS.length, (used.length ? Math.max(...used) : -1) + 2);
  const deptColor = {};
  for (const s of islands) {
    const by = new Map();
    for (const q of s.seats) { const p = free.get(q.code); q.person = p ? p.id : null; if (p) by.set(p.deptIndex, (by.get(p.deptIndex) || { name: p.dept, n: 0, di: p.deptIndex })).get(p.deptIndex).n++; }
    s.depts = [...by.values()].sort((a, b) => b.n - a.n || a.di - b.di);   // 部門牌＝島上人數最多的部門
    for (const d of s.depts) d.color = deptColor[d.di] ??= COLORS[Object.keys(deptColor).length % COLORS.length];
    s.n = s.seats.filter(q => q.person).length;
    for (const q of s.seats) {
      seats.push({ code: q.code, at: q.at, island: s.id, room: null, person: q.person });
      const p = free.get(q.code);
      if (p) who[p.id] = { ...p, home: q.at, room: s.id, color: deptColor[p.deptIndex], office: false, seat: q.code, lift: q.lift };
    }
  }
  // 樓層南邊界：最後一列桌島南側座位＋1.6m 走道＋3m 家具帶（R6-r1），而且要放得下西翼最南那間（再留 0.5m）
  const zLast = Math.max(...islands.map(s => s.cz)), Z1 = Math.max(Math.ceil((zLast + SEAT_OFF + 4.6) * 2) / 2, WEST_Z.at(-1)[1] + 0.5), lz = Math.max(0.6, Z1 - 6.2);
  const floor = { x0: X0, x1: X1, z0: Z0, z1: Z1 };
  // 西翼 O-3～O-6：6×6m 玻璃辦公室，門在東牆南端（往東出門就是遊戲角、閱覽角前面的走道）
  WEST_Z.forEach(([z0, z1], k) => {
    const code = OFFICE_CODES[k + 2], p = free.get(code), x0 = X0, x1 = XW, cx = (x0 + x1) / 2, dz = z1 - 1.1;
    const r = { id: p ? "exec-" + p.id : "spare-office" + (k + 4), kind: p ? "exec" : "spare", code, x0, x1, z0, z1, cx, side: "W", wall: "glass",
      title: p ? p.dept : "空辦公室", color: p ? EXEC_COLOR : null, door: { in: [x1 - 0.6, dz], out: [x1 + 0.6, dz], gap: 0.6, z: dz }, seats: [], aisle: x1 - 0.6 };
    const at = [cx - 0.6, z0 + 2.2, 0];
    r.seats = [at];
    seats.push({ code, at, island: null, room: r.id, person: p ? p.id : null });
    if (p) who[p.id] = { ...p, home: at, room: r.id, color: EXEC_COLOR, office: true, seat: code, lift: 0 };
    rooms.push(r);
  });
  // 東翼 O-7～O-12：4.8×4m 玻璃辦公室，門在西牆南端（出門是會議室東邊的走道）；座位在房間中線偏東，西邊留走道到門
  EAST_Z.forEach(([z0, z1], k) => {
    const code = OFFICE_CODES[k + 6], p = free.get(code), x0 = XE, x1 = X1, cx = (x0 + x1) / 2, dz = z1 - 1.1;
    const r = { id: p ? "exec-" + p.id : "spare-office" + (k + 8), kind: p ? "exec" : "spare", code, x0, x1, z0, z1, cx, side: "E", wall: "glass",
      title: p ? p.dept : "空辦公室", color: p ? EXEC_COLOR : null, door: { in: [x0 + 0.6, dz], out: [x0 - 0.6, dz], gap: 0.6, z: dz }, seats: [], aisle: x0 + 0.6 };
    const at = [cx + 0.6, z0 + 1.6, 0];
    r.seats = [at];
    seats.push({ code, at, island: null, room: r.id, person: p ? p.id : null });
    if (p) who[p.id] = { ...p, home: at, room: r.id, color: EXEC_COLOR, office: true, seat: code, lift: 0 };
    rooms.push(r);
  });
  rooms.push({ id: "meet", kind: "meet", x0: MEET.x0, x1: MEET.x1, z0: MEET.z0, z1: MEET.z1, cx: MEET.cx, side: "N", wall: "glass", title: "會議室（8 人）",
    door: { in: [MEET.door, MEET.z1 - 0.6], out: [MEET.door, MEET.z1 + 0.6], gap: 0.6, x: MEET.door }, seats: [] });
  rooms.push({ id: "cafe", kind: "cafe", x0: XW, x1: -10, z0: Z0, z1: -6.5, cx: -14, open: true, title: "茶水間", seats: [] });
  rooms.push({ id: "library", kind: "lib", x0: XW, x1: -10, z0: lz, z1: Z1, cx: -14, open: true, title: "閱覽角", seats: [] });
  rooms.push({ id: "games", kind: "games", x0: XW, x1: -10, z0: -6.5, z1: lz, cx: -14, open: true, title: "遊戲角", seats: [] });
  rooms.push({ id: "lounge", kind: "lounge", x0: 11, x1: 17.6, z0: -2.6, z1: Z1 - 0.4, cx: 14.3, open: true, title: "休息區", seats: [] });
  // 公共區（茶水間、遊戲角、閱覽角、休息區、咖啡吧、南邊家具帶；不含走道）
  const pub = [...rooms.filter(r => ["cafe", "games", "library", "lounge"].includes(r.id)), { x0: 6.1, x1: 9.1, z0: -5.6, z1: -3.6 }, { x0: -9.4, x1: 9.4, z0: Z1 - 2.2, z1: Z1 }];
  const area = r => (r.x1 - r.x0) * (r.z1 - r.z0), publicShare = +(pub.reduce((n, r) => n + area(r), 0) / area(floor)).toFixed(3);
  // 桌島兩側的空地：輪流放站立討論桌、懶骨頭角、植栽群（≥ 3.2m 才放）；同一列兩座中間放一盆大植栽
  const fills = [], kinds = ["stand", "bean", "plants"];
  for (let r = 0; r * PER_ROW < islands.length; r++) {
    const row = islands.slice(r * PER_ROW, r * PER_ROW + PER_ROW), z = Z_ROW0 + r * ROW_PZ;
    const x0 = Math.min(...row.map(s => s.cx - s.len / 2)) - 0.9, x1 = Math.max(...row.map(s => s.cx + s.len / 2)) + 0.9;
    if (x0 + 9.4 >= 3.2) fills.push({ kind: kinds[fills.filter(f => f.kind !== "plant").length % 3], at: [+((-9.4 + x0) / 2).toFixed(2), z] });
    if (9.4 - x1 >= 3.2) fills.push({ kind: kinds[fills.filter(f => f.kind !== "plant").length % 3], at: [+((x1 + 9.4) / 2).toFixed(2), z] });
    if (row.length === 2) fills.push({ kind: "plant", at: [CX, z] });
  }
  const spots = spotsOf(Z1, lz, fills, rooms.find(r => r.lead === "owner"));
  const L = { floor, rooms, islands, people: who, seats, lead, publicShare, fills, lz, spots, wander: WANDER_KEYS.filter(k => spots[k]), chatSpots: chatSpotsOf(Z1, lz) };
  L.obstacles = obstaclesOf(L);
  L.walls = wallsOf(rooms);
  return L;
}

// 閒晃、聊天、遊戲的地點 [x, z, 面向]
const MS = i => { const a = i / 8 * Math.PI * 2; return [+(MEET.cx + Math.sin(a) * 1.85).toFixed(2), +(MEET.tz + Math.cos(a) * 1.85).toFixed(2), +(a + Math.PI).toFixed(3)]; };
// 會議室 6 個座位：門在西南（x 11.4），遠一點的先繞到桌子外圈再進座位
// 座位順序（設計師 R3）：西、東、南、西北、東南、西南。2 人隔桌對坐，3～4 人圍著桌子，召集鏡頭裡名牌不會擠成一欄
export const MEET_SEATS = [
  { at: MS(6), via: [] }, { at: MS(2), via: [[14, -6.95], [16.7, -7.4]] }, { at: MS(0), via: [] },
  { at: MS(5), via: [[10.9, -9.4]] }, { at: MS(1), via: [[14, -6.95]] }, { at: MS(7), via: [] },
];
// 人多時（第 7 位起；老闆 2026-11-11 會議不限人數）：站在桌子外圈（橢圓 2.9×2.35m，18 等分）。避開門口、主持人站位、6 張椅子，
// 兩兩 ≥ 0.8m；加 6 張椅子共 20 個位子，再加門外 MEET_OUT ≥ 辦公室上限（MAX_PEOPLE）。順序東西交替，人少時不會全擠一邊；面向桌心。
// 從門口沿著外圈走過去（每 20° 一個點，走不經過主持人那一側的方向），不穿過會議桌
const ELL = k => { const a = k / 18 * Math.PI * 2; return [+(MEET.cx + Math.sin(a) * 2.9).toFixed(2), +(MEET.tz + Math.cos(a) * 2.35).toFixed(2), +(a + Math.PI).toFixed(3)]; };
export const MEET_STAND = [4, 14, 5, 13, 3, 15, 11, 2, 12, 10, 1, 17, 8, 9].map(k => {
  const via = [];   // 門口在外圈大約 k=17.6（西南）：東半邊（k<9）往南繞 0、1、2…，西半邊往北 17、16…；都不會經過主持人（k≈6.7）
  if (k < 9) for (let j = 0; j < k; j++) via.push(ELL(j).slice(0, 2)); else for (let j = 17; j > k; j--) via.push(ELL(j).slice(0, 2));
  return { at: ELL(k), via };
});
// 第 21 位起（office-capacity：上限 30）：站在會議室門外、南牆前兩排（面向會議室），隔著玻璃旁聽。避開門口、會議室東邊的走道
export const MEET_OUT = [...[0, 1, 2, 3, 4, 5, 6].map(k => [12.5 + 0.82 * k, -5.5]), ...[0, 1, 2, 3].map(k => [12.9 + 0.82 * k, -4.7])].map(([x, z]) => ({ at: [+x.toFixed(2), z, Math.PI], via: [] }));
// 主持人站位（J2 R5'a）：大螢幕東端旁、面向桌心，不擋任何座位；從門口先繞到桌子東邊再往北走（不穿過桌子）
export const MEET_HOST = { at: [16.1, -11.0, +Math.atan2(-2.1, 1.65).toFixed(3)], via: [[14, -6.95], [16.7, -7.4]] };   // 設計師 R3：離桌心 2.67m、面向桌心
const WANDER_KEYS = ["kitchen", "pingpong", "cafe", "lib1", "lib2", "shelf", "meeting", "whiteboard", "sofa", "sofa2", "coffee", "stand0", "stand1", "south", "window"];
function spotsOf(Z1, lz, fills, boss) {
  const S = {
    meet: [boss.cx + 0.5, -9.7, -Math.PI / 2],   // 總經理找老闆講話：老闆辦公室裡、辦公桌東側，面向西（B1 F3）
    kitchen: [-14.6, -10.6, Math.PI], cafe: [-16.0, -7.6, 0], pingpong: [-15.9, -3.8, Math.PI / 2], pingpong2: [-12.1, -3.8, -Math.PI / 2],
    lib1: [-15.6, lz + 1.4, Math.PI], lib2: [-13.6, lz + 1.4, Math.PI], shelf: [-11.6, lz + 1.4, Math.PI],
    meeting: [12.4, -7.3, Math.PI], whiteboard: [-9.2, -3.6, Math.PI], coffee: [7.6, -3.3, Math.PI],
    sofa: [12.5, 0.9, Math.PI / 2], sofa2: [12.6, Z1 - 2.6, Math.PI / 2], south: [-3.0, Z1 - 2.8, Math.PI], window: [-16.6, lz - 0.9, -Math.PI / 2],
  };
  fills.filter(f => f.kind === "stand").slice(0, 2).forEach((f, i) => { S["stand" + i] = [f.at[0], +(f.at[1] - 1.05).toFixed(2), 0]; });   // 站在高桌北側（高腳凳在南側）
  MEET_SEATS.forEach((m, i) => { S["meetSeat" + i] = m.at; });
  MEET_STAND.forEach((m, i) => { S["meetStand" + i] = m.at; });
  MEET_OUT.forEach((m, i) => { S["meetOut" + i] = m.at; });
  S.meetHost = MEET_HOST.at;
  return S;
}
function chatSpotsOf(Z1, lz) {
  return [[[-15.0, -8.2], [-13.8, -8.2]], [[12.4, Z1 - 4.4], [13.6, Z1 - 4.4]], [[-4.6, Z1 - 3.0], [-3.4, Z1 - 3.0]], [[-16.8, -5.7], [-15.6, -5.7]]];
}

// ---------- 牆（繞路測試和畫面都用這一份）：北排辦公室和會議室的南牆（門）、西牆；會議室西牆＝第 4 間辦公室東牆 ----------
// 西翼：每間的南牆整面、最北那間加北牆（跟北排的茶水間隔開）、東牆在門的位置斷開；西牆是外牆，不畫
function wallsOf(rooms) {
  const W = [];
  for (const r of rooms) if (!r.open && r.side === "E") {   // 東翼：南牆整面、西牆在門的位置斷開；北牆、東牆是外牆
    W.push([[r.x0, r.z1], [r.x1, r.z1], r.wall]);
    W.push([[r.x0, r.z0], [r.x0, r.door.z - r.door.gap], r.wall]); W.push([[r.x0, r.door.z + r.door.gap], [r.x0, r.z1], r.wall]);
  } else if (!r.open && r.side === "W") {
    W.push([[r.x0, r.z1], [r.x1, r.z1], r.wall]);
    if (r.z0 === Z0) W.push([[r.x0, r.z0], [r.x1, r.z0], r.wall]);
    W.push([[r.x1, r.z0], [r.x1, r.door.z - r.door.gap], r.wall]); W.push([[r.x1, r.door.z + r.door.gap], [r.x1, r.z1], r.wall]);
  } else if (!r.open) {
    const g0 = r.door.x - r.door.gap, g1 = r.door.x + r.door.gap;
    if (g0 - r.x0 > 0.05) W.push([[r.x0, r.z1], [g0, r.z1], r.wall]);
    if (r.x1 - g1 > 0.05) W.push([[g1, r.z1], [r.x1, r.z1], r.wall]);
    W.push([[r.x0, r.z0], [r.x0, r.z1], r.wall]);
  }
  W.push([[MEET.x0, MEET.z0], [MEET.x0, MEET.z1], "glass"]);
  W.push([[MEET.x1, MEET.z0], [MEET.x1, MEET.z1], "glass"]);   // 會議室東牆（東翼加出來以前是外牆）
  return W;
}
// ---------- 障礙物：桌島（含 0.5m 邊距）、北邊那一整排房間（只能從門進出） ----------
function obstaclesOf(L) {
  const O = L.islands.map(s => ({ id: s.id, x0: s.cx - s.len / 2 - 0.5, x1: s.cx + s.len / 2 + 0.5, z0: s.cz - DEPTH / 2 - 0.5, z1: s.cz + DEPTH / 2 + 0.5,
    furn: { x0: s.cx - s.len / 2, x1: s.cx + s.len / 2, z0: s.cz - DEPTH / 2, z1: s.cz + DEPTH / 2 } }));
  O.push({ id: "north", x0: OFFICES[0][0] - 0.3, x1: MEET.x1, z0: Z0, z1: OFF_Z[1] + 0.3 });
  // ponytail: 西翼不用另外放障礙物：走道的起點、終點都在西翼東牆以東（房間裡的座位先走出門），最短路線不會往西繞（mutation W4 驗過）
  return O;
}

// ---------- 繞路 ----------
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
const inRect = (p, r) => p[0] > r.x0 && p[0] < r.x1 && p[1] > r.z0 && p[1] < r.z1;
export const roomOf = (L, p) => L.rooms.find(r => !r.open && inRect(p, r))?.id || null;
export function segRect(p, q, r) {   // Liang–Barsky：線段有沒有進到矩形內部
  let t0 = 0, t1 = 1;
  for (const [d, a, lo, hi] of [[q[0] - p[0], p[0], r.x0, r.x1], [q[1] - p[1], p[1], r.z0, r.z1]]) {
    if (Math.abs(d) < 1e-9) { if (a <= lo || a >= hi) return false; continue; }
    let u = (lo - a) / d, v = (hi - a) / d; if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t1 - t0 <= 1e-6) return false;
  }
  return true;
}
function hallPath(L, p, q) {   // 開放區 p→q（不含 p，最後是 q）：可視圖＋Dijkstra，節點是障礙物外角
  const clear = (a, b) => !L.obstacles.some(r => segRect(a, b, r));
  if (clear(p, q)) return [q];
  const F = L.floor, nodes = L.obstacles.flatMap(r => [[r.x0 - 0.05, r.z0 - 0.05], [r.x1 + 0.05, r.z0 - 0.05], [r.x0 - 0.05, r.z1 + 0.05], [r.x1 + 0.05, r.z1 + 0.05]])
    .filter(n => n[0] > F.x0 + 0.2 && n[0] < F.x1 - 0.2 && n[1] > F.z0 + 0.2 && n[1] < F.z1 - 0.2 && !L.obstacles.some(r => inRect(n, r)));
  const pts = [p, q, ...nodes], n = pts.length, dist = Array(n).fill(Infinity), prev = Array(n).fill(-1), done = Array(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) if (!done[v] && clear(pts[u], pts[v])) {
      const d = dist[u] + Math.hypot(pts[u][0] - pts[v][0], pts[u][1] - pts[v][1]);
      if (d < dist[v]) { dist[v] = d; prev[v] = u; }
    }
  }
  if (prev[1] < 0) return [q];
  const out = []; for (let v = 1; v > 0; v = prev[v]) out.unshift(pts[v]);
  return out;
}
// 從點 p 走到「開放區」：桌島的座位退到椅子後面 0.6m；房間裡的座位先走到桌子旁的走道再出門；會議座位先繞到外圈
function exitLeg(L, p) {
  const rid = roomOf(L, p);
  if (rid === "meet") { const ms = [...MEET_SEATS, ...MEET_STAND, MEET_HOST].find(m => near(m.at, p)), r = L.rooms.find(x => x.id === "meet"); return [...(ms ? [...ms.via].reverse() : []), r.door.in, r.door.out]; }
  if (rid) { const r = L.rooms.find(x => x.id === rid), seat = r.seats.some(s => near(s, p)); return [...(seat ? [[p[0], p[1] - 0.6], [r.aisle, p[1] - 0.6]] : []), r.door.in, r.door.out]; }
  const s = L.seats.find(q => near(q.at, p) && !q.room);
  if (s) return [[p[0], +(p[1] + (s.at[2] === 0 ? -0.6 : 0.6)).toFixed(2)]];   // 北側（面向南）往北退、南側往南退
  return [];
}
export function route(L, a, b) {   // a→b 要經過的點（不含 a，最後一個是 b）
  if (near(a, b)) return [b];
  const ra = roomOf(L, a), rb = roomOf(L, b);
  const out = exitLeg(L, a), inn = exitLeg(L, b).reverse();
  if (ra && ra === rb) return [...out.slice(0, -2), ...inn.slice(2), b].filter((pt, i, arr) => i === 0 || !near(pt, arr[i - 1]));   // 同一間：不出門
  const from = out.length ? out.at(-1) : a, to = inn.length ? inn[0] : b;
  return [...out, ...hallPath(L, from, to), ...inn.slice(1), b].filter((pt, i, arr) => i === 0 || !near(pt, arr[i - 1]));
}
