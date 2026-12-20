// node dashboard/orgchart.test.mjs — 組織圖：team.json 的 departments → 回報線的樹（orgchart.mjs）。人名、部門、職稱一律用假的。
import assert from "node:assert/strict";
import { orgTree } from "./orgchart.mjs";

const P = (id, o = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), title: "職稱", does: "做事", ...o });
// 樹 → [名字, [下屬…]]，好比對
const shape = ns => ns.map(n => n.reports.length ? [n.name, shape(n.reports)] : n.name);

// 三層回報線跨部門；沒寫 reports_to 的直接掛總經理；兄弟照名單順序
const t = orgTree([
  { name: "示範部", people: [P("kai", { reports_to: "ota" }), P("lin", { reports_to: "ota" }), P("ota", { reports_to: "pax" })] },
  { name: "樣品部", people: [P("pax"), P("qin", { reports_to: "pax" }), P("rho")] },
  { name: "練習部", people: [] },
]);
assert.deepEqual(shape(t.roots), [["Pax", [["Ota", ["Kai", "Lin"]], "Qin"]], "Rho"]);
assert.deepEqual(t.empty, ["練習部"]);
assert.deepEqual(t.roots[0].reports[0], { id: "ota", name: "Ota", title: "職稱", does: "做事", dept: "示範部", reports: t.roots[0].reports[0].reports });
assert.equal(t.roots[0].reports[0].reports[0].dept, "示範部");

// 壞的回報線都掛回總經理：上司不存在、回報自己、不是字串
assert.deepEqual(shape(orgTree([{ name: "示範部", people: [P("kai", { reports_to: "nobody" }), P("lin", { reports_to: "lin" }), P("ota", { reports_to: 3 }), P("pax", { reports_to: "" })] }]).roots), ["Kai", "Lin", "Ota", "Pax"]);

// 名單裡本來就有迴圈（手改出來的）：不會卡住，每個人只出現一次
const loop = orgTree([{ name: "示範部", people: [P("kai", { reports_to: "lin" }), P("lin", { reports_to: "ota" }), P("ota", { reports_to: "kai" }), P("pax", { reports_to: "kai" })] }]);
assert.deepEqual(shape(loop.roots), [["Kai", [["Ota", ["Lin"]], "Pax"]]]);   // 從名單第一個（Kai）接到總經理底下，其他照回報線往下
const names = ns => ns.flatMap(n => [n.name, ...names(n.reports)]);
assert.deepEqual(names(loop.roots).sort(), ["Kai", "Lin", "Ota", "Pax"]);
assert.equal(loop.roots.length, 1);

// 重複 id：第一個當上司，第二個照樣列出來
assert.deepEqual(shape(orgTree([{ name: "示範部", people: [P("kai"), P("kai", { name: "Kai2" }), P("lin", { reports_to: "kai" })] }]).roots), [["Kai", ["Lin"]], "Kai2"]);

// 壞掉的項目：不是陣列、null 部門、沒名字的部門、people 不是陣列、people 混 null、人沒名字
for (const bad of [undefined, null, {}, "x", 3]) assert.deepEqual(orgTree(bad), { roots: [], empty: [] });
const b = orgTree([null, 5, { people: [P("xx")] }, { name: "  ", people: [] }, { name: "示範部", people: "x" },
  { name: "樣品部", people: [null, 7, { title: "沒名字" }, { name: 9 }, P("amy")] }]);
assert.deepEqual(shape(b.roots), ["Amy"]); assert.deepEqual(b.empty, ["示範部"]);

// 人的欄位只帶 id、name、title、does、dept、reports；不是字串的變空字串；seat、look 不帶出去
assert.deepEqual(orgTree([{ name: "示範部", people: [{ id: "amy", name: "Amy", title: 1, does: null, seat: "A-1", look: {} }] }]).roots,
  [{ id: "amy", name: "Amy", title: "", does: "", dept: "示範部", reports: [] }]);

// 會注入的字串原樣傳下去（render 用 textContent，不會被當 HTML）
const X = '<img src=x onerror="window.__xss=1">';
assert.deepEqual(orgTree([{ name: X, people: [{ id: "x1", name: X, title: X, does: X }] }]).roots[0], { id: "x1", name: X, title: X, does: X, dept: X, reports: [] });

console.log("orgchart ok");
