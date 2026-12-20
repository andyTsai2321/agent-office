// 會議室畫面（meeting-ui；規格 J1、設計師 R1 方向 A）：大面板疊在 3D 上，左邊清單＋「發起會議」，右邊是那一場。
// 狀態：召集中 → 進行中 → 待批准 → 開工中 → 完成；隨時可能變成已結束。資料都從 server 讀（/api/meetings、/api/meeting?run=）。
// 寫入（發起、改計畫、批准並開工、結束會議）走 /api/meeting/*，token 在 HttpOnly cookie，瀏覽器自動帶；OFFICE_READONLY 時這四個按鈕都不出現。
// 安全（B1 H3）：這一頁拿著寫入 token，所有動態文字一律 esc() 或 textContent；plan.md 用 <pre> 顯示原字，不轉 Markdown。
// 句子（B2 N4）：「開會：…」「開工：…」只在按下去的那一刻顯示（這次回應的 say），重新整理後不再出現可以複製的句子。
// ?demo：資料是假的，寫入只改記憶體，不打任何 API（R22）。
import { copyText } from "/hire-ui.mjs";
import { resultsOf } from "/results.mjs";

const CAN_WRITE = document.querySelector('meta[name="office-writable"]')?.content || "";   // 只是「能不能寫」：真正的 token 在 HttpOnly cookie（A1）
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// 從 JSON 來的數字一律先轉成數字再顯示（B3 M1：plan.json 的 minutes 是 LLM 寫的，可能是字串）
const mins = t => Number.isInteger(t?.minutes) ? t.minutes : "";
const ST_CLS = { 召集中: "call", 進行中: "live", 等你意見: "pend", 已決議: "go", 待批准: "pend", 開工中: "go", 完成: "done", 已結束: "end" };
const ROLE_LABEL = { 開場: "開場", 發言: "發言", 追問: "追問", 整理: "結論", 老闆: "老闆", 統整: "統整", 請示: "請你給意見", 決議: "決議" };
const ACTIVE = new Set(["召集中", "進行中", "等你意見", "待批准", "開工中"]);
const isActive = m => ACTIVE.has(m.status) || (m.status === "已決議" && m.todos > 0);   // 決議有待辦：還要寫計畫、批准；沒有待辦就是結束了
const REPLY_MAX = 1000;   // 等你意見的回覆文字上限（跟 meeting.mjs 的 REPLY_TEXT_MAX 一樣）
const MTG_TITLE_MAX = 30, GOAL_MAX = 800, WHY_MAX = 30, TITLE_MAX = 40, MANY_PEOPLE = 6, WAIT_WARN_MIN = 30, START_WAIT_MIN = 2;   // 會議不限人數（老闆 2026-11-11），6 位以上提醒 token；按開始會議 2 分鐘還沒開 → 提示貼句子   // J2：會議標題 ≤ 30、想要什麼 ≤ 800；TITLE_MAX 是計畫表的任務名
const CSS = `
#mtg{--bad:#d64545;position:fixed;inset:0;z-index:40;font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang TC","Noto Sans TC",sans-serif;color:var(--text)}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) #mtg{--bad:#ff7a7a}}
:root[data-theme="dark"] #mtg{--bad:#ff7a7a}
#mtg[hidden],#mtg [hidden]{display:none!important}
#mtg *{box-sizing:border-box}
#mtg button,#mtg input,#mtg select,#mtg textarea{font:inherit;color:inherit}
#mtg .m-scrim{position:absolute;inset:0;background:rgba(13,15,19,.55)}
#mtg .m-modal{position:absolute;top:60px;left:50%;transform:translateX(-50%);width:min(1200px,calc(100vw - 48px));bottom:24px;display:grid;grid-template-columns:300px minmax(0,1fr);background:var(--panel);border:1px solid var(--line);border-radius:18px;box-shadow:0 16px 48px rgba(16,24,40,.25);overflow:hidden}
#mtg .m-left{border-right:1px solid var(--line);padding:16px 12px;display:flex;flex-direction:column;min-height:0;overflow:auto}
#mtg .m-ttl{display:flex;align-items:center;justify-content:space-between;font-weight:800;font-size:16px;padding:2px 6px 12px}
#mtg .m-right{display:flex;flex-direction:column;min-height:0}
#mtg .m-muted{color:var(--muted)}
#mtg .m-av{width:30px;height:30px;border-radius:50%;background:var(--c,#6b7280);color:#fff;display:grid;place-items:center;font-weight:700;font-size:12px;flex:none}
#mtg .m-av.sm{width:22px;height:22px;font-size:9.5px}
#mtg .m-pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;padding:2px 9px;border-radius:999px;white-space:nowrap;background:color-mix(in srgb,var(--pc) 14%,transparent);color:var(--pc)}
#mtg .m-pill i{width:6px;height:6px;border-radius:50%;background:var(--pc)}
#mtg .st-call,#mtg .st-done,#mtg .st-end{--pc:var(--muted)} #mtg .m-askc,#mtg .m-ln.ask2{color-scheme:light} #mtg .st-live{--pc:var(--ok)} #mtg .st-pend{--pc:var(--bad)} #mtg .st-go{--pc:var(--accent)}
#mtg .m-role{font-size:11px;padding:1px 7px;border-radius:6px;background:var(--panel-2);border:1px solid var(--line);color:var(--muted)}
#mtg .m-btn{border:1px solid var(--line);background:var(--panel-2);border-radius:9px;padding:7px 14px;font-weight:600;font-size:13px;cursor:pointer;white-space:nowrap}
#mtg .m-btn.pri{background:var(--accent);border-color:var(--accent);color:#fff}
#mtg .m-btn.danger{color:var(--bad)}
#mtg .m-taskbtn{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-decoration:underline dotted} #mtg tr.task[data-open]{cursor:pointer} #mtg tr.task[data-open]:hover td{background:var(--panel-2)}
#mtg .m-btn[disabled]{opacity:.45;cursor:not-allowed}
#mtg .m-x{width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:var(--panel-2);cursor:pointer;font-size:16px;line-height:1;flex:none}
#mtg .m-f{width:100%;background:var(--panel-2);border:1px solid var(--line);border-radius:8px;padding:7px 10px}
#mtg .m-f.bad{border-color:var(--bad)}
#mtg .m-err{color:var(--bad);font-size:12px}
#mtg .m-new{margin:4px 0 12px;display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:9px;border-radius:10px;border:1px dashed color-mix(in srgb,var(--accent) 55%,var(--line));background:color-mix(in srgb,var(--accent) 7%,transparent);color:var(--accent);font-weight:700;cursor:pointer}
#mtg .m-new.on{border-style:solid;background:color-mix(in srgb,var(--accent) 16%,transparent)}
#mtg .m-sep{font-size:11.5px;color:var(--muted);margin:14px 12px 6px}
#mtg .m-mi{display:block;width:100%;text-align:left;border:1px solid transparent;background:none;border-radius:10px;padding:10px 12px;cursor:pointer;margin-bottom:4px}
#mtg .m-mi:hover{background:var(--panel-2)}
#mtg .m-mi.on{background:var(--panel-2);border-color:var(--line);box-shadow:inset 3px 0 0 var(--accent)}
#mtg .m-mi .t{font-weight:600;display:block;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mtg .m-mi .m{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--muted)}
#mtg .m-hd{display:flex;align-items:flex-start;gap:12px;padding:18px 20px 12px;border-bottom:1px solid var(--line)}
#mtg .m-hd .tt{flex:1;min-width:0}
#mtg .m-hd h2{font-size:18px;margin:0 0 4px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;overflow-wrap:anywhere}
#mtg .m-hd .sub{font-size:12.5px;color:var(--muted);display:flex;gap:6px 14px;flex-wrap:wrap;align-items:center}
#mtg .m-hd .act{display:flex;gap:10px;align-items:center}
#mtg .m-hd .sub>span{display:inline-flex;align-items:center;gap:6px}
#mtg .m-back{display:none}
#mtg .m-body{flex:1;overflow:auto;padding:14px 20px 20px}
#mtg details.m-doc{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:12px;background:var(--panel-2)}
#mtg details.m-doc summary{cursor:pointer;font-weight:600;font-size:13px}
#mtg details.m-doc ul{margin:8px 0 2px;padding-left:18px;color:var(--muted);font-size:13px}
#mtg pre.m-md{white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;margin:8px 0 2px}
#mtg .m-ln{display:flex;gap:12px;padding:10px 4px;border-bottom:1px solid color-mix(in srgb,var(--line) 60%,transparent)}
#mtg .m-ln .b{flex:1;min-width:0}
#mtg .m-ln .h{display:flex;align-items:center;gap:8px;margin-bottom:2px;flex-wrap:wrap}
#mtg .m-ln .h .tk{margin-left:auto;font-size:12px;color:var(--muted)}
#mtg .m-ln .tx{white-space:pre-wrap;overflow-wrap:anywhere}
#mtg .m-ln.sum .tx{background:color-mix(in srgb,var(--accent) 10%,transparent);border:1px solid color-mix(in srgb,var(--accent) 35%,transparent);border-radius:10px;padding:8px 12px;margin-top:4px}
#mtg .m-ln.sum .m-role{background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent);border-color:transparent;font-weight:700}
#mtg .m-speak{margin-top:6px;border-top:1px dashed var(--line);padding-top:4px}
#mtg .m-dot{width:7px;height:7px;border-radius:50%;background:var(--ok);display:inline-block}
#mtg .m-rd{margin:14px 0 4px;font-size:12px;font-weight:700;color:var(--muted);display:flex;align-items:center;gap:8px}#mtg .m-rd::after{content:"";flex:1;border-top:1px solid var(--line)}
#mtg .m-ln.sum2{border:1px solid color-mix(in srgb,var(--accent) 35%,transparent);background:color-mix(in srgb,var(--accent) 7%,transparent);border-radius:12px;padding:10px}
#mtg .m-ln.ask2{border:1px solid #f3c969;background:#fff8e1;border-radius:12px;padding:10px;color:#3d2c00}#mtg .m-ln.own{border-left:3px solid var(--text);padding-left:8px}
#mtg .m-ln.dec{border:1px solid color-mix(in srgb,var(--ok) 45%,transparent);background:color-mix(in srgb,var(--ok) 8%,transparent);border-radius:12px;padding:10px}
#mtg .m-askc{border:2px solid #f0b429;background:#fff8e1;color:#3d2c00;border-radius:14px;padding:14px 16px;margin-bottom:14px}
#mtg .m-askc h3{margin:0 0 8px;font-size:16px}#mtg .m-askc dt{font-size:12px;font-weight:700;color:#7a5600;margin-top:8px}#mtg .m-askc dd{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-wrap}
#mtg .m-askc ol{margin:4px 0 0;padding-left:20px}#mtg .m-askhint{margin-top:10px;font-size:13px;font-weight:700}
#mtg .m-reply{margin-top:12px;border-top:1px dashed #e0b44c;padding-top:12px}#mtg .m-reply h4{margin:0 0 8px;font-size:14px}
#mtg .m-ropts{display:flex;flex-wrap:wrap;gap:8px}#mtg .m-ropt{min-height:40px;padding:8px 14px;border-radius:10px;border:1px solid #d9a92c;background:#fff;color:#3d2c00;font:inherit;font-size:14px;cursor:pointer;text-align:left}
#mtg .m-ropt[aria-pressed="true"]{background:#3d2c00;border-color:#3d2c00;color:#fff}#mtg .m-ropt.again{border-style:dashed}
#mtg .m-ropt:focus-visible,#mtg .m-rtext:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
#mtg .m-rlbl{display:block;margin:10px 0 4px;font-size:12px;font-weight:700;color:#7a5600}#mtg .m-rtext{width:100%;box-sizing:border-box;min-height:72px;padding:8px 10px;border:1px solid #d9a92c;border-radius:10px;font:inherit;font-size:14px;background:#fff;color:#3d2c00;resize:vertical}
#mtg .m-rrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px}#mtg .m-rcnt{font-size:12px;color:#7a5600}#mtg .m-rerr{color:#b42318;font-weight:700;font-size:13px;margin-top:6px}
#mtg .m-rsent{margin-top:12px;border-top:1px dashed #e0b44c;padding-top:12px}#mtg .m-rsent .m-rwhat{margin:6px 0 0;padding:8px 10px;background:#fff;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere}
#mtg .m-rlate{margin-top:8px;color:#b45309;font-weight:700;font-size:13px}
#mtg .m-decc{border:1px solid color-mix(in srgb,var(--ok) 45%,transparent);background:color-mix(in srgb,var(--ok) 7%,transparent);border-radius:14px;padding:14px 16px;margin-bottom:14px}
/* 會議成果卡「開完會，交給你這些」（office-polish §3）：暖白卡、一人一張，最後一張等你決定（琥珀邊；沒事或已結束是灰的） */
#mtg .m-res{margin-bottom:14px}#mtg .m-res h3{margin:0 0 8px;font-size:15px}#mtg .m-res h3 small{font-size:12px;font-weight:500;color:var(--muted);margin-left:6px}
#mtg .m-res-g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#mtg .m-rc{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--panel);min-width:0;display:grid;gap:6px;align-content:start}
#mtg .m-rc header{display:flex;align-items:center;gap:8px;min-width:0}#mtg .m-rc header b{font-size:14px}#mtg .m-rc header span{font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mtg .m-rc .ab{margin-left:auto;font-style:normal;font-size:11px;font-weight:700;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:0 7px;white-space:nowrap}
#mtg .m-rc ul{margin:0;padding:0;list-style:none;display:grid;gap:4px}#mtg .m-rc li{display:flex;gap:6px;align-items:baseline;font-size:13px;min-width:0}#mtg .m-rc li .tt{min-width:0;overflow-wrap:anywhere}#mtg .m-rc li .m-tstat{margin-left:auto;white-space:nowrap;font-size:12px}
#mtg .m-rc p{margin:0;font-size:13px;overflow-wrap:anywhere}#mtg .m-rc p small{display:block;font-size:11.5px;font-weight:700;color:var(--muted)}
#mtg .m-rc .more{justify-self:start;font:inherit;font-size:12px;color:var(--accent);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
#mtg .m-rc .full{font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto;border-top:1px dashed var(--line);padding-top:6px}
#mtg .m-rc.dec{border-color:#f59e0b;background:color-mix(in srgb,#f59e0b 9%,var(--panel))}#mtg .m-rc.dec.calm{border-color:var(--line);background:var(--panel-2)}
#mtg .m-rc.dec h4{margin:0;font-size:13.5px}#mtg .m-rc.dec .m-btn{justify-self:start}
@media (max-width:600px){#mtg .m-res-g{grid-template-columns:minmax(0,1fr)}}
#mtg .m-decc h3{margin:0 0 6px;font-size:15px}#mtg .m-decc dt{font-size:12px;font-weight:700;color:var(--muted);margin-top:8px}#mtg .m-decc dd{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-wrap}#mtg .m-decc ul{margin:2px 0 0;padding-left:20px}
#mtg .m-rnd{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;border-radius:999px;padding:2px 10px;background:var(--panel-2);margin-bottom:10px}
#mtg .m-concl{border-radius:12px;padding:12px 14px;background:color-mix(in srgb,var(--accent) 9%,transparent);border:1px solid color-mix(in srgb,var(--accent) 30%,transparent);margin-bottom:12px}
#mtg .m-concl small{display:block;color:var(--accent);font-weight:700;font-size:11.5px;margin-bottom:2px}
#mtg .m-concl p{margin:0;font-weight:600;overflow-wrap:anywhere}
#mtg table.m-plan{width:100%;border-collapse:separate;border-spacing:0 6px}
#mtg table.m-plan th{font-size:11.5px;color:var(--muted);font-weight:600;text-align:left;padding:0 6px}
#mtg table.m-plan td{padding:0 4px;vertical-align:middle}
#mtg table.m-plan td.id{font-weight:700;color:var(--muted);width:30px;font-size:12px}
#mtg .m-dep{display:flex;gap:4px;flex-wrap:wrap;align-items:center;min-height:34px;border:1px solid var(--line);background:var(--panel-2);border-radius:8px;padding:3px 6px;font-size:12px}
#mtg .m-dep select{border:0;background:none;padding:0 2px;font-size:12px;width:auto}
#mtg .m-chip{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:1px 6px;font-size:11.5px;font-weight:600;display:inline-flex;gap:4px;align-items:center}
#mtg .m-chip button{border:0;background:none;padding:0;cursor:pointer;color:var(--muted)}
#mtg .m-free{color:var(--ok);font-weight:600}
#mtg .m-min{display:flex;align-items:center;gap:4px} #mtg .m-min input{width:64px;text-align:right}
#mtg tr.changed td:first-child{box-shadow:inset 3px 0 0 var(--warn)}
#mtg tr.bad .m-f,#mtg tr.bad .m-dep{border-color:var(--bad)}
#mtg tr.rowerr td{padding:0 6px 2px 40px}
#mtg .m-del{border:0;background:none;color:var(--muted);cursor:pointer;font-size:16px;width:28px;height:28px;border-radius:6px}
#mtg .m-del[disabled]{opacity:.3;cursor:not-allowed}
#mtg .m-tstat{font-size:12px;font-weight:600;white-space:nowrap}
#mtg .m-bar{display:flex;align-items:center;gap:10px;padding:12px 20px;border-top:1px solid var(--line);background:var(--panel);flex-wrap:wrap}
#mtg .m-bar .info{flex:1;font-size:12.5px;color:var(--muted);min-width:180px}
#mtg .m-bar .info b{color:var(--text)}
#mtg .m-bar .warnmsg{color:var(--warn);font-weight:600}
#mtg .m-bar .errmsg{color:var(--bad);font-weight:600}
#mtg .m-copy{border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--panel-2);margin-bottom:14px}
#mtg .m-copy .q{display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap}
#mtg .m-copy code{flex:1;min-width:0;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:9px 12px;overflow-wrap:anywhere}
#mtg .m-okh{display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px}
#mtg .m-okh .ck{width:22px;height:22px;border-radius:50%;background:var(--ok);color:#fff;display:grid;place-items:center;font-size:13px}
#mtg .m-form{display:grid;gap:18px;max-width:760px}
#mtg .m-lb{display:flex;justify-content:space-between;gap:8px;font-weight:600;font-size:13px;margin-bottom:6px}
#mtg .m-ppl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
#mtg .m-pp{border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:grid;grid-template-columns:auto auto 1fr;gap:4px 10px;align-items:center;background:var(--panel)}
#mtg .m-pp.on{border-color:color-mix(in srgb,var(--accent) 60%,var(--line));background:color-mix(in srgb,var(--accent) 6%,var(--panel))}
#mtg .m-pp.off{opacity:.45}
#mtg .m-pp .why{grid-column:2/4}
#mtg .m-pp small{font-size:11.5px;color:var(--muted)}
#mtg .m-hint{font-size:12px;color:var(--muted)}
#mtg .m-lk{color:var(--accent);font-weight:600;background:none;border:0;padding:0;cursor:pointer}
#mtg .m-empty{display:grid;place-items:center;height:100%;text-align:center;padding:40px}
#mtg .m-empty h3{margin:0 0 6px;font-size:18px}
#mtg .m-empty ol{text-align:left;display:inline-grid;gap:6px;margin:18px 0 22px;padding-left:20px;color:var(--muted)}
#mtg .m-dlg{position:absolute;inset:0;display:grid;place-items:center;background:rgba(13,15,19,.35);z-index:2}
#mtg .m-dlg .box{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px 20px;width:min(440px,calc(100vw - 32px));box-shadow:0 16px 48px rgba(16,24,40,.25)}
#mtg .m-dlg h3{margin:0 0 8px;font-size:16px}
#mtg .m-dlg .row{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
#mtg .m-gform{gap:16px;max-width:none}
#mtg .m-hostrow{display:flex;align-items:flex-start;gap:10px}
#mtg .m-bubble{flex:1;min-width:0;background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:8px 12px}
#mtg .m-bubble small{display:block;color:var(--muted);font-size:11.5px}
#mtg .m-seg{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#mtg .m-seg button{border:1px solid var(--line);background:var(--panel-2);border-radius:8px;padding:5px 12px;font-weight:600;cursor:pointer;color:var(--muted)}
#mtg .m-seg button.on{background:color-mix(in srgb,var(--accent) 14%,var(--panel));color:var(--accent);border-color:var(--accent)}
#mtg .m-seg select{width:auto}
#mtg .m-cnt{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;font-weight:500}
#mtg .m-cnt.over{color:var(--bad);font-weight:700}
#mtg .m-depts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
#mtg .m-dept{display:grid;grid-template-columns:96px minmax(0,1fr) auto;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--panel)}
#mtg .m-dept .dn{display:flex;flex-direction:column;font-size:13px;overflow-wrap:anywhere}
#mtg .m-dept .dm{display:flex;flex-wrap:wrap;gap:6px}
#mtg .m-chip2{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--panel-2);border-radius:999px;padding:2px 10px 2px 3px;font-size:13px;font-weight:600;cursor:pointer;color:var(--text)}
#mtg .m-chip2.on{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,var(--panel))}
#mtg .m-chip2.lock small{font-size:10.5px;color:var(--accent);border:1px solid var(--accent);border-radius:5px;padding:0 4px}
#mtg .m-chip2[disabled]{cursor:not-allowed}
#mtg .m-chip2[disabled]:not(.on){opacity:.38}
#mtg .m-chip2.new{border-style:dashed}
#mtg .m-all{border:0;background:none;color:var(--accent);font-weight:600;font-size:12.5px;cursor:pointer;white-space:nowrap}
#mtg .m-all[disabled]{opacity:.45;cursor:not-allowed}
#mtg .m-other .m-depts{margin-top:8px}
#mtg .m-whyrow{display:grid;grid-template-columns:80px 1fr;gap:8px;align-items:center;margin-bottom:6px;font-size:13px}
#mtg .m-who{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
#mtg .m-who .m-chip2{cursor:default}
#mtg .m-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}
#mtg .m-step{border:1px solid var(--line);border-radius:10px;padding:8px 12px;display:flex;flex-direction:column;font-size:12.5px;color:var(--muted)}
#mtg .m-step b{color:var(--text)}
#mtg .m-step.on{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 8%,var(--panel))}
#mtg .m-endrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#mtg .m-startrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px}
#mtg .m-start{font-size:15px;padding:10px 20px}
#mtg .m-start.ready{background:var(--ok);border-color:var(--ok);box-shadow:0 0 0 4px color-mix(in srgb,var(--ok) 25%,transparent)}
#mtg .m-startst{display:flex;align-items:center;gap:8px;margin-top:12px;font-weight:700}
#mtg .m-dotw{width:9px;height:9px;border-radius:50%;background:var(--accent);animation:mtgPulse 1.4s ease-in-out infinite}
@keyframes mtgPulse{50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){#mtg .m-dotw{animation:none}}
#mtg .m-late{margin-top:8px;color:#b45309;font-weight:600;font-size:13px}
#mtg .m-saydoc{margin-top:12px}
#mtg .m-many{margin:2px 0 6px;color:#b45309}
@media (max-width:959px){
  #mtg .m-ropts{flex-direction:column} #mtg .m-ropt{width:100%;min-height:44px} #mtg .m-rrow .m-btn{flex:1;min-height:44px}
  #mtg .m-modal{top:12px;bottom:12px;width:calc(100vw - 24px);grid-template-columns:minmax(0,1fr);border-radius:14px}
  #mtg .m-modal.detail .m-left{display:none}
  #mtg .m-modal:not(.detail) .m-right{display:none}
  #mtg .m-back{display:inline-flex}
  #mtg .m-hd{flex-wrap:wrap;padding:12px 14px;gap:8px 10px}
  #mtg .m-hd .act{margin-left:auto}
  #mtg .m-hd .tt{order:3;flex-basis:100%}
  #mtg .m-body{padding:12px 14px 16px}
  #mtg .m-ppl{grid-template-columns:minmax(0,1fr)}
  #mtg .m-depts,#mtg .m-steps{grid-template-columns:minmax(0,1fr)}
  #mtg .m-dept{grid-template-columns:minmax(0,1fr) auto}
  #mtg .m-dept .dm{grid-column:1/-1;grid-row:2}
  #mtg .m-gbar{position:sticky;bottom:0}
  #mtg .m-bar .info{flex:1 1 100%;min-width:0}
  #mtg .m-bar .m-btn{flex:1}
  #mtg .m-scrim{background:var(--bg)}
  #mtg table.m-plan,#mtg table.m-plan tbody,#mtg table.m-plan tr,#mtg table.m-plan td{display:block;width:100%}
  #mtg table.m-plan thead{display:none}
  #mtg table.m-plan tr.task{border:1px solid var(--line);border-radius:12px;padding:8px 10px;margin-bottom:8px}
  #mtg table.m-plan td{padding:3px 0}
  #mtg table.m-plan td.id{width:auto}
  #mtg tr.rowerr td{padding:0 0 6px}
  #mtg .m-bar{padding:10px 14px}
}`;

// ---------- ?demo 的假資料：5 種狀態各一場（R22） ----------
function demoData(gm) {
  const t = (who, role, text, total, check) => ({ who, role, text, tokens: { total }, tokens_source: "session", ...(check ? { check } : {}) });
  const people = ids => ids.map(id => ({ id, task: `M1-${id}`, state: "submitted", speaking: false, submitted: true }));
  const tasks = [
    { id: "T1", owner: "mkt", title: "寫首屏文案與按鈕字", depends_on: [], minutes: 30, tier: "🟡", acceptance: ["三組標題可選"] },
    { id: "T2", owner: "design", title: "首頁主圖與按鈕視覺", depends_on: ["T1"], minutes: 60, tier: "🟡", acceptance: ["兩個尺寸的主圖"] },
    { id: "T3", owner: "dev", title: "做候補名單頁（表單寫試算表）", depends_on: ["T2"], minutes: 120, tier: "🟡", acceptance: ["送出會寫進試算表"] },
    { id: "T4", owner: "qa", title: "上線前測試三項", depends_on: ["T3"], minutes: 45, tier: "🟡", acceptance: ["手機、桌機、送出"] }];
  const lines = [
    t("atlas", "開場", "兩週內上線候補名單頁。請 Noah、Ivy、Ben、Kim 各說自己負責什麼、需要先拿到什麼。", 1240),
    t("mkt", "發言", "我負責：首屏文案與按鈕字\n我不做：視覺\n我需要先拿到：無\n我交出去的東西：copy.md\n風險：標題太長\n大小：30 分\n依據：README.md", 980, "ok"),
    t("design", "發言", "我負責：主圖與按鈕\n我不做：文案\n我需要先拿到：mkt 的 copy.md\n我交出去的東西：hero.png\n風險：無\n大小：60 分\n依據：README.md", 1120, "ok")];
  const plan = (o = {}) => ({ approved: false, approved_via: null, approved_at: null, approved_rev: null, rev: 2, summary: "照順序做：文案 → 視覺 → 頁面 → 測試，共四件；Noah 現在就能開始。", md: "# 候補名單頁計畫\n\n| 任務 | 負責 |\n|---|---|\n| T1 | mkt |\n\n待老闆決定：上線日期。", tasks: structuredClone(tasks), next: null, ...o });
  const base = { why: { mkt: "寫文案", design: "做視覺", dev: "做頁面", qa: "測試" }, reads: ["README.md"], opening: "", ended_at: null, ended_by: null };
  const M = [
    { ...base, run_id: "demo-call", title: "電子報主題", goal: "下個月的電子報主題", say: "開會：照 runtime/runs/demo-call/meeting/request.json 開（2026-11-09T05:00:00.000Z）", host: "owner", status: "召集中", created_at: "2026-11-09T05:00:00.000Z", people: people(["mkt", "admin"]).map(p => ({ ...p, state: null, submitted: false })), lines: [], plan: null, opening: "想定下個月電子報的三個主題" },
    { ...base, run_id: "demo-live", title: "候補名單頁上線", goal: "兩週內上線候補名單頁", host: "atlas", status: "進行中", created_at: "2026-11-09T05:20:00.000Z",
      people: [...people(["mkt", "design"]), { id: "dev", task: "M1-dev", state: "sent", speaking: true, submitted: false }, { id: "qa", task: "M1-qa", state: "sent", speaking: true, submitted: false }],
      lines: [...lines, t("product", "發言", "我負責：需求\n（這一句格式不完整）", 400, "不合格：缺「我不做」")], plan: null },
    { ...base, run_id: "demo-pending", title: "首頁換字體", goal: "首頁改版要不要換字體", host: "atlas", status: "待批准", created_at: "2026-11-08T08:00:00.000Z", people: people(["mkt", "design", "dev", "qa"]),
      lines: [...lines, t("atlas", "整理", "計畫 4 件：T1 mkt、T2 design（等 T1）、T3 dev（等 T2）、T4 qa（等 T3）", 2560)], plan: plan() },
    { ...base, run_id: "demo-go", title: "十一月行銷節奏", goal: "十一月行銷節奏", host: "atlas", status: "開工中", created_at: "2026-11-06T02:00:00.000Z", people: people(["mkt", "design", "dev"]), lines,
      plan: plan({ approved: true, approved_via: "web", approved_at: "2026-11-06T03:00:00.000Z", approved_rev: 2, rev: 3 }) },
    { ...base, run_id: "demo-end", title: "要不要做 App 版", goal: "要不要做 App 版", host: "atlas", status: "已結束", created_at: "2026-11-03T02:00:00.000Z", ended_at: "2026-11-03T03:00:00.000Z", ended_by: "web", people: people(["dev", "cto"]), lines: lines.slice(0, 2), plan: null },
  ];
  for (const m of M) if (m.plan) m.plan.next = demoNext(m.plan);
  return M;
}
// 跟 meeting.mjs 的 nextTasks 一樣的規則（示範資料沒有帳本：開工中的第一件當作進行中）
function demoNext(plan) {
  const out = { approved: plan.approved, ready: [], waiting: [], running: [], done: [], stuck: [] };
  for (const t of plan.tasks) {
    if (plan.approved && t.id === "T1") { out.running.push({ id: t.id, owner: t.owner, state: "sent" }); continue; }
    if (!t.depends_on.length) (plan.approved ? out.ready : out.waiting).push({ id: t.id, owner: t.owner, title: t.title, on: [], why: "還沒批准" });
    else out.waiting.push({ id: t.id, owner: t.owner, on: t.depends_on.map(d => ({ id: d, owner: plan.tasks.find(x => x.id === d)?.owner, state: "還沒派" })), why: "等上游" });
  }
  return out;
}
// 前端先擋一次依賴繞圈（server 還會再驗）：回傳在圈上的任務 id
function cycleOf(tasks) {
  const deps = Object.fromEntries(tasks.map(t => [t.id, t.depends_on]));
  const reaches = (from, to, seen = new Set()) => (deps[from] || []).some(d => d === to || (!seen.has(d) && (seen.add(d), reaches(d, to, seen))));
  return tasks.filter(t => reaches(t.id, t.id)).map(t => t.id);
}

export function initMeeting(ctx) {
  const { AGENTS, GM, DEMO, staff, hasSession, startHire, onChange = () => {}, onSent = () => {}, openTask = null, seated = () => ({ n: 0, total: 0 }) } = ctx;
  const WRITABLE = DEMO || !!CAN_WRITE;   // 示範模式：按鈕照樣出現，但只改記憶體
  document.head.insertAdjacentHTML("beforeend", `<style id="mtg-css">${CSS}</style>`);
  const root = document.createElement("div");
  root.id = "mtg"; root.hidden = true; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "會議室");
  root.innerHTML = `<div class="m-scrim" data-act="close"></div><div class="m-modal"><div class="m-left"></div><div class="m-right"></div></div><div class="m-dlg" hidden></div>`;
  document.body.appendChild(root);
  const $ = s => root.querySelector(s), modal = $(".m-modal");
  const demo = DEMO ? demoData(GM) : null;
  let list = [], sel = null, view = null, draft = null, errs = {}, barMsg = "", form = null, formErr = {}, dialog = null, pollT = null;
  const replyDraft = {}, replyErr = {}, replyEdit = new Set();   // 等你意見的回覆（老闆 2026-11-14）：run → { pick: 選項序號 | "again" | null, text }；送出後想改 → replyEdit
  const say = {};   // run → 這次按下去拿到的句子（只在這個頁面、這一次顯示；B2 N4）
  // 審查 B4 P1：這台瀏覽器發起的會議（localStorage 記 run id）才直接顯示開會句子；別的召集中會議先問「是你發起的嗎？」。不是安全機制，只是提醒
  const MINE_KEY = "mtg-mine";
  const mine = () => { try { return JSON.parse(localStorage.getItem(MINE_KEY) || "[]"); } catch { return []; } };
  const addMine = id => { try { localStorage.setItem(MINE_KEY, JSON.stringify([...new Set([...mine(), id])].slice(-50))); } catch {} };
  const confirmed = new Set();
  const reqSay = {};
  const startErr = {};   // run → 按開始會議失敗的原因（顯示在按鈕下面）
  const openCards = new Set();   // 成果卡「看全文」展開的（run:id）：輪詢重畫時套回（B1 N2）

  // ---------- 名字、頭像 ----------
  const nameOf = id => id === "owner" ? "你" : id === "atlas" ? GM : AGENTS[id]?.name || id;
  const titleOf = id => id === "owner" ? "老闆" : id === "atlas" ? "總經理" : AGENTS[id]?.title || "";
  const av = (id, sm) => `<span class="m-av${sm ? " sm" : ""}" style="--c:${esc(AGENTS[id]?.color || (id === "owner" ? "#3a3d44" : "#6b7280"))}" aria-hidden="true">${esc(id === "owner" ? "你" : AGENTS[id]?.m || [...nameOf(id)][0])}</span>`;
  const pill = st => `<span class="m-pill st-${ST_CLS[st] || "end"}"><i></i>${esc(st)}</span>`;
  const fmt = iso => { const d = new Date(iso); return isNaN(d) ? "" : `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

  // ---------- 讀資料 ----------
  async function loadList() {
    if (DEMO) list = demo.map(m => ({ run_id: m.run_id, title: m.title, goal: m.goal, created_at: m.created_at, people_count: m.people.length, status: m.status }));
    else try { list = await (await fetch("/api/meetings", { cache: "no-store" })).json() || []; } catch {}
  }
  async function loadView() {
    if (!sel || sel === "new") { view = null; return; }
    if (DEMO) { view = structuredClone(demo.find(m => m.run_id === sel) || null); return; }
    try { const r = await fetch(`/api/meeting?run=${encodeURIComponent(sel)}`, { cache: "no-store" }); view = r.ok ? await r.json() : null; } catch {}
  }
  async function api(url, body) {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, ...j };
  }

  // ---------- 左欄：清單 ----------
  function renderLeft() {
    const act = list.filter(isActive), old = list.filter(m => !isActive(m));
    const item = m => `<button type="button" class="m-mi${m.run_id === sel ? " on" : ""}" data-act="pick" data-run="${esc(m.run_id)}"><span class="t">${esc(m.title || m.goal)}</span><span class="m"><span>${esc(fmt(m.created_at))} · ${Number(m.people_count) || 0} 人</span>${pill(m.status)}</span></button>`;
    $(".m-left").innerHTML = `<div class="m-ttl"><span>會議室</span><button type="button" class="m-x m-closeL" data-act="close" aria-label="關閉">×</button></div>
      ${WRITABLE ? `<button type="button" class="m-new${sel === "new" ? " on" : ""}" data-act="new">＋ 發起會議</button>` : ""}
      ${act.length ? `<div class="m-sep">進行中</div>${act.map(item).join("")}` : ""}
      ${old.length ? `<div class="m-sep">歷史</div>${old.map(item).join("")}` : ""}
      ${list.length ? "" : `<div class="m-hint" style="padding:6px 12px">還沒有會議。</div>`}`;
  }

  // ---------- 右欄 ----------
  const head = (title, stat, sub, actions) => `<div class="m-hd"><button type="button" class="m-btn m-back" data-act="back">‹ 會議清單</button><div class="tt"><h2>${title}${stat ? " " + pill(stat) : ""}</h2>${sub ? `<div class="sub">${sub}</div>` : ""}</div><div class="act">${actions || ""}<button type="button" class="m-x" data-act="close" aria-label="關閉">×</button></div></div>`;
  // 右半邊所有的重畫都走這裡：畫完把焦點、游標、捲動位置放回同一個欄位（innerHTML 會把整個表單換掉）
  function renderRight() { keepFocus(drawRight); }
  function drawRight() {
    modal.classList.toggle("detail", !!sel);
    if (sel === "new") return renderForm();
    if (!view) {
      $(".m-right").innerHTML = head("會議室", "", "", "") + `<div class="m-body"><div class="m-empty"><div><h3>${list.length ? "選一場會議" : "還沒有會議"}</h3>
        <ol><li>按「＋ 發起會議」，選召集人和與會者</li><li>把畫面給的一句話貼給 ${esc(GM)}</li><li>看大家發言，改計畫，按「批准並開工」</li></ol>
        ${WRITABLE ? `<div><button type="button" class="m-btn pri" data-act="new">＋ 發起會議</button></div>` : ""}</div></div></div>`;
      return;
    }
    // 總數用 server 算好的（主持人那幾行不算 cache_read、重跑的不重複加；審查 B1 F1）；示範資料沒有就自己加
    const v = view, total = Number.isFinite(v.tokens_total) ? v.tokens_total : v.lines.reduce((n, l) => n + (Number(l.tokens?.total) || 0), 0), unknown = v.lines.some(l => l.counted !== false && (l.tk !== undefined ? l.tk : l.tokens?.total) == null);   // 不計入的那行（重跑前那次）拿不到用量不影響總數（審查 meeting-v2 B1-rev1 R2）
    const canEnd = WRITABLE && (["召集中", "進行中", "等你意見", "待批准"].includes(v.status) || (v.status === "已決議" && v.decision?.todos?.length));
    const sub = `<span>主持 ${av(v.host, true)} ${esc(nameOf(v.host))}</span><span>與會者 ${esc(v.people.map(p => nameOf(p.id)).join("、"))}</span>${v.lines.length ? `<span>共 ${total.toLocaleString()} tokens${unknown ? "（部分未知）" : ""}</span>` : ""}`;
    const agenda = `<details class="m-doc"><summary>議程 · ${v.people.length} 位與會者${v.reads.length ? ` · 必讀 ${v.reads.length} 個` : ""}</summary><ul>${v.people.map(p => `<li>${esc(nameOf(p.id))}：${esc(v.why?.[p.id] || "（沒寫理由）")}</li>`).join("")}${v.reads.map(r => `<li>必讀：${esc(r)}</li>`).join("")}${v.opening ? `<li>開場白：${esc(v.opening)}</li>` : ""}</ul></details>`;
    let body = "", bar = "";
    if (v.status === "召集中") {
      body = gatherCard(v);
    } else if (v.status === "進行中") {
      body = (v.v >= 2 ? `<div class="m-rnd">第 ${v.round}／${v.max_rounds} 輪${v.ask?.voided_at ? `・頁面那則回覆作廢了，${esc(GM)} 會在對話重新問你` : v.ask?.answered_at ? `・你回覆了，${esc(GM)} 在決定要再討論還是決議` : ""}</div>` : "") + agenda + transcript(v) + speaking(v);
    } else if (v.status === "等你意見") {
      body = askCard(v) + `<details class="m-doc" open><summary>會議過程 · ${v.round} 輪 · ${total.toLocaleString()} tokens</summary>${transcript(v)}</details>`;
    } else if (v.status === "已決議" || (v.decision && !v.plan)) {
      body = decisionCard(v) + `<details class="m-doc"><summary>會議過程 · ${v.round} 輪 · ${total.toLocaleString()} tokens</summary>${transcript(v)}</details>`;
    } else if (v.plan) {
      const ro = v.status !== "待批准" || !WRITABLE;
      body = (v.decision ? decisionCard(v) : v.plan.summary ? `<div class="m-concl"><small>結論</small><p>${esc(v.plan.summary)}</p></div>` : "")
        + (v.plan.approved ? approvedBox(v) : "")
        + `<details class="m-doc"><summary>計畫文件 plan.md</summary><pre class="m-md"></pre></details>`
        + planTable(v, ro)
        + `<details class="m-doc"><summary>會議過程 · ${v.lines.length} 句 · ${total.toLocaleString()} tokens</summary>${transcript(v)}</details>`;
      if (!ro) bar = planBar(v);
    } else body = agenda + transcript(v);
    body = resultCards(v) + body;   // 開完會，交給你這些（已決議、待批准、開工中、完成，或已結束但有決議／計畫）
    $(".m-right").innerHTML = head(esc(v.title || v.goal), v.status, sub + (v.status === "召集中" ? `<span>${esc(fmt(v.created_at))} 召集</span>` : ""), canEnd && v.status !== "召集中" ? `<button type="button" class="m-btn danger" data-act="end">■ 結束會議</button>` : "") + `<div class="m-body">${body}</div>${bar}`;
    const pre = $(".m-md"); if (pre) pre.textContent = v.plan?.md || "（沒有 plan.md）";   // 原字顯示，不轉 HTML（H3）
  }
  const copyBox = (title, hint, text) => `<div class="m-copy"><div class="m-okh"><span class="ck">✓</span>${esc(title)}</div><div class="m-hint" style="margin-top:6px">${esc(hint)}</div>
    <div class="q"><code class="m-say">${esc(text)}</code><button type="button" class="m-btn pri" data-act="copy" data-copy="${esc(text)}">複製</button></div></div>`;
  // 召集中（J2 §3、R2 F-5）：可以複製的句子＋誰在入座＋三步驟＋這場要的東西＋結束會議
  function gatherCard(v) {
    const text = v.say || reqSay[v.run_id] || "", hostId = v.host, ppl = v.people.filter(p => p.id !== hostId);
    const waited = Math.floor((Date.now() - Date.parse(v.created_at)) / 60000), stale = waited > 120;
    const known = DEMO || mine().includes(v.run_id) || confirmed.has(v.run_id) || !!reqSay[v.run_id];
    if (!known) return `<div class="m-copy m-notmine"><div class="m-okh">這場不是在這個瀏覽器發起的</div><div class="m-hint" style="margin-top:6px">是你發起的嗎？是的話再顯示「開始會議」和要貼給 ${esc(GM)} 的句子；不是的話可以直接結束。</div>
      <div class="q"><button type="button" class="m-btn pri" data-act="mine-yes">是我發起的</button>${WRITABLE ? `<button type="button" class="m-btn danger" data-act="end">不是，結束這場</button>` : ""}</div></div>
      <details class="m-doc"><summary>這場要的東西</summary><ul><li>想要什麼：${esc(v.goal)}</li>${v.people.map(p => `<li>${esc(nameOf(p.id))}</li>`).join("")}</ul></details>`;
    const step = (on, t, d) => `<div class="m-step${on ? " on" : ""}"><b>${esc(t)}</b><span>${esc(d)}</span></div>`;
    // 開始會議（老闆 2026-11-11）：主要按鈕；到齊時變「全員到齊・開始會議」。按了之後等總經理開會，2 分鐘還沒開就提示貼句子（句子一直留著當後備）
    const started = v.start_requested_at, late = started && Date.now() - Date.parse(started) > START_WAIT_MIN * 60000, sit = seated(), ready = sit.total > 0 && sit.n >= sit.total;
    const sayBox = `<div class="q"><code class="m-say">${esc(text)}</code><button type="button" class="m-btn" data-act="copy" data-copy="${esc(text)}">複製</button></div>
      <div class="m-hint" style="margin-top:4px">括號裡是給 ${esc(GM)} 比對用的 UTC 時間（你這邊是 ${esc(fmt(v.created_at))}）</div>`;
    const startRow = !WRITABLE ? "" : started
      ? `<div class="m-startst" role="status"><span class="m-dotw"></span>已通知 ${esc(GM)}，等他開會<span class="m-hint">（${esc(fmt(started))} 按的）</span></div>${late ? `<div class="m-late" role="alert">${esc(GM)} 可能沒在線：再通知一次，或用下面的句子貼給他</div><div class="m-startrow"><button type="button" class="m-btn" data-act="start-again">再通知一次</button></div>` : ""}${startErr[v.run_id] ? `<div class="m-late" role="alert">${esc(startErr[v.run_id])}</div>` : ""}`
      : `<div class="m-startrow"><button type="button" class="m-btn pri m-start${ready ? " ready" : ""}" data-act="start">${ready ? "全員到齊・開始會議" : "開始會議"}</button><span class="m-hint">${sit.total ? `已入座 ${sit.n}／${sit.total}` : ""}${sit.total && !ready ? "，還沒到齊也可以按" : ""}</span></div>${startErr[v.run_id] ? `<div class="m-late" role="alert">${esc(startErr[v.run_id])}：請用下面的句子貼給 ${esc(GM)}</div>` : ""}`;
    return `<div class="m-copy"><div class="m-okh"><span class="ck">✓</span>${stale ? `已經等超過 2 小時：大家先回座位了，還是可以開始會議或結束` : started ? `已召集，等 ${esc(GM)} 開會` : waited >= WAIT_WARN_MIN ? `已經等 ${waited} 分鐘：要開始會議了嗎？` : "已召集，大家正在走進會議室"}</div>
      ${WRITABLE ? `<div class="m-hint m-starthint" style="margin-top:6px">${started ? `已經通知 ${esc(GM)} 了；他開會後大家就開始發言。` : `按「開始會議」就會通知 ${esc(GM)} 開會，大家開始發言。`}這個面板可以先關掉，看 3D。</div>` : `<div class="m-hint" style="margin-top:6px">把這句話貼給 ${esc(GM)}，他開會後大家就開始發言。</div>`}
      ${startRow}
      ${WRITABLE ? `<details class="m-doc m-saydoc"${late || startErr[v.run_id] ? " open" : ""}><summary>${esc(GM)} 沒反應？用句子貼給他（後備）</summary>${sayBox}</details>` : sayBox}
      <div class="m-who">${ppl.map(p => `<span class="m-chip2 on">${av(p.id, true)}${esc(nameOf(p.id))}・入座</span>`).join("")}<span class="m-chip2 on">${av(hostId, true)}${esc(nameOf(hostId))}・到大螢幕旁</span></div></div>
      <div class="m-steps">${step(true, "召集中", "大家在會議室坐著等")}${step(false, "進行中", `你按開始會議、${GM} 開會`)}${step(false, "待批准", "計畫出來，你批准才開工")}</div>
      <details class="m-doc"><summary>這場要的東西</summary><ul><li>想要什麼：${esc(v.goal)}</li>${v.people.map(p => `<li>${esc(nameOf(p.id))}：${esc(v.why?.[p.id] || "（沒寫理由：請他從自己的職責看這個目標）")}</li>`).join("")}${v.reads.map(r => `<li>必讀：${esc(r)}</li>`).join("")}${v.opening ? `<li>開場白：${esc(v.opening)}</li>` : ""}</ul></details>
      ${WRITABLE ? `<div class="m-endrow"><button type="button" class="m-btn danger" data-act="end">■ 結束會議</button><span class="m-hint">還沒有人發言，結束沒有副作用；大家會回座位</span></div>` : ""}`;
  }
  function approvedBox(v) {
    if (say[v.run_id]) return copyBox("已批准，等總經理派工", `複製這句話，貼給 ${GM}，他會照計畫派工。`, say[v.run_id]);
    return `<p class="m-hint">已批准（${v.plan.approved_via === "web" ? "辦公室頁面" : "對話"}，${esc(fmt(v.plan.approved_at))}）。派工由 ${esc(GM)} 做。</p>`;
  }
  // 等你意見（v2）：建議結論、選項、要你決定的事；可以直接在卡片上回覆（點選項／再討論一輪／打字，老闆 2026-11-14），也可以到 Desktop 回
  // 頁面送的只是這場會的意見：走 /api/meeting/reply → reply.json → 總經理核對後才記進紀錄；批准派工照舊只在對話裡
  function askCard(v) {
    const a = v.ask;
    return `<section class="m-askc" aria-label="等你意見"><h3>🙋 ${esc(GM)} 想聽你的意見</h3><dl><dt>建議結論</dt><dd>${esc(a.conclusion)}</dd>
      ${a.options.length ? `<dt>選項</dt><dd><ol>${a.options.map(o => `<li>${esc(o)}</li>`).join("")}</ol></dd>` : ""}<dt>要你決定的事</dt><dd>${esc(a.decide)}</dd></dl>
      ${!WRITABLE || !/^\d{8}-\d{4}-[a-z0-9-]+$/.test(v.run_id) ? `<div class="m-askhint">到 Desktop 的 ${esc(GM)} 對話回覆（可以選一個、改一改，或說「再討論一輪」）。</div>` : v.reply && !replyEdit.has(v.run_id) ? replySent(v) : replyForm(v)}</section>`;
  }
  const replyWhat = (a, r) => [r.option ? `選 ${r.option}：${a.options[r.option - 1] ?? ""}` : "", r.again ? "再討論一輪" : "", r.text || ""].filter(Boolean).join("\n");
  function replySent(v) {
    const r = v.reply, late = Date.now() - Date.parse(r.replied_at) > START_WAIT_MIN * 60000;
    return `<div class="m-rsent" role="status"><b>✓ 已送給 ${esc(GM)}，等他處理</b><span class="m-hint">（${esc(fmt(r.replied_at))} 送的${r.sent > 1 ? `・第 ${r.sent} 次` : ""}）</span>
      <div class="m-rwhat">${esc(replyWhat(v.ask, r))}</div>
      ${late ? `<div class="m-rlate" role="alert">${esc(GM)} 可能沒在線：再通知一次，或到 Desktop 的 ${esc(GM)} 對話回覆</div>` : ""}
      <div class="m-rrow">${late ? `<button type="button" class="m-btn pri" data-act="reply-again">再通知一次</button>` : ""}<button type="button" class="m-btn" data-act="reply-edit">改一下重送</button></div>
      ${replyErr[v.run_id] ? `<div class="m-rerr" role="alert">${esc(replyErr[v.run_id])}</div>` : ""}</div>`;
  }
  function replyForm(v) {
    const a = v.ask, d = replyDraft[v.run_id] ||= { pick: null, text: "" }, can = d.pick !== null || !!d.text.trim();
    const btn = (id, label, cls = "") => `<button type="button" class="m-ropt${cls}" data-act="reply-pick" data-id="${id}" aria-pressed="${String(d.pick) === String(id)}">${label}</button>`;
    return `<div class="m-reply"><h4>直接在這裡回覆</h4>
      <div class="m-ropts" role="group" aria-label="選一個">${a.options.map((o, i) => btn(i + 1, `${i + 1}. ${esc(o)}`)).join("")}${btn("again", "🔁 再討論一輪", " again")}</div>
      <label class="m-rlbl" for="mRtext">想補充的話（選填；也可以只寫字、不選）</label>
      <textarea id="mRtext" class="m-rtext" data-k="rtext" maxlength="${REPLY_MAX}" placeholder="例如：照建議，但定價頁的文案先給我看">${esc(d.text)}</textarea>
      <div class="m-rrow"><button type="button" class="m-btn pri" data-act="reply-send"${can ? "" : " disabled"}>送給 ${esc(GM)}</button>${replyEdit.has(v.run_id) ? `<button type="button" class="m-btn" data-act="reply-cancel">不改了</button>` : ""}<span class="m-rcnt">${[...d.text].length} / ${REPLY_MAX}</span></div>
      ${replyErr[v.run_id] ? `<div class="m-rerr" role="alert">${esc(replyErr[v.run_id])}</div>` : ""}
      <div class="m-askhint">也可以到 Desktop 的 ${esc(GM)} 對話回覆。這裡送的只當這場會的意見；批准派工還是在對話裡。</div></div>`;
  }
  async function sendReply(body) {
    const v = view;
    if (DEMO) { const m = demo.find(x => x.run_id === v.run_id); m.reply = { option: body.option ?? null, again: !!body.again, text: body.text || "", replied_at: new Date().toISOString(), sent: (m.reply?.sent || 0) + 1 }; }
    else { const r = await api("/api/meeting/reply", { run: v.run_id, ...body }); if (!r.ok) { replyErr[v.run_id] = r.error || "沒送出去"; return render(); } }
    delete replyErr[v.run_id]; delete replyDraft[v.run_id]; replyEdit.delete(v.run_id);
    await refresh();
  }
  // 會議成果卡（plan-T1 rev1 §3）：資料整理在 results.mjs；這裡只畫。所有字都 esc
  function resultCards(v) {
    const r = resultsOf(v); if (!r) return "";
    const title = id => v.plan?.tasks?.find(t => t.id === id)?.title || "";
    const canOpen = v.plan?.approved && openTask;
    const card = c => {
      const k = `${v.run_id}:${c.id}`, open = openCards.has(k);
      const body = c.tasks.length ? `<ul>${c.tasks.map(id => `<li>${canOpen ? `<button type="button" class="m-taskbtn" data-open="${esc(id)}" aria-label="看 ${esc(id)} 的版本、交件">${esc(id)}</button>` : `<b>${esc(id)}</b>`}<span class="tt">${esc(title(id))}</span>${v.plan ? statOf(v, id) : ""}</li>`).join("")}</ul>`
        : c.decision ? `<p><small>決定</small>${esc(c.decision)}</p>` : c.said ? `<p>「${esc(c.said)}」</p>` : `<p class="m-muted">這場沒有分到工作</p>`;
      const more = c.full ? `<button type="button" class="more" data-act="rc" data-id="${esc(c.id)}" aria-expanded="${open}">${open ? "收起" : "看他說的全文"}</button>${open ? `<div class="full">${esc(c.full)}</div>` : ""}` : "";
      return `<article class="m-rc">${`<header>${av(c.id)}<b>${esc(nameOf(c.id))}</b><span>${esc(titleOf(c.id))}</span>${c.absent ? `<em class="ab">沒開會</em>` : c.host ? `<em class="ab">主持</em>` : ""}</header>`}${body}${more}</article>`;
    };
    const d = r.decide, STW = { blocked: "等老闆拍板", transport_failed: "等你重開 session", caller_timeout: "等你看進度" };
    const dec = !d ? "" : d.kind === "ended" ? `<article class="m-rc dec calm"><h4>等你決定</h4><p>會議已結束，不派工。</p></article>`
      : d.kind === "none" ? `<article class="m-rc dec calm"><h4>等你決定</h4><p>沒有要你決定的事：這場會不派工。</p></article>`
      : d.kind === "planning" ? `<article class="m-rc dec calm"><h4>等你決定</h4><p>${esc(GM)} 正在照 ${d.n} 件待辦排計畫，排好會出現在這裡。</p></article>`
      : d.kind === "approve" ? `<article class="m-rc dec"><h4>等你決定</h4><p>批准計畫：${d.n} 件，可以馬上開始的 ${d.free} 件。</p>${WRITABLE ? `<button type="button" class="m-btn" data-act="rc-go">到下面批准 ↓</button>` : ""}</article>`
      : `<article class="m-rc dec"><h4>等你決定</h4><ul>${d.items.map(x => `<li>${canOpen ? `<button type="button" class="m-taskbtn" data-open="${esc(x.id)}" aria-label="看 ${esc(x.id)}">${esc(x.id)}</button>` : `<b>${esc(x.id)}</b>`}<span class="tt">${esc(nameOf(x.owner))}・${esc(title(x.id))}</span><span class="m-tstat" style="color:var(--warn-text,#b45309)">${esc(STW[x.state] || x.state)}</span></li>`).join("")}</ul></article>`;
    return `<section class="m-res" aria-label="開完會，交給你這些"><h3>開完會，交給你這些${r.mode === "lite" ? "<small>舊格式的會議：只有任務</small>" : r.mode === "ended" ? "<small>會議已結束，只能看</small>" : ""}</h3><div class="m-res-g">${r.cards.map(card).join("")}${dec}</div></section>`;
  }
  function decisionCard(v) {
    const d = v.decision; if (!d) return "";
    const todo = d.todos.length ? (v.plan ? `<dd>${d.todos.length} 件，已經排進下面的任務表</dd>` : `<dd><ul>${d.todos.map(t => `<li>${esc(t)}</li>`).join("")}</ul><div class="m-hint" style="margin-top:4px">${esc(GM)} 會照待辦排任務表，你批准才派工。</div></dd>`) : `<dd>沒有待辦：這場會到這裡結束，不派工。</dd>`;
    return `<section class="m-decc" aria-label="決議"><h3>✓ 決議</h3><dl><dt>決定</dt><dd>${esc(d.decision)}</dd><dt>理由</dt><dd>${esc(d.why)}</dd>
      ${d.dissent.length ? `<dt>保留的反對意見</dt><dd><ul>${d.dissent.map(x => `<li>${esc(x)}</li>`).join("")}</ul></dd>` : ""}<dt>待辦</dt>${todo}</dl></section>`;
  }
  const tkOf = l => l.tk !== undefined ? l.tk : l.tokens?.total;   // server 給的這一行實際算進去的數字（主持人那行不含 cache_read）
  function transcript(v) {
    if (!v.lines.length) return `<p class="m-hint">還沒有人發言。</p>`;
    let rd = 0;
    const CLS = { 整理: " sum", 統整: " sum2", 請示: " ask2", 老闆: " own", 決議: " dec" };
    return `<div class="m-tr">${v.lines.map(l => {
      const bad = l.check && l.check !== "ok" && /^不合格/.test(l.check), warn = l.check && l.check !== "ok" && !bad;
      const r = Number.isInteger(l.round) ? l.round : 1, hd = v.v >= 2 && (l.role === "發言" || l.role === "統整") && r !== rd ? `<div class="m-rd">第 ${(rd = r)} 輪</div>` : "";
      return `${hd}<div class="m-ln${CLS[l.role] || ""}">${av(l.who)}<div class="b"><div class="h"><b>${esc(nameOf(l.who))}</b><span class="m-muted" style="font-size:12px">${esc(titleOf(l.who))}</span><span class="m-role">${esc(ROLE_LABEL[l.role] || l.role)}</span><span class="tk">${tkOf(l) == null ? "— tokens" : `${Number(tkOf(l)).toLocaleString()} tokens`}${l.counted === false ? "（重跑，不計入）" : ""}</span></div>
        <div class="tx">${esc(l.text)}</div>${bad ? `<div class="m-err">${esc(l.check)}</div>` : warn ? `<div class="m-hint">${esc(l.check)}</div>` : ""}</div></div>`;
    }).join("")}</div>`;
  }
  function speaking(v) {
    const s = v.people.filter(p => p.speaking);
    if (!s.length) return "";
    return `<div class="m-speak">${s.map(p => `<div class="m-ln m-sp" data-id="${esc(p.id)}">${av(p.id)}<div class="b"><div class="h"><b>${esc(nameOf(p.id))}</b><span class="m-muted" style="font-size:12px">${esc(titleOf(p.id))}</span><span class="m-dot"></span><span class="m-muted">發言中…</span></div></div></div>`).join("")}</div>`;
  }

  // ---------- 計畫表（待批准可以改；其他狀態唯讀＋狀態欄） ----------
  const tasksNow = v => (v.plan.tasks || []).filter(t => !draft?.removed.has(t.id)).map(t => ({ ...t, ...(draft?.edit[t.id] || {}) }));
  const dirtyCount = v => !draft ? 0 : draft.removed.size + Object.entries(draft.edit).reduce((n, [id, e]) => { const t = v.plan.tasks.find(x => x.id === id); return n + Object.keys(e).filter(k => JSON.stringify(e[k]) !== JSON.stringify(t?.[k])).length; }, 0);
  function statOf(v, id) {
    const n = v.plan.next || {};
    if (n.done?.some(x => x.id === id)) return `<span class="m-tstat" style="color:var(--ok-text,#15803d)">✓ 完成</span>`;
    const st = n.stuck?.find(x => x.id === id);   // 正向語彙（老闆 2026-11-09）：不寫「卡住」「出錯」，琥珀色
    if (st) return `<span class="m-tstat" style="color:var(--warn-text,#b45309)">${esc({ blocked: "等老闆拍板", rejected: "調整中", cancelled: "已取消", transport_failed: `等你重開 ${nameOf(st.owner)} 的 session`, caller_timeout: `等你看一下 ${nameOf(st.owner)} 的進度` }[st.state] || `${GM} 處理中`)}</span>`;
    if (n.running?.some(x => x.id === id)) return `<span class="m-tstat" style="color:var(--accent)">進行中</span>`;
    if (n.ready?.some(x => x.id === id)) return `<span class="m-tstat" style="color:var(--ok)">可以派</span>`;
    const w = n.waiting?.find(x => x.id === id);
    return `<span class="m-tstat m-muted">${w?.on?.length ? "等 " + esc(w.on.map(d => d.id).join("、")) : "還沒批准"}</span>`;
  }
  function planTable(v, ro) {
    const tasks = ro ? v.plan.tasks : tasksNow(v), ids = tasks.map(t => t.id);
    const deps = new Map(ids.map(id => [id, tasks.filter(t => t.depends_on.includes(id)).map(t => t.id)]));
    const people = [...staff.map(s => s.id)];
    const rows = tasks.map(t => {
      const orig = v.plan.tasks.find(x => x.id === t.id), changed = !ro && JSON.stringify(t) !== JSON.stringify(orig), e = errs[t.id];
      if (ro) return `<tr class="task"${v.plan.approved && openTask ? ` data-open="${esc(t.id)}" title="看這件任務的版本、交件"` : ""}><td class="id">${v.plan.approved && openTask ? `<button type="button" class="m-taskbtn" aria-label="看 ${esc(t.id)} 的版本、交件">${esc(t.id)}</button>` : esc(t.id)}</td><td>${esc(t.title)}</td><td>${av(t.owner, true)} ${esc(nameOf(t.owner))}</td><td>${t.depends_on.length ? t.depends_on.map(d => `<span class="m-chip">${esc(d)}</span>`).join(" ") : `<span class="m-free">可立即開始</span>`}</td><td>${mins(t) ? `${mins(t)} 分` : "—"}</td><td>${statOf(v, t.id)}</td></tr>`;
      const opts = people.includes(t.owner) ? people : [t.owner, ...people];
      const addable = ids.filter(d => d !== t.id && !t.depends_on.includes(d));
      const by = deps.get(t.id) || [];
      return `<tr class="task${changed ? " changed" : ""}${e ? " bad" : ""}" data-task="${esc(t.id)}"><td class="id">${esc(t.id)}</td>
        <td><input class="m-f" data-f="title" maxlength="${TITLE_MAX}" value="${esc(t.title)}" aria-label="${esc(t.id)} 任務名稱"></td>
        <td><select class="m-f" data-f="owner" aria-label="${esc(t.id)} 負責人">${opts.map(id => `<option value="${esc(id)}"${id === t.owner ? " selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</select></td>
        <td><div class="m-dep">${t.depends_on.length ? t.depends_on.map(d => `<span class="m-chip">${esc(d)}<button type="button" data-act="undep" data-dep="${esc(d)}" aria-label="拿掉依賴 ${esc(d)}">×</button></span>`).join("") : `<span class="m-free">可立即開始</span>`}
          ${addable.length ? `<select data-f="adddep" aria-label="${esc(t.id)} 加依賴"><option value="">＋</option>${addable.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join("")}</select>` : ""}</div></td>
        <td><span class="m-min"><input class="m-f" type="number" min="5" max="480" data-f="minutes" value="${mins(t)}" aria-label="${esc(t.id)} 預估分鐘">分</span></td>
        <td><button type="button" class="m-del" data-act="del"${by.length ? ` disabled title="${esc(by.join("、"))} 依賴它"` : ""} aria-label="刪除 ${esc(t.id)}">×</button></td></tr>${e ? `<tr class="rowerr"><td colspan="6" class="m-err">${esc(e)}</td></tr>` : ""}`;
    }).join("");
    return `<table class="m-plan"><thead><tr><th></th><th>任務</th><th>負責人</th><th>依賴</th><th>預估</th><th>${ro ? "狀態" : ""}</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function planBar(v) {
    const tasks = tasksNow(v), free = tasks.filter(t => !t.depends_on.length), d = dirtyCount(v);
    return `<div class="m-bar"><div class="info">共 <b>${tasks.length}</b> 件，現在可以開始：<b>${esc(free.map(t => `${t.id}（${nameOf(t.owner)}）`).join("、") || "—")}</b> · 批准後由 ${esc(GM)} 派工
      ${d ? `<div class="warnmsg">有 ${d} 處沒儲存，先儲存修改才能批准</div>` : ""}${barMsg ? `<div class="errmsg" role="alert">${esc(barMsg)}</div>` : ""}</div>
      <button type="button" class="m-btn" data-act="save"${d ? "" : " disabled"}>儲存修改</button><button type="button" class="m-btn pri" data-act="approve"${d ? " disabled" : ""}>批准並開工</button></div>`;
  }

  // ---------- 發起表單（J2 R4'、R2 稿）：主持人說明列 →（你主持時）開場白 → 標題 → 想要什麼 → 按部門選人 → 進階 → 召集 N 人開會 ----------
  const blankForm = () => ({ host: "atlas", hostOpen: false, title: "", goal: "", people: [], why: {}, reads: ["", "", ""], opening: "", adv: false });
  const isStaff = id => staff.some(s => s.id === id);
  const picked = f => f.people.filter(id => id !== f.host);   // 與會者（不含主持人）
  const headcount = f => picked(f).length + (f.host === "owner" ? 0 : 1);   // 按鈕上的人數：與會者＋主持人（你主持不算）
  const hostLine = f => f.host === "owner" ? "你開場 → 大家同時講一輪 → 總經理整理計畫 → 你批准" : "大家同時講一輪 → 我整理成計畫 → 你批准了才開工";
  const hostName = f => f.host === "owner" ? "你主持" : f.host === "atlas" ? `${GM}・總經理主持` : `${nameOf(f.host)}・${staff.find(s => s.id === f.host)?.dept || ""}主持`;
  function formProblems(f) {
    const need = [], n = picked(f).length;
    if (!f.title.trim()) need.push("填標題");
    if (!f.goal.trim()) need.push("寫想要什麼");
    if (n < 2) need.push(`選 ${2 - n} 位`);
    if (f.host === "owner" && !f.opening.trim()) need.push("寫開場白");
    return need.length ? ["還要" + need.join("、")] : [];
  }
  function deptGroups() {   // 部門照 team.json 的順序（index.html 傳進來的 staff 已經照 team.json 排好）；總經理和你不在名單裡
    const order = [], by = {};
    for (const s of staff) { if (!by[s.dept]) { by[s.dept] = []; order.push(s.dept); } by[s.dept].push(s); }
    return order.map(d => ({ dept: d, members: by[d], can: by[d].filter(m => hasSession(m.id)) }));
  }
  function personChip(f, m) {
    const sel = f.people.includes(m.id), host = m.id === f.host, can = hasSession(m.id);
    const why = !can ? "新人訓練還沒完成" : host ? "主持人一定會參加" : "";
    return `<button type="button" class="m-chip2${sel || host ? " on" : ""}${host ? " lock" : ""}${!can ? " new" : ""}" data-act="chip" data-id="${esc(m.id)}"${!can || host ? " disabled" : ""}${why ? ` title="${esc(why)}"` : ""} aria-pressed="${sel || host}">${av(m.id, true)}${esc(m.name)}${host ? `<small>主持</small>` : sel ? " ✓" : ""}</button>`;
  }
  function deptRow(f, g) {
    const sel = g.can.filter(m => f.people.includes(m.id) || m.id === f.host).length, todo = g.can.filter(m => !f.people.includes(m.id) && m.id !== f.host);
    const btn = !todo.length ? `<button type="button" class="m-all" data-act="dept-out" data-dept="${esc(g.dept)}">全部移出</button>`
      : `<button type="button" class="m-all" data-act="dept-in" data-dept="${esc(g.dept)}">全部加入</button>`;
    return `<div class="m-dept" data-dept="${esc(g.dept)}"><div class="dn"><b>${esc(g.dept)}</b><span class="m-cnt">${sel}／${g.can.length}</span></div><div class="dm">${g.members.map(m => personChip(f, m)).join("")}</div>${btn}</div>`;
  }
  function renderForm() {
    const f = form ||= blankForm(), probs = formProblems(f), groups = deptGroups(), live = groups.filter(g => g.can.length), dead = groups.filter(g => !g.can.length), n = headcount(f);
    const err = k => formErr[k] ? `<div class="m-err">${esc(formErr[k])}</div>` : "";
    const advErr = Object.keys(formErr).some(k => k.startsWith("reads") || k.startsWith("why"));
    const cnt = (v, max) => `<span class="m-cnt${[...v].length >= max ? " over" : ""}">${[...v].length} / ${max}</span>`;
    const hostSel = f.hostOpen ? `<div class="m-seg">${[["owner", "你"], ["atlas", GM]].map(([id, t]) => `<button type="button" data-act="host-pick" data-host="${id}" class="${f.host === id ? "on" : ""}">${esc(t)}</button>`).join("")}
      <select class="m-f" data-k="hoststaff" aria-label="員工主持"><option value="">員工▾</option>${staff.filter(s => hasSession(s.id)).map(s => `<option value="${esc(s.id)}"${f.host === s.id ? " selected" : ""}>${esc(s.name)}（${esc(s.dept)}）</option>`).join("")}</select></div>` : "";
    const sum = picked(f).length ? `${n} 人：${f.host === "owner" ? "你主持" : `${nameOf(f.host)} 主持`}＋${picked(f).map(nameOf).join("、")}，送出後大家會走進會議室等` : "";
    $(".m-right").innerHTML = head("發起會議", "", "寫標題和想要什麼、點人，按一下就召集。", "") + `<div class="m-body"><form class="m-form m-gform" novalidate>
      <div class="m-hostrow">${av(f.host)}<div class="m-bubble"><small>${esc(hostName(f))}</small><div>${esc(hostLine(f))}</div></div><button type="button" class="m-lk" data-act="host-toggle" aria-expanded="${f.hostOpen}">換人 ▾</button></div>
      ${hostSel}
      ${f.host === "owner" ? `<div><label class="m-lb" for="mOpen"><span>開場白（必填，就是你的原話）</span></label><textarea id="mOpen" class="m-f${formErr.opening ? " bad" : ""}" data-k="opening" rows="2">${esc(f.opening)}</textarea>${err("opening")}</div>` : ""}
      <div><label class="m-lb" for="mTitle"><span>標題</span>${cnt(f.title, MTG_TITLE_MAX)}</label><input id="mTitle" class="m-f${formErr.title ? " bad" : ""}" data-k="title" maxlength="${MTG_TITLE_MAX}" value="${esc(f.title)}" placeholder="例如：候補名單頁上線">${err("title")}</div>
      <div><label class="m-lb" for="mGoal"><span>想要什麼</span>${cnt(f.goal, GOAL_MAX)}</label><textarea id="mGoal" class="m-f${formErr.goal ? " bad" : ""}" data-k="goal" maxlength="${GOAL_MAX}" rows="4" placeholder="做成什麼樣？有哪些限制？什麼時候要？">${esc(f.goal)}</textarea>${err("goal")}</div>
      <div><div class="m-lb"><span>與會者</span><span class="m-hint">已選 <b>${picked(f).length}</b> 位（不含主持人）</span></div>
        ${picked(f).length >= MANY_PEOPLE ? `<div class="m-hint m-many">人越多，每輪 token 越多</div>` : ""}
        <div class="m-depts">${live.map(g => deptRow(f, g)).join("")}</div>${err("people")}
        ${dead.length ? `<details class="m-doc m-other"><summary>其他部門 <span class="m-hint">沒有可選的人 · ${dead.length} 個（${esc(dead.map(g => g.dept).join("、"))}）</span></summary><div class="m-depts">${dead.map(g => deptRow(f, g)).join("")}</div></details>` : ""}
        <div class="m-hint" style="margin-top:6px">找不到合適的人？<button type="button" class="m-lk" data-act="hire">去招人 →</button></div></div>
      <details class="m-doc m-adv"${f.adv || advErr ? " open" : ""}><summary>進階 <span class="m-hint">每人理由、必讀檔${f.host === "atlas" ? "、開場白" : ""}，都是選填</span></summary>
        ${f.people.length ? `<div class="m-lb" style="margin-top:8px"><span>為什麼找他</span></div>${f.people.map(id => `<label class="m-whyrow"><span>${esc(nameOf(id))}</span><input class="m-f" data-k="why" data-id="${esc(id)}" maxlength="${WHY_MAX}" value="${esc(f.why[id] || "")}" placeholder="沒填：請他從自己的職責看這個目標"></label>`).join("")}` : ""}
        <div class="m-lb" style="margin-top:8px"><span>必讀檔（最多 3 個，專案裡的相對路徑）</span></div>${f.reads.map((r, i) => `<input class="m-f${formErr["reads." + i] ? " bad" : ""}" data-k="read" data-i="${i}" value="${esc(r)}" placeholder="例如 docs/brand.md" style="margin-bottom:6px">${err("reads." + i)}`).join("")}${err("reads")}
        ${f.host === "atlas" ? `<div class="m-lb" style="margin-top:8px"><label for="mOpenA">開場白（選填，留空由 ${esc(GM)} 寫）</label></div><textarea id="mOpenA" class="m-f" data-k="opening" rows="2">${esc(f.opening)}</textarea>` : ""}
      </details>
    </form></div>
    <div class="m-bar m-gbar"><div class="info"><span class="m-probs${probs.length ? " warnmsg" : ""}">${esc(probs.join("；") || sum)}</span>${formErr._ ? `<div class="errmsg">${esc(formErr._)}</div>` : ""}</div>
      <button type="button" class="m-btn" data-act="back-list">取消</button><button type="button" class="m-btn pri" data-act="send"${probs.length ? " disabled" : ""}>${n > 0 && picked(f).length ? `召集 ${n} 人開會` : "召集開會"}</button></div>`;
  }

  // ---------- 對話框（批准、結束） ----------
  function renderDialog() {
    const d = $(".m-dlg");
    if (!dialog) { d.hidden = true; d.innerHTML = ""; return; }
    d.hidden = false;
    d.innerHTML = `<div class="box" role="alertdialog" aria-labelledby="mDlgT"><h3 id="mDlgT">${esc(dialog.title)}</h3><div>${dialog.html}</div><div class="row"><button type="button" class="m-btn" data-act="dlg-no">取消</button><button type="button" class="m-btn ${dialog.danger ? "danger" : "pri"}" data-act="dlg-yes">${esc(dialog.yes)}</button></div></div>`;
    d.querySelector('[data-act="dlg-yes"]').focus();
  }

  // bg：輪詢觸發的重畫。有人在右邊打字（焦點在輸入框，或輸入法正在組字）→ 右邊這輪先不重畫，左邊照畫。
  // 以前發起會議表單（sel === "new"）被排除在外，每 6 秒輪詢就把整個表單換掉，打到一半失去焦點（老闆 2026-11-10）。
  // 使用者自己按的動作照畫（Safari 按按鈕不會搶走輸入框的焦點，不能因為「在打字」就不畫），由 keepFocus 把焦點放回去。
  function render(bg = false) { renderLeft(); if (!(bg && busyTyping())) renderRight(); renderDialog(); }
  // ponytail: 輸入法組字（注音、拼音）時焦點一定在輸入框裡，這一條就擋住了，不另外記 compositionstart／end
  // SELECT 不算（審查 B1 N1）：選完下拉選單焦點還留在上面，算進來的話計畫表會一直不更新
  const busyTyping = () => { const a = document.activeElement; return root.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName); };
  // 焦點所在的元素在重畫後用什麼找回來：id → data-k(+i/id) → 計畫表的 data-task＋data-f → 按鈕的 data-act(+id/host/run)
  const esc$ = v => globalThis.CSS.escape(v);   // 這個檔的 CSS 是樣式字串，蓋掉了瀏覽器的 CSS，要從 globalThis 拿
  function focusKey(el) {
    if (el.id) return `#${esc$(el.id)}`;
    const at = (n, v) => v == null ? "" : `[${n}="${esc$(v)}"]`, d = el.dataset;
    if (d.k) return `[data-k="${esc$(d.k)}"]${at("data-i", d.i)}${at("data-id", d.id)}`;
    const row = el.closest("tr[data-task]")?.dataset.task, inRow = row ? `tr[data-task="${esc$(row)}"] ` : "";
    if (d.f && row) return `${inRow}[data-f="${esc$(d.f)}"]`;
    if (d.act) return `${inRow}[data-act="${esc$(d.act)}"]${at("data-id", d.id)}${at("data-dep", d.dep)}${at("data-host", d.host)}${at("data-run", d.run)}`;
    return null;
  }
  // 焦點、捲動只在「同一個畫面」（同一場會議、同一張發起表單、清單）重畫時放回去；換場、換畫面從頂端開始（審查 B1 F1）
  let drawn = undefined, drawnSt = undefined, detDef = new Map();
  function keepFocus(draw) {
    const a = document.activeElement, right = $(".m-right"), same = drawn === sel;
    const key = same && right.contains(a) && a !== right ? focusKey(a) : null, body = right.querySelector(".m-body"), top = same ? body?.scrollTop : null;
    let s0 = null, s1 = null, dir; try { s0 = a.selectionStart; s1 = a.selectionEnd; dir = a.selectionDirection; } catch {}   // number、select 沒有游標
    const dk = el => el.querySelector(":scope > summary")?.textContent.split(" · ")[0] || "";   // summary 前段（後段的句數、tokens 會變）
    const det = same && drawnSt === view?.status ? new Map([...right.querySelectorAll("details")].map(d => [dk(d), d.open])) : null;
    draw(); drawn = sel; drawnSt = view?.status;
    const def = new Map([...right.querySelectorAll("details")].map(d => [dk(d), d.open]));
    // 輪詢重畫時，打開／收起的 <details> 照舊（B1 N2）；這次畫出來的預設跟上次不同（例如送出錯誤時自動展開進階）就照新的
    if (det) for (const d of right.querySelectorAll("details")) { const k = dk(d), o = det.get(k); if (o !== undefined && detDef.get(k) === d.open) d.open = o; }
    detDef = def;   // 輪詢重畫時，打開／收起的 <details> 照舊（B1 N2）
    const nb = right.querySelector(".m-body"); if (nb && top != null) nb.scrollTop = top;
    const el = key && right.querySelector(key);
    if (!el || el === a) return;
    el.focus({ preventScroll: true });
    if (s0 != null) try { el.setSelectionRange(s0, s1, dir); } catch {}
  }

  // ---------- 動作 ----------
  async function pick(run) {
    if (sel !== run) { draft = null; errs = {}; barMsg = ""; }
    sel = run; await loadView();
    if (view?.plan && view.status === "待批准" && !draft) draft = { edit: {}, removed: new Set() };
    render();
  }
  function edit(id, k, v) {
    const t = view.plan.tasks.find(x => x.id === id);
    (draft.edit[id] ||= {})[k] = v;
    if (JSON.stringify(v ?? undefined) === JSON.stringify(t[k])) delete draft.edit[id][k];   // 改回原樣就不算修改
    delete errs[id]; barMsg = "";
  }
  async function save() {
    const v = view, tasks = tasksNow(v), cyc = cycleOf(tasks);
    errs = {};
    for (const t of tasks) {
      if (!t.title.trim() || t.title.length > TITLE_MAX) errs[t.id] = `任務名稱要 1～${TITLE_MAX} 字`;
      if (t.minutes !== undefined && t.minutes !== null && !(Number.isInteger(t.minutes) && t.minutes >= 5 && t.minutes <= 480)) errs[t.id] = "預估要是 5～480 的整數";
    }
    for (const id of cyc) errs[id] = "依賴繞成一圈";
    if (Object.keys(errs).length) { barMsg = "有錯，什麼都沒存"; return render(); }
    const body = { run: v.run_id, rev: v.plan.rev, tasks: Object.entries(draft.edit).map(([id, e]) => ({ id, ...e })), removed: [...draft.removed] };
    if (DEMO) { const m = demo.find(x => x.run_id === v.run_id); m.plan.tasks = tasks; m.plan.rev++; m.plan.next = demoNext(m.plan); }
    else {
      const r = await api("/api/meeting/plan", body);
      if (!r.ok) { for (const e of r.errors || []) if (e.task) errs[e.task] = e.msg; barMsg = r.error || "儲存失敗"; return render(); }
    }
    draft = { edit: {}, removed: new Set() }; barMsg = "";
    await refresh();
  }
  function askApprove() {
    const v = view, tasks = tasksNow(v), free = tasks.filter(t => !t.depends_on.length);
    dialog = { kind: "approve", title: "批准並開工？", yes: "批准並開工", html: `<p>會派出 <b>${tasks.length}</b> 件，現在可以開始的是：<b>${esc(free.map(t => `${t.id}（${nameOf(t.owner)}）`).join("、") || "—")}</b>。</p><p class="m-hint">批准後計畫不能再改；派工由 ${esc(GM)} 做（要把下一個畫面的句子貼給他）。</p>` };
    render();
  }
  async function approve() {
    const v = view;
    if (DEMO) { const m = demo.find(x => x.run_id === v.run_id); Object.assign(m.plan, { approved: true, approved_via: "web", approved_at: new Date().toISOString(), approved_rev: m.plan.rev }); m.plan.rev++; m.plan.next = demoNext(m.plan); m.status = "開工中"; say[v.run_id] = `開工：run ${v.run_id} 已在辦公室批准（rev ${m.plan.approved_rev}，${m.plan.approved_at}）`; }
    else {
      const r = await api("/api/meeting/approve", { run: v.run_id, rev: v.plan.rev });
      if (!r.ok) { barMsg = r.error || "批准失敗"; dialog = null; return render(); }
      say[v.run_id] = r.say;
    }
    dialog = null; draft = null;
    await refresh();
  }
  async function start(b, again = false) {
    const v = view; b.disabled = true;
    if (DEMO) { demo.find(x => x.run_id === v.run_id).start_requested_at = new Date().toISOString(); }
    else { const r = await api("/api/meeting/start", again ? { run: v.run_id, again: true } : { run: v.run_id }); if (!r.ok) { startErr[v.run_id] = r.error || "沒通知到"; return refresh(); } }
    delete startErr[v.run_id];
    await refresh();
  }
  async function end() {
    const v = view;
    if (DEMO) { const m = demo.find(x => x.run_id === v.run_id); m.status = "已結束"; m.ended_at = new Date().toISOString(); m.ended_by = "web"; m.people.forEach(p => { p.speaking = false; }); }
    else { const r = await api("/api/meeting/end", { run: v.run_id }); if (!r.ok) { barMsg = r.error || "結束失敗"; dialog = null; return render(); } }
    dialog = null;
    await refresh();
  }
  async function send() {
    const f = form, probs = formProblems(f);
    if (probs.length) return;
    const people = [...picked(f), ...(isStaff(f.host) ? [f.host] : [])];
    const body = { title: f.title.trim(), goal: f.goal.trim(), host: f.host, people, why: Object.fromEntries(Object.entries(f.why).filter(([k, v]) => people.includes(k) && v.trim())), reads: f.reads.map(r => r.trim()).filter(Boolean), opening: f.opening.trim() };
    formErr = {};
    let runId, s;
    if (DEMO) {
      runId = "demo-new-" + (demo.length + 1); const created = new Date().toISOString();
      s = `開會：照 runtime/runs/${runId}/meeting/request.json 開（${created}）`;
      demo.unshift({ run_id: runId, title: body.title, goal: body.goal, host: body.host, status: "召集中", created_at: created, say: s, people: people.map(id => ({ id, task: `M1-${id}`, state: null, speaking: false, submitted: false })), why: body.why, reads: body.reads, opening: body.opening, lines: [], plan: null, ended_at: null, ended_by: null });
    } else {
      const r = await api("/api/meeting/request", body);
      if (!r.ok) {
        for (const e of r.errors || []) formErr[e.field?.startsWith("reads.") ? mapRead(e.field, f) : e.field || "_"] = e.msg;
        if (!r.errors) formErr._ = r.error || "送出失敗";
        if (Object.keys(formErr).some(k => k.startsWith("reads") || k.startsWith("why"))) f.adv = true;   // 進階裡有錯：自動展開
        return renderRight();
      }
      runId = r.run_id; s = r.say;
    }
    reqSay[runId] = s; form = null; addMine(runId);
    onSent(runId);   // 3D：鏡頭拉近、大家出發（J2 R5'：1 秒內）
    await loadList(); await pick(runId);
    onChange();
  }
  // 送出時把空白的必讀格拿掉了，server 回的 reads.N 要對回畫面上那一格
  function mapRead(field, f) { const i = Number(field.split(".")[1]), filled = f.reads.map((r, k) => [r.trim(), k]).filter(([r]) => r); return "reads." + (filled[i]?.[1] ?? 0); }
  async function refresh() { await loadList(); await loadView(); if (view?.status === "待批准" && !draft) draft = { edit: {}, removed: new Set() }; render(); onChange(); }

  // ---------- 事件 ----------
  root.addEventListener("click", async e => {
    const openRow = e.target.closest("tr[data-open], .m-rc [data-open]");   // 開工後計畫表的一列、成果卡上的任務 → 任務詳情卡（R2 ②）：先關會議室，卡片在 3D 上
    if (openRow && !e.target.closest("[data-act]") && view) { const run = view.run_id, id = openRow.dataset.open; close(); return openTask(run, id); }
    const b = e.target.closest("[data-act]"); if (!b || !root.contains(b)) return;
    const a = b.dataset.act, row = b.closest("tr[data-task]")?.dataset.task;
    if (a === "close") return close();
    if (a === "pick") return pick(b.dataset.run);
    if (a === "back") { sel = null; view = null; return render(); }
    if (a === "new") { sel = "new"; view = null; formErr = {}; return render(); }
    if (a === "rc") { const k = `${view.run_id}:${b.dataset.id}`; openCards.has(k) ? openCards.delete(k) : openCards.add(k); return renderRight(); }
    if (a === "rc-go") { const bar = root.querySelector(".m-bar"); bar?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); return bar?.querySelector('[data-act="approve"]')?.focus({ preventScroll: true }); }
    if (a === "mine-yes") { confirmed.add(view.run_id); addMine(view.run_id); return render(); }
    if (a === "back-list") { sel = null; view = null; form = null; formErr = {}; return render(); }
    if (sel === "new" && form) {
      if (a === "host-toggle") { form.hostOpen = !form.hostOpen; return renderRight(); }
      if (a === "host-pick") { setHost(b.dataset.host); return renderRight(); }
      if (a === "chip") { const id = b.dataset.id; form.people = form.people.includes(id) ? form.people.filter(x => x !== id) : [...form.people, id]; formErr = {}; return renderRight(); }
      if (a === "dept-in" || a === "dept-out") {
        const g = deptGroups().find(x => x.dept === b.dataset.dept), ids = g.can.map(m => m.id).filter(id => id !== form.host);
        form.people = a === "dept-in" ? [...new Set([...form.people, ...ids])] : form.people.filter(id => !ids.includes(id));
        formErr = {}; return renderRight();
      }
    }
    if (a === "hire") { close(); return startHire?.(); }
    if (a === "copy") return copyText(b.dataset.copy, b);
    if (a === "start") return start(b);
    if (a === "start-again") return start(b, true);
    if (a === "reply-pick") { const d = replyDraft[view.run_id] ||= { pick: null, text: "" }, id = b.dataset.id === "again" ? "again" : Number(b.dataset.id); d.pick = d.pick === id ? null : id; delete replyErr[view.run_id]; return render(); }
    if (a === "reply-send") { const d = replyDraft[view.run_id] || { pick: null, text: "" }; b.disabled = true; return sendReply({ ...(d.pick === "again" ? { again: true } : d.pick ? { option: d.pick } : {}), ...(d.text.trim() ? { text: d.text } : {}) }); }
    if (a === "reply-again") { const r = view.reply; b.disabled = true; return sendReply({ ...(r.option ? { option: r.option } : {}), ...(r.again ? { again: true } : {}), ...(r.text ? { text: r.text } : {}) }); }
    if (a === "reply-edit") { const r = view.reply; replyDraft[view.run_id] = { pick: r.again ? "again" : r.option ?? null, text: r.text || "" }; replyEdit.add(view.run_id); return render(); }
    if (a === "reply-cancel") { replyEdit.delete(view.run_id); delete replyErr[view.run_id]; return render(); }
    if (a === "undep") { const t = tasksNow(view).find(x => x.id === row); edit(row, "depends_on", t.depends_on.filter(d => d !== b.dataset.dep)); return render(); }
    if (a === "del") { draft.removed.add(row); delete draft.edit[row]; delete errs[row]; barMsg = ""; return render(); }
    if (a === "save") return save();
    if (a === "approve") return askApprove();
    if (a === "end") { dialog = { kind: "end", title: "結束這場會議？", yes: "結束會議", danger: true, html: `<p>結束後這場會不會派任何工作。已經在跑的發言不會被中斷，交回來的照樣留紀錄。</p>` }; return render(); }
    if (a === "dlg-no") { dialog = null; return render(); }
    if (a === "dlg-yes") return dialog?.kind === "approve" ? approve() : end();
  });
  root.addEventListener("submit", e => e.preventDefault());
  root.addEventListener("click", e => { if (e.target.closest('[data-act="send"]')) send(); });
  root.addEventListener("toggle", e => { if (form && e.target.classList?.contains("m-adv")) form.adv = e.target.open; }, true);
  function setHost(h) { const old = form.host; form.host = h; if (isStaff(old) && old !== h) form.people = form.people.filter(x => x !== old); if (isStaff(h) && !form.people.includes(h)) form.people.push(h); formErr = {}; }
  root.addEventListener("input", e => {
    const el = e.target;
    if (el.dataset.k === "rtext" && view) {   // 回覆的文字：只更新字數和送出鍵，不整個重畫
      const d = replyDraft[view.run_id] ||= { pick: null, text: "" }; d.text = el.value;
      const c = root.querySelector(".m-rcnt"), btn = root.querySelector('[data-act="reply-send"]');
      if (c) c.textContent = `${[...el.value].length} / ${REPLY_MAX}`; if (btn) btn.disabled = d.pick === null && !el.value.trim();
      return;
    }
    if (sel === "new" && form) {
      const k = el.dataset.k;
      if (k === "title" || k === "goal" || k === "opening") form[k] = el.value;
      else if (k === "why") form.why[el.dataset.id] = el.value;
      else if (k === "read") form.reads[Number(el.dataset.i)] = el.value;
      else return;
      delete formErr[k === "read" ? "reads." + el.dataset.i : k];
      // 打字時只更新字數、按鈕和提示，不整個重畫（不然游標會跑掉）
      const probs = formProblems(form), btn = root.querySelector('[data-act="send"]'), pr = root.querySelector(".m-probs"), n = headcount(form);
      btn.disabled = !!probs.length; btn.textContent = n > 0 && picked(form).length ? `召集 ${n} 人開會` : "召集開會";
      pr.textContent = probs.join("；") || `${n} 人：${form.host === "owner" ? "你主持" : `${nameOf(form.host)} 主持`}＋${picked(form).map(nameOf).join("、")}，送出後大家會走進會議室等`; pr.classList.toggle("warnmsg", !!probs.length);
      const c = el.closest("div")?.querySelector(".m-cnt"), max = k === "title" ? MTG_TITLE_MAX : k === "goal" ? GOAL_MAX : 0;
      if (c && max) { c.textContent = `${[...el.value].length} / ${max}`; c.classList.toggle("over", [...el.value].length >= max); }
      return;
    }
    const row = el.closest("tr[data-task]")?.dataset.task, f = el.dataset.f;
    if (!row || !draft) return;
    if (f === "title") edit(row, "title", el.value);
    if (f === "minutes") edit(row, "minutes", el.value === "" ? null : Number(el.value));
    const bar = root.querySelector(".m-bar"); if (bar) bar.outerHTML = planBar(view);
  });
  root.addEventListener("change", e => {
    const el = e.target;
    if (sel === "new" && form) {
      const k = el.dataset.k;
      if (k === "hoststaff" && el.value) { setHost(el.value); return renderRight(); }
      return;
    }
    const row = el.closest("tr[data-task]")?.dataset.task, f = el.dataset.f;
    if (!row || !draft) return;
    if (f === "owner") edit(row, "owner", el.value);
    else if (f === "adddep" && el.value) { const t = tasksNow(view).find(x => x.id === row); edit(row, "depends_on", [...t.depends_on, el.value]); }
    else if (f === "title" || f === "minutes") return render();
    else return;
    render();
  });
  addEventListener("keydown", e => {
    if (e.key !== "Escape" || root.hidden) return;
    if (dialog) { dialog = null; return render(); }
    close();
  });

  // ---------- 開關、輪詢（R9：面板開著時每 3 秒讀選中的那場，每 6 秒讀清單） ----------
  let tick = 0;
  async function poll() {
    if (root.hidden || DEMO) return;
    tick++;
    if (tick % 2 === 0) await loadList();
    const before = JSON.stringify(view); await loadView();
    if (view?.status === "待批准" && !draft) draft = { edit: {}, removed: new Set() };
    if (view?.status !== "待批准") draft = null;
    if (JSON.stringify(view) !== before || tick % 2 === 0) render(true);
  }
  async function open(runId) {
    root.hidden = false; dialog = null; document.documentElement.style.overflow = "hidden";   // 面板開著時鎖住後面的頁面（手機底下不露字）
    await loadList();
    const pickRun = runId || list.find(m => m.status === "等你意見")?.run_id || list.find(m => m.status === "進行中")?.run_id || list.find(m => m.status === "待批准")?.run_id || null;
    sel = null; view = null; draft = null;
    if (pickRun) await pick(pickRun); else render();
    clearInterval(pollT); pollT = setInterval(poll, 3000);
    onChange();
  }
  function close() { document.documentElement.style.overflow = ""; root.hidden = true; dialog = null; clearInterval(pollT); onChange(); }
  return { open, close, isOpen: () => !root.hidden, demoMeetings: () => demo, WRITABLE };
}
