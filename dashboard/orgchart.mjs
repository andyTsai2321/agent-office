// 組織圖分頁（office-orgchart T1-rev2）：team.json → 回報線的樹。瀏覽器和 node 測試共用。
// 回報線是人身上的選填欄位 reports_to（上司的 id；用 node scripts/team-edit.mjs reports-to 寫）；沒寫＝向總經理回報。
const str = v => (typeof v === "string" ? v.trim() : "");

// 回傳 { roots, empty }：roots 是直接向總經理回報的人，每個節點 { id, name, title, does, dept, reports: [...] }；empty 是沒有人的部門名。
// 壞資料不讓畫面壞：沒名字的人、null 略過；上司不存在、回報自己、名單裡繞成迴圈的人，都改掛到總經理底下（每個人只出現一次）
export function orgTree(departments) {
  const people = [], empty = [];
  for (const d of Array.isArray(departments) ? departments : []) {
    if (!d || typeof d !== "object" || !str(d.name)) continue;
    const ps = (Array.isArray(d.people) ? d.people : []).filter(p => p && typeof p === "object" && str(p.name));
    if (!ps.length) empty.push(str(d.name));
    for (const p of ps) people.push({ id: str(p.id), name: str(p.name), title: str(p.title), does: str(p.does), dept: str(d.name), boss: str(p.reports_to), reports: [] });
  }
  const byId = new Map();
  for (const p of people) if (p.id && !byId.has(p.id)) byId.set(p.id, p);
  const bossOf = p => (p.boss && p.boss !== p.id && byId.has(p.boss) ? byId.get(p.boss) : null);
  const roots = people.filter(p => !bossOf(p)), seen = new Set();
  const walk = p => { seen.add(p); for (const c of people) if (bossOf(c) === p && !seen.has(c)) { p.reports.push(c); walk(c); } };
  roots.forEach(walk);
  for (const p of people) if (!seen.has(p)) { roots.push(p); walk(p); }   // 迴圈裡的人：從名單順序第一個接到總經理底下
  const clean = p => ({ id: p.id, name: p.name, title: p.title, does: p.does, dept: p.dept, reports: p.reports.map(clean) });
  return { roots: roots.map(clean), empty };
}

// C-level：直接向總經理回報、職稱開頭是「C＋大寫字母」（例如「CQO — 品質長」）。T1-rev3：這些人排成一排，其他直屬總經理的人放下面的網格
export const isCLevel = n => /^C[A-Z]/.test(n.title);
const short = t => t.split(/\s+[—–-]\s+/)[0];   // 「CQO — 品質長」→「CQO」
// C-level 排列順序（T1-rev4，老闆定的）：照職稱縮寫；不在表上的 C 職稱排在後面、照名單順序
export const C_ORDER = ["CTO", "CPO", "CMO", "CFO", "CDO", "CAIO", "CSO"];
const cRank = n => { const i = C_ORDER.indexOf(short(n.title).toUpperCase()); return i < 0 ? C_ORDER.length : i; };

// 畫到 root 裡（T1-rev3：由上往下的方塊圖 CEO → COO → 一排 C-level → 下屬；資料照 orgTree）。
// 一律 createElement + textContent，不拼 HTML（B1 M3）。CEO、COO 是固定的職位字，名字不寫死：總經理讀 IDENTITY.md（gm）
// 結構維持「li ＝ 卡片＋底下的 ul」：C-level 那排是 ul.org-row，直屬總經理的其他人在 div.org-direct > ul.org-grid，下屬用縮排樹 ul.org-tree
export function renderOrg(root, departments, gm, { error = false } = {}) {
  const doc = root.ownerDocument, el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const { roots, empty } = orgTree(departments);
  root.replaceChildren();
  const card = (n, { box = "", abbr = false } = {}) => {
    // C-level 方塊：名字＋職稱縮寫。其他人：第一行名字，第二行職稱＋部門標籤（T1-rev4：不再全擠一行，英文不會從字中間斷）
    let head;
    if (abbr || n.does == null) head = [el("b", null, n.name), el("span", "org-t", abbr ? short(n.title) : n.title || "")];
    else { const l2 = el("span", "org-l2"); l2.append(el("span", "org-t", n.title || "")); if (n.dept) l2.append(el("span", "org-d", n.dept)); head = [el("b", null, n.name), l2]; }
    if (n.does == null) { const c = el("div", "org-card " + box); c.append(...head); return c; }
    const det = el("details", "org-card org-p " + box), sum = el("summary");
    sum.append(...head); det.append(sum);
    if (abbr && short(n.title) !== n.title) det.append(el("p", null, n.title));
    det.append(el("p", null, n.does || "還沒寫負責什麼")); return det;
  };
  const tree = nodes => { const ul = el("ul", "org-tree"); for (const n of nodes) { const li = el("li"); li.append(card(n)); if (n.reports.length) li.append(tree(n.reports)); ul.append(li); } return ul; };
  const col = (n, opts) => { const li = el("li"); li.append(card(n, opts)); if (n.reports.length) li.append(tree(n.reports)); return li; };
  const count = n => n.reduce((k, x) => k + 1 + count(x.reports), 0);
  const ceo = el("li"), coo = el("li"), top = el("ul", "org-chart");
  ceo.append(card({ name: "你", title: "CEO — 執行長" }, { box: "org-ceo" }));
  coo.append(card({ name: gm, title: "COO — 營運長" }, { box: "org-coo" }));
  const cl = roots.filter(isCLevel).map((n, i) => [cRank(n), i, n]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]), rest = roots.filter(n => !isCLevel(n));
  if (error) coo.append(el("p", "org-empty", "讀不到名單，稍後再切回這個分頁試試。"));
  else if (!roots.length) coo.append(el("p", "org-empty", "名單上還沒有人。"));
  else {
    if (cl.length) { const row = el("ul", "org-row"); for (const n of cl) row.append(col(n, { box: "org-c", abbr: true })); coo.append(row); }
    if (rest.length) {
      const box = el("div", "org-direct"), grid = el("ul", "org-grid");
      for (const n of rest) grid.append(col(n));
      box.append(el("p", "org-sum", `直屬總經理（${rest.length} 人）`), grid); coo.append(box);
    }
  }
  const down = el("ul", "org-down"); down.append(coo); ceo.append(down); top.append(ceo);
  if (!error && roots.length) root.append(el("p", "org-sum", `${count(roots)} 人・點人看負責什麼`));
  root.append(top);
  if (!error && empty.length) root.append(el("p", "org-sum", `目前沒有人的部門：${empty.join("、")}`));
  return roots;
}
