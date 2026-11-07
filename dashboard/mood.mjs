// 工作狀態（「心情」）：只從真資料算，只用來顯示，不寫進任何 prompt、不影響 AI 的產出。
// 規格：近 7 天的真資料，五種狀態（下面）。純函式：server 讀好資料丟進來，node 測試直接呼叫。
//   😣 卡：近 7 天有退件（rejected）、要求修改（revision_required）、blocked，或新增／再犯了 correction
//   🥱 累：context 超過 350K，或手上有 3 件以上沒交（sent／working／revision_required）
//   ⭐  ：這週老闆打了高分（≥ 4）。公開版目前沒有評分檔，server 傳空陣列 → 不會出現
//   😊 順：近 7 天有交件被收下（accepted），而且一次就過的比例 ≥ 80%、沒有被糾正
//   😐 普通：其他
// 同時符合好幾種時，照上面的順序取第一個。reasons 是算出這個狀態的事件，資訊卡點心情圖示時列出來給人查證。
export const DAY = 864e5, WINDOW = 7 * DAY, TIRED_K = 350, TIRED_OPEN = 3;
export const OPEN = new Set(["sent", "working", "revision_required"]);
const DONE = new Set(["accepted", "accepted_with_notes"]), BAD = new Set(["rejected", "blocked", "revision_required"]);
export const MOODS = { stuck: ["😣", "卡"], tired: ["🥱", "累"], star: ["⭐", "被稱讚"], smooth: ["😊", "順"], normal: ["😐", "普通"] };
const ms = s => { const t = Date.parse(s); return Number.isNaN(t) ? null : t; };
const day = t => new Date(t).toISOString().slice(0, 10);

// tasks：這個人的任務 [{ run_id, task_id, title, state, revision_of, history: [{ to, ts, reason }] }]
// corrections：[{ id, date, kind: "new" | "again", text }]；stars：[{ date, score, note }]；ctxK：數字或 null
export function mood({ tasks = [], corrections = [], stars = [], ctxK = null, now = Date.now() } = {}) {
  const recent = t => t !== null && now - t <= WINDOW && t <= now;
  const ref = t => `${t.run_id}/${t.task_id}`;
  const stuck = [], tired = [], smooth = [];
  for (const t of tasks) for (const h of t.history || []) {
    const at = ms(h.ts);
    if (BAD.has(h.to) && recent(at)) stuck.push({ date: day(at), ref: ref(t), text: `${{ rejected: "退件", blocked: "卡住（blocked）", revision_required: "要求修改" }[h.to]}：${t.title || t.task_id}${h.reason ? `（${h.reason}）` : ""}` });
  }
  for (const c of corrections) { const at = ms(c.date + "T12:00:00"); if (recent(at)) stuck.push({ date: c.date, ref: c.id, text: `${c.kind === "again" ? "再犯" : "被糾正"}：${c.text || c.id}` }); }
  const open = tasks.filter(t => OPEN.has(t.state) && t.run_open !== false);   // 已經結案的 run 裡沒更新狀態的任務不算
  if (ctxK !== null && ctxK > TIRED_K) tired.push({ date: day(now), ref: "context", text: `context ${ctxK}K（超過 ${TIRED_K}K）` });
  if (open.length >= TIRED_OPEN) tired.push({ date: day(now), ref: "open", text: `手上 ${open.length} 件沒交：${open.map(ref).join("、")}` });
  const starNow = stars.filter(s => recent(ms(s.date + "T12:00:00")) && s.score >= 4).map(s => ({ date: s.date, ref: "score", text: `老闆打了 ${s.score} 分${s.note ? "：" + s.note : ""}` }));
  const done = tasks.map(t => ({ t, at: ms([...(t.history || [])].reverse().find(h => DONE.has(h.to))?.ts) })).filter(x => recent(x.at));
  const first = done.filter(({ t }) => !t.revision_of && !(t.history || []).some(h => h.to === "revision_required" || h.to === "rejected"));
  for (const { t, at } of done) smooth.push({ date: day(at), ref: ref(t), text: `${first.some(x => x.t === t) ? "一次就過" : "修改後收下"}：${t.title || t.task_id}` });
  const pick = stuck.length ? ["stuck", stuck] : tired.length ? ["tired", tired] : starNow.length ? ["star", starNow]
    : done.length && first.length / done.length >= 0.8 ? ["smooth", smooth] : ["normal", smooth.length ? smooth : [{ date: day(now), ref: "-", text: "近 7 天沒有退件、沒有被糾正，也還沒有被收下的交件" }]];
  const [icon, label] = MOODS[pick[0]];
  return { key: pick[0], icon, label, reasons: pick[1].sort((a, b) => b.date.localeCompare(a.date)) };
}

// corrections.md → [{ id, date, kind, text }]：「### C3 · 2026-11-04 · 情境」是新增，「- 再犯 2026-11-06：「原話」」是再犯
export function parseCorrections(md) {
  const out = []; let cur = null;
  for (const line of String(md ?? "").split("\n")) {
    const h = line.match(/^###\s+(C\d+)\s+·\s+(\d{4}-\d{2}-\d{2})\s+·\s*(.*)$/);
    if (h) { cur = h[1]; out.push({ id: h[1], date: h[2], kind: "new", text: h[3].trim() }); continue; }
    const r = cur && line.match(/^-\s*再犯\s+(\d{4}-\d{2}-\d{2})[：:]\s*(.*)$/);
    if (r) out.push({ id: cur, date: r[1], kind: "again", text: r[2].trim() });
  }
  return out;
}
