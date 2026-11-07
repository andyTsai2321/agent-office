// node dashboard/layout.test.mjs — 版面（layout.mjs）：0／3／12 人都排得下、不重疊、不出樓層；中央空隙 ≥ 2.5m；
// 同部門同一排；所有座位和閒晃點兩兩之間的路線不穿牆、只從門口進出主管亭
import assert from "node:assert/strict";
import { planOffice, route, FLOOR, PR, PAV, SPOTS, MAX_PEOPLE } from "./layout.mjs";

const team = sizes => sizes.map((n, d) => ({ name: `部門${d + 1}`, people: Array.from({ length: n }, (_, i) => ({ id: `p${d}-${i}`, name: `P${d}${i}` })) }));
const overlap = (a, b) => a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.z0 < b.z1 - 1e-9 && b.z0 < a.z1 - 1e-9;
const rectDist = r => Math.hypot(Math.max(r.x0, 0, -r.x1), Math.max(r.z0, 0, -r.z1));   // 原點到矩形的距離
function cross(p, q, a, b) {   // 兩線段真的相交（端點只碰到不算）
  const d = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const d1 = d(a, b, p), d2 = d(a, b, q), d3 = d(p, q, a), d4 = d(p, q, b);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
function ringCross(p, q) {   // 線段穿過主管亭的玻璃環（門口 54°～90° 除外）
  const n = 60;
  for (let i = 0; i < n; i++) {
    const a = p.map((v, k) => v + (q[k] - v) * i / n), b = p.map((v, k) => v + (q[k] - v) * (i + 1) / n);
    if ((Math.hypot(...a) - PR) * (Math.hypot(...b) - PR) < 0) {
      const ang = ((Math.atan2(a[1] + b[1], a[0] + b[0]) * 180 / Math.PI) + 360) % 360;
      if (ang < PAV.gap[0] || ang > PAV.gap[1]) return true;
    }
  }
  return false;
}
let n = 0;
const ok = (name, fn) => { fn(); n++; };

for (const [label, sizes, office] of [["0 人", [], 0], ["3 人", [2, 1], 0], ["12 人", [2, 2, 2, 2, 2, 2], 0], ["12 人含 3 間主管室", [1, 3, 4, 1, 1, 2], 3], ["12 個一人部門", Array(12).fill(1), 0]]) {
  const t = team(sizes); let k = 0;
  for (const d of t) for (const p of d.people) if (k++ < office) p.office = true;
  const L = planOffice(t), ppl = Object.entries(L.people);
  ok(`${label}：人都入座`, () => assert.equal(ppl.length, Math.min(MAX_PEOPLE, sizes.reduce((a, b) => a + b, 0))));
  ok(`${label}：房間不互相重疊、都在樓層裡`, () => {
    for (const r of L.rooms) assert.ok(r.x0 >= FLOOR.x0 && r.x1 <= FLOOR.x1 && r.z0 >= FLOOR.z0 && r.z1 <= FLOOR.z1, r.id);
    for (let i = 0; i < L.rooms.length; i++) for (let j = i + 1; j < L.rooms.length; j++) assert.ok(!overlap(L.rooms[i], L.rooms[j]), `${L.rooms[i].id}×${L.rooms[j].id}`);
  });
  ok(`${label}：中央空隙（主管亭到最近的房間）≥ 2.5m`, () => assert.ok(Math.min(...L.rooms.map(rectDist)) - PR >= 2.5, String(Math.min(...L.rooms.map(rectDist)) - PR)));
  ok(`${label}：座位在自己的房間裡、兩兩相距 ≥ 2.0m、桌子不碰牆`, () => {
    const homes = ppl.map(([, p]) => p.home);
    for (const [id, p] of ppl) { const r = L.rooms.find(x => x.id === p.room); assert.ok(p.home[0] - 0.75 > r.x0 && p.home[0] + 0.75 < r.x1 && p.home[1] > r.z0 && p.home[1] + 1.0 < r.z1, id); }
    for (let i = 0; i < homes.length; i++) for (let j = i + 1; j < homes.length; j++) assert.ok(Math.hypot(homes[i][0] - homes[j][0], homes[i][1] - homes[j][1]) >= 2.0);
  });
  ok(`${label}：同一個部門的人在同一間、同一排`, () => {
    const by = {};
    for (const [, p] of ppl) if (!p.office) (by[p.dept] ??= []).push(p);
    for (const [d, list] of Object.entries(by)) if (list.length <= 4) { assert.equal(new Set(list.map(p => p.room)).size, 1, d); assert.equal(new Set(list.map(p => p.home[1])).size, 1, d); }
  });
  ok(`${label}：主管室是前 ${office} 個標 office 的人`, () => assert.equal(ppl.filter(([, p]) => p.office).length, office));
  ok(`${label}：標 office 但主管室滿了的人坐部門區，office 是 false`, () => {
    const t2 = team([1, 1, 1, 1]); t2.forEach(d => d.people[0].office = true);
    const P = planOffice(t2).people; assert.deepEqual(Object.values(P).map(p => p.office), [true, true, true, false]);
  });
  ok(`${label}：任兩點（座位、主管亭兩個座位、閒晃點）之間的路線不穿牆、只從門口進出主管亭`, () => {
    const pts = [...ppl.map(([, p]) => p.home), PAV.owner, PAV.atlas, ...Object.values(SPOTS)].map(p => [p[0], p[1]]);
    const bad = [];
    for (const a of pts) for (const b of pts) {
      if (a === b) continue;
      const path = [a, ...route(L, a, b)];
      assert.deepEqual(path.at(-1), b);
      for (let i = 0; i + 1 < path.length; i++) {
        const [p, q] = [path[i], path[i + 1]];
        if (L.walls.some(([w0, w1]) => cross(p, q, w0, w1)) || ringCross(p, q) || p.some((v, k) => k === 0 ? v < FLOOR.x0 || v > FLOOR.x1 : v < FLOOR.z0 || v > FLOOR.z1)) bad.push(`${a}→${b} 段 ${p}→${q}`);
      }
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });
}
ok("超過 12 人：多出來的不入座", () => assert.equal(Object.keys(planOffice(team([4, 4, 4, 2]))).length && Object.keys(planOffice(team([4, 4, 4, 2])).people).length, 12));
ok("壞掉的 team：null、不是陣列、缺 id、重複 id、保留字 atlas／owner 都略過", () => {
  assert.deepEqual(Object.keys(planOffice(null).people), []);
  assert.deepEqual(Object.keys(planOffice([null, { name: "A", people: "x" }, { name: "B", people: [null, { name: "no" }, { id: "Bad Id" }, { id: "atlas" }, { id: "ok" }, { id: "ok" }] }]).people), ["ok"]);
});
console.log(`layout ok（${n} 項）`);
