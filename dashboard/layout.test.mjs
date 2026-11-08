// node dashboard/layout.test.mjs — 版面（layout.mjs，R6 長條併桌）：0／7／15／20 人都排得下；桌島不重疊、不出樓層；同部門同一座桌島；
// 座位碼唯一；公共區占 33～40%；任兩點之間的路線不穿牆、不穿過桌子、只從門口進出辦公室和會議室
import assert from "node:assert/strict";
import { planOffice, route, roomOf, segRect, normSeat, setWarn, ISLAND_SLOTS, SEAT_CODES, MAX_PEOPLE, ISLAND_MAX, MEET_SEATS } from "./layout.mjs";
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
  ["20 個一人部門", Array(20).fill(1), 0], ["1、8、1、8、1（next-fit 會排 5 座）", [1, 8, 1, 8, 1], 0], ["一個 12 人的部門", [12], 0], ["4 間辦公室全滿", [2, 2, 2, 2, 2, 2], 4]]) {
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
    assert.ok(codes.every(c => /^([A-D]-[1-8]|O-[1-4]|L-[12])$/.test(c)));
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
ok("樓層跟著列數縮放：1 列 36×19.5（只用到 A：畫 A、B）、2 列 36×25（用到 B：多畫 C）", () => {
  assert.deepEqual(planOffice(team([7])).floor, { x0: -18, x1: 18, z0: -13, z1: 6.5 });
  assert.deepEqual(planOffice(team([4, 3])).floor, { x0: -18, x1: 18, z0: -13, z1: 12 });
  assert.deepEqual(planOffice(team([6, 4, 3, 2, 2, 1, 1, 1])).floor, { x0: -18, x1: 18, z0: -13, z1: 12 });
});
ok("超過 20 人：多出來的不入座", () => assert.equal(Object.keys(planOffice(team([8, 8, 8])).people).length, 20));
ok("team.json 的 seat：任何空位都可以指定（別的部門的島也可以）；O1 等於 O-1；不存在的座位碼當作沒寫", () => {
  const t = team([3, 1]); t[0].people[2].seat = "A-4"; t[0].people[0].seat = "C-6"; t[0].people[1].seat = "Z-9"; t[1].people[0].seat = "O1";
  const P = planOffice(t).people;
  assert.equal(P["p0-2"].seat, "A-4"); assert.equal(P["p0-0"].seat, "C-6"); assert.ok(P["p0-1"].seat.startsWith("A-"));
  assert.equal(P["p1-0"].seat, "O-1"); assert.equal(P["p1-0"].office, true);
  assert.equal(new Set(Object.values(P).map(p => p.seat)).size, 4);
});
ok("normSeat：B-3、b3、O1、O-1 正規化；E-1、A-9、O-5、空字串是 null", () => {
  assert.deepEqual(["B-3", "b3", "O1", "o-1", " D-8 "].map(normSeat), ["B-3", "B-3", "O-1", "O-1", "D-8"]);
  assert.deepEqual(["E-1", "A-9", "O-5", "", null, "A-1x"].map(normSeat), [null, null, null, null, null, null]);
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
ok("每一個座位碼都對到唯一一組座標（32 個桌島位、O-1～O-4、L-1／L-2）", () => {
  const L = planOffice(team([8, 8, 4]));
  assert.equal(L.seats.length, 32 + 4 + 2);
  assert.deepEqual(L.seats.map(q => q.code).sort(), [...SEAT_CODES, "L-1", "L-2"].sort());
  assert.equal(new Set(L.seats.map(q => q.at.slice(0, 2).join(","))).size, L.seats.length);
});
ok("M4：20 個一人部門、都沒寫 seat：每人都入座、座位碼唯一、最多 4 座", () => {
  const L = planOffice(team(Array(20).fill(1)));
  assert.equal(Object.keys(L.people).length, 20); assert.ok(L.islands.length <= 4);
  assert.equal(new Set(Object.values(L.people).map(p => p.seat)).size, 20);
});
ok("辦公室：office 沒寫 seat 給第一間空的；第 5 個標 office 的人坐桌島；有寫 O-n 的先拿", () => {
  const t = team([1, 1, 1, 1, 1]); t.forEach(d => { d.people[0].office = true; }); t[4].people[0].seat = "O-1";
  const P = planOffice(t).people;
  assert.equal(P["p4-0"].seat, "O-1"); assert.deepEqual(["p0-0", "p1-0", "p2-0"].map(i => P[i].seat), ["O-2", "O-3", "O-4"]);
  assert.ok(/^[A-D]-/.test(P["p3-0"].seat)); assert.equal(P["p3-0"].office, false);
});
// 我加的（B4 m9）：新增一個自己選空位的人，不會讓任何人換位子。固定 seed；失敗時印出 seed 和名單
ok("隨機 300 份名單：加一個人（選當時的空位，既有部門或新部門）不會讓別人換位子", () => {
  let seed = 20261108;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32), pick = a => a[Math.floor(rnd() * a.length)];
  for (let run = 0; run < 300; run++) {
    const s0 = seed, nd = 1 + Math.floor(rnd() * 9), t = [];
    let n = 0, total = Math.floor(rnd() * 20);
    for (let d = 0; d < nd && n < total; d++) {
      const people = [];
      for (let k = 0, m = 1 + Math.floor(rnd() * 8); k < m && n < total; k++, n++) {
        const p = { id: `p${d}-${k}`, name: "x" };
        const r = rnd();
        if (r < 0.3) p.seat = pick([...SEAT_CODES, "O1", "O2", "A-1", "A-1", "B-5"]);   // 有寫 seat（含撞號、O1 寫法）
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
ok("會議座位都在會議室裡", () => {
  const L = planOffice(team([2]));
  for (const m of MEET_SEATS) assert.equal(roomOf(L, m.at), "meet");
});
ok("壞掉的 team：null、不是陣列、缺 id、重複 id、保留字 atlas／owner 都略過", () => {
  assert.deepEqual(Object.keys(planOffice(null).people), []);
  assert.deepEqual(Object.keys(planOffice([null, { name: "A", people: "x" }, { name: "B", people: [null, { name: "no" }, { id: "Bad Id" }, { id: "atlas" }, { id: "ok" }, { id: "ok" }] }]).people), ["ok"]);
});
console.log(`layout ok（${n} 項）`);
