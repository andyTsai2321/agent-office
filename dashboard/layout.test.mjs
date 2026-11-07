// node dashboard/layout.test.mjs — 版面（layout.mjs，R6 長條併桌）：0／7／15／20 人都排得下；桌島不重疊、不出樓層；同部門同一座桌島；
// 座位碼唯一；公共區占 33～40%；任兩點之間的路線不穿牆、不穿過桌子、只從門口進出辦公室和會議室
import assert from "node:assert/strict";
import { planOffice, route, roomOf, segRect, MAX_PEOPLE, ISLAND_MAX, MEET_SEATS } from "./layout.mjs";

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
  ["20 個一人部門", Array(20).fill(1), 0], ["1、8、1、8、1（next-fit 會排 5 座）", [1, 8, 1, 8, 1], 0], ["一個 12 人的部門", [12], 0], ["4 間辦公室全滿", [2, 2, 2, 2, 2, 2], 4]]) {
  const t = team(sizes); let k = 0;
  for (const d of t) { const p = d.people[0]; if (p && k++ < office) p.office = true; }
  const L = planOffice(t), ppl = Object.entries(L.people), F = L.floor;
  ok(`${label}：人都入座（最多 ${MAX_PEOPLE}）`, () => assert.equal(ppl.length, Math.min(MAX_PEOPLE, sizes.reduce((a, b) => a + b, 0))));
  ok(`${label}：桌島 4～8 人、最多 4 座（2 列）、不互相重疊（含 1m 走道）、不出樓層，也不超出 x ±9.5`, () => {
    assert.ok(L.islands.length >= 1 && L.islands.length <= 4);
    for (const s of L.islands) {
      assert.ok(s.n <= ISLAND_MAX && s.side >= 2 && s.side <= 4, s.id);
      assert.ok(s.cx - s.len / 2 >= -9.5 && s.cx + s.len / 2 <= 9.5 && s.cz + 1.25 + 0.6 < F.z1 - 2.2, `${s.id} 超出`);
    }
    for (let i = 0; i < L.islands.length; i++) for (let j = i + 1; j < L.islands.length; j++) assert.ok(!overlap(L.obstacles[i].furn, L.obstacles[j].furn, 1.0), `${L.islands[i].id}×${L.islands[j].id}`);
  });
  ok(`${label}：桌島和房間、公共區、電話亭、前排白桌不重疊`, () => {
    for (const s of L.obstacles.filter(o => o.id.startsWith("island")))
      for (const r of [...L.rooms, ...L.obstacles.filter(o => o.id === "booth" || o.id === "lead")]) assert.ok(!overlap(s.furn, r.furn || r), `${s.id}×${r.id}`);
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
    assert.ok(codes.every(c => /^([A-H]-\d+|O-[1-4]|L-[12])$/.test(c)));
  });
  ok(`${label}：公共區占 33～40%（${(L.publicShare * 100).toFixed(1)}%）`, () => assert.ok(L.publicShare >= 0.33 && L.publicShare <= 0.40, String(L.publicShare)));
  ok(`${label}：辦公室是前 ${Math.min(office, 4)} 個標 office 的人`, () => assert.equal(ppl.filter(([, p]) => p.office).length, Math.min(office, 4)));
  ok(`${label}：任兩點（座位、前排、閒晃點、會議座位）之間的路線不穿牆、不穿過桌子、不出樓層`, () => {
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
ok("樓層跟著列數縮放：1 列 36×19.5、2 列 36×25", () => {
  assert.deepEqual(planOffice(team([4, 3])).floor, { x0: -18, x1: 18, z0: -13, z1: 6.5 });
  assert.deepEqual(planOffice(team([6, 4, 3, 2, 2, 1, 1, 1])).floor, { x0: -18, x1: 18, z0: -13, z1: 12 });
});
ok("超過 20 人：多出來的不入座", () => assert.equal(Object.keys(planOffice(team([8, 8, 8])).people).length, 20));
ok("team.json 的 seat：同一座桌島裡指定空位就坐過去；別座桌島的、不存在的座位碼不採用", () => {
  const t = team([3]); t[0].people[2].seat = "A-4"; t[0].people[0].seat = "B-1"; t[0].people[1].seat = "Z-9";
  const P = planOffice(t).people;
  assert.equal(P["p0-2"].seat, "A-4"); assert.ok(P["p0-0"].seat.startsWith("A-")); assert.ok(P["p0-1"].seat.startsWith("A-"));
  assert.equal(new Set(Object.values(P).map(p => p.seat)).size, 3);
});
ok("會議座位都在會議室裡", () => {
  const L = planOffice(team([2]));
  for (const m of MEET_SEATS) assert.equal(roomOf(L, m.at), "meet");
});
ok("壞掉的 team：null、不是陣列、缺 id、重複 id、保留字 atlas／owner 都略過", () => {
  assert.deepEqual(Object.keys(planOffice(null).people), []);
  assert.deepEqual(Object.keys(planOffice([null, { name: "A", people: "x" }, { name: "B", people: [null, { name: "no" }, { id: "Bad Id" }, { id: "atlas" }, { id: "ok" }, { id: "ok" }] }]).people), ["ok"]);
});
console.log(`layout ok（${n} 項）`);
