// 辦公室版面（P 中央大廳）：純函式，瀏覽器（index.html）和 node 測試（layout.test.mjs）共用同一份。
// 樓層 44×34m；中間 16m 寬的大廳，正中央是圓形主管亭（老闆＋Atlas，半徑 5.2m），亭子到四周房間至少留 2.8m。
// 北排、南排各 3 間部門區（腰高矮牆，11×9m，一間最多 4 人坐同一排）＋主管室（透明玻璃，北 2 間、南 1 間）；
// 西邊茶水間（桌球、撞球），東邊 8 人玻璃會議室，東南角閱覽角（書架＝最近交件）。
// 部門依 team.json 的順序排：一個部門的人坐同一間、同一排；部門超過 6 個時小部門才共用一間（標題用「・」連起來）。最多 12 人。

export const FLOOR = { x0: -22, x1: 22, z0: -17, z1: 17 }, HZ = 8, PR = 5.2, MAX_PEOPLE = 12, ROOM_CAP = 4;
export const SEAT_GAP = 2.4;   // 同一排相鄰座位的間距（名牌才不會擠在一起）
const ID_OK = /^[a-z0-9-]+$/, RESERVED = new Set(["atlas", "owner"]);
const DEPT_SLOTS = [[-22, -11, "N"], [-11, 0, "N"], [0, 11, "N"], [-22, -11, "S"], [-11, 0, "S"], [0, 11, "S"]];
const EXEC_SLOTS = [[11, 16.5, "N"], [16.5, 22, "N"], [11, 16.5, "S"]];
export const COLORS = ["#8b5cf6", "#2f80ed", "#e05297", "#e5603f", "#a0785a", "#16a36a"];
export const EXEC_COLOR = "#4d7c0f";
const SPARE = [["休息室", "lounge"], ["遊戲間", "games"], ["專注區", "focus"]];   // 沒人用的部門區：不留空房
const plain = v => String(v ?? "").replace(/[<>&"]/g, "");
const rowZ = side => side === "N" ? [FLOOR.z0, -HZ] : [HZ, FLOOR.z1];

// 一間沿著北排或南排的房間：門開在大廳那一面的正中間
function rowRoom(id, kind, x0, x1, side, extra) {
  const [z0, z1] = rowZ(side), cx = (x0 + x1) / 2, wz = side === "N" ? z1 : z0, s = side === "N" ? 1 : -1;
  const dx = Math.max(cx, -12.6);   // 最西邊那兩間的門往東移：門外要是大廳，不是茶水間（x < −14）
  return { id, kind, x0, x1, z0, z1, side, cx, dx, wall: kind === "exec" ? "glass" : "low",
    door: { in: [dx, wz - s * 0.6], out: [dx, wz + s * 0.7], gap: kind === "exec" ? 0.6 : 1.2 }, seats: [], ...extra };
}
// 座位：人坐在桌子北邊、面向南（rot 0，朝鏡頭）。北排：座位在後牆前 2.5m，出入走桌子東邊的走道；南排：座位就在門和桌子中間
function seatRow(room, n) {
  return Array.from({ length: n }, (_, i) => [+(room.cx - 0.6 + (i - (n - 1) / 2) * SEAT_GAP).toFixed(2), room.z0 + 2.5, 0]);
}

export function planOffice(team) {
  const depts = (Array.isArray(team) ? team : []).filter(d => d && typeof d === "object");
  const seen = new Set(), people = [];
  for (const d of depts) for (const p of Array.isArray(d.people) ? d.people : []) {
    if (!p || typeof p !== "object" || !ID_OK.test(p.id || "") || RESERVED.has(p.id) || seen.has(p.id) || people.length >= MAX_PEOPLE) continue;
    seen.add(p.id); people.push({ ...p, dept: plain(d.name) });
  }
  const rooms = [], who = {};
  // 主管室：前 3 個 "office": true 的人
  const execs = people.filter(p => p.office === true).slice(0, EXEC_SLOTS.length);
  EXEC_SLOTS.forEach(([x0, x1, side], i) => {
    const p = execs[i];
    const r = rowRoom(p ? "exec-" + p.id : "quiet" + i, p ? "exec" : "spare", x0, x1, side, p ? { title: p.dept, color: EXEC_COLOR } : { title: i === 2 ? "電話亭" : "專注室", theme: "quiet" });
    if (p) { r.kind = "exec"; r.wall = "glass"; r.door.gap = 0.6; r.seats = [[+(r.cx - 0.6).toFixed(2), r.z0 + 2.5, 0]]; who[p.id] = { ...p, home: r.seats[0], room: r.id, color: EXEC_COLOR, office: true }; }
    else { r.wall = "glass"; r.door.gap = 0.6; }
    rooms.push(r);
  });
  // 部門區：同一個部門連續坐；一間放不下（> 4 人）就切成 4 人一組；小部門依序併進目前這間（next-fit，12 人最多用 5 間）
  const groups = [];
  for (const p of people) if (!who[p.id]) { const g = groups.at(-1); if (g && g.dept === p.dept && g.list.length < ROOM_CAP) g.list.push(p); else groups.push({ dept: p.dept, list: [p] }); }
  // 6 個部門（組）以內：一個部門一間；更多時才把小部門依序併進同一間（next-fit，12 人最多用 5 間）
  const bins = [];
  if (groups.length <= DEPT_SLOTS.length) for (const g of groups) bins.push({ gs: [g], n: g.list.length });
  else for (const g of groups) { const b = bins.at(-1); if (b && b.n + g.list.length <= ROOM_CAP) { b.gs.push(g); b.n += g.list.length; } else bins.push({ gs: [g], n: g.list.length }); }
  DEPT_SLOTS.forEach(([x0, x1, side], i) => {
    const b = bins[i];
    if (!b) { const [title, theme] = SPARE[i % SPARE.length]; rooms.push(rowRoom("spare" + i, "spare", x0, x1, side, { title, theme })); return; }
    const color = COLORS[i % COLORS.length], r = rowRoom("dept" + i, "dept", x0, x1, side, { title: [...new Set(b.gs.map(g => g.dept))].join("・"), color });
    const list = b.gs.flatMap(g => g.list);
    r.seats = seatRow(r, list.length);
    list.forEach((p, k) => { who[p.id] = { ...p, office: false, home: r.seats[k], room: r.id, color, lift: +((list.length - 1 - k) * 0.3).toFixed(2) }; });   // lift：名牌抬高幾公尺。同一排越西邊（畫面上越左上）抬越高，相鄰兩個名牌在畫面上多錯開一點
    rooms.push(r);
  });
  rooms.push(rowRoom("library", "lib", 16.5, 22, "S", { title: "閱覽角", wall: "low" }));
  rooms.push({ id: "cafe", kind: "cafe", x0: -22, x1: -14, z0: -HZ, z1: HZ, side: "E", cx: -18, wall: "low", title: "茶水間",
    door: { in: [-14.6, 0], out: [-13.3, 0], gap: 2.4 }, seats: [] });
  rooms.push({ id: "meet", kind: "meet", x0: 15, x1: 22, z0: -3.5, z1: 3.5, side: "W", cx: 18.5, wall: "glass", title: "會議室（8 人）",
    door: { in: [15.6, 0], out: [14.3, 0], gap: 0.6 }, seats: [] });
  // 北排房間的出入走道（桌子東邊）
  for (const r of rooms) if (r.side === "N" && r.seats.length) r.aisle = r.kind === "exec" ? r.cx + 2.0 : r.cx + 4.6;
  return { rooms, people: who, walls: wallsOf(rooms), spots: SPOTS, pavilion: PAV };
}

// 主管亭：老闆在西、Atlas 在東，面向南；門（玻璃環的缺口）在南偏東 54°～90°（從大廳正面進出）
export const PAV = {
  r: PR, gap: [54, 90], door: { in: [+(4.3 * Math.cos(72 * Math.PI / 180)).toFixed(2), +(4.3 * Math.sin(72 * Math.PI / 180)).toFixed(2)], out: [+(6.3 * Math.cos(72 * Math.PI / 180)).toFixed(2), +(6.3 * Math.sin(72 * Math.PI / 180)).toFixed(2)] },
  owner: [-2.5, -2.3, 0], atlas: [2.5, -2.9, 0],   // 前後錯開：兩個人的名牌在畫面上才不會疊在一起
  lanes: { owner: [[-2.5, -2.9], [-0.6, -2.9], [-0.6, -0.6]], atlas: [[2.5, -3.5], [0.6, -3.5], [0.6, -0.6]] },   // 座位 → 桌子後面 → 兩張桌子中間的走道
};
// 閒晃、聊天、遊戲的地點 [x, z, 面向]
export const SPOTS = {
  inbox: [-2.5, -0.6, Math.PI], meet: [-1.3, -0.4, Math.PI],                        // 主管亭裡，老闆桌前
  kitchen: [-18.6, -6.3, Math.PI], pingpong: [-19.85, -2.5, Math.PI / 2], pingpong2: [-16.15, -2.5, -Math.PI / 2], pool: [-20.1, 3.5, Math.PI / 2], cafe: [-16.0, 6.4, Math.PI],
  lib1: [17.7, 10.6, -Math.PI / 2], lib2: [17.7, 12.8, -Math.PI / 2], shelf: [17.7, 15.0, -Math.PI / 2],
  meeting: [18.5, 1.85, Math.PI], meeting2: [16.65, 0.0, Math.PI / 2],
  whiteboard: [-8.6, -4.6, Math.PI], sofa: [-9.4, 5.2, 0], sofa2: [10.2, -5.6, Math.PI], window: [6.8, 6.6, 0], plant: [-6.8, 6.6, 0],
};
// 會議室的 6 個座位（圓桌中心 18.5, 0，半徑 1.85；南、西兩個位置空著給站著的人）：from 門口要先繞到桌子外圈再進座位
const MT = { x: 18.5, z: 0 }, seatAt = i => { const a = i / 8 * Math.PI * 2; return [+(MT.x + Math.sin(a) * 1.85).toFixed(2), +(MT.z + Math.cos(a) * 1.85).toFixed(2), +(a + Math.PI).toFixed(3)]; };
const N2 = [16.3, 2.3], S2 = [16.3, -2.3];   // 門口兩側
export const MEET_SEATS = [
  { at: seatAt(7), via: [N2] }, { at: seatAt(5), via: [S2] },
  { at: seatAt(1), via: [N2, [18.5, 2.75], [20.4, 2.3]] }, { at: seatAt(3), via: [S2, [18.5, -2.75], [20.4, -2.3]] },
  { at: seatAt(4), via: [S2, [18.5, -2.75]] }, { at: seatAt(2), via: [N2, [18.5, 2.75], [20.9, 1.4]] },
];
MEET_SEATS.forEach((m, i) => { SPOTS["meetSeat" + i] = m.at; });
export const WANDER = ["kitchen", "pingpong", "pool", "cafe", "lib1", "lib2", "shelf", "meeting", "whiteboard", "sofa", "sofa2", "window", "plant"];
export const CHAT_SPOTS = [[[-17.4, 5.6], [-16.2, 5.6]], [[-9.9, 3.6], [-8.7, 3.6]], [[9.6, -4.2], [10.8, -4.2]], [[18.2, 9.6], [19.4, 9.6]]];

// 牆：[[x, z], [x, z], 種類]；門口留缺口。繞路測試和畫面都用這一份
function wallsOf(rooms) {
  const W = [];
  const along = (x0, z0, x1, z1, kind, gap = null) => {
    if (!gap) return W.push([[x0, z0], [x1, z1], kind]);
    const alongX = z0 === z1, a0 = alongX ? x0 : z0, a1 = alongX ? x1 : z1, [g0, g1] = gap;
    for (const [s0, s1] of [[a0, g0], [g1, a1]]) if (s1 - s0 > 0.05) W.push(alongX ? [[s0, z0], [s1, z0], kind] : [[x0, s0], [x0, s1], kind]);
  };
  for (const r of rooms) {
    const k = r.wall, g = r.door.gap;
    if (r.side === "N" || r.side === "S") {
      const hz = r.side === "N" ? r.z1 : r.z0;
      along(r.x0, hz, r.x1, hz, k, [r.dx - g, r.dx + g]);
      along(r.x0, r.z0, r.x0, r.z1, k); along(r.x1, r.z0, r.x1, r.z1, k);
    } else if (r.side === "E") along(r.x1, r.z0, r.x1, r.z1, k, [-g, g]);
    else { along(r.x0, r.z0, r.x0, r.z1, k, [-g, g]); along(r.x0, r.z0, r.x1, r.z0, k); along(r.x0, r.z1, r.x1, r.z1, k); }
  }
  return W;
}

// ---------- 繞路 ----------
const inRect = (p, r, m = 0) => p[0] > r.x0 - m && p[0] < r.x1 + m && p[1] > r.z0 - m && p[1] < r.z1 + m;
export const inPavilion = p => Math.hypot(p[0], p[1]) < PR;
export const roomOf = (L, p) => inPavilion(p) ? "pav" : L.rooms.find(r => inRect(p, r))?.id || null;
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
function segCircle(p, q, r) {   // 線段 p→q 有沒有進到半徑 r 的圓裡（圓心在原點）
  const dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz;
  const t = L2 ? Math.max(0, Math.min(1, -(p[0] * dx + p[1] * dz) / L2)) : 0;
  return Math.hypot(p[0] + t * dx, p[1] + t * dz) < r;
}
function segRect(p, q, r) {   // Liang–Barsky：線段有沒有進到矩形內部
  let t0 = 0, t1 = 1;
  for (const [d, a, lo, hi] of [[q[0] - p[0], p[0], r.x0, r.x1], [q[1] - p[1], p[1], r.z0, r.z1]]) {
    if (Math.abs(d) < 1e-9) { if (a <= lo || a >= hi) return false; continue; }
    let u = (lo - a) / d, v = (hi - a) / d; if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t1 - t0 <= 1e-6) return false;
  }
  return true;
}
// 大廳裡的障礙物：主管亭（含 0.5 邊距）、會議室（含 0.3）。亭子用外切八角形的頂點當繞路節點
const MEET_PAD = { x0: 14.7, x1: 22.3, z0: -3.8, z1: 3.8 };
const hallClear = (p, q) => !segCircle(p, q, PR + 0.5) && !segRect(p, q, MEET_PAD);
const HALL_NODES = [...Array.from({ length: 8 }, (_, i) => [6.3 * Math.cos(i * Math.PI / 4 + Math.PI / 8), 6.3 * Math.sin(i * Math.PI / 4 + Math.PI / 8)]),
  [14.35, -4.15], [14.35, 4.15]];
function hallPath(p, q) {   // 大廳裡 p→q（不含 p，最後是 q）：可視圖＋Dijkstra
  if (hallClear(p, q)) return [q];
  const pts = [p, q, ...HALL_NODES], n = pts.length, dist = Array(n).fill(Infinity), prev = Array(n).fill(-1), done = Array(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) if (!done[v] && hallClear(pts[u], pts[v])) {
      const d = dist[u] + Math.hypot(pts[u][0] - pts[v][0], pts[u][1] - pts[v][1]);
      if (d < dist[v]) { dist[v] = d; prev[v] = u; }
    }
  }
  if (prev[1] < 0) return [q];
  const out = []; for (let v = 1; v > 0; v = prev[v]) out.unshift(pts[v]);
  return out;
}
// 從房間裡的點 p 走到門外：座位先退到桌子後面，北排再走東邊走道；其他點（書架前、會議桌旁）直接走到門口
function exitLeg(L, rid, p) {
  if (rid === "pav") {
    const lane = near(p, PAV.owner) ? PAV.lanes.owner : near(p, PAV.atlas) ? PAV.lanes.atlas : null;
    return [...(lane || []), PAV.door.in, PAV.door.out];
  }
  const ms = rid === "meet" && MEET_SEATS.find(m => near(m.at, p));
  if (ms) return [...[...ms.via].reverse(), L.rooms.find(x => x.id === "meet").door.in, L.rooms.find(x => x.id === "meet").door.out];
  const r = L.rooms.find(x => x.id === rid), seat = r.seats.some(s => near(s, p));
  const leg = [];
  if (seat) {
    const back = [p[0], p[1] - 0.6]; leg.push(back);
    if (r.side === "N") leg.push([r.aisle, back[1]], [r.aisle, r.z1 - 0.8]);
  }
  return [...leg, r.door.in, r.door.out];
}
export function route(L, a, b) {   // a→b 要經過的點（不含 a，最後一個是 b）
  if (near(a, b)) return [b];
  const ra = roomOf(L, a), rb = roomOf(L, b);
  if (ra && ra === rb) {   // 同一間：各自退到出入點再過去（座位 → 桌子後面）
    const la = exitLeg(L, ra, a).slice(0, -2), lb = exitLeg(L, rb, b).slice(0, -2);
    return [...la, ...[...lb].reverse(), b];
  }
  const out = ra ? exitLeg(L, ra, a) : [], inn = rb ? exitLeg(L, rb, b).reverse() : [];
  const from = out.length ? out.at(-1) : a, to = inn.length ? inn[0] : b;
  return [...out, ...hallPath(from, to), ...inn.slice(1), b].filter((pt, i, arr) => i === 0 || !near(pt, arr[i - 1]));
}
