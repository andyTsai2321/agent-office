// 招人畫面（J5 §3、R7 畫面稿）：＋招人 → S1 招人卡 → S2 捏外型 → S3 選座位 → S4 確認 → 成功彈窗；資訊卡的換座位。
// 寫入都走 server 的 /api/hire、/api/seat（要帶 X-Office-Token）。成功後重新載入頁面：team.json 才是準的，
// 剛招的人（hired_at 10 秒內）從門口走進來、成功彈窗用 sessionStorage 帶過去。
import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { MODELS, OUTFIT_COLORS, OUTFIT_NAMES, SKIN_TONES, SKIN_NAMES } from "/layout.mjs";
import { build, paint } from "/avatar.mjs";

const TOKEN = document.querySelector('meta[name="office-token"]')?.content || "";
export const WRITABLE = !!TOKEN;   // OFFICE_READONLY=1 時 server 不給 token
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
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-office-token": TOKEN }, body: JSON.stringify(body) });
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
    refresh().then(() => { btn.disabled = opts.full; btn.title = opts.full ? "辦公室最多 20 人" : "招一個新同事"; }).catch(() => { btn.hidden = true; });
  }
  btn.onclick = () => startHire();

  const freeSeats = () => [...opts.seats.islands.flatMap(s => s.seats), ...opts.seats.offices].filter(c => !opts.seats.taken[c]);
  const freeOffices = () => opts.seats.offices.filter(c => !opts.seats.taken[c]);
  const islandOf = code => opts.seats.islands.find(s => s.seats.includes(code));
  const seatName = code => code.startsWith("O-") ? "獨立辦公室" : `桌島 ${code[0]} · ${islandOf(code)?.dept || "空桌島"}`;
  const nextId = base => { let id = base, k = 2; while (opts.ids.includes(id)) id = `${base}-${k++}`; return id; };

  function roleDefaults(key) {
    const r = opts.roles.find(x => x.key === key), d = opts.roles.find(x => x.key === "_defaults") || {};
    if (!r) return { role: "custom", name: "", id: "", dept: "", title: "", does: "", not: d.not || "", soul: d.soul || "", office: false };
    return { role: r.key, name: "", id: r.key === "cto" ? "cto" : nextId(r.id), dept: r.dept, title: r.title, does: r.does, not: r.not, soul: r.soul, office: r.key === "cto" && freeOffices().length > 0 };
  }
  async function startHire() {
    if (busy) return;
    await refresh();
    if (opts.full) return;
    closeCard(); mode = "hire"; err = null;
    const first = opts.roles.find(r => r.key !== "_defaults");
    form = roleDefaults(first?.key || "custom");
    look = { ...(first?.look || { head: "female-a", body: "female-a", outfit: 0, skin: 1 }) };
    seat = null; show(0);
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
    if (i === 1) wireS2();
    if (i === 3) wireS4();
    modal.querySelector("input, select, button.primary")?.focus();
  }
  function close() {
    stopPreview(); leavePick(); dim.hidden = true; modal.hidden = true; stage.classList.remove("hiring"); moving = null;
    if (ctx.teamDirty?.()) location.reload();   // 開著畫面時名單變了：關掉才重新載入（B6 R1）
  }
  // 名單在畫面開著時變了（別的分頁、總經理的 team-edit）：更新空位和 id；選座位中就重畫座位小卡（PLAN 是載入時的，新開的島不會出現，server 會擋）
  addEventListener("office-team-changed", async () => { await refresh().catch(() => {}); if (step === 2 && !$("#hireSeat").hidden && !busy) pickSeat(); });
  modal.addEventListener("click", e => { if (e.target.closest('[data-act="close"]')) close(); });
  // Esc：彈窗開著，或在選座位中（就算選座卡出問題不見了）都能關掉（B7 S1）
  addEventListener("keydown", e => { if (e.key === "Escape" && (!modal.hidden || stage.classList.contains("picking"))) close(); });

  // ---------- S1 招人卡 ----------
  function idState() {
    const id = form.id;
    if (!ID_RE.test(id)) return [false, "id 只能用小寫英文、數字和 -，2 到 24 字（開頭要是英文）"];
    if (["atlas", "owner"].includes(id)) return [false, `id 不能用 ${id}`];
    if (form.role === "cto" ? id !== "cto" : opts.ids.includes(id)) return [false, form.role === "cto" ? "CTO 的 id 一定是 cto" : `已經有 ${id} 了，換一個 id`];
    return [true, "✓ 可以用（小寫英文、數字、-）"];
  }
  function s1() {
    const roles = opts.roles.filter(r => r.key !== "_defaults"), noOffice = !freeOffices().length;
    const f = (k, label, max, req, area) => `<label class="fld${area ? " wide" : ""}"><span>${label}${req ? '<i class="req">*</i>' : ""}</span>${area
      ? `<textarea data-k="${k}" maxlength="${max}" rows="2">${esc(form[k])}</textarea>` : `<input data-k="${k}" maxlength="${max}" value="${esc(form[k])}" autocomplete="off">`}</label>`;
    const [idOk, idMsg] = idState();
    return `<div class="hm-b s1">
      <label class="fld wide"><span>職位</span><select data-k="role">${roles.map(r => `<option value="${esc(r.key)}"${form.role === r.key ? " selected" : ""}>${esc(r.title)}・${esc(r.dept)}</option>`).join("")}<option value="custom"${form.role === "custom" ? " selected" : ""}>自訂</option></select>
        <small>選「自訂」會清空下面的欄位，「負責什麼」變成必填。</small></label>
      ${f("name", "名字", 24, true)}
      <label class="fld"><span>id<i class="req">*</i></span><input data-k="id" maxlength="24" value="${esc(form.id)}" autocomplete="off" spellcheck="false"${form.role === "cto" ? " readonly" : ""}><small class="${idOk ? "ok" : "bad"}" id="idMsg">${esc(idMsg)}</small></label>
      ${f("dept", "部門", 16, true)}${f("title", "職稱", 32, true)}
      ${f("does", "負責什麼", 120, true, true)}
      ${f("not", "不做什麼", 120, false)}${f("soul", "個性", 200, false)}
      <label class="fld wide office${noOffice ? " off" : ""}"><input type="checkbox" data-k="office"${form.office ? " checked" : ""}${noOffice ? " disabled" : ""}> 要獨立辦公室 <small>（${noOffice ? "4 間都有人，不能勾" : `${freeOffices().map(c => c.replace("-", "")).join("、")} 還空著`}）</small></label>
    </div>
    <div class="hm-f"><span class="err" id="s1err" role="alert"></span><button type="button" class="btn" data-act="close">取消</button><button type="button" class="btn primary" data-act="next">下一步：捏外型 →</button></div>`;
  }
  function wireS1() {
    modal.querySelectorAll("[data-k]").forEach(el => el.addEventListener(el.type === "checkbox" || el.tagName === "SELECT" ? "change" : "input", () => {
      const k = el.dataset.k;
      if (k === "role") { const keep = form.name; form = roleDefaults(el.value); form.name = keep; const r = opts.roles.find(x => x.key === el.value); if (r?.look) look = { ...r.look }; return show(0); }
      form[k] = el.type === "checkbox" ? el.checked : el.value;
      if (k === "name" && form.role === "custom" && !form._idTouched) { form.id = nextId(form.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 24) || ""); modal.querySelector('[data-k="id"]').value = form.id; }
      if (k === "id") form._idTouched = true;
      if (k === "id" || k === "name") { const [ok, msg] = idState(), m = modal.querySelector("#idMsg"); m.textContent = msg; m.className = ok ? "ok" : "bad"; }
      if (k === "office") seat = null;
    }));
    modal.querySelector('[data-act="next"]').onclick = () => {
      const miss = [["name", "名字"], ["dept", "部門"], ["title", "職稱"], ["does", "負責什麼"]].find(([k]) => !String(form[k]).trim());
      const [idOk, idMsg] = idState(), e = modal.querySelector("#s1err");
      if (miss) { e.textContent = `請填「${miss[1]}」`; return modal.querySelector(`[data-k="${miss[0]}"]`).focus(); }
      if (!idOk) { e.textContent = idMsg; return modal.querySelector('[data-k="id"]').focus(); }
      show(1);
    };
  }

  // ---------- S2 捏外型 ----------
  // 預覽：整個頁面共用一個 renderer（換選項時只把它的 canvas 搬進新的版面），舊的人 release()，不會每點一下就多一個 WebGL context（B6 R2）
  let prev = null, pvR = null;
  function stopPreview() { if (prev) { cancelAnimationFrame(prev.raf); if (prev.obj) release(prev.obj); prev = null; } }
  function s2() {
    return `<div class="hm-b s2">
      <div class="pv" id="pvBox"><button type="button" class="rot l" data-rot="-1" aria-label="向左轉">⟲</button><button type="button" class="rot r" data-rot="1" aria-label="向右轉">⟳</button></div>
      <div class="opts">
        <div class="grp"><h4>臉和髮型<span>12 選 1 · ${modelName(look.head)}</span></h4><div class="thumbs heads">${MODELS.map(m => `<button type="button" class="th${m === look.head ? " sel" : ""}" data-head="${m}" aria-label="頭 ${modelName(m)}" aria-pressed="${m === look.head}"><img alt=""></button>`).join("")}</div></div>
        <div class="grp"><h4>身體和服裝款式<span>12 選 1 · ${modelName(look.body)}</span></h4><div class="thumbs bodies">${MODELS.map(m => `<button type="button" class="th${m === look.body ? " sel" : ""}" data-body="${m}" aria-label="身體 ${modelName(m)}" aria-pressed="${m === look.body}"><img alt=""></button>`).join("")}</div></div>
        <div class="grp"><h4>服裝顏色<span>${OUTFIT_NAMES[look.outfit]}</span></h4><div class="dots">${OUTFIT_COLORS.map((c, k) => `<button type="button" class="dot${k === look.outfit ? " sel" : ""}" data-outfit="${k}" style="--d:${c}" aria-label="${OUTFIT_NAMES[k]}" aria-pressed="${k === look.outfit}"></button>`).join("")}</div></div>
        <div class="grp"><h4>膚色<span>${look.skin == null ? "原色" : SKIN_NAMES[look.skin]}</span></h4><div class="dots">${SKIN_TONES.map((c, k) => `<button type="button" class="dot${k === look.skin ? " sel" : ""}" data-skin="${k}" style="--d:${c}" aria-label="${SKIN_NAMES[k]}" aria-pressed="${k === look.skin}"></button>`).join("")}</div></div>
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
  const usable = c => !!c && drawn.has(c) && !opts.seats.taken[c];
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
    const a = camera.right - camera.left, zoom = a / 2 / 9.6, cz = mode === "move" || form?.office ? -3 : (PLAN.islands.at(-1).cz + PLAN.islands[0].cz) / 2;
    const off = camera.position.clone().sub(controls.target);
    controls.target.set(0, 0, cz); camera.position.copy(controls.target).add(off); camera.zoom = Math.max(1, zoom); camera.updateProjectionMatrix(); controls.update();
    for (const c of chips) c.removeFromParent();
    chips = [];
    for (const q of PLAN.seats.filter(q => !q.code.startsWith("L-"))) {
      const who = opts.seats.taken[q.code], el = document.createElement(who ? "div" : "button");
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
  }
  async function startMove(id) {
    if (!WRITABLE || DEMO) return;
    await refresh(); closeCard();
    mode = "move"; moving = id; seat = null; err = null; form = null; step = 2;
    pickSeat();
  }

  // ---------- S4 確認 ----------
  function s4() {
    const tags = `<span class="tg">頭 ${modelName(look.head)}</span><span class="tg">身 ${modelName(look.body)}</span><span class="tg"><i style="background:${OUTFIT_COLORS[look.outfit]}"></i>${OUTFIT_NAMES[look.outfit]}</span><span class="tg"><i style="background:${SKIN_TONES[look.skin ?? 1]}"></i>膚色 ${SKIN_NAMES[look.skin ?? 1]}</span>`;
    const back = err?.to === 1 ? "回去改 id" : err?.to === 2 ? "回去選座位" : err?.to === 0 ? "回去改" : "← 上一步";
    return `<div class="hm-b s4"><img class="big" id="s4img" alt="${esc(form.name)} 的外型" width="220" height="260">
      <dl>
        <dt>名字</dt><dd><b>${esc(form.name)}</b> <span class="mut">id：${esc(form.id)}</span></dd>
        <dt>職位</dt><dd>${esc(form.title)}・${esc(form.dept)}</dd>
        <dt>座位</dt><dd><b>${esc(seat)}</b> <span class="mut">${esc(seatName(seat))}</span></dd>
        <dt>外型</dt><dd class="tags">${tags}</dd>
        <dt>負責什麼</dt><dd>${esc(form.does)}</dd>
        ${form.not ? `<dt>不做什麼</dt><dd>${esc(form.not)}</dd>` : ""}${form.soul ? `<dt>個性</dt><dd>${esc(form.soul)}</dd>` : ""}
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
