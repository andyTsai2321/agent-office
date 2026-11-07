// 辦公室版面（R6 科技公司風：長條併桌）：純函式，瀏覽器（index.html）和 node 測試（layout.test.mjs）共用同一份。
// 整層暖色橡木地板；4～8 人一座的長條併桌島（一個部門坐一座）；北牆一排玻璃獨立辦公室（最多 4 間）；
// 東北角 8 人會議室、西北角茶水間、西邊遊戲角＋閱覽角、東邊休息區、2 座電話亭；前排老闆和總經理共用一張白桌。
// 最多 20 人。樓層南邊界跟著桌島列數縮放（1 列：36×19.5m；2 列：36×25m）。每個座位都有固定的座位碼（桌島字母-編號，例如 B-3）。

export const MAX_PEOPLE = 20, ISLAND_MAX = 8, SIDE_MIN = 2, SEAT_W = 1.8, DEPTH = 1.6, SEAT_OFF = 1.25;
export const GAP_X = 2.4, ROW_PZ = 5.4, PER_ROW = 2, CX = 0, Z_LEAD = -4.4, Z_ROW0 = 0.6;
export const X0 = -18, X1 = 18, Z0 = -13;
export const OFFICES = [[-10, -5], [-5, 0], [0, 5], [5, 10]], OFF_Z = [-13, -6.5];
export const MEET = { x0: 10, x1: 18, z0: -13, z1: -6.5, cx: 14, tz: -9.35, door: 11.4 };   // tz：圓桌中心
export const BOOTHS = [[11.2, -4.4], [12.6, -4.4]];
export const COLORS = ["#8b5cf6", "#2f80ed", "#e05297", "#e5603f", "#a0785a", "#16a36a", "#0891b2", "#ca8a04"];
export const EXEC_COLOR = "#4d7c0f";
const ID_OK = /^[a-z0-9-]+$/, RESERVED = new Set(["atlas", "owner"]);
const plain = v => String(v ?? "").replace(/[<>&"]/g, "");
const LETTERS = "ABCDEFGH";

export function planOffice(team) {
  const depts = (Array.isArray(team) ? team : []).filter(d => d && typeof d === "object");
  const seen = new Set(), people = [];
  depts.forEach((d, di) => { for (const p of Array.isArray(d.people) ? d.people : []) {
    if (!p || typeof p !== "object" || !ID_OK.test(p.id || "") || RESERVED.has(p.id) || seen.has(p.id) || people.length >= MAX_PEOPLE) continue;
    seen.add(p.id); people.push({ ...p, dept: plain(d.name), deptIndex: di });
  } });
  const who = {}, seats = [];
  // 獨立辦公室：前 4 個 "office": true 的人
  const execs = people.filter(p => p.office === true).slice(0, OFFICES.length);
  const rooms = OFFICES.map(([x0, x1], i) => {
    const p = execs[i], cx = (x0 + x1) / 2, r = { id: p ? "exec-" + p.id : "spare-office" + i, kind: p ? "exec" : "spare", x0, x1, z0: OFF_Z[0], z1: OFF_Z[1], cx, side: "N", wall: "glass",
      title: p ? p.dept : (i % 2 ? "電話間" : "專注室"), color: p ? EXEC_COLOR : null,
      door: { in: [cx + 1.6, OFF_Z[1] - 0.6], out: [cx + 1.6, OFF_Z[1] + 0.6], gap: 0.6, x: cx + 1.6 }, seats: [], aisle: cx + 1.6 };
    const at = [+(cx - 0.6).toFixed(2), OFF_Z[0] + 2.4, 0];
    r.seats = [at];
    seats.push({ code: "O-" + (i + 1), at, island: null, room: r.id, person: p ? p.id : null });
    if (p) who[p.id] = { ...p, home: at, room: r.id, color: EXEC_COLOR, office: true, seat: "O-" + (i + 1), lift: 0 };
    return r;
  });
  // 部門分組（同部門連續的人；超過 8 人切成 8 人一組），first-fit 裝進桌島：一個部門不拆開，20 人最多 4 座（2 列）
  // ponytail: 原型用 next-fit；1、8、1、8、1 這種名單會排出 5 座（3 列），first-fit 保證 20 人 ≤ 4 座
  const groups = [];
  for (const p of people) if (!who[p.id]) { const g = groups.at(-1); if (g && g.deptIndex === p.deptIndex && g.list.length < ISLAND_MAX) g.list.push(p); else groups.push({ dept: p.dept, deptIndex: p.deptIndex, list: [p] }); }
  const bins = [];
  for (const g of groups) { const b = bins.find(b => b.n + g.list.length <= ISLAND_MAX); if (b) { b.gs.push(g); b.n += g.list.length; } else bins.push({ gs: [g], n: g.list.length }); }
  if (!bins.length) bins.push({ gs: [], n: 0 });   // 0 人：還是擺一座 4 人空桌島
  const deptColor = {};
  const islands = bins.map((b, i) => {
    const side = Math.max(SIDE_MIN, Math.ceil(b.n / 2)), len = side * SEAT_W;
    for (const g of b.gs) deptColor[g.deptIndex] ??= COLORS[Object.keys(deptColor).length % COLORS.length];
    return { id: "island" + LETTERS[i], letter: LETTERS[i], i, side, len, n: b.n, depts: b.gs.map(g => ({ name: g.dept, n: g.list.length, color: deptColor[g.deptIndex] })), list: b.gs.flatMap(g => g.list) };
  });
  for (let r = 0; r * PER_ROW < islands.length; r++) {   // 一列 2 座、中間留走道；只有 1 座的列置中；列往南加
    const row = islands.slice(r * PER_ROW, r * PER_ROW + PER_ROW), z = Z_ROW0 + r * ROW_PZ;
    if (row.length === 1) row[0].cx = CX; else { row[0].cx = CX - GAP_X / 2 - row[0].len / 2; row[1].cx = CX + GAP_X / 2 + row[1].len / 2; }
    for (const s of row) { s.cz = z; s.row = r; }
  }
  for (const s of islands) {
    // 座位：第 k 個位子 → 第 floor(k/2) 欄；k 偶數坐北側（面向南），奇數坐南側（面向北）。同部門先面對面、再往東延伸
    s.seats = Array.from({ length: s.side * 2 }, (_, k) => {
      const col = Math.floor(k / 2), north = k % 2 === 0;
      return { code: `${s.letter}-${k + 1}`, at: [+(s.cx + (col - (s.side - 1) / 2) * SEAT_W).toFixed(2), +(s.cz + (north ? -SEAT_OFF : SEAT_OFF)).toFixed(2), north ? 0 : Math.PI],
        lift: +((s.side - 1 - col) * 0.5).toFixed(2), north };
    });
    // team.json 的 seat：在自己這座桌島裡指定座位碼（例如 "B-3"）。指定的位子空著才換過去；跨桌島的指定不採用（同部門要坐同一座）
    const taken = new Map();
    for (const p of s.list) { const k = s.seats.findIndex(q => q.code === p.seat); if (k >= 0 && !taken.has(k)) taken.set(k, p); }
    const rest = s.list.filter(p => ![...taken.values()].includes(p));
    s.seats.forEach((q, k) => { if (!taken.has(k) && rest.length) taken.set(k, rest.shift()); });
    s.seats.forEach((q, k) => {
      const p = taken.get(k) || null;
      q.person = p ? p.id : null;
      seats.push({ code: q.code, at: q.at, island: s.id, room: null, person: q.person });
      if (p) { const color = s.depts.find(d => d.name === p.dept)?.color || COLORS[0]; who[p.id] = { ...p, home: q.at, room: s.id, color, office: false, seat: q.code, lift: q.lift }; }
    });
  }
  const lead = { owner: [CX - 0.8, Z_LEAD, 0], atlas: [CX + 0.8, Z_LEAD, 0] };
  seats.push({ code: "L-1", at: lead.owner, island: null, room: null, person: "owner" }, { code: "L-2", at: lead.atlas, island: null, room: null, person: "atlas" });
  // 樓層南邊界：最後一列桌島南側座位＋1.6m 走道＋3m 家具帶（R6-r1）
  const zLast = Math.max(...islands.map(s => s.cz)), Z1 = Math.ceil((zLast + SEAT_OFF + 4.6) * 2) / 2, lz = Math.max(0.6, Z1 - 6.2);
  const floor = { x0: X0, x1: X1, z0: Z0, z1: Z1 };
  rooms.push({ id: "meet", kind: "meet", x0: MEET.x0, x1: MEET.x1, z0: MEET.z0, z1: MEET.z1, cx: MEET.cx, side: "N", wall: "glass", title: "會議室（8 人）",
    door: { in: [MEET.door, MEET.z1 - 0.6], out: [MEET.door, MEET.z1 + 0.6], gap: 0.6, x: MEET.door }, seats: [] });
  rooms.push({ id: "cafe", kind: "cafe", x0: X0, x1: -10, z0: Z0, z1: -6.5, cx: -14, open: true, title: "茶水間", seats: [] });
  rooms.push({ id: "library", kind: "lib", x0: X0, x1: -10, z0: lz, z1: Z1, cx: -14, open: true, title: "閱覽角", seats: [] });
  rooms.push({ id: "games", kind: "games", x0: X0, x1: -10, z0: -6.5, z1: lz, cx: -14, open: true, title: "遊戲角", seats: [] });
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
  const spots = spotsOf(Z1, lz, fills);
  const L = { floor, rooms, islands, people: who, seats, lead, publicShare, fills, lz, spots, wander: WANDER_KEYS.filter(k => spots[k]), chatSpots: chatSpotsOf(Z1, lz) };
  L.obstacles = obstaclesOf(L);
  L.walls = wallsOf(rooms);
  return L;
}

// 閒晃、聊天、遊戲的地點 [x, z, 面向]
const MS = i => { const a = i / 8 * Math.PI * 2; return [+(MEET.cx + Math.sin(a) * 1.85).toFixed(2), +(MEET.tz + Math.cos(a) * 1.85).toFixed(2), +(a + Math.PI).toFixed(3)]; };
// 會議室 6 個座位：門在西南（x 11.4），遠一點的先繞到桌子外圈再進座位
export const MEET_SEATS = [
  { at: MS(7), via: [] }, { at: MS(0), via: [] }, { at: MS(6), via: [] },
  { at: MS(1), via: [[14, -6.95]] }, { at: MS(5), via: [[10.9, -9.4]] }, { at: MS(2), via: [[14, -6.95], [16.7, -7.4]] },
];
const WANDER_KEYS = ["kitchen", "pingpong", "cafe", "lib1", "lib2", "shelf", "meeting", "whiteboard", "sofa", "sofa2", "coffee", "stand0", "stand1", "south", "window"];
function spotsOf(Z1, lz, fills) {
  const S = {
    inbox: [-0.8, -2.6, Math.PI], meet: [0.8, -2.6, Math.PI],                       // 前排白桌前面（南側）
    kitchen: [-14.6, -10.6, Math.PI], cafe: [-16.0, -7.6, 0], pingpong: [-15.9, -3.8, Math.PI / 2], pingpong2: [-12.1, -3.8, -Math.PI / 2],
    lib1: [-15.6, lz + 1.4, Math.PI], lib2: [-13.6, lz + 1.4, Math.PI], shelf: [-11.6, lz + 1.4, Math.PI],
    meeting: [12.4, -7.3, Math.PI], whiteboard: [-9.2, -3.6, Math.PI], coffee: [7.6, -3.3, Math.PI],
    sofa: [12.5, 0.9, Math.PI / 2], sofa2: [12.6, Z1 - 2.6, Math.PI / 2], south: [-3.0, Z1 - 2.8, Math.PI], window: [-16.6, lz - 0.9, -Math.PI / 2],
  };
  fills.filter(f => f.kind === "stand").slice(0, 2).forEach((f, i) => { S["stand" + i] = [f.at[0], +(f.at[1] - 1.05).toFixed(2), 0]; });   // 站在高桌北側（高腳凳在南側）
  MEET_SEATS.forEach((m, i) => { S["meetSeat" + i] = m.at; });
  return S;
}
function chatSpotsOf(Z1, lz) {
  return [[[-15.0, -8.2], [-13.8, -8.2]], [[12.4, Z1 - 4.4], [13.6, Z1 - 4.4]], [[-4.6, Z1 - 3.0], [-3.4, Z1 - 3.0]], [[-16.8, -5.7], [-15.6, -5.7]]];
}

// ---------- 牆（繞路測試和畫面都用這一份）：辦公室和會議室的南牆（門）、西牆；會議室西牆＝第 4 間辦公室東牆 ----------
function wallsOf(rooms) {
  const W = [];
  for (const r of rooms) if (!r.open) {
    const g0 = r.door.x - r.door.gap, g1 = r.door.x + r.door.gap;
    if (g0 - r.x0 > 0.05) W.push([[r.x0, r.z1], [g0, r.z1], r.wall]);
    if (r.x1 - g1 > 0.05) W.push([[g1, r.z1], [r.x1, r.z1], r.wall]);
    W.push([[r.x0, r.z0], [r.x0, r.z1], r.wall]);
  }
  W.push([[MEET.x0, MEET.z0], [MEET.x0, MEET.z1], "glass"]);
  return W;
}
// ---------- 障礙物：桌島（含 0.5m 邊距）、前排白桌、電話亭、北邊那一整排房間（只能從門進出） ----------
function obstaclesOf(L) {
  const O = L.islands.map(s => ({ id: s.id, x0: s.cx - s.len / 2 - 0.5, x1: s.cx + s.len / 2 + 0.5, z0: s.cz - DEPTH / 2 - 0.5, z1: s.cz + DEPTH / 2 + 0.5,
    furn: { x0: s.cx - s.len / 2, x1: s.cx + s.len / 2, z0: s.cz - DEPTH / 2, z1: s.cz + DEPTH / 2 } }));
  O.push({ id: "lead", x0: -2.0, x1: 2.0, z0: -4.6, z1: -3.0, furn: { x0: -1.6, x1: 1.6, z0: -4.2, z1: -3.4 } });
  for (const [x, z] of BOOTHS) O.push({ id: "booth", x0: x - 0.9, x1: x + 0.9, z0: z - 0.9, z1: z + 0.9, furn: { x0: x - 0.6, x1: x + 0.6, z0: z - 0.6, z1: z + 0.6 } });
  O.push({ id: "north", x0: OFFICES[0][0] - 0.3, x1: MEET.x1, z0: Z0, z1: OFF_Z[1] + 0.3 });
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
// 從點 p 走到「開放區」：桌島和前排的座位退到椅子後面 0.6m；房間裡的座位先走到桌子旁的走道再出門；會議座位先繞到外圈
function exitLeg(L, p) {
  const rid = roomOf(L, p);
  if (rid === "meet") { const ms = MEET_SEATS.find(m => near(m.at, p)), r = L.rooms.find(x => x.id === "meet"); return [...(ms ? [...ms.via].reverse() : []), r.door.in, r.door.out]; }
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
