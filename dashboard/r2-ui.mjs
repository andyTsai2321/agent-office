// R2 四項（T3）：① 交件預覽 ② 任務詳情卡 ③「等你 N 件」④ 全員狀態總覽。class 一律加前綴（docv-、tk-、wy-、ov-），不要跟頁面上的 .th、.pv、.tag 撞名
// 用詞（C9、R2）：畫面上不出現「卡住、出錯、失敗、被退回、被糾正、再犯」；mood 的「累」照舊（總經理 決定）
import { mdToHtml, esc } from "/md.mjs";
import { askTasks } from "/bubble.mjs";

const CSS = `
.docv{position:absolute;top:10px;bottom:10px;left:70px;right:70px;z-index:9;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.18);display:flex;flex-direction:column;overflow:hidden}
.docv[hidden],.tkc[hidden],.wtc[hidden],.wy-list[hidden],.ov[hidden]{display:none}
.docv.tk-on{right:384px}
.docv-h{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-bottom:1px solid var(--line)}
.docv-ic{flex:none;width:30px;height:30px;border-radius:8px;display:grid;place-items:center;font-size:11px;font-weight:800;color:#fff;background:#1e3a8a}.docv-ic.image{background:#7c3aed}.docv-ic.other{background:#6b7280}
.docv-t{min-width:0;flex:1}.docv-t b{display:block;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.docv-p{font:11.5px ui-monospace,Menlo,monospace;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.docv-m{font-size:12px;color:var(--muted);margin-top:2px}
.docv-b{all:unset;cursor:pointer;font-size:12px;padding:5px 9px;border:1px solid var(--line);border-radius:8px;white-space:nowrap}.docv-x{all:unset;cursor:pointer;font-size:20px;line-height:1;padding:2px 6px;color:var(--muted)}
.docv-c{overflow:auto;padding:16px 22px;font-size:14px;line-height:1.7}
.docv-c h2{font-size:18px;margin:14px 0 6px}.docv-c h3{font-size:15.5px;margin:12px 0 6px}.docv-c h4,.docv-c h5,.docv-c h6{font-size:14px;margin:10px 0 4px}
.docv-c code{background:var(--panel-2);border-radius:4px;padding:1px 4px;font-size:12.5px}.docv-c pre{background:var(--panel-2);border-radius:8px;padding:10px 12px;overflow:auto}.docv-c pre code{padding:0;background:none}
.docv-tbl{overflow-x:auto;margin:8px 0}.docv-c table{border-collapse:separate;border-spacing:0;border:1px solid var(--line);border-radius:8px;font-size:13px}.docv-c th{background:var(--panel-2);text-align:left}.docv-c th,.docv-c td{padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}
.docv-c img{max-width:100%;border-radius:8px}.docv-c blockquote{margin:8px 0;padding:4px 12px;border-left:3px solid var(--line);color:var(--muted)}.docv-c a{color:var(--accent)}
.docv-none{color:var(--muted)}
.tkc,.wtc{position:absolute;top:10px;right:10px;bottom:10px;width:360px;z-index:8;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.16);display:flex;flex-direction:column;overflow:hidden}
.tk-h{padding:12px 14px;border-bottom:1px solid var(--line);position:relative}.tk-crumb{font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:24px}
.tk-id{font:12px ui-monospace,Menlo,monospace;color:var(--muted)}.tk-ttl{font-size:15px;font-weight:700;margin:2px 0 6px}
.tk-who{display:flex;align-items:center;gap:8px;font-size:12.5px}.tk-av{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:10px;font-weight:700}
.tk-st{margin-left:auto;font-size:11.5px;font-weight:700;border-radius:999px;padding:2px 9px;background:var(--panel-2)}.tk-st.ok{color:var(--ok-text,#15803d)}.tk-st.ask{color:var(--warn-text,#b45309);background:color-mix(in srgb,#f59e0b 16%,transparent)}
.tk-x{all:unset;cursor:pointer;position:absolute;top:8px;right:10px;font-size:20px;color:var(--muted)}
.tk-b{overflow:auto;padding:10px 14px 14px;display:grid;gap:14px;align-content:start}.tk-sec h4{margin:0 0 6px;font-size:12px;color:var(--muted);font-weight:700}
.tk-took b{font-size:16px}.tk-took span{display:block;font-size:12px;color:var(--muted)}
.tk-vers{list-style:none;margin:0;padding:0 0 0 12px;border-left:2px solid var(--line);display:grid;gap:8px}.tk-vers li{font-size:12.5px}.tk-vn{display:inline-grid;place-items:center;min-width:20px;height:20px;border-radius:6px;background:var(--panel-2);font-weight:700;font-size:11px;margin-right:6px}.tk-vers li.cur .tk-vn{background:var(--text);color:var(--panel)}
.tk-lk{all:unset;cursor:pointer;color:var(--accent);font:12px ui-monospace,Menlo,monospace}.tk-next{display:block;color:var(--muted);margin-top:2px}
.tk-files{display:grid;gap:6px}.tk-f{all:unset;box-sizing:border-box;cursor:pointer;display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:6px 8px}.tk-f.on{border-color:var(--accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 18%,transparent)}
.tk-f .docv-ic{width:26px;height:26px;font-size:10px}.tk-f b{display:block;font-size:12.5px;word-break:break-all}.tk-f span{font-size:11.5px;color:var(--muted)}
.tk-foot{display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--line)}.tk-btn{all:unset;cursor:pointer;font-size:12.5px;padding:6px 10px;border:1px solid var(--line);border-radius:8px}
.tk-btn:focus-visible,.tk-f:focus-visible,.tk-lk:focus-visible,.docv-b:focus-visible,.docv-x:focus-visible,.wy-row button:focus-visible,.ov-row:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.wy-w{position:relative}
.wy-btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;font-size:13px;border-radius:999px;padding:5px 12px 5px 10px;background:#fef3c7;border:1px solid #fcd34d;color:#7a3e06}
.wy-btn b{font-size:14px}.wy-btn i{width:8px;height:8px;border-radius:50%;background:#b45309}.wy-btn.zero{background:var(--panel);border-color:var(--line);color:var(--muted)}.wy-btn.zero i{background:var(--ok)}
.wy-list{position:absolute;top:calc(100% + 8px);left:0;z-index:40;width:360px;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.16);padding:8px}
.wy-row{display:flex;gap:10px;align-items:center;padding:8px;border-radius:10px}.wy-row+.wy-row{border-top:1px solid var(--line)}.wy-i{font-size:18px}.wy-tx{flex:1;min-width:0}.wy-tx b{display:block;font-size:13px}.wy-tx span{font-size:12px;color:var(--muted)}
.wy-row button{all:unset;cursor:pointer;flex:none;font-size:12px;font-weight:700;color:#fff;background:#b45309;border-radius:8px;padding:5px 10px}
.wy-empty{padding:14px;text-align:center;font-size:13px}.wy-empty b{display:block;color:var(--ok-text,#15803d);margin-bottom:4px}.wy-empty span{color:var(--muted);font-size:12px}
.ov{position:absolute;left:10px;top:10px;bottom:10px;width:300px;z-index:9;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);display:flex;flex-direction:column;overflow:hidden}
.ov-h{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--line);font-size:13px;font-weight:700}
.ov-b{overflow:auto;padding:6px 8px}.ov-g{font-size:11.5px;color:var(--muted);font-weight:700;margin:8px 4px 4px}
.ov-row{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:28px 1fr;gap:2px 8px;width:100%;padding:6px;border-radius:8px}.ov-row:hover{background:var(--panel-2)}
.ov-av{grid-row:span 2;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:11px;font-weight:700}
.ov-l1{font-size:12.5px;display:flex;gap:6px;min-width:0}.ov-l1 b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ov-l1 em{font-style:normal;margin-left:auto;white-space:nowrap;color:var(--muted)}.ov-l1 em.ask{color:var(--warn-text,#b45309)}.ov-l1 em.ok{color:var(--ok-text,#15803d)}
.ov-l2{font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ov-x{all:unset;cursor:pointer;font-size:12px;color:var(--muted);padding:2px 6px}
.wt-q{border-radius:12px;padding:12px 14px;background:#fff3c4;color:#4a3300;font-size:15px;font-weight:700;line-height:1.5}.wt-q.perm{background:#ffd9d9;color:#6b1414}
.wt-q small{display:block;font-size:11.5px;font-weight:600;opacity:.75;margin-bottom:4px}.wt-q code{font:12.5px ui-monospace,Menlo,monospace;font-weight:400;word-break:break-all}
.wt-opts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.wt-opts span{font-size:12.5px;font-weight:600;padding:3px 10px;border-radius:999px;background:#fff;border:1px solid #e5c76b}
.wt-txt{font-size:13.5px;line-height:1.7;overflow-wrap:anywhere}.wt-txt p{margin:0 0 8px}.wt-txt pre{background:var(--panel-2);border-radius:8px;padding:8px 10px;overflow:auto;font-size:12px}.wt-txt code{background:var(--panel-2);border-radius:4px;padding:1px 4px;font-size:12.5px}
.wt-cut{font-size:12px;color:var(--muted)}.wt-help{font-size:12.5px;color:var(--muted);border-top:1px solid var(--line);padding:10px 14px}
@media (max-width:600px){
  .wy-w{flex-basis:100%}
  .tkc,.wtc{position:fixed;left:0;right:0;bottom:0;top:auto;width:auto;max-height:86vh;border-radius:16px 16px 0 0;z-index:50}
  .docv,.docv.tk-on{position:fixed;inset:0;border-radius:0;z-index:60}
  .wy-list{position:fixed;left:12px;right:12px;top:auto;width:auto;z-index:40}
  .ov{position:fixed;inset:0;width:auto;border-radius:0;z-index:50}
}`;

// 帳本狀態 → 畫面的字（R2、C9）
export const STATE_WORD = (gm, who) => ({ accepted: "✓ 已收下", accepted_with_notes: "✓ 收下（附建議）", sent: "進行中", working: "進行中", planned: "還沒派", submitted: `等 ${gm} 驗收`,
  revision_required: "調整中", rejected: "調整中", blocked: "等你拍板", transport_failed: `等你重開 ${who} 的 session`, caller_timeout: `等你看一下 ${who} 的進度`,
  artifact_failed: `${gm} 處理中`, no_evidence: `${gm} 處理中`, cancelled: "已取消" });
const ASK = new Set(["blocked", "transport_failed", "caller_timeout"]);
// mood 原因原文 → 畫面（資料不改，只在顯示時換；R2 ④）
export const reasonWord = t => String(t ?? "").replace(/^被糾正：/, "記下教訓：").replace(/^再犯：/, "再提醒一次：").replace(/^要求修改：/, "調整中：")
  .replace("沒有退件、沒有被糾正，也還沒有被收下的交件", "沒有要調整的事，也還沒有收下的交件");   // mood「普通」的說明
const MOOD_ORDER = ["stuck", "fixing", "tired", "star", "smooth", "normal"];
const fmtMin = m => m < 60 ? `${m} 分` : m < 1440 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ""}` : `${Math.floor(m / 1440)} 天 ${Math.floor(m % 1440 / 60)} 小時`;
const kb = n => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
const extKind = p => /\.(png|jpe?g|gif|webp)$/i.test(p) ? "image" : /\.(md|txt|json|log)$/i.test(p) ? "text" : "other";
const ICON = { image: "IMG", text: "MD", other: "…" };

export function initR2(ctx) {
  const { AGENTS, GM, DEMO, stage, header, getInfo, getMeetings, openMeet, openCard, focusPerson, holdStk, fmtDay } = ctx;
  const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
  const nameOf = id => AGENTS[id]?.name || id || "—";
  const av = (id, cls) => `<span class="${cls}" style="background:${esc(AGENTS[id]?.color || "#6b7280")}">${esc(AGENTS[id]?.m || "?")}</span>`;
  const el = (tag, attrs, html = "") => { const e = document.createElement(tag); Object.assign(e, attrs); e.innerHTML = html; return e; };

  // ---------- ① 交件預覽 ----------
  const doc = el("section", { className: "docv", hidden: true }); doc.setAttribute("role", "dialog"); doc.setAttribute("aria-label", "交件預覽"); stage.appendChild(doc);
  let docOpen = null;
  const api = (run, p) => `/api/artifact?run=${encodeURIComponent(run)}&path=${encodeURIComponent(p)}`;
  async function openDoc({ run, path, meta = "" }) {
    docOpen = { run, path }; const kind = extKind(path), name = path.split("/").pop();
    doc.hidden = false; doc.classList.toggle("tk-on", !tk.hidden);
    doc.innerHTML = `<div class="docv-h"><span class="docv-ic ${kind}">${ICON[kind]}</span><div class="docv-t"><b>${esc(name)}</b><div class="docv-p" title="${esc(path)}">runtime/runs/${esc(run)}/${esc(path)}</div>${meta ? `<div class="docv-m">${esc(meta)}</div>` : ""}</div>
      <button type="button" class="docv-b" data-act="copy">複製路徑</button><button type="button" class="docv-x" data-act="close" aria-label="關閉">×</button></div><div class="docv-c" tabindex="0">讀取中…</div>`;
    const body = doc.querySelector(".docv-c"); paintFiles();
    if (kind === "other") { body.innerHTML = `<p class="docv-none">這種檔案不在辦公室裡預覽。路徑：<code>runtime/runs/${esc(run)}/${esc(path)}</code></p>`; return; }
    if (kind === "image") { body.innerHTML = `<img alt="${esc(name)}" src="${esc(api(run, path))}">`; return; }
    let r; try { r = await fetch(api(run, path), { cache: "no-store" }); } catch { r = null; }
    if (docOpen?.path !== path || docOpen?.run !== run) return;
    if (!r || !r.ok) { let m = "讀不到這個檔案"; try { m = (await r.json()).error || m; } catch {} body.innerHTML = `<p class="docv-none">${esc(m)}</p>`; return; }
    const text = await r.text(), dir = path.split("/").slice(0, -1).join("/");
    const rel = u => (dir ? dir + "/" : "") + u.replace(/^\.\//, "");
    body.innerHTML = /\.md$/i.test(path) ? mdToHtml(text, { imgSrc: u => api(run, rel(u)), linkOf: u => { const t = /^\.\.\/(task-[\w.-]+\.md)$/.exec(u); return t ? (dir === "artifacts" ? { href: "#", data: t[1] } : null) : { href: "#", data: rel(u.split("#")[0]) }; } }) : `<pre><code>${esc(text)}</code></pre>`;
  }
  function closeDoc() { doc.hidden = true; docOpen = null; paintFiles(); }
  doc.addEventListener("click", e => {
    const a = e.target.closest("[data-act]")?.dataset.act;
    if (a === "close") return closeDoc();
    if (a === "copy") { navigator.clipboard?.writeText(`runtime/runs/${docOpen.run}/${docOpen.path}`).catch(() => {}); e.target.textContent = "已複製"; return; }
    const l = e.target.closest("a[data-doc]"); if (l) { e.preventDefault(); openDoc({ run: docOpen.run, path: l.dataset.doc }); }
  });

  // ---------- ② 任務詳情卡 ----------
  const tk = el("aside", { className: "tkc", hidden: true }); tk.setAttribute("aria-label", "任務詳情"); stage.appendChild(tk);
  let task = null;
  async function openTask(run, id) {
    wt.hidden = true; tk.hidden = false; task = { run_id: run, task_id: id, loading: true }; ctx.onTask?.(); tk.innerHTML = `<div class="tk-h"><div class="tk-id">${esc(id)}</div><div class="tk-ttl">讀取中…</div><button type="button" class="tk-x" data-act="close" aria-label="關閉">×</button></div>`;
    let t = null; try { const r = await fetch(`/api/task?run=${encodeURIComponent(run)}&task=${encodeURIComponent(id)}`, { cache: "no-store" }); if (r.ok) t = await r.json(); } catch {}
    if (task?.task_id !== id) return;
    task = t || { run_id: run, task_id: id, missing: true }; paintTask();
  }
  function paintTask() {
    const t = task; if (!t) return;
    if (t.missing) { tk.innerHTML = `<div class="tk-h"><div class="tk-id">${esc(t.task_id)}</div><div class="tk-ttl">帳本裡找不到這件任務</div><button type="button" class="tk-x" data-act="close" aria-label="關閉">×</button></div>`; return; }
    const who = nameOf(t.worker), W = STATE_WORD(GM, who), word = W[t.state] || t.state || "—", cls = /^accepted/.test(t.state) ? "ok" : ASK.has(t.state) ? "ask" : "";
    const tm = s => s ? fmtDay(s) : "";
    const took = t.took ? `<div class="tk-sec tk-took"><h4>花了多久</h4><b>${t.took.to ? "" : "已經 "}${fmtMin(t.took.min)}</b><span>${esc(tm(t.took.from))} 派工 → ${t.took.to ? `${esc(tm(t.took.to))} 收下` : "還沒收下"}</span></div>` : "";
    const nextOf = n => !n ? "" : `${esc(tm(n.ts))} ${esc(n.to === "revision_required" || n.to === "rejected" ? `${GM} 請他調整` : n.to === "accepted" || n.to === "accepted_with_notes" ? `${W[n.to]}` : W[n.to] || n.to)}${n.reason ? `（${esc(n.reason)}）` : ""}`;
    const vers = t.versions.length ? `<div class="tk-sec"><h4>版本（${t.versions.length}）</h4><ol class="tk-vers">${t.versions.map((v, i) => `<li class="${i === t.versions.length - 1 ? "cur" : ""}"><span class="tk-vn">${i + 1}</span>${v.contract ? `<button type="button" class="tk-lk" data-doc="${esc(v.contract)}">${esc(v.contract)}</button>` : `第 ${i + 1} 次派工`}${v.next ? `<span class="tk-next">${nextOf(v.next)}</span>` : ""}</li>`).join("")}</ol></div>` : "";
    const files = `<div class="tk-sec"><h4>交件</h4>${t.files.length ? `<div class="tk-files">${t.files.map(f => `<button type="button" class="tk-f" data-doc="${esc(f.path)}"><span class="docv-ic ${f.kind}">${ICON[f.kind]}</span><span><b>${esc(f.path.split("/").pop())}</b><span>${f.kind === "image" ? "圖片" : f.kind === "text" ? `報告・${kb(f.size)}` : "只顯示路徑"}</span></span></button>`).join("")}</div>` : `<div class="docv-none" style="font-size:12.5px">還沒有交件</div>`}</div>`;
    tk.innerHTML = `<div class="tk-h"><div class="tk-crumb">${esc(t.meeting || "派工")} › ${esc(t.run_id)}</div><div class="tk-id">${esc(t.task_id)}</div><div class="tk-ttl">${esc(t.title || "（沒有標題）")}</div>
      <div class="tk-who">${av(t.worker, "tk-av")}<span>${esc(who)}${AGENTS[t.worker]?.role ? `・${esc(AGENTS[t.worker].role)}` : ""}</span><span class="tk-st ${cls}">${esc(word)}</span></div><button type="button" class="tk-x" data-act="close" aria-label="關閉">×</button></div>
      <div class="tk-b">${took}${vers}${files}</div>
      <div class="tk-foot">${t.is_meeting ? `<button type="button" class="tk-btn" data-act="meet">看這場會議</button>` : ""}${AGENTS[t.worker] ? `<button type="button" class="tk-btn" data-act="who">看 ${esc(who)}</button>` : ""}</div>`;
    paintFiles();
  }
  function paintFiles() { for (const b of tk.querySelectorAll(".tk-f")) b.classList.toggle("on", !!docOpen && docOpen.run === task?.run_id && docOpen.path === b.dataset.doc); doc.classList.toggle("tk-on", !tk.hidden); }
  function closeTask() { tk.hidden = true; task = null; doc.classList.remove("tk-on"); }
  tk.addEventListener("click", e => {
    const b = e.target.closest("[data-act],[data-doc]"); if (!b || !task) return;
    if (b.dataset.doc) { const v = task.versions?.findIndex(x => x.contract === b.dataset.doc); return openDoc({ run: task.run_id, path: b.dataset.doc, meta: `${nameOf(task.worker)} 的 ${task.task_id}${v >= 0 ? `・第 ${v + 1} 版派工單` : `・${STATE_WORD(GM, nameOf(task.worker))[task.state] || ""}`}` }); }
    const a = b.dataset.act;
    if (a === "close") closeTask();
    if (a === "meet") openMeet(task.run_id);
    if (a === "who") focusPerson(task.worker);
  });

  // ---------- ⑤ 總經理頭上「💬 等你回覆／⏳ 等你批准權限」→ 要你回什麼（老闆 2026-11-12；GET /api/wait，唯讀）----------
  const wt = el("aside", { className: "wtc", hidden: true }); wt.setAttribute("aria-label", "要你回什麼"); wt.setAttribute("role", "dialog"); stage.appendChild(wt);   // 自己的 class：不跟任務卡 .tkc 撞名
  const ago = iso => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? "剛剛" : `${fmtMin(m)}前`; };
  async function openWait() {
    closeTask(); wt.hidden = false; ctx.onTask?.();
    wt.innerHTML = `<div class="tk-h"><div class="tk-ttl">讀取中…</div><button type="button" class="tk-x" data-act="close" aria-label="關閉">×</button></div>`;
    let w = null; try { const r = await fetch("/api/wait", { cache: "no-store" }); if (r.ok) w = await r.json(); } catch {}
    if (wt.hidden) return;
    const head = (t, st) => `<div class="tk-h"><div class="tk-crumb">${esc(GM)}・總經理</div><div class="tk-ttl">${esc(t)}</div><div class="tk-who">${av("atlas", "tk-av")}<span>${esc(GM)}</span>${w?.at ? `<span class="tk-st ask">${esc(st)}・${esc(ago(w.at))}</span>` : ""}</div><button type="button" class="tk-x" data-act="close" aria-label="關閉">×</button></div>`;
    if (w?.state === "perm") {
      wt.innerHTML = head("在等你批准權限", "等權限") + `<div class="tk-b"><div class="wt-q perm"><small>要用的工具</small>${esc(w.tool?.name || "（不知道是哪個工具）")}${w.tool?.desc ? `<br><code>${esc(w.tool.desc)}</code>` : ""}</div></div>
        <div class="wt-help">到 Desktop 的 ${esc(GM)} 對話按「允許」或「拒絕」。</div>`;
    } else if (w?.state === "owner") {
      wt.innerHTML = head("在等你回覆", "等你回覆") + `<div class="tk-b"><div class="wt-q"><small>${esc(GM)} 問你</small>${esc(w.question)}${w.options?.length ? `<div class="wt-opts">${w.options.map(o => `<span>${esc(o)}</span>`).join("")}</div>` : ""}</div>
        ${w.text ? `<div class="tk-sec"><h4>他的回覆</h4><div class="wt-txt">${mdToHtml(w.text)}</div>${w.cut ? `<p class="wt-cut">…只顯示前 1500 字，完整內容在 Desktop 的 ${esc(GM)} 對話。</p>` : ""}</div>` : ""}</div>
        <div class="wt-help">到 Desktop 的 ${esc(GM)} 對話打字回覆。</div>`;
    } else wt.innerHTML = head("現在沒有在等你", "") + `<div class="tk-b"><p class="docv-none" style="font-size:13px">${esc(GM)} 沒有問你問題，也沒有在等權限。</p></div>`;
  }
  const closeWait = () => { wt.hidden = true; };
  wt.addEventListener("click", e => { if (e.target.closest('[data-act="close"]')) closeWait(); });

  // ---------- ③ 等你 N 件（header，LIVE 旁邊）----------
  const wy = el("div", { className: "wy-w" }, `<button type="button" class="wy-btn zero" id="wyBtn" aria-haspopup="dialog" aria-expanded="false"><i></i><span>都處理好了</span></button><div class="wy-list" id="wyList" role="dialog" aria-label="等你處理" hidden></div>`);
  header.after(wy);
  const wyBtn = wy.querySelector("#wyBtn"), wyList = wy.querySelector("#wyList");
  const items = () => {
    const meets = (getMeetings() || []).filter(m => m.status === "待批准" || m.status === "等你意見").map(m => m.status === "等你意見"
      ? { kind: "m", at: m.created_at, run: m.run_id, t: `「${m.title || m.goal}」等你意見`, s: `會議・${GM} 想聽你的意見：點「看會議」直接回覆，或到 Desktop 的 ${GM} 對話`, go: "看會議" }
      : { kind: "m", at: m.created_at, run: m.run_id, t: `「${m.title || m.goal}」的計畫`, s: `會議・${GM} 整理好了，等你批准`, go: "看計畫" });
    // 任務：/api/office 的 ask（每 15 秒）＋會議進度裡「等你看」那一類（每 3 秒，跟膠囊下面的通知同一份），同一件只列一次
    const ask = askTasks(getMeetings(), getInfo());   // 跟 3D 頭上的「等你」同一份（bubble.mjs；審查 B2 P1）
    const tasks = ask.map(x => { const who = nameOf(x.worker); return { kind: "t", at: x.at, run: x.run_id, id: x.task_id, t: `${who} 的 ${x.task_id}${x.title ? `：${x.title}` : ""}`, s: `任務・${STATE_WORD(GM, who)[x.state]}${x.reason ? `（${x.reason}）` : ""}`, go: "看任務" }; });
    return [...meets, ...tasks].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  };
  function paintWy() {
    const L = items(), n = L.length;
    wyBtn.classList.toggle("zero", !n); wyBtn.innerHTML = n ? `<i></i><span>等你 <b>${n}</b> 件</span>` : `<i></i><span>都處理好了</span>`;
    wyBtn.setAttribute("aria-label", n ? `等你處理 ${n} 件` : "都處理好了");
    if (!wyList.hidden) wyList.innerHTML = n ? L.map((x, i) => `<div class="wy-row"><span class="wy-i" aria-hidden="true">${x.kind === "m" ? "🗳" : "⏳"}</span><div class="wy-tx"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></div><button type="button" data-i="${i}">${x.go}</button></div>`).join("")
      : `<div class="wy-empty"><b>✓ 都處理好了</b><span>有新的會議計畫等你批准、或任務等你拍板時，會出現在這裡。</span></div>`;
    wyList._items = L;
  }
  const showWy = on => { wyList.hidden = !on; wyBtn.setAttribute("aria-expanded", String(on)); holdStk(on); if (on) paintWy(); };   // 打開清單時先收起「等你拍板」通知（同一件事不要出現兩次）
  wyBtn.onclick = e => { e.stopPropagation(); showWy(wyList.hidden); };
  wyList.addEventListener("click", e => { e.stopPropagation(); const b = e.target.closest("button[data-i]"); if (!b) return; const x = wyList._items[+b.dataset.i]; showWy(false); if (x.kind === "m") openMeet(x.run); else openTask(x.run, x.id); });
  document.addEventListener("click", () => { if (!wyList.hidden) showWy(false); });

  // ---------- ④ 全員狀態總覽（名冊展開成清單；手機整頁）----------
  const ov = el("section", { className: "ov", hidden: true }); ov.setAttribute("aria-label", "全員狀態"); stage.appendChild(ov);
  function paintOv() {
    if (ov.hidden) return;
    const info = getInfo(), ids = ctx.staff().filter(id => info.people?.[id]);
    const groups = MOOD_ORDER.map(k => [k, ids.filter(id => info.people[id].mood?.key === k)]).filter(([, l]) => l.length);
    ov.innerHTML = `<div class="ov-h"><span>全員狀態</span><button type="button" class="ov-x" data-act="close">‹ 收起</button></div><div class="ov-b">${groups.length ? groups.map(([k, l]) => {
      const m = info.people[l[0]].mood; return `<div class="ov-g">${esc(m.icon)} ${esc(m.label)} ${l.length}</div>${l.map(id => { const p = info.people[id], r = p.mood?.reasons?.[0];
        return `<button type="button" class="ov-row" data-id="${esc(id)}">${av(id, "ov-av")}<span class="ov-l1"><b>${esc(nameOf(id))}・手上 ${p.open ?? 0}</b><em class="${k === "stuck" ? "ask" : k === "smooth" ? "ok" : ""}">${esc(p.mood.label)}</em></span><span class="ov-l2">${esc(r ? reasonWord(r.text) : "")}</span></button>`; }).join("")}`; }).join("") : `<p class="docv-none" style="padding:10px">還沒有員工的狀態</p>`}</div>`;
  }
  const showOv = on => { ov.hidden = !on; ctx.onOverview?.(on); paintOv(); };
  ov.addEventListener("click", e => { const b = e.target.closest("[data-act],[data-id]"); if (!b) return; if (b.dataset.act === "close") return showOv(false); focusPerson(b.dataset.id); if (matchMedia("(max-width: 600px)").matches) showOv(false); });

  addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!doc.hidden) { e.preventDefault(); return closeDoc(); }   // 關掉預覽時任務卡、書架留著（preventDefault：書架的 Esc 看到就不關，B4 N2）
    if (!wyList.hidden) { showWy(false); wyBtn.focus(); return; }
    if (!tk.hidden) return closeTask();
    if (!wt.hidden) return closeWait();
    if (!ov.hidden) showOv(false);
  });
  return { openDoc, openTask, closeTask, closeDoc, openWait, closeWait, waitChanged() { if (!wt.hidden) openWait(); }, showOverview: showOv, refresh() { paintWy(); paintOv(); }, isTaskOpen: () => !tk.hidden };
}
