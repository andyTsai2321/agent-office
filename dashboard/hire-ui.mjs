// 招人畫面（J5 §3、R7 畫面稿）：＋招人 → S1 招人卡 → S2 捏外型 → S3 選座位 → S4 確認 → 成功彈窗；資訊卡的換座位。
// 寫入都走 server 的 /api/hire、/api/seat（token 在 HttpOnly cookie，瀏覽器自動帶）。成功後重新載入頁面：team.json 才是準的，
// 剛招的人（hired_at 10 秒內）從門口走進來、成功彈窗用 sessionStorage 帶過去。
import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { MODELS, OUTFIT_COLORS, OUTFIT_NAMES, SKIN_TONES, SKIN_NAMES, DEPT_MAX, MAX_PEOPLE, deptIssue } from "/layout.mjs";
import { build, paint } from "/avatar.mjs";

const CAN_WRITE = document.querySelector('meta[name="office-writable"]')?.content || "";   // 只是「能不能寫」：真正的 token 在 HttpOnly cookie（A1）
export const WRITABLE = !!CAN_WRITE;   // OFFICE_READONLY=1 時 server 不給 token
const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const modelName = m => (m.startsWith("female") ? "女 " : "男 ") + m.slice(-1);
const STEPS = ["招人卡", "捏外型", "選座位", "確認"];

// 複製一句話：clipboard API；不行（非 https、權限）就選取文字讓使用者自己複製
// 複製一句話：clipboard API；不行（權限、不是安全來源）就放進暫時的 textarea 選取後 execCommand；再不行就跳出對話框讓使用者自己複製（B6 R3）
export async function copyText(text, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch {
    const ta = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.append(ta); ta.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    if (!ok) prompt("按 ⌘C／Ctrl+C 複製這句話：", text);
  }
  if (ok && btn) { const t = btn.textContent; btn.textContent = "已複製"; setTimeout(() => { btn.textContent = t; }, 1600); }
}
async function api(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, ...j };
}

// ---------- 外型縮圖：一個共用的離屏 renderer ----------
let thumbR, thumbScene, thumbCam;
function thumbSetup() {
  if (thumbR) return;
  thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  thumbR.outputColorSpace = THREE.SRGBColorSpace; thumbR.setPixelRatio(Math.min(2, devicePixelRatio));
  thumbScene = new THREE.Scene();
  thumbScene.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a6, 2.2));
  const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(2, 4, 3); thumbScene.add(d);
  thumbCam = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
}
// 用完的人：釋放自己複製的 geometry 和骨架貼圖（材質、貼圖是全部人共用的，不釋放；B6 R2）
const release = obj => obj.traverse(o => { if (o.isMesh && (o.name === "head-mesh" || o.name === "body-mesh")) o.geometry.dispose(); if (o.isSkinnedMesh) o.skeleton.dispose(); });
const scaled = obj => { obj.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(obj, true); obj.scale.multiplyScalar(1.45 / (b.max.y - b.min.y)); obj.position.y = -b.min.y * obj.scale.y; return obj; };
// framing：head（臉特寫）、body（全身）
async function avatarOf(loadChar, look) {
  const [b, h] = await Promise.all([loadChar(look.body), loadChar(look.head)]);
  const obj = build(b, look.head === look.body ? null : h, look); await paint(obj, false);
  return { obj: scaled(obj), clips: b.animations };
}
async function snapshot(loadChar, look, w, h, framing = "body", pending = false) {
  thumbSetup();
  const { obj } = await avatarOf(loadChar, look);
  if (pending) await paint(obj, true);
  obj.rotation.y = 0.45;
  thumbScene.add(obj);
  thumbR.setSize(w, h, false); thumbCam.aspect = w / h;
  if (framing === "head") { thumbCam.position.set(0, 1.18, 2.4); thumbCam.lookAt(0, 1.08, 0); }
  else { thumbCam.position.set(0, 0.85, 4.1); thumbCam.lookAt(0, 0.72, 0); }
  thumbCam.updateProjectionMatrix();
  thumbR.render(thumbScene, thumbCam);
  thumbScene.remove(obj); release(obj);
  const c = document.createElement("canvas"); c.width = thumbR.domElement.width; c.height = thumbR.domElement.height; c.getContext("2d").drawImage(thumbR.domElement, 0, 0);
  return c.toDataURL("image/png");
}

export function initHire(ctx) {
  const { stage, camera, controls, scene, AGENTS, state, PLAN, loadChar, moveTo, hasWork, GM, DEMO, closeCard } = ctx;
  const $ = s => stage.querySelector(s);
  let opts = null, step = 0, mode = "hire", moving = null, form = null, look = null, seat = null, err = null, busy = false;
  // AI 建議（老闆 2026-11-15）：state idle／waiting／ready／bad／error；id = 這次請求，換一組就是新的 id；at = 送出時間（90 秒沒回 → 提示總經理可能沒在線）
  let sug = { text: "", id: null, state: "idle", at: 0, msg: "", filled: false };

  // ---------- DOM ----------
  stage.insertAdjacentHTML("beforeend", `
    <button type="button" class="btn hire-btn" id="hireBtn" hidden>＋ 招人</button>
    <div class="hire-dim" id="hireDim" hidden></div>
    <section class="hire-modal" id="hireModal" role="dialog" aria-modal="true" aria-labelledby="hireTitle" hidden></section>
    <div class="hire-bar" id="hireBar" hidden></div>
    <aside class="hire-seat" id="hireSeat" hidden aria-live="polite"></aside>
    <div class="hire-legend" id="hireLegend" hidden><span class="lg free"></span>空位，可以點<span class="lg sel"></span>選中<span class="lg taken"></span>有人<span class="lg no"></span>這次不能選</div>
    <div class="hire-done" id="hireDone" hidden role="dialog" aria-modal="false" aria-labelledby="hireDoneT"></div>`);
  const btn = $("#hireBtn"), dim = $("#hireDim"), modal = $("#hireModal");

  async function refresh() { opts = await (await fetch("/api/hire/options", { cache: "no-store" })).json(); }
  if (WRITABLE && !DEMO) {
    btn.hidden = false;
    refresh().then(() => { btn.disabled = opts.full; btn.title = opts.full ? `辦公室最多 ${MAX_PEOPLE} 人` : "招一個新同事"; }).catch(() => { btn.hidden = true; });
  }
  btn.onclick = () => startHire();

  const freeSeats = () => [...opts.seats.islands.flatMap(s => s.seats), ...opts.seats.offices].filter(c => !opts.seats.taken[c]);
  const freeOffices = () => opts.seats.offices.filter(c => !opts.seats.taken[c]);
  const islandOf = code => opts.seats.islands.find(s => s.seats.includes(code));
  const seatName = code => code.startsWith("O-") ? "獨立辦公室" : `桌島 ${code[0]} · ${islandOf(code)?.dept || "空桌島"}`;
  const depts = () => opts.depts || [];
  const nextId = base => { let id = base, k = 2; while (opts.ids.includes(id)) id = `${base}-${k++}`; return id; };

  // 部門提示（B1 N3、N4）：新部門跟現有同名 → 改選現有的；部門名超過 16 字 → S1 就提示、不能下一步
  let deptNote = null;
  function checkDept() { const r = deptIssue(depts(), form.dept, form.newDept); form.dept = r.dept; form.newDept = r.newDept; deptNote = r.msg ? r : null; }
  function roleDefaults(key) {
    const r = opts.roles.find(x => x.key === key), d = opts.roles.find(x => x.key === "_defaults") || {};
    // 部門下拉（T1 hire-tags）：範本的部門已經有就選它；沒有就預選「＋ 新部門」並帶入範本的部門名；自訂且一個部門都沒有時直接是新部門
    const newDept = dept => !depts().includes(dept) && (!!dept || !depts().length);
    if (!r) return { role: "custom", name: "", id: "", dept: "", title: "", does: "", not: d.not || "", soul: d.soul || "", background: "", office: false, newDept: newDept("") };
    return { role: r.key, name: "", id: r.key === "cto" ? "cto" : nextId(r.id), dept: r.dept, title: r.title, does: r.does, not: r.not, soul: r.soul, background: "", office: r.key === "cto" && freeOffices().length > 0, newDept: newDept(r.dept) };
  }
  async function startHire() {
    if (busy) return;
    await refresh();
    if (opts.full) return;
    closeCard(); mode = "hire"; err = null;
    const first = opts.roles.find(r => r.key !== "_defaults");
    form = roleDefaults(first?.key || "custom");
    look = { ...(first?.look || { head: "female-a", body: "female-a", outfit: 0, skin: 1 }) };
    seat = null; sug = { text: "", id: null, state: "idle", at: 0, msg: "", filled: false }; checkDept(); show(0);
  }
  function header() {
    const n = freeSeats().filter(c => !c.startsWith("O-")).length, o = freeOffices().length;
    return `<div class="hm-h"><h3 id="hireTitle">＋ 招人</h3><ol class="steps">${STEPS.map((t, i) => `<li class="${i < step ? "done" : i === step ? "on" : ""}">${i < step ? "✓ " + t : `${i + 1} ${t}`}</li>`).join("")}</ol>
      <span class="hm-meta">空位 ${n}・獨立辦公室空 ${o} 間</span><button type="button" class="x" data-act="close" aria-label="關閉">×</button></div>`;
  }
  function show(i) {
    step = i; stopPreview();
    if (i === 2) return pickSeat();
    leavePick();
    dim.hidden = false; modal.hidden = false; stage.classList.add("hiring");
    modal.innerHTML = header() + (i === 0 ? s1() : i === 1 ? s2() : s4());
    if (i === 0) wireS1();
    if (i === 0 && sug.state === "waiting") pollSuggest(sug.id);   // 從 S2 回來、或 S1 重畫：還在等建議就接著輪詢（審查 B1 F4）
    if (i === 1) wireS2();
    if (i === 3) wireS4();
    modal.querySelector("input, select, button.primary")?.focus();
  }
  function close() {
    stopPreview(); leavePick(); dim.hidden = true; modal.hidden = true; stage.classList.remove("hiring"); moving = null;
    if (ctx.teamDirty?.()) location.reload();   // 開著畫面時名單變了：關掉才重新載入（B6 R1）
  }
  // 名單在畫面開著時變了（別的分頁、總經理的 team-edit）：更新空位和 id；選座位中就重畫座位小卡（PLAN 是載入時的，新開的島不會出現，server 會擋）
  // 填表中（S1）：只重畫部門下拉（別的欄位、打到一半的字、輸入法組字都不動；審查 hire-tags B1 N5）
  addEventListener("office-team-changed", async () => {
    await refresh().catch(() => {});
    if (step === 2 && !$("#hireSeat").hidden && !busy) pickSeat();
    const sel = !modal.hidden && step === 0 && modal.querySelector('[data-k="deptSel"]');
    if (sel && form) { checkDept(); sel.innerHTML = deptOpts(); }
  });
  modal.addEventListener("click", e => { if (e.target.closest('[data-act="close"]')) close(); });
  // Esc：彈窗開著，或在選座位中（就算選座卡出問題不見了）都能關掉（B7 S1）
  addEventListener("keydown", e => { if (e.key === "Escape" && (!modal.hidden || stage.classList.contains("picking"))) close(); });

  // ---------- S1 招人卡 ----------
  function idState() {
    const id = form.id;
    if (!ID_RE.test(id)) return [false, "英文代號只能用小寫英文、數字和 -，2 到 24 字（開頭要是英文）"];
    if (["atlas", "owner"].includes(id)) return [false, `英文代號不能用 ${id}`];
    if (form.role === "cto" ? id !== "cto" : opts.ids.includes(id)) return [false, form.role === "cto" ? "CTO 的英文代號一定是 cto" : `已經有 ${id} 了，換一個英文代號`];
    return [true, "✓ 可以用（小寫英文、數字、-）"];
  }
  const deptOpts = () => `${!form.newDept && !form.dept ? '<option value="" selected disabled>選一個部門</option>' : ""}${depts().map(d => `<option value="${esc(d)}"${!form.newDept && form.dept === d ? " selected" : ""}>${esc(d)}</option>`).join("")}<option value="" data-new${form.newDept ? " selected" : ""}>＋ 新部門…</option>`;
  function s1() {
    const roles = opts.roles.filter(r => r.key !== "_defaults"), noOffice = !freeOffices().length;
    const f = (k, label, max, req, area, ph) => `<label class="fld${area ? " wide" : ""}"><span>${label}${req ? '<i class="req">*</i>' : ""}</span>${area
      ? `<textarea data-k="${k}" maxlength="${max}" rows="${ph ? 3 : 2}"${ph ? ` placeholder="${esc(ph)}"` : ""}>${esc(form[k])}</textarea>` : `<input data-k="${k}" maxlength="${max}" value="${esc(form[k])}" autocomplete="off">`}</label>`;
    const [idOk, idMsg] = idState();
    const deptSel = `<label class="fld"><span>部門<i class="req">*</i></span><select data-k="deptSel">${deptOpts()}</select>
        ${form.newDept ? `<input data-k="dept" maxlength="${DEPT_MAX}" value="${esc(form.dept)}" autocomplete="off" placeholder="新部門的名字" aria-label="新部門的名字">` : ""}${deptNote ? `<small class="${deptNote.bad ? "bad" : "ok"}" id="deptMsg" role="status">${esc(deptNote.msg)}</small>` : ""}</label>`;
    return `<div class="hm-b s1">
      ${hsBox()}
      <p class="hm-req wide">標 <i class="req">*</i> 的是必填</p>
      <label class="fld wide"><span>職位</span><select data-k="role">${roles.map(r => `<option value="${esc(r.key)}"${form.role === r.key ? " selected" : ""}>${esc(r.title)}・${esc(r.dept)}</option>`).join("")}<option value="custom"${form.role === "custom" ? " selected" : ""}>自訂</option></select>
        <small>選「自訂」會清空下面的欄位，「負責什麼」變成必填。</small></label>
      ${f("name", "名字", 24, true)}
      <label class="fld"><span>英文代號（資料夾名稱）<i class="req">*</i></span><input data-k="id" maxlength="24" value="${esc(form.id)}" autocomplete="off" spellcheck="false"${form.role === "cto" ? " readonly" : ""} aria-describedby="idHelp idMsg"><small id="idHelp">會建立 agents/&lt;代號&gt;/ 資料夾；只能用小寫英文、數字、-；建好後不能改，通常用自動帶出的就好。</small><small class="${idOk ? "ok" : "bad"}" id="idMsg">${esc(idMsg)}</small></label>
      ${deptSel}${f("title", "職稱", 32, true)}
      ${f("does", "負責什麼", 120, true, true)}
      ${f("not", "不做什麼", 120, false)}${f("soul", "個性", 200, false)}
      ${form.role === "cto" ? "" : f("background", "背景（選填，最多 6 行）", 300, false, true, "例：哈佛財經畢業、10 年投資研究經驗")}
      <label class="fld wide office${noOffice ? " off" : ""}"><input type="checkbox" data-k="office"${form.office ? " checked" : ""}${noOffice ? " disabled" : ""}> 要獨立辦公室 <small>（${noOffice ? `${opts.seats.offices.length} 間都有人，不能勾` : `${freeOffices().map(c => c.replace("-", "")).join("、")} 還空著`}）</small></label>
    </div>
    <div class="hm-f"><span class="err" id="s1err" role="alert"></span><button type="button" class="btn" data-act="close">取消</button><button type="button" class="btn primary" data-act="next">下一步：捏外型 →</button></div>`;
  }
  function wireS1() {
    wireHs();
    modal.querySelectorAll("[data-k]").forEach(el => el.addEventListener(el.type === "checkbox" || el.tagName === "SELECT" ? "change" : "input", () => {
      const k = el.dataset.k;
      if (sug.state === "waiting") sug.dirty = true;   // 等建議時動過表單：建議到了不直接蓋（審查 B1 F1）
      if (k === "deptSel") {   // 換部門：選「＋ 新部門」才出現輸入框（重畫後游標放進去）；選現有的就收起來
        form.newDept = "new" in el.selectedOptions[0].dataset; form.dept = form.newDept ? "" : el.value; seat = null;
        checkDept(); show(0); return modal.querySelector(form.newDept ? '[data-k="dept"]' : '[data-k="deptSel"]').focus();
      }
      if (k === "role") { const keep = form.name; form = roleDefaults(el.value); form.name = keep; const r = opts.roles.find(x => x.key === el.value); if (r?.look) look = { ...r.look }; checkDept(); return show(0); }
      form[k] = el.type === "checkbox" ? el.checked : el.value;
      if (k === "background") modal.querySelector("#s1err").textContent = "";   // 改了背景：舊的「最多 6 行」不再顯示
      if (k === "name" && form.role === "custom" && !form._idTouched) { form.id = slugId(form.name); modal.querySelector('[data-k="id"]').value = form.id; }
      if (k === "id") form._idTouched = true;
      if (k === "id" || k === "name") { const [ok, msg] = idState(), m = modal.querySelector("#idMsg"); m.textContent = msg; m.className = ok ? "ok" : "bad"; }
      if (k === "office") seat = null;
    }));
    modal.querySelector('[data-k="dept"]')?.addEventListener("change", () => { const was = form.newDept, before = deptNote?.msg; checkDept(); if (was !== form.newDept || before !== deptNote?.msg) { show(0); modal.querySelector(form.newDept ? '[data-k="dept"]' : '[data-k="deptSel"]').focus(); } });   // 打完（離開輸入框）才比對，組字中不重畫
    modal.querySelector('[data-act="next"]').onclick = () => {
      const miss = [["name", "名字"], ["dept", "部門"], ["title", "職稱"], ["does", "負責什麼"]].find(([k]) => !String(form[k]).trim());
      const [idOk, idMsg] = idState(), e = modal.querySelector("#s1err");
      if (miss) { e.textContent = miss[0] === "dept" && !form.newDept ? "請選「部門」" : `請填「${miss[1]}」`; return modal.querySelector(`[data-k="${miss[0] === "dept" && !form.newDept ? "deptSel" : miss[0]}"]`).focus(); }
      if (!idOk) { e.textContent = idMsg; return modal.querySelector('[data-k="id"]').focus(); }
      if (String(form.background).split("\n").filter(l => l.trim()).length > 6) { e.textContent = "背景最多 6 行"; return modal.querySelector('[data-k="background"]').focus(); }   // 空行不算（server 也會去掉）
      const was = form.newDept; checkDept();
      if (deptNote?.bad || was !== form.newDept) { show(0); modal.querySelector("#s1err").textContent = deptNote.msg; return modal.querySelector('[data-k="deptSel"]').focus(); }   // 太長、或新部門其實是現有的：留在 S1 讓人看到
      show(1);
    };
  }

  // ---------- S1 最上面：AI 建議 ----------
  // 頁面送一句職位描述 → server 寫 request.json＋HIRE_SUGGEST 事件 → 總經理寫建議 → 這裡輪詢拿到就填表（不會自動招聘）
  const SUG_POLL_MS = 2000, sugWaitMs = () => globalThis.__hireSuggestWaitMs || 90_000;   // __hireSuggestWaitMs：只給 e2e 縮短 90 秒
  function hsStatus() {
    const late = sug.state === "waiting" && Date.now() - sug.at >= sugWaitMs();
    return {
      idle: `打一句職位描述，${GM} 幫你填下面的欄位；填好都可以再改，不會自動招聘。`,
      waiting: late ? `${GM} 可能沒在線：可以自己填，或稍後再按一次。` : `${GM} 想一下…`,
      ready: `✓ 已填入 ${GM} 的建議，下面都可以再改；不滿意按「換一組」。`,
      arrived: `${GM} 的建議到了：按「套用」會換掉下面的欄位；不用就繼續自己填。`,
      bad: "建議格式有誤，請再按一次。",
      error: sug.msg,
    }[sug.state] || "";
  }
  const hsBusy = () => sug.state === "waiting" && Date.now() - sug.at < sugWaitMs();
  function hsBox() {
    return `<div class="fld wide hs"><label for="hsText">✨ AI 建議</label>
      <div class="hs-row"><input id="hsText" maxlength="100" value="${esc(sug.text)}" placeholder="例：行銷企劃、前端工程師、客服專員" autocomplete="off" aria-describedby="hsMsg">
        <button type="button" class="btn" data-act="suggest"${hsBusy() ? " disabled" : ""}>${sug.filled ? "換一組" : "幫我填"}</button>
        <button type="button" class="btn primary" data-act="apply"${sug.state === "arrived" ? "" : " hidden"}>套用</button></div>
      <small id="hsMsg" role="status" class="${hsCls()}">${esc(hsStatus())}</small></div>`;
  }
  const hsCls = () => ["ready", "arrived"].includes(sug.state) ? "ok" : sug.state === "error" || sug.state === "bad" ? "bad" : "";
  function hsPaint() {   // 只更新狀態那一行和按鈕，不重畫表單（打到一半的字不動）
    const m = modal.querySelector("#hsMsg"), b = modal.querySelector('[data-act="suggest"]'), a = modal.querySelector('[data-act="apply"]');
    if (!m || !b) return;
    m.textContent = hsStatus(); m.className = hsCls();
    b.disabled = hsBusy(); b.textContent = sug.filled ? "換一組" : "幫我填";
    if (a) a.hidden = sug.state !== "arrived";
  }
  function wireHs() {
    const t = modal.querySelector("#hsText");
    t.addEventListener("input", () => { sug.text = t.value; });
    t.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); askSuggest(); } });
    modal.querySelector('[data-act="suggest"]').onclick = askSuggest;
    modal.querySelector('[data-act="apply"]').onclick = () => { if (sug.state === "arrived") fillSuggest(sug.pending); };
  }
  async function askSuggest() {
    const text = sug.text.trim();
    if (hsBusy()) return;
    if (!text) { Object.assign(sug, { state: "error", msg: "先打一句職位描述，例：行銷企劃、前端工程師、客服專員" }); hsPaint(); return modal.querySelector("#hsText")?.focus(); }
    const r = await api("/api/hire/suggest", { text, ...(sug.filled && sug.id && sug.text.trim() === sug.sent ? { prev: sug.id } : {}) }).catch(() => ({ ok: false, error: "連不上辦公室 server" }));
    if (!r.ok) { Object.assign(sug, { state: "error", msg: r.error || "送不出去，請再試一次" }); return hsPaint(); }
    Object.assign(sug, { id: r.id, sent: text, state: "waiting", at: Date.now(), msg: "", dirty: false, pending: null }); hsPaint();
    pollSuggest(r.id);
  }
  let pollTok = 0;   // 同一時間只有一個輪詢（S1 重畫、從 S2 回來都會重新開始）
  async function pollSuggest(id) {
    const tok = ++pollTok, alive = () => tok === pollTok && sug.id === id && sug.state === "waiting" && !modal.hidden && step === 0;
    while (alive()) {
      await new Promise(res => setTimeout(res, SUG_POLL_MS));
      if (!alive()) return;
      let r; try { r = await (await fetch(`/api/hire/suggest?id=${encodeURIComponent(id)}`, { cache: "no-store" })).json(); } catch { r = null; }
      if (!alive()) return;
      // 晚到（過了 90 秒、老闆可能已經自己填）或等的時候動過表單：不直接蓋，顯示「建議到了」＋「套用」（審查 B1 F1）
      if (r?.state === "ready" && (sug.dirty || Date.now() - sug.at >= sugWaitMs())) { Object.assign(sug, { state: "arrived", pending: r.suggestion }); return hsPaint(); }
      if (r?.state === "ready") return fillSuggest(r.suggestion);
      if (r?.state === "bad") { sug.state = "bad"; return hsPaint(); }
      hsPaint();   // 還在等：過 90 秒換成「可能沒在線」，按鈕可以再按
    }
  }
  function fillSuggest(s) {
    const office = form.office;
    form = { ...roleDefaults("custom"), name: s.name, title: s.title, does: s.does, not: s.not, soul: s.soul.split("\n").join("、"), background: s.background || "", office };   // 個性是單行輸入框：多行接成一行；舊的建議沒有 background
    form.newDept = !depts().includes(s.dept); form.dept = s.dept; form.id = slugId(s.name);
    Object.assign(sug, { state: "ready", filled: true });
    seat = null; checkDept(); show(0);
    modal.querySelector('[data-act="suggest"]')?.focus();
  }
  const slugId = name => nextId(name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 24) || "");

  // ---------- S2 捏外型 ----------
  // 預覽：整個頁面共用一個 renderer（換選項時只把它的 canvas 搬進新的版面），舊的人 release()，不會每點一下就多一個 WebGL context（B6 R2）
  let prev = null, pvR = null;
  function stopPreview() { if (prev) { cancelAnimationFrame(prev.raf); if (prev.obj) release(prev.obj); prev = null; } }
  function s2() {
    return `<div class="hm-b s2">
      <div class="pv" id="pvBox"><button type="button" class="rot l" data-rot="-1" aria-label="向左轉">⟲</button><button type="button" class="rot r" data-rot="1" aria-label="向右轉">⟳</button></div>
      <div class="opts">
        <div class="grp"><h4>臉和髮型<span>12 選 1 · ${modelName(look.head)}</span></h4><div class="thumbs heads">${MODELS.map(m => `<button type="button" class="lkth${m === look.head ? " sel" : ""}" data-head="${m}" aria-label="頭 ${modelName(m)}" aria-pressed="${m === look.head}"><img alt=""></button>`).join("")}</div></div>
        <div class="grp"><h4>身體和服裝款式<span>12 選 1 · ${modelName(look.body)}</span></h4><div class="thumbs bodies">${MODELS.map(m => `<button type="button" class="lkth${m === look.body ? " sel" : ""}" data-body="${m}" aria-label="身體 ${modelName(m)}" aria-pressed="${m === look.body}"><img alt=""></button>`).join("")}</div></div>
        <div class="grp"><h4>服裝顏色<span>${OUTFIT_NAMES[look.outfit]}</span></h4><div class="dots">${OUTFIT_COLORS.map((c, k) => `<button type="button" class="lkdot${k === look.outfit ? " sel" : ""}" data-outfit="${k}" style="--d:${c}" aria-label="${OUTFIT_NAMES[k]}" aria-pressed="${k === look.outfit}"></button>`).join("")}</div></div>
        <div class="grp"><h4>膚色<span>${look.skin == null ? "原色" : SKIN_NAMES[look.skin]}</span></h4><div class="dots">${SKIN_TONES.map((c, k) => `<button type="button" class="lkdot${k === look.skin ? " sel" : ""}" data-skin="${k}" style="--d:${c}" aria-label="${SKIN_NAMES[k]}" aria-pressed="${k === look.skin}"></button>`).join("")}</div></div>
      </div></div>
    <div class="hm-f"><button type="button" class="btn" data-act="rand">🎲 隨機</button><span class="sp"></span><button type="button" class="btn" data-act="back">← 上一步</button><button type="button" class="btn primary" data-act="next">下一步：選座位 →</button></div>`;
  }
  let thumbJob = 0;
  async function drawThumbs() {
    const job = ++thumbJob;
    for (const b of modal.querySelectorAll("[data-head]")) { const url = await snapshot(loadChar, { ...look, head: b.dataset.head }, 120, 120, "head"); if (job !== thumbJob) return; b.firstChild.src = url; }
    for (const b of modal.querySelectorAll("[data-body]")) { const url = await snapshot(loadChar, { ...look, body: b.dataset.body }, 120, 150, "body"); if (job !== thumbJob) return; b.firstChild.src = url; }
    modal.querySelector(".opts")?.setAttribute("data-thumbs", "done");
  }
  async function startPreview() {
    stopPreview();
    const box = modal.querySelector("#pvBox"); if (!box) return;
    if (!pvR) { pvR = new THREE.WebGLRenderer({ antialias: true, alpha: true }); pvR.outputColorSpace = THREE.SRGBColorSpace; pvR.setPixelRatio(Math.min(2, devicePixelRatio)); pvR.setSize(340, 452, false); pvR.domElement.setAttribute("aria-label", "外型預覽"); }
    const r = pvR; box.prepend(r.domElement);
    const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a6, 2.2)); const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(2, 4, 3); sc.add(d);
    const cam = new THREE.PerspectiveCamera(24, 340 / 452, 0.1, 50); cam.position.set(0, 0.95, 5.4); cam.lookAt(0, 0.72, 0);
    const p = prev = { r, raf: 0, spin: 0.002, rot: 0.45, obj: null };
    const { obj, clips } = await avatarOf(loadChar, look);
    if (prev !== p) return release(obj);
    p.obj = obj; sc.add(obj);
    const mx = new THREE.AnimationMixer(obj), idle = THREE.AnimationClip.findByName(clips, "idle"); if (idle) mx.clipAction(idle).play();
    const clock = new THREE.Clock();
    const tick = () => { const dt = clock.getDelta(); mx.update(dt); p.rot += p.spin * 60 * dt; obj.rotation.y = p.rot; r.render(sc, cam); p.raf = requestAnimationFrame(tick); };
    tick();
  }
  function wireS2() {
    const redraw = () => { modal.innerHTML = header() + s2(); wireS2(); };
    modal.querySelector(".opts").addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.head) look.head = b.dataset.head; else if (b.dataset.body) look.body = b.dataset.body;
      else if (b.dataset.outfit) look.outfit = +b.dataset.outfit; else if (b.dataset.skin) look.skin = +b.dataset.skin; else return;
      redraw();
    });
    modal.querySelectorAll("[data-rot]").forEach(b => { b.onclick = () => { if (prev) prev.rot += +b.dataset.rot * 0.8; }; });
    modal.querySelector('[data-act="rand"]').onclick = () => { const r = n => Math.floor(Math.random() * n); look = { head: MODELS[r(12)], body: MODELS[r(12)], outfit: r(8), skin: r(4) }; redraw(); };
    modal.querySelector('[data-act="back"]').onclick = () => show(0);
    modal.querySelector('[data-act="next"]').onclick = () => show(2);
    startPreview(); drawThumbs();
  }

  // ---------- S3 選座位（也給換座位用） ----------
  let chips = [], ring = null, saved = null;
  // 只挑畫面上有畫出來的座位（PLAN 是頁面載入時算的；名單在畫面開著時變了，opts 可能多出一座還沒畫的桌島，B7 S1）
  const drawn = new Set(PLAN.seats.map(q => q.code));
  const takenBy = c => mode === "move" && opts.seats.taken[c] === moving ? null : opts.seats.taken[c];   // 換座位：自己現在的位子也能選（B3 G1）
  const usable = c => !!c && drawn.has(c) && !takenBy(c);
  function defaultSeat() {
    if (form.office) { const o = freeOffices().find(usable); return o ? [o, "先幫你選了第一間空的獨立辦公室。想坐別間，點一間空的就好。"] : [null, ""]; }
    const mine = opts.seats.islands.find(s => s.dept === form.dept);
    const f = mine?.seats.find(usable);
    if (f) return [f, `跟 ${form.dept} 坐同一座桌島（桌島 ${mine.id}），先幫你選了第一個空位。`];
    const e = opts.seats.islands.filter(s => !s.dept).flatMap(s => s.seats).find(usable);
    if (e) return [e, `${form.dept} 還沒有桌島，先幫你選了下一座空桌島的第一個位子。想坐別的地方，點一個空位就好。`];
    const any = freeSeats().find(c => !c.startsWith("O-") && usable(c));
    return any ? [any, "先幫你選了第一個空位。"] : [null, ""];
  }
  const selectable = code => usable(code) && (mode === "move" ? true : form.office ? code.startsWith("O-") : !code.startsWith("O-"));
  function hint(code) {
    if (!code) return "";
    const isl = islandOf(code);
    if (isl?.dept && isl.dept !== (mode === "move" ? AGENTS[moving]?.role : form.dept)) return `<p class="warn">這是 ${esc(isl.dept)} 的桌島。</p>`;
    return "";
  }
  function pickSeat() {
    dim.hidden = true; modal.hidden = true; stage.classList.remove("hiring"); stage.classList.add("picking");
    let why = "";
    if (!seat || !selectable(seat)) { [seat, why] = mode === "move" ? [null, ""] : defaultSeat(); }
    else why = "";
    saved ??= { t: controls.target.clone(), p: camera.position.clone(), z: camera.zoom };
    // 換座位、招人勾了「要獨立辦公室」：框住整層樓（樓層中心、zoom 1），北牆、西翼辦公室和 4 座桌島的座位在 375／1280／2560 都看得到（B4 K1、R3 A）。其他新招人維持原本的取景
    const whole = mode === "move" || !!form?.office, F = PLAN.floor, a = camera.right - camera.left, zoom = whole ? 1 : a / 2 / 9.6, cx = whole ? (F.x0 + F.x1) / 2 : 0;
    const cz = whole ? (F.z0 + F.z1) / 2 : (PLAN.islands.at(-1).cz + PLAN.islands[0].cz) / 2;
    const off = camera.position.clone().sub(controls.target);
    controls.target.set(cx, 0, cz); camera.position.copy(controls.target).add(off); camera.zoom = Math.max(1, zoom); camera.updateProjectionMatrix(); controls.update();
    for (const c of chips) c.removeFromParent();
    chips = [];
    for (const q of PLAN.seats.filter(q => !q.code.startsWith("L-"))) {
      const who = takenBy(q.code), el = document.createElement(who ? "div" : "button");
      el.className = "seatchip" + (who ? " taken" : selectable(q.code) ? "" : " no") + (q.code === seat ? " sel" : "");
      el.dataset.code = q.code;
      if (who) el.textContent = `${q.code} ${AGENTS[who]?.name || who}`;
      else { el.type = "button"; el.textContent = q.code === seat ? q.code + " ✓" : q.code; el.disabled = !selectable(q.code); el.setAttribute("aria-label", `座位 ${q.code}`); }
      const o = new CSS2DObject(el); o.position.set(q.at[0], who ? 0.6 : 0.95, q.at[1]); scene.add(o); chips.push(o);
    }
    ring?.removeFromParent();
    if (seat) {
      const q = PLAN.seats.find(x => x.code === seat);
      if (q) {   // 防呆：座位一定在 PLAN 裡（defaultSeat、selectable 都只挑畫出來的）
        ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.6, 40), new THREE.MeshBasicMaterial({ color: 0x4f5dff, transparent: true, opacity: 0.85, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(q.at[0], 0.03, q.at[1]); scene.add(ring);
      }
    }
    const bar = $("#hireBar");
    bar.hidden = mode === "move";
    bar.innerHTML = `<b>＋ 招人</b><ol class="steps">${STEPS.map((t, i) => `<li class="${i < 2 ? "done" : i === 2 ? "on" : ""}">${i < 2 ? "✓ " + t : `${i + 1} ${t}`}</li>`).join("")}</ol>`;
    $("#hireLegend").hidden = false;
    const card = $("#hireSeat"), who = mode === "move" ? AGENTS[moving].name : form.name;
    card.hidden = false;
    card.innerHTML = `<h3>給 ${esc(who)} ${mode === "move" ? "換個座位" : "選個座位"}</h3>
      <div class="code">${seat ? `<b>${esc(seat)}</b><span>${esc(seatName(seat))}</span>` : `<span>點一個空位</span>`}</div>
      ${why ? `<p class="why">${esc(why)}</p>` : ""}${hint(seat)}${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
      <div class="row"><button type="button" class="btn" data-act="back">${mode === "move" ? "取消" : "← 上一步"}</button><button type="button" class="btn primary" data-act="sit"${seat && !busy ? "" : " disabled"}>${busy ? "換座位中…" : "就坐這"}</button></div>`;
    card.querySelector('[data-act="back"]').onclick = () => { err = null; if (mode === "move") close(); else show(1); };
    card.querySelector('[data-act="sit"]').onclick = async () => {
      if (mode !== "move") { err = null; return show(3); }
      busy = true; pickSeat();
      const r = await api("/api/seat", { id: moving, seat });
      busy = false;
      if (r.ok) { const s = state[moving].root.position; sessionStorage.setItem("office-moved", JSON.stringify({ id: moving, from: [s.x, s.z] })); location.reload(); return; }
      err = r.error || "換座位失敗"; await refresh(); pickSeat();
    };
  }
  stage.addEventListener("click", e => {
    const c = e.target.closest(".seatchip"); if (!c || c.disabled || c.classList.contains("taken")) return;
    seat = c.dataset.code; err = null; pickSeat();
  });
  function leavePick() {
    for (const c of chips) c.removeFromParent(); chips = [];
    ring?.removeFromParent(); ring = null;
    stage.classList.remove("picking");
    $("#hireBar").hidden = true; $("#hireLegend").hidden = true; $("#hireSeat").hidden = true;
    if (saved) { controls.target.copy(saved.t); camera.position.copy(saved.p); camera.zoom = saved.z; camera.updateProjectionMatrix(); controls.update(); saved = null; }
    dispatchEvent(new Event("office-camera-restored"));   // 會議那邊再判斷一次要不要拉回全景（meeting-ui B1 H8）
  }
  async function startMove(id) {
    if (!WRITABLE || DEMO) return;
    await refresh(); closeCard();
    mode = "move"; moving = id; seat = null; err = null; form = null; step = 2;
    pickSeat();
  }

  // ---------- S4 確認 ----------
  function s4() {
    const tags = `<span class="lktg">頭 ${modelName(look.head)}</span><span class="lktg">身 ${modelName(look.body)}</span><span class="lktg"><i style="background:${OUTFIT_COLORS[look.outfit]}"></i>${OUTFIT_NAMES[look.outfit]}</span><span class="lktg"><i style="background:${SKIN_TONES[look.skin ?? 1]}"></i>膚色 ${SKIN_NAMES[look.skin ?? 1]}</span>`;
    const back = err?.to === 1 ? "回去改 id" : err?.to === 2 ? "回去選座位" : err?.to === 0 ? "回去改" : "← 上一步";
    return `<div class="hm-b s4"><img class="big" id="s4img" alt="${esc(form.name)} 的外型" width="220" height="260">
      <dl>
        <dt>名字</dt><dd><b>${esc(form.name)}</b> <span class="mut">id：${esc(form.id)}</span></dd>
        <dt>職位</dt><dd>${esc(form.title)}・${esc(form.dept)}</dd>
        <dt>座位</dt><dd><b>${esc(seat)}</b> <span class="mut">${esc(seatName(seat))}</span></dd>
        <dt>外型</dt><dd class="tags">${tags}</dd>
        <dt>負責什麼</dt><dd>${esc(form.does)}</dd>
        ${form.not ? `<dt>不做什麼</dt><dd>${esc(form.not)}</dd>` : ""}${form.soul ? `<dt>個性</dt><dd>${esc(form.soul)}</dd>` : ""}${form.background.trim() ? `<dt>背景</dt><dd>${esc(form.background.trim()).replace(/\n+/g, "<br>")}</dd>` : ""}
      </dl>
      <p class="note">按「招聘」會建立 <code>agents/${esc(form.id)}/</code> 並加進名單。${esc(form.name)} 會先坐到 ${esc(seat)}，身上是灰色的；等 ${esc(GM)} 做完新人訓練，才算上班。</p>
      ${err ? `<p class="err" role="alert">${esc(err.msg)}</p>` : ""}</div>
    <div class="hm-f"><span class="sp"></span><button type="button" class="btn" data-act="back">${back}</button><button type="button" class="btn primary" data-act="hire"${busy ? " disabled" : ""}>${busy ? "建檔中…" : "招聘 " + esc(form.name)}</button></div>`;
  }
  function wireS4() {
    snapshot(loadChar, look, 220, 260, "body").then(u => { const i = modal.querySelector("#s4img"); if (i) i.src = u; });
    modal.querySelector('[data-act="back"]').onclick = async () => { const to = err?.to ?? 2; err = null; if (to === 2) await refresh(); show(to); };
    modal.querySelector('[data-act="hire"]').onclick = async () => {
      busy = true; err = null; show(3);
      const { _idTouched, ...f } = form;
      const r = await api("/api/hire", { ...f, look, seat, office: seat.startsWith("O-") });
      busy = false;
      if (r.ok) { sessionStorage.setItem("office-hired", JSON.stringify({ id: r.id, name: form.name, say: r.say })); location.reload(); return; }
      const msg = r.error || "建檔失敗，什麼都沒改。詳情在 runtime/hire-log.jsonl";
      err = { msg, to: /坐走|座位/.test(msg) ? 2 : /id|已經有/.test(msg) ? 1 : r.status === 400 ? 0 : null };
      show(3);
    };
  }

  // ---------- 載入後：成功彈窗、剛招的人從門口走進來、換座位的人走過去 ----------
  function afterLoad() {
    const door = [0, PLAN.floor.z1 - 0.7];
    for (const [id, a] of Object.entries(AGENTS)) if (a.hiredAt && Date.now() - a.hiredAt < 10_000 && state[id]) { state[id].root.position.set(door[0], 0, door[1]); moveTo(id, "home"); }
    try {
      const m = JSON.parse(sessionStorage.getItem("office-moved") || "null"); sessionStorage.removeItem("office-moved");
      if (m && state[m.id] && !hasWork(m.id)) { state[m.id].root.position.set(m.from[0], 0, m.from[1]); moveTo(m.id, "home"); }   // 有工作的人不起來：直接坐在新位子
      const h = JSON.parse(sessionStorage.getItem("office-hired") || "null"); sessionStorage.removeItem("office-hired");
      if (h) showDone(h);
    } catch { /* sessionStorage 不能用 */ }
  }
  function showDone(h) {
    const d = $("#hireDone");
    d.hidden = false;
    d.innerHTML = `<div class="ok">✓</div><h3 id="hireDoneT">${esc(h.name)} 的資料建好了</h3>
      <p>去 Desktop 跟 ${esc(GM)} 說這句話，他會幫 ${esc(h.name)} 做新人訓練。${esc(h.name)} 在那之前是灰色的。</p>
      <div class="say"><b>「${esc(h.say)}」</b><button type="button" class="btn primary copy" data-copy="${esc(h.say)}">複製</button></div>
      <div class="row"><button type="button" class="btn" data-act="done">知道了</button></div>`;
    d.querySelector('[data-act="done"]').onclick = () => { d.hidden = true; };
  }
  stage.addEventListener("click", e => { const b = e.target.closest(".copy[data-copy]"); if (b) copyText(b.dataset.copy, b); });

  return { startHire, startMove, afterLoad, WRITABLE };
}
