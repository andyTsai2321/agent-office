// 頭上泡泡的規則（office-polish T2，plan-T1 rev1 §2.2）：純函式，瀏覽器（index.html、r2-ui.mjs）和 node 測試（bubble.test.mjs）共用同一份。
// level 0＝等你（大泡泡常駐、讓位排第一）、1＝有事（大泡泡）、2＝安靜（小名牌，滑過才展開）。
// 「等你」跟 header「等你 N 件」用同一份任務清單（askTasks），header 的數字和 3D 的燈不會對不上（審查 B1 M1、B2 P1）。

export const ASK = new Set(["blocked", "transport_failed", "caller_timeout"]);   // 要老闆出手的狀態（work.mjs、meeting.mjs stuckKind "b" 同一組）
export const ASK_WORD = { blocked: "等老闆拍板", transport_failed: "等你重開 session", caller_timeout: "等你看進度" };

// header「等你 N 件」的任務部分：開工中會議的 stuck（k === "b"）＋ /api/office 的 ask；同一件（run/task）只列一次，順序照舊（會議的在前）
// 回傳扁平清單（一件一筆），不要按人分組：分組會讓同一個人的兩件變一件，header 的數字就少了（審查 B2 P1）
export function askTasks(meetings = [], info = {}) {
  const seen = new Set();
  return [...(meetings || []).filter(m => m.status === "開工中").flatMap(m => (m.progress?.stuck || []).filter(x => x.k === "b").map(x => ({ run_id: m.run_id, task_id: x.id, title: x.title, worker: x.owner, state: x.state, reason: x.reason, at: x.at }))), ...(info?.ask || [])]
    .filter(x => { const key = x.run_id + "/" + x.task_id; return !seen.has(key) && seen.add(key); });
}
// 3D 用：按 worker 分組；worker 是空的跳過（header 照樣算，3D 找不到人就不亮；審查 B2 P4）
export function askBy(tasks) {
  const m = new Map();
  for (const t of tasks) if (t.worker) { if (!m.has(t.worker)) m.set(t.worker, []); m.get(t.worker).push(t); }
  return m;
}

// 狀態字最多 12 個字（用 Array.from 數，emoji 不會切一半）
export const cut = (t, n = 12) => { const a = [...String(t ?? "")]; return a.length > n ? a.slice(0, n - 1).join("") + "…" : a.join(""); };

// in：{ wait: "perm"|"owner"|null（只有總經理）, asks: [askTasks 的項目], planAsk: 這個人是待批准會議的主持人, meet: null | { status, host, speaking },
//       card: /api/office 的 bubble（kind work／wait／blocked）, busy: 部門 session 正在回, task: 狀態文字, nosess: 還沒有 session, legacy: 舊名單（沒有 hired_at） }
// out：{ level, light, line, card }
//   light：perm 紅＋外圈、ask 琥珀＋外圈、work 綠實心、rev 琥珀實心、wait 琥珀空心、idle 灰點、none 虛線圈（形狀在 index.html 的 CSS，不只靠顏色；B1 M5）
//   line：一句狀態字（aria-label、title、展開時第二行都用它）
//   card：頭上任務卡（.st）要畫的東西，null＝不畫；kind ask 是新加的（等你重開 session／等你看進度／等你批准計畫），blocked 照舊
export function bubbleOf(i = {}) {
  const asks = i.asks || [], meet = i.meet || null, c = i.card || null;
  if (i.wait === "perm") return { level: 0, light: "perm", line: "等你批准權限", card: null };
  if (i.wait) return { level: 0, light: "ask", line: "等你回覆", card: null };
  if (asks.length) {   // 等你處理的任務：開會中也照樣顯示（排在開會前面；B1 M1）
    const a = asks[0], more = asks.length > 1 ? `（還有 ${asks.length - 1} 件）` : "";
    const card = a.state === "blocked" ? { kind: "blocked", text: `等老闆拍板 ${a.task_id}：${a.reason || a.title || "沒寫原因"}`, task_id: a.task_id, title: a.title, reason: a.reason, ref: `${a.run_id}/${a.task_id}`, more: asks.length - 1 }
      : { kind: "ask", text: `${ASK_WORD[a.state] || "等你處理"} ${a.task_id}`, task_id: a.task_id, title: a.title, word: ASK_WORD[a.state] || "等你處理", ref: `${a.run_id}/${a.task_id}`, more: asks.length - 1 };
    return { level: 0, light: "ask", line: `${a.state === "blocked" ? "等你拍板" : ASK_WORD[a.state] || "等你處理"} ${a.task_id}${more}`, card };
  }
  if (meet?.status === "等你意見") return { level: 0, light: "ask", line: "等你意見", card: null };
  if (i.planAsk) return { level: 0, light: "ask", line: "等你批准計畫", card: { kind: "ask", text: "等你批准計畫", word: "等你批准計畫" } };
  if (meet) {   // 召集中、進行中（inMeeting 只在這兩種和等你意見時成立）；字樣跟現在的 .mt 一樣
    const w = meet.host ? "主持" : meet.status === "召集中" ? "等開會" : meet.speaking ? "發言中" : "開會中";
    return { level: 1, light: meet.host || meet.speaking ? "work" : meet.status === "召集中" ? "wait" : "idle", line: w, card: null };
  }
  if (c?.kind === "work") return { level: 1, light: c.rev ? "rev" : "work", line: `${c.rev ? "修改中 " : ""}${c.task_id ? c.task_id + " " : ""}${cut(c.title || c.text)}`, card: c };
  if (c?.kind === "blocked") return { level: 0, light: "ask", line: `等你拍板 ${c.task_id || ""}`.trim(), card: c };   // 帳本有、ask 清單還沒更新（兩邊輪詢時間不同）：寧可亮
  if (i.busy) { const card = c || { kind: "work", text: i.task && i.task !== "—" ? i.task : "處理中" }; return { level: 1, light: "work", line: cut(card.text), card }; }   // 部門 session 正在回：有任務卡就照舊畫那張（跟以前一樣）
  if (c?.kind === "wait") return { level: 2, light: "wait", line: c.text || "等別人", card: c };
  if (i.nosess) return { level: 2, light: "none", line: i.legacy ? "還沒上班" : "待新人訓練", card: null };
  return { level: 2, light: "idle", line: "待命", card: null };
}

// 給讀螢幕軟體和滑鼠停留的一句（B1 M5）：「Ben・工程師，等 Atlas 驗收 M3」
export const labelOf = (name, title, b) => `${name}${title ? "・" + title : ""}，${b.line}`;
