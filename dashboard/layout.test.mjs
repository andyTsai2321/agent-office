// node dashboard/layout.test.mjs — 版面（layout.mjs，R6 長條併桌）：0／7／15／20／30 人都排得下；桌島不重疊、不出樓層；同部門同一座桌島；
// 座位碼唯一；公共區占 33～40%；任兩點之間的路線不穿牆、不穿過桌子、只從門口進出辦公室和會議室
import assert from "node:assert/strict";
import { planOffice, route, roomOf, segRect, normSeat, setWarn, ISLAND_SLOTS, SEAT_CODES, MAX_PEOPLE, ISLAND_MAX, MEET_SEATS, MEET_STAND, MEET_OUT, MEET, DEPT_MAX, deptIssue } from "./layout.mjs";
const warns = []; setWarn(m => warns.push(m));

const team = sizes => sizes.map((n, d) => ({ name: `部門${d + 1}`, people: Array.from({ length: n }, (_, i) => ({ id: `p${d}-${i}`, name: `P${d}${i}` })) }));
const overlap = (a, b, m = 0) => a.x0 < b.x1 + m && b.x0 < a.x1 + m && a.z0 < b.z1 + m && b.z0 < a.z1 + m;
function cross(p, q, a, b) {   // 兩線段真的相交（端點只碰到不算）
  const d = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const d1 = d(a, b, p), d2 = d(a, b, q), d3 = d(p, q, a), d4 = d(p, q, b);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
let n = 0;
const ok = (name, fn) => { fn(); n++; };

for (const [label, sizes, office] of [["0 人", [], 0], ["7 人", [3, 2, 1, 1], 1], ["15 人", [4, 3, 2, 2, 1, 1, 1, 1], 3], ["20 人（上限）", [6, 4, 3, 2, 2, 1, 1, 1], 3],
  ["20 個一人部門", Array(20).fill(1), 0], ["1、8、1、8、1（next-fit 會排 5 座）", [1, 8, 1, 8, 1], 0], ["一個 12 人的部門", [12], 0], ["2 間員工辦公室全滿（4 人標 office）", [2, 2, 2, 2, 2, 2], 4],
  ["30 人（上限，office-capacity）", [8, 8, 6, 4, 2, 1, 1], 7], ["30 個一人部門", Array(30).fill(1), 0], ["12 間員工辦公室全滿（13 人標 office）", Array(15).fill(2), 13]]) {
  const t = team(sizes); let k = 0;
  for (const d of t) { const p = d.people[0]; if (p && k++ < office) p.office = true; }
  const L = planOffice(t), ppl = Object.entries(L.people), F = L.floor;
  ok(`${label}：人都入座（最多 ${MAX_PEOPLE}）`, () => assert.equal(ppl.length, Math.min(MAX_PEOPLE, sizes.reduce((a, b) => a + b, 0))));
  ok(`${label}：桌島固定 8 位、最多 4 座（2 列）、畫到最後一座有人的島再多一座、不互相重疊（含 1m 走道）、不出樓層，也不超出 x ±9.5`, () => {
    assert.ok(L.islands.length >= 1 && L.islands.length <= 4);
    const last = Math.max(-1, ...L.islands.filter(s => s.n).map(s => s.i));
    assert.equal(L.islands.length, Math.min(4, last + 2));
    for (const s of L.islands) {
      assert.ok(s.n <= ISLAND_MAX && s.side === 4 && s.seats.length === 8, s.id);
      assert.ok(s.cx - s.len / 2 >= -9.5 && s.cx + s.len / 2 <= 9.5 && s.cz + 1.25 + 0.6 < F.z1 - 2.2, `${s.id} 超出`);
    }
    for (let i = 0; i < L.islands.length; i++) for (let j = i + 1; j < L.islands.length; j++) assert.ok(!overlap(L.obstacles[i].furn, L.obstacles[j].furn, 1.0), `${L.islands[i].id}×${L.islands[j].id}`);
  });
  ok(`${label}：桌島和房間、公共區不重疊`, () => {
    for (const s of L.obstacles.filter(o => o.id.startsWith("island")))
      for (const r of L.rooms) assert.ok(!overlap(s.furn, r.furn || r), `${s.id}×${r.id}`);
  });
  ok(`${label}：同一個部門（≤ 8 人）只在一座桌島`, () => {
    const by = {};
    for (const [, p] of ppl) if (!p.office) (by[p.dept] ??= new Set()).add(p.room);
    for (const [d, set] of Object.entries(by)) if (sizes[Number(d.replace(/\D/g, "")) - 1] <= 8) assert.equal(set.size, 1, d);
  });
  ok(`${label}：座位碼唯一，每個人都有座位碼、座位碼對得上座位`, () => {
    const codes = L.seats.map(s => s.code);
    assert.equal(new Set(codes).size, codes.length);
    for (const [id, p] of ppl) { const s = L.seats.find(q => q.code === p.seat); assert.ok(s && s.person === id && s.at === p.home, id); }
    assert.ok(codes.every(c => /^([A-D]-[1-8]|O-([1-9]|1[0-2])|L-[12])$/.test(c)));
    assert.deepEqual(codes.filter(c => c[0] === "O"), Array.from({ length: 12 }, (_, i) => `O-${i + 1}`), "12 間員工辦公室永遠都在（R3 A 西翼、office-capacity 東翼）");
  });
  ok(`${label}：公共區占 27～40%（${(L.publicShare * 100).toFixed(1)}%；R3 A 西翼、office-capacity 東翼都是樓層變大、公共區沒變）`, () => assert.ok(L.publicShare >= 0.27 && L.publicShare <= 0.40, String(L.publicShare)));
  ok(`${label}：辦公室是前 ${Math.min(office, 12)} 個標 office 的人`, () => assert.equal(ppl.filter(([, p]) => p.office).length, Math.min(office, 12)));
  ok(`${label}：任兩點（座位、老闆和總經理的座位、閒晃點、會議座位）之間的路線不穿牆、不穿過桌子、不出樓層`, () => {
    const pts = [...L.seats.map(s => s.at), ...Object.values(L.spots)].map(p => [p[0], p[1]]);
    const furn = L.obstacles.filter(o => o.furn).map(o => o.furn), bad = [];
    for (const a of pts) for (const b of pts) {
      if (a === b) continue;
      const path = [a, ...route(L, a, b)];
      assert.deepEqual(path.at(-1), b);
      for (let i = 0; i + 1 < path.length; i++) {
        const [p, q] = [path[i], path[i + 1]];
        if (L.walls.some(([w0, w1]) => cross(p, q, w0, w1)) || furn.some(f => segRect(p, q, f)) || [p, q].some(v => v[0] < F.x0 || v[0] > F.x1 || v[1] < F.z0 || v[1] > F.z1))
          bad.push(`${a}→${b} 段 ${p}→${q}`);
      }
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });
}
const near2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
ok("樓層 48m 寬（西翼＋東翼）；南邊界跟著列數，但至少放得下兩翼：1 列 48×24.5、2 列 48×25", () => {
  assert.deepEqual(planOffice(team([7])).floor, { x0: -24, x1: 24, z0: -13, z1: 11.5 });
  assert.deepEqual(planOffice(team([4, 3])).floor, { x0: -24, x1: 24, z0: -13, z1: 12 });
  assert.deepEqual(planOffice(team([6, 4, 3, 2, 2, 1, 1, 1])).floor, { x0: -24, x1: 24, z0: -13, z1: 12 });
});
ok("超過 30 人：多出來的不入座；第 30 人照樣入座", () => {
  assert.equal(Object.keys(planOffice(team([8, 8, 8, 8])).people).length, 30);
  const P = planOffice(team([8, 8, 8, 6])).people; assert.equal(Object.keys(P).length, 30); assert.ok(P["p3-5"]);
});
ok("team.json 的 seat：任何空位都可以指定（別的部門的島也可以）；O1 等於 O-1；不存在的座位碼當作沒寫", () => {
  const t = team([3, 1]); t[0].people[2].seat = "A-4"; t[0].people[0].seat = "C-6"; t[0].people[1].seat = "Z-9"; t[1].people[0].seat = "O1";
  const P = planOffice(t).people;
  assert.equal(P["p0-2"].seat, "A-4"); assert.equal(P["p0-0"].seat, "C-6"); assert.ok(P["p0-1"].seat.startsWith("A-"));
  assert.equal(P["p1-0"].seat, "O-1"); assert.equal(P["p1-0"].office, true);
  assert.equal(new Set(Object.values(P).map(p => p.seat)).size, 4);
});
ok("normSeat：B-3、b3、O1、O-1、O-3～O-6（西翼）、O-7～O-12（東翼）正規化；E-1、A-9、A-10、O-13、O-0、O-01、L-1、空字串是 null", () => {
  assert.deepEqual(["B-3", "b3", "O1", "o-1", " D-8 ", "O-3", "o4", "O5", " o-6 "].map(normSeat), ["B-3", "B-3", "O-1", "O-1", "D-8", "O-3", "O-4", "O-5", "O-6"]);
  assert.deepEqual(["O-7", "o8", "O9", " o-10 ", "O11", "O-12"].map(normSeat), ["O-7", "O-8", "O-9", "O-10", "O-11", "O-12"]);
  assert.deepEqual(["E-1", "A-9", "A-10", "O-13", "O-0", "O-01", "L-1", "", null, "A-1x"].map(normSeat), [null, null, null, null, null, null, null, null, null, null]);
});
// J5 §5 的三條
ok("同一個座位碼，在 3 人和 15 人的名單裡座標一樣（A-1～D-8 全部 32 個）", () => {
  const at = L => Object.fromEntries(L.seats.map(q => [q.code, q.at]));
  const a = at(planOffice(team([3]))), b = at(planOffice(team([4, 3, 2, 2, 1, 1, 1, 1])));
  for (const c of ISLAND_SLOTS.flatMap(s => s.fill)) { if (a[c] && b[c]) assert.deepEqual(a[c], b[c], c); }
  for (const s of ISLAND_SLOTS) for (const q of s.seats) assert.deepEqual(b[q.code] || q.at, q.at, q.code);   // 跟固定格位一樣
  assert.deepEqual(ISLAND_SLOTS.map(s => [s.letter, s.cx, s.cz]), [["A", -4.8, 0.6], ["B", 4.8, 0.6], ["C", -4.8, 6], ["D", 4.8, 6]]);
  assert.deepEqual(ISLAND_SLOTS[0].seats.filter(q => q.north).map(q => q.code), ["A-1", "A-2", "A-3", "A-4"]);   // 北 1–4（由西到東）、南 5–8
  assert.deepEqual(ISLAND_SLOTS[0].seats.filter(q => !q.north).map(q => q.code), ["A-5", "A-6", "A-7", "A-8"]);
});
ok("撞號：名單上先出現的拿到，後面的人改派到空位、印一行警告，沒有兩個人同座", () => {
  const t = team([2, 1]); t[0].people[0].seat = "B-2"; t[1].people[0].seat = "b2"; t[1].people[0].office = false;
  warns.length = 0;
  const P = planOffice(t).people;
  assert.equal(P["p0-0"].seat, "B-2"); assert.notEqual(P["p1-0"].seat, "B-2");
  assert.equal(new Set(Object.values(P).map(p => p.seat)).size, 3);
  assert.ok(warns.some(w => w.includes("B-2") && w.includes("p1-0")));
});
ok("每一個座位碼都對到唯一一組座標（32 個桌島位、O-1～O-12、L-1／L-2）", () => {
  const L = planOffice(team([8, 8, 4]));
  assert.equal(L.seats.length, 32 + 12 + 2);
  assert.deepEqual(L.seats.map(q => q.code).sort(), [...SEAT_CODES, "L-1", "L-2"].sort());
  assert.equal(new Set(L.seats.map(q => q.at.slice(0, 2).join(","))).size, L.seats.length);
});
ok("M4：20 個一人部門、都沒寫 seat：每人都入座、座位碼唯一、最多 4 座", () => {
  const L = planOffice(team(Array(20).fill(1)));
  assert.equal(Object.keys(L.people).length, 20); assert.ok(L.islands.length <= 4);
  assert.equal(new Set(Object.values(L.people).map(p => p.seat)).size, 20);
});
ok("辦公室：office 沒寫 seat 給第一間空的（O-1 → O-12）；有寫 O-n 的先拿", () => {
  const t = team([1, 1, 1]); t.forEach(d => { d.people[0].office = true; }); t[2].people[0].seat = "O-1";
  const P = planOffice(t).people;
  assert.equal(P["p2-0"].seat, "O-1"); assert.equal(P["p0-0"].seat, "O-2"); assert.equal(P["p1-0"].seat, "O-3");
});
// T1：老闆、總經理有獨立辦公室（北牆第 3、4 間）；沒有專注室、電話間、電話亭、前排白桌
ok("老闆坐第 3 間（L-1）、總經理坐第 4 間（L-2）；PLAN.lead 就是這兩個座位", () => {
  const L = planOffice(team([2]));
  const s1 = L.seats.find(q => q.code === "L-1"), s2 = L.seats.find(q => q.code === "L-2");
  assert.equal(roomOf(L, s1.at), "exec-owner"); assert.equal(roomOf(L, s2.at), "exec-atlas");
  assert.equal(s1.person, "owner"); assert.equal(s2.person, "atlas"); assert.equal(s1.room, "exec-owner"); assert.equal(s2.room, "exec-atlas");
  assert.deepEqual([L.lead.owner, L.lead.atlas], [s1.at, s2.at]);
  const r = id => L.rooms.find(x => x.id === id);
  assert.deepEqual([r("exec-owner").x0, r("exec-atlas").x0, r("exec-atlas").x1], [0, 5, 10]);   // 總經理那間緊鄰會議室（x 10）
  assert.deepEqual([r("exec-owner").title, r("exec-atlas").title, r("exec-owner").lead, r("exec-atlas").lead], ["老闆", "總經理", "owner", "atlas"]);
});
ok("總經理找老闆講話的 meet spot 在老闆辦公室裡，離老闆 ≤ 1.5m（B1 F3）；inbox 已刪", () => {
  const L = planOffice(team([2])), m = L.spots.meet;
  assert.equal(roomOf(L, m), "exec-owner");
  assert.ok(Math.hypot(m[0] - L.lead.owner[0], m[1] - L.lead.owner[1]) <= 1.5, String(m));
  assert.equal(L.spots.inbox, undefined); assert.ok(!L.wander.includes("meet"));
});
ok("範本狀態（沒人寫 seat、沒人標 office）：北牆 2 間空辦公室＋老闆、總經理，西翼 4 間、東翼 6 間空辦公室；沒有專注室、電話間、電話亭、前排白桌", () => {
  const L = planOffice(team([3, 2]));
  assert.deepEqual(L.rooms.filter(r => r.kind === "exec" || r.kind === "spare").map(r => [r.id, r.code, r.title]),
    [["spare-office0", "O-1", "空辦公室"], ["spare-office1", "O-2", "空辦公室"], ["exec-owner", "L-1", "老闆"], ["exec-atlas", "L-2", "總經理"],
     ["spare-office4", "O-3", "空辦公室"], ["spare-office5", "O-4", "空辦公室"], ["spare-office6", "O-5", "空辦公室"], ["spare-office7", "O-6", "空辦公室"],
     ...[7, 8, 9, 10, 11, 12].map(k => [`spare-office${k + 1}`, `O-${k}`, "空辦公室"])]);
  assert.ok(!JSON.stringify(L).match(/專注室|電話間|電話亭/));
  assert.ok(!L.obstacles.some(o => o.id === "lead" || o.id === "booth"));
});
ok("seat O-3／O-4（以前的相容規則會改分到 O-1／O-2）：現在照寫的坐進西翼那一間，沒有警告（R3 A）", () => {
  const t = team([3, 1]); t[0].people[0].seat = "O-3"; t[1].people[0].seat = "o4"; t[0].people[1].seat = "O-1";
  warns.length = 0;
  const L = planOffice(t), P = L.people;
  assert.deepEqual([P["p0-0"].seat, P["p1-0"].seat, P["p0-1"].seat], ["O-3", "O-4", "O-1"]);
  assert.ok(P["p0-0"].office && P["p1-0"].office);
  assert.deepEqual([roomOf(L, P["p0-0"].home), roomOf(L, P["p1-0"].home)], ["exec-p0-0", "exec-p1-0"]);
  assert.deepEqual(L.rooms.filter(r => r.side === "W").map(r => [r.code, r.kind]), [["O-3", "exec"], ["O-4", "exec"], ["O-5", "spare"], ["O-6", "spare"]]);
  assert.deepEqual(warns, []);
});
ok("標 office 沒寫 seat：照 O-1 → O-12 的順序拿第一間空的；12 間都滿了，第 13 個坐桌島", () => {
  const t = team([8, 5]); for (const d of t) for (const p of d.people) p.office = true;
  const P = planOffice(t).people, all = t.flatMap(d => d.people);
  assert.deepEqual(all.map(p => P[p.id].seat).slice(0, 12), Array.from({ length: 12 }, (_, i) => `O-${i + 1}`));
  assert.ok(/^[A-D]-/.test(P["p1-4"].seat)); assert.equal(P["p1-4"].office, false);
});
ok("seat O-3 但寫了 office: false：seat 優先，坐 O-3（office 照座位算）；只寫 office: false 沒寫 seat 的坐桌島", () => {
  const t = team([2]); t[0].people[0].seat = "O-3"; t[0].people[0].office = false; t[0].people[1].office = false;
  const P = planOffice(t).people;
  assert.equal(P["p0-0"].seat, "O-3"); assert.ok(/^[A-D]-/.test(P["p0-1"].seat));
});
ok("西翼：門在東牆南端、每間都從門進出；牆是南牆整面＋最北那間的北牆＋東牆（門斷開），沒有西牆", () => {
  const L = planOffice(team([4, 3])), W = L.rooms.filter(r => r.side === "W");
  for (const r of W) {
    assert.deepEqual([r.x0, r.x1, r.z1 - r.z0, r.door.z], [-24, -18, 6, r.z1 - 1.1], r.code);
    const p = r.seats[0], out = route(L, p, [0, 3]);
    assert.ok(out.some(q => near2(q, r.door.in)) && out.some(q => near2(q, r.door.out)), `${r.code} 沒有從門出去：${JSON.stringify(out)}`);
  }
  assert.ok(!L.walls.some(([a, b]) => a[0] === -24 && b[0] === -24), "西翼不畫西牆（外牆）");
  assert.equal(L.walls.filter(([a, b]) => a[1] === -13 && b[1] === -13 && a[0] === -24).length, 1, "最北那間有北牆");
});
ok("東翼（office-capacity）：6 間 4.8×4m、門在西牆南端、每間都從門進出、出門是會議室東邊 1.2m 走道；牆是南牆＋西牆（門斷開）＋會議室東牆；座位和門口不重疊", () => {
  const L = planOffice(team([4, 3])), E = L.rooms.filter(r => r.side === "E");
  assert.deepEqual(E.map(r => r.code), ["O-7", "O-8", "O-9", "O-10", "O-11", "O-12"]);
  for (const [k, r] of E.entries()) {
    assert.deepEqual([r.x0, r.x1, r.z0, r.z1 - r.z0, r.door.z], [19.2, 24, -13 + 4 * k, 4, r.z1 - 1.1], r.code);
    assert.ok(r.door.out[0] > MEET.x1 && r.door.out[0] < r.x0, `${r.code} 門外不在走道上`);
    const p = r.seats[0]; assert.equal(roomOf(L, p), r.id);
    assert.ok(Math.hypot(p[0] - r.door.in[0], p[1] - r.door.in[1]) >= 1.2, `${r.code} 座位擋門`);
    for (const to of [[0, 3], L.spots.coffee, L.lead.atlas]) { const out = route(L, p, [to[0], to[1]]); assert.ok(out.some(q => near2(q, r.door.in)) && out.some(q => near2(q, r.door.out)), `${r.code} 沒有從門出去：${JSON.stringify(out)}`); }
    const hasW = (a, b) => L.walls.some(([u, v]) => near2(u, a) && near2(v, b));
    assert.ok(hasW([r.x0, r.z1], [r.x1, r.z1]), `${r.code} 南牆`);
    assert.ok(hasW([r.x0, r.z0], [r.x0, r.door.z - 0.6]) && hasW([r.x0, r.door.z + 0.6], [r.x0, r.z1]), `${r.code} 西牆`);
  }
  assert.ok(L.walls.some(([a, b]) => a[0] === MEET.x1 && b[0] === MEET.x1), "會議室東牆");
  assert.ok(!L.walls.some(([a, b]) => a[0] === 24 && b[0] === 24), "東翼不畫東牆（外牆）");
  const w = planOffice(team([2])); assert.deepEqual(w.rooms.filter(r => r.side === "W").map(r => [r.code, r.x0, r.z0]), [["O-3", -24, -13], ["O-4", -24, -7], ["O-5", -24, -1], ["O-6", -24, 5]], "西翼位置沒變");
  assert.deepEqual(w.rooms.filter(r => r.side === "N" && r.code?.startsWith("O-")).map(r => [r.code, r.x0]), [["O-1", -10], ["O-2", -5]], "北牆位置沒變");
});
// 我加的（B4 m9）：新增一個自己選空位的人，不會讓任何人換位子。固定 seed；失敗時印出 seed 和名單
ok("隨機 300 份名單：加一個人（選當時的空位，既有部門或新部門）不會讓別人換位子", () => {
  let seed = 20261108;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32), pick = a => a[Math.floor(rnd() * a.length)];
  for (let run = 0; run < 300; run++) {
    const s0 = seed, nd = 1 + Math.floor(rnd() * 9), t = [];
    let n = 0, total = Math.floor(rnd() * MAX_PEOPLE);
    for (let d = 0; d < nd && n < total; d++) {
      const people = [];
      for (let k = 0, m = 1 + Math.floor(rnd() * 8); k < m && n < total; k++, n++) {
        const p = { id: `p${d}-${k}`, name: "x" };
        const r = rnd();
        if (r < 0.3) p.seat = pick([...SEAT_CODES, "O1", "O2", "O-3", "O4", "A-1", "A-1", "B-5"]);   // 有寫 seat（含撞號、O1 寫法、舊的 O-3／O-4）
        if (rnd() < 0.15) p.office = true;
        people.push(p);
      }
      t.push({ name: `部門${d}`, people });
    }
    const before = planOffice(t);
    if (Object.keys(before.people).length >= MAX_PEOPLE) continue;
    const empty = before.seats.filter(q => !q.person && q.code[0] !== "L").map(q => q.code);
    const code = pick(empty), hire = { id: "new-hire", name: "N", seat: code, office: code.startsWith("O-") };
    const t2 = structuredClone(t);
    if (rnd() < 0.5 && t2.length) pick(t2).people.push(hire); else t2.push({ name: "新部門", people: [hire] });
    const after = planOffice(t2);
    for (const [id, p] of Object.entries(before.people)) {
      const q = after.people[id];
      if (!q || q.seat !== p.seat || q.home.join() !== p.home.join()) { console.error("seed", s0, JSON.stringify(t2)); assert.fail(`${id}: ${p.seat} → ${q?.seat}`); }
    }
    assert.equal(after.people["new-hire"].seat, code);
  }
});
ok("主持人站位 meetHost（J2）：在會議室裡、離每個會議座位 ≥ 0.9m、離大螢幕前緣 ≥ 0.8m；從門口和各座位走過去不穿牆、不穿過會議桌", () => {
  const L = planOffice(team([2])), h = L.spots.meetHost, r = L.rooms.find(x => x.id === "meet");
  assert.equal(roomOf(L, h), "meet");
  assert.deepEqual([h[0], h[1], h[2]], [16.1, -11, -0.905]);   // 設計師 R3：大螢幕東端旁、面向桌心
  const ang = m => Math.round(Math.atan2(m.at[0] - MEET.cx, m.at[1] - MEET.tz) / (Math.PI / 4) + 8) % 8;
  assert.deepEqual(MEET_SEATS.map(ang), [6, 2, 0, 5, 1, 7]);   // 座位順序：西、東、南、西北、東南、西南（2 人隔桌對坐）
  for (const m of MEET_SEATS) assert.ok(Math.hypot(m.at[0] - h[0], m.at[1] - h[1]) >= 0.9, String(m.at));
  assert.ok(h[1] - r.z0 >= 0.8 + 0.22);
  const C = [MEET.cx, MEET.tz], R = 1.3;   // 圓桌：線段離圓心的最短距離要 ≥ 半徑
  const dist = (p, q) => { const dx = q[0] - p[0], dz = q[1] - p[1], t = Math.max(0, Math.min(1, ((C[0] - p[0]) * dx + (C[1] - p[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p[0] + t * dx - C[0], p[1] + t * dz - C[1]); };
  for (const from of [[0, 0], L.spots.coffee, ...MEET_SEATS.map(m => m.at)]) {
    const path = [from, ...route(L, [from[0], from[1]], [h[0], h[1]])];
    for (let i = 0; i + 1 < path.length; i++) assert.ok(dist(path[i], path[i + 1]) >= R, `${from}→meetHost 穿過會議桌（${path[i]}→${path[i + 1]}）`);
  }
});
ok("會議不限人數（老闆 2026-11-11）：6 張椅子＋外圈站位共 20 個，加門外站位 ≥ MAX_PEOPLE；站位都在會議室裡、離牆 ≥ 0.4m、兩兩 ≥ 0.8m、離椅子 ≥ 0.7m、離主持人 ≥ 0.9m、離門口 ≥ 0.9m；從門口和咖啡吧走過去、走回座位都不穿過會議桌", () => {
  const L = planOffice(team([2])), h = L.spots.meetHost, r = L.rooms.find(x => x.id === "meet"), d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  assert.equal(MEET_SEATS.length + MEET_STAND.length, 20); assert.ok(MEET_SEATS.length + MEET_STAND.length + MEET_OUT.length >= MAX_PEOPLE);
  const all = [...MEET_SEATS, ...MEET_STAND, ...MEET_OUT].map(m => m.at);
  for (const [i, m] of MEET_STAND.entries()) {
    assert.equal(roomOf(L, m.at), "meet", String(m.at)); assert.deepEqual(L.spots["meetStand" + i], m.at);
    assert.ok(m.at[0] - r.x0 >= 0.4 && r.x1 - m.at[0] >= 0.4 && m.at[1] - r.z0 >= 0.4 && r.z1 - m.at[1] >= 0.4, `離牆太近 ${m.at}`);
    assert.ok(d(m.at, h) >= 0.9 && d(m.at, r.door.in) >= 0.9, `擋主持人或門口 ${m.at}`);
    for (const s of MEET_SEATS) assert.ok(d(m.at, s.at) >= 0.7, `${m.at} 貼著椅子 ${s.at}`);
  }
  const st = MEET_STAND.map(m => m.at);
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) assert.ok(d(st[i], st[j]) >= 0.8, `${st[i]} 和 ${st[j]} 太近`);
  assert.equal(new Set(all.map(String)).size, all.length);
  const C = [MEET.cx, MEET.tz], R = 1.3;
  const dist = (p, q) => { const dx = q[0] - p[0], dz = q[1] - p[1], t = Math.max(0, Math.min(1, ((C[0] - p[0]) * dx + (C[1] - p[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p[0] + t * dx - C[0], p[1] + t * dz - C[1]); };
  for (const m of MEET_STAND) for (const [a, b] of [[[0, 0], m.at], [L.spots.coffee, m.at], [m.at, [0, 0]]]) {
    const path = [a, ...route(L, [a[0], a[1]], [b[0], b[1]])];
    for (let i = 0; i + 1 < path.length; i++) assert.ok(dist(path[i], path[i + 1]) >= R, `${a}→${b} 穿過會議桌（${path[i]}→${path[i + 1]}）`);
  }
});
ok("門外站位（第 21 位起）：不在任何房間、不在桌島或咖啡吧上、兩兩 ≥ 0.8m、離會議室門口 ≥ 0.9m、不擋會議室東邊走道；從會議室門口和座位走過去不穿牆", () => {
  const L = planOffice(team([8, 8, 8, 6])), r = L.rooms.find(x => x.id === "meet"), d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]), o = MEET_OUT.map(m => m.at);
  for (const [i, p] of o.entries()) {
    assert.equal(roomOf(L, p), null, String(p)); assert.deepEqual(L.spots["meetOut" + i], p);
    assert.ok(!L.obstacles.some(b => b.x0 < p[0] && p[0] < b.x1 && b.z0 < p[1] && p[1] < b.z1), `${p} 在障礙物裡`);
    assert.ok(d(p, r.door.out) >= 0.9 && p[0] <= MEET.x1 - 0.5, `${p} 擋門口或走道`);
    assert.ok(p[1] > MEET.z1 && p[1] < L.rooms.find(x => x.id === "lounge").z0, `${p} 不在會議室南邊、休息區北邊`);
  }
  for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) assert.ok(d(o[i], o[j]) >= 0.8, `${o[i]} 和 ${o[j]} 太近`);
});
ok("會議座位都在會議室裡", () => {
  const L = planOffice(team([2]));
  for (const m of MEET_SEATS) assert.equal(roomOf(L, m.at), "meet");
});
ok("壞掉的 team：null、不是陣列、缺 id、重複 id、保留字 atlas／owner 都略過", () => {
  assert.deepEqual(Object.keys(planOffice(null).people), []);
  assert.deepEqual(Object.keys(planOffice([null, { name: "A", people: "x" }, { name: "B", people: [null, { name: "no" }, { id: "Bad Id" }, { id: "atlas" }, { id: "ok" }, { id: "ok" }] }]).people), ["ok"]);
});
ok("招人卡的部門提示（B1 N3、N4）：新部門跟現有同名（含前後空白）→ 改選現有的；現有部門超過 16 字 → 提示、不能下一步；新部門太長也擋；正常的沒有提示", () => {
  const D = ["開發部", "運動部", "一二三四五六七八九十一二三四五六七"];
  assert.deepEqual(deptIssue(D, " 開發部 ", true), { dept: "開發部", newDept: false, msg: "已經有「開發部」，改選它了（會加入這個部門）" });
  const long = deptIssue(D, D[2], false);
  assert.equal(long.bad, true); assert.equal(long.newDept, false); assert.match(long.msg, /最多 16 字（現在 17 字）.*不能用來招人/);
  assert.equal(DEPT_MAX, 16);
  assert.equal(deptIssue(D, "😀".repeat(17), true).bad, true);   // 用字元數算，不是 UTF-16 長度
  assert.equal(deptIssue(D, "😀".repeat(16), true).bad, undefined);
  for (const [name, isNew] of [["運動部", false], ["行銷部", true], ["", true], ["", false]]) assert.deepEqual(deptIssue(D, name, isNew), { dept: name, newDept: isNew, msg: "" });
});
console.log(`layout ok（${n} 項）`);
