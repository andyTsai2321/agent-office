// node dashboard/views/time.test.mjs — 時段：台北日出日落、20 分鐘過渡
import assert from "node:assert/strict";
import { todAt, todOf, bounds, FADE } from "./time.mjs";
const at = (mo, h, mi) => todAt(new Date(2026, mo - 1, 15, h, mi));
const pick = (mo, h, mi) => todOf(at(mo, h, mi));
let n = 0; const ok = (name, fn) => { fn(); n++; };
ok("11 月：日出 6:10、日落 17:10 → 7:00 白天、16:00 白天、17:10 黃昏、18:00 夜晚、3:00 夜晚、5:50 清晨黃昏", () => {
  assert.deepEqual([pick(11, 7, 0), pick(11, 16, 0), pick(11, 17, 10), pick(11, 18, 0), pick(11, 3, 0), pick(11, 5, 50)], ["day", "day", "dusk", "night", "night", "dusk"]);
});
ok("6 月比 11 月晚天黑：17:45 在 6 月還是白天、11 月已經是夜晚", () => { assert.equal(pick(6, 17, 45), "day"); assert.equal(pick(11, 17, 45), "night"); });
ok("過渡：邊界前後各 10 分鐘，邊界那一刻 t = 0.5；過渡外 from === to", () => {
  const [, , [duskAt]] = bounds(10);   // 11 月黃昏開始：17:10 − 45 = 16:25
  assert.equal(duskAt, 985);
  assert.deepEqual(at(11, 16, 25), { from: "day", to: "dusk", t: 0.5 });
  assert.deepEqual(at(11, 16, 15), { from: "day", to: "dusk", t: 0 });
  assert.deepEqual(at(11, 16, 0), { from: "day", to: "day", t: 1 });
  const m = at(11, 17, 35); assert.equal(m.from, "dusk"); assert.equal(m.to, "night"); assert.ok(m.t > 0 && m.t < 1);
  assert.equal(FADE, 20);
});
ok("每個月的邊界都由小到大、時段順序是 黃昏→白天→黃昏→夜晚", () => {
  for (let mo = 0; mo < 12; mo++) { const B = bounds(mo); assert.deepEqual(B.map(b => b[1]), ["dusk", "day", "dusk", "night"]); for (let i = 1; i < 4; i++) assert.ok(B[i][0] - B[i - 1][0] > FADE, `${mo + 1} 月`); }
});
ok("一整天每分鐘都有合法的時段，t 在 0～1", () => {
  for (let mi = 0; mi < 1440; mi++) { const m = todAt(new Date(2026, 10, 10, 0, mi)); assert.ok(["day", "dusk", "night"].includes(m.from) && ["day", "dusk", "night"].includes(m.to) && m.t >= 0 && m.t <= 1, String(mi)); }
});
ok("清晨過渡、過渡剛結束那一刻（審查 office-polish B3 N3）：11 月 5:40 是 夜晚→黃昏 t 0.5；16:35 是 黃昏 t 1", () => {
  assert.deepEqual(at(11, 5, 40), { from: "night", to: "dusk", t: 0.5 });
  assert.deepEqual(at(11, 16, 35), { from: "dusk", to: "dusk", t: 1 });
});
console.log(`time ok（${n} 項）`);
