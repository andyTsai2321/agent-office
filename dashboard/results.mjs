// 會議成果卡「開完會，交給你這些」（office-polish T2，plan-T1 rev1 §3）：純函式，meeting-ui.mjs 和 results.test.mjs 共用。
// 資料只用 /api/meeting（meetingView）已經有的：people、host、lines（＝transcript，最近一輪跟 said-<id>.md 同一份）、decision、plan。不加 API、不加檔案。

const SHOW = new Set(["已決議", "待批准", "開工中", "完成"]);   // meeting.mjs statusOf 的實際狀態（B1 M3）

// 發言裡挑「第一句有內容的」：拿掉 markdown 記號，照 。！？和換行切；跳過問句、少於 12 字、開場套話。近似值，卡片點開看全文
const META = /^(所以|這輪|這一輪|我先|先更正|老闆(這輪)?問|我改|我的(票|想法)|第[一二三]題)/;
export function pick(text, n = 40) {
  const ss = String(text || "").replace(/[*`]/g, "").replace(/^[ \t]*[#>]+[ \t]*/gm, "").split(/(?<=[。！？])|\n/).map(x => x.trim()).filter(Boolean);
  const s = (ss.find(x => !/[？?]$/.test(x) && [...x].length >= 12 && !META.test(x)) || ss[0] || "").replace(/[。！]$/, "");
  return [...s].length > n ? [...s].slice(0, n - 1).join("") + "…" : s;
}

// 回傳 null＝不顯示；否則 { mode: "full"|"lite"|"ended", cards: [...], decide: {...}|null }
// cards：{ id, host, absent（沒開會、分到工作）, tasks: [任務 id], decision: 主持人那張的「決定」, said: 挑出來的那一句, full: 最後一輪發言全文 }
export function resultsOf(v) {
  if (!v) return null;
  const ended = v.status === "已結束";
  if (!SHOW.has(v.status) && !(ended && (v.decision || v.plan))) return null;
  const tasks = v.plan?.tasks || [], people = (v.people || []).map(p => p.id), inMtg = new Set([v.host, ...people]);
  const owns = id => tasks.filter(t => t.owner === id).map(t => t.id);
  // 誰有卡：主持人＋與會者＋所有任務的負責人（B1 M2）；主持人是你（owner）不出卡；主持人沒有決議、也沒分到工作（舊會議）不出卡（B1 N3）
  const ids = [...new Set([v.host, ...people, ...tasks.map(t => t.owner)])]
    .filter(id => id && id !== "owner" && !(id === v.host && !v.decision && !owns(id).length));
  const cards = ids.map(id => {
    const mine = owns(id), said = [...(v.lines || [])].reverse().find(l => l.who === id && l.role === "發言");
    const decision = id === v.host && !mine.length && v.decision ? pick(v.decision.decision) : null;
    return { id, host: id === v.host, absent: !inMtg.has(id), tasks: mine, decision, said: !mine.length && !decision && said ? pick(said.text) : null, full: said?.text || "" };
  });
  return { mode: ended ? "ended" : v.decision ? "full" : "lite", cards, decide: decideOf(v, tasks, ended) };
}

// 最後一張「等你決定」
function decideOf(v, tasks, ended) {
  if (ended) return { kind: "ended" };
  if (v.status === "待批准") return { kind: "approve", n: tasks.length, free: tasks.filter(t => !(t.depends_on || []).length).length };
  const stuck = (v.plan?.next?.stuck || []).filter(x => x.k === "b");   // 等你拍板、等你重開 session、等你看進度（跟 header 同一組；B1 M1）
  if (v.status === "開工中" && stuck.length) return { kind: "stuck", items: stuck.map(x => ({ id: x.id, owner: x.owner, state: x.state })) };
  if (v.status === "已決議") return v.decision?.todos?.length ? { kind: "planning", n: v.decision.todos.length } : { kind: "none" };
  return null;
}
