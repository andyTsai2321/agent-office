// node dashboard/wait.test.mjs — Atlas 卡住泡泡的判斷（規則搬自 pixel-agents，MIT）：等權限／等老闆／正常；部門 context 的 K 數
import assert from "node:assert/strict";
process.env.OFFICE_PORT = "0";
const { newWait, trackWait, waitState, waitView, questionOf, WAIT_TEXT_MAX, PERMISSION_WAIT_MS, TEXT_IDLE_MS, ctxK } = await import("./server.mjs");
import os from "node:os";

const A = (...content) => ({ type: "assistant", message: { content } });
const U = (content) => ({ type: "user", message: { content } });
const run = (recs) => { const w = newWait(); recs.forEach(([o, at]) => trackWait(w, o, at)); return w; };
const T0 = 1_000_000;

// 等權限：Bash 送出、7 秒沒有 tool_result
let w = run([[U("幫我跑測試"), T0], [A({ type: "tool_use", id: "b1", name: "Bash", input: {} }), T0 + 100]]);
assert.equal(waitState(w, T0 + 100 + PERMISSION_WAIT_MS - 1), null);
assert.equal(waitState(w, T0 + 100 + PERMISSION_WAIT_MS), "perm");
trackWait(w, U([{ type: "tool_result", tool_use_id: "b1" }]), T0 + 9000);
assert.equal(waitState(w, T0 + 60000), null);                      // 有結果了：正常
// bypassPermissions 不會等權限；豁免工具（Agent）也不算
assert.equal(waitState(run([[{ type: "permission-mode", permissionMode: "bypassPermissions" }, 0], [A({ type: "tool_use", id: "b", name: "Bash" }), T0]]), T0 + 60000), null);
assert.equal(waitState(run([[A({ type: "tool_use", id: "a", name: "Agent" }), T0]]), T0 + 60000), null);

// 等老闆：最後是文字回覆，5 秒沒動靜
w = run([[U("今天天氣？"), T0], [A({ type: "thinking", thinking: "" }), T0 + 50], [A({ type: "text", text: "晴天。要幫你查明天嗎？" }), T0 + 100]]);
assert.equal(waitState(w, T0 + 100 + TEXT_IDLE_MS - 1), null);
assert.equal(waitState(w, T0 + 100 + TEXT_IDLE_MS), "owner");
trackWait(w, U("再查明天"), T0 + 20000);                             // 老闆回了：新的一輪
assert.equal(waitState(w, T0 + 60000), null);

// 正常：文字之後馬上接工具、工具也很快回來
w = run([[A({ type: "text", text: "我查一下" }), T0], [A({ type: "tool_use", id: "r", name: "Read" }), T0 + 200], [U([{ type: "tool_result", tool_use_id: "r" }]), T0 + 400]]);
assert.equal(waitState(w, T0 + 400 + PERMISSION_WAIT_MS), null);
// 工具還沒回來時又寫了文字（例如 Agent 跑著）：不是等老闆
assert.equal(waitState(run([[A({ type: "tool_use", id: "g", name: "Agent" }), T0], [A({ type: "text", text: "等 sub-agent" }), T0 + 100]]), T0 + 60000), null);
// sidechain（sub-agent）的紀錄不算
assert.equal(waitState(run([[{ ...A({ type: "text", text: "x" }), isSidechain: true }, T0]]), T0 + 60000), null);

// context：最後一筆主對話 assistant 的 input + cache_read + cache_creation；sidechain、沒有 usage 的跳過
const usage = (i, r, c) => ({ input_tokens: i, cache_read_input_tokens: r, cache_creation_input_tokens: c });
assert.equal(ctxK([{ type: "assistant", message: { usage: usage(10, 150000, 2000) } }, { type: "assistant", isSidechain: true, message: { usage: usage(1, 1, 1) } }, { type: "user", message: {} }]), 152);
assert.equal(ctxK([{ type: "user", message: {} }]), null);
// ---------- 要老闆回什麼（老闆 2026-11-12）----------
// 問句：最後一個 ？／? 結尾的句子；程式碼、網址裡的 ? 不算；條列、粗體記號拿掉
assert.equal(questionOf("做完了。\n\n要合併嗎？"), "要合併嗎？");
assert.equal(questionOf("A 好了。B 呢? 先這樣。要我繼續做 C 嗎？還是等你看"), "要我繼續做 C 嗎？");
assert.equal(questionOf("- **要用方案 A 嗎？**\n- 細節見下"), "要用方案 A 嗎？");
assert.equal(questionOf("報告：測試 84 項全過，已 commit。"), null);
assert.equal(questionOf("見 https://x.com/a?b=1 和 `foo?`\n```\nwhy?\n```\n完成"), null);
assert.equal(questionOf(""), null);
// 純報告：最後是文字但沒有問題 → 不顯示「等你回覆」
w = run([[U("跑測試"), T0], [A({ type: "text", text: "跑完了，84 項全過。" }), T0 + 100]]);
assert.equal(waitState(w, T0 + 60000), null);
assert.deepEqual(waitView(w, T0 + 60000), { state: null, question: null, options: [], text: "", cut: false, at: null, tool: null });
// wrap_up 的 ask 優先（文字裡就算有別的問句也一樣），actions 的按鈕文字當選項
w = run([[U("看一下"), T0], [A({ type: "tool_use", id: "wu", name: "mcp__ccd_turn__wrap_up", input: { recap: "r", ask: "要先修哪一個？", actions: [{ label: "先修 1" }, { action: "commit", label: "提交" }, {}] } }), T0 + 50],
  [U([{ type: "tool_result", tool_use_id: "wu" }]), T0 + 60], [A({ type: "text", text: "查到兩個問題。你覺得呢？" }), T0 + 100]]);
assert.equal(waitState(w, T0 + 60000), "owner");
let v = waitView(w, T0 + 60000);
assert.deepEqual([v.state, v.question, v.options, v.text, v.cut, v.tool], ["owner", "要先修哪一個？", ["先修 1", "提交"], "查到兩個問題。你覺得呢？", false, null]);
assert.equal(v.at, new Date(T0 + 100).toISOString());
// wrap_up 沒有 ask、文字也沒問句 → 純報告
assert.equal(waitState(run([[A({ type: "tool_use", id: "wu", name: "mcp__ccd_turn__wrap_up", input: { recap: "r" } }), T0], [U([{ type: "tool_result", tool_use_id: "wu" }]), T0 + 10], [A({ type: "text", text: "完成。" }), T0 + 100]]), T0 + 60000), null);
// 審查 B1 N1：四種誤判。① 有呼叫 wrap_up、沒有 ask：文字裡有問句也不算（他自己判斷過不用問）
assert.equal(waitState(run([[U("x"), T0], [A({ type: "tool_use", id: "wu", name: "mcp__ccd_turn__wrap_up", input: { recap: "r" } }), T0 + 10], [U([{ type: "tool_result", tool_use_id: "wu" }]), T0 + 20], [A({ type: "text", text: "做完了。下次要不要順便改 B？" }), T0 + 100]]), T0 + 60000), null);
// ②～④ 沒有 wrap_up 時的問句判斷：標題、表格列、引用裡的問號不算；正文的問句照樣算
assert.equal(questionOf("## 為什麼要改這個？\n改好了，測試都過。"), null);
assert.equal(questionOf("| 檢查 | 結果 |\n|---|---|\n| 有沒有 XSS？ | 沒有 |\n\n都檢查完了。"), null);
assert.equal(questionOf("> 老闆說：要不要改？\n\n已經照這句改好了。"), null);
assert.equal(questionOf("## 結果\n| a | b？ |\n> 引用？\n\n要合併嗎？"), "要合併嗎？");
assert.equal(waitState(run([[U("x"), T0], [A({ type: "text", text: "## 為什麼要改？\n改好了。" }), T0 + 100]]), T0 + 60000), null);
// 上一輪的 ask 不會留到下一輪
trackWait(w, U("先修 1"), T0 + 70000); trackWait(w, A({ type: "text", text: "修好了。" }), T0 + 80000);
assert.equal(waitState(w, T0 + 90000), null);
// 只有工具（還在跑、很快回來）：不是等老闆，也不是等權限
assert.equal(waitView(run([[U("x"), T0], [A({ type: "tool_use", id: "r", name: "Read", input: { file_path: "/a" } }), T0 + 10], [U([{ type: "tool_result", tool_use_id: "r" }]), T0 + 20]]), T0 + 60000).state, null);
// 文字很長：截到 WAIT_TEXT_MAX 字、cut: true；sidechain 的文字、thinking 不會跑進來；家目錄換成 ~
w = run([[U("x"), T0], [{ ...A({ type: "text", text: "sub-agent 的話？" }), isSidechain: true }, T0 + 5], [A({ type: "thinking", thinking: "秘密想法？" }), T0 + 6],
  [A({ type: "text", text: "字".repeat(WAIT_TEXT_MAX + 50) + `\n檔案在 ${os.homedir()}/x.md，要看嗎？` }), T0 + 100]]);
v = waitView(w, T0 + 60000);
assert.deepEqual([v.state, v.question, [...v.text].length, v.cut], ["owner", "檔案在 ~/x.md，要看嗎？", WAIT_TEXT_MAX, true]);
assert.ok(!JSON.stringify(v).includes(os.homedir()) && !JSON.stringify(v).includes("秘密") && !JSON.stringify(v).includes("sub-agent"));
// 等權限：在等哪個工具；Bash 用 description，沒有就用指令前 120 字
v = waitView(run([[U("x"), T0], [A({ type: "tool_use", id: "b", name: "Bash", input: { command: "rm -rf build", description: "清掉 build 資料夾" } }), T0 + 10]]), T0 + 60000);
assert.deepEqual([v.state, v.tool, v.text, v.question], ["perm", { name: "Bash", desc: "清掉 build 資料夾" }, "", null]);
v = waitView(run([[U("x"), T0], [A({ type: "tool_use", id: "b", name: "Bash", input: { command: `cat ${os.homedir()}/a && ` + "x".repeat(300) } }), T0 + 10]]), T0 + 60000);
assert.equal([...v.tool.desc].length, 120); assert.ok(v.tool.desc.startsWith("cat ~/a && xxx"));
v = waitView(run([[U("x"), T0], [A({ type: "tool_use", id: "m", name: "mcp__github__create_issue", input: { title: "t" } }), T0 + 10]]), T0 + 60000);
assert.deepEqual(v.tool, { name: "create_issue", desc: "" });
// A4（審查 wait-bubble B1 N3、N4）：機密遮罩（假的金鑰用字串相接，git-guard 才不會當成真的擋下）、其他絕對路徑只留最後兩段
{
  const { mask, shortPaths } = await import("./server.mjs");
  const secrets = ["sk" + "-ant-api03-abcdefghijklmnop", "ghp_" + "a".repeat(36), "xo" + "xb-1234567890-abcdef", "AKIA" + "ABCDEFGHIJKLMNOP", "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.x.y", "password=hunter2hunter2", "API_KEY: \"zzzz9999\"", "token：abcd1234efgh",
    "-----BEGIN OPENSSH " + "PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAA\n-----END OPENSSH " + "PRIVATE KEY-----"];
  for (const x of secrets) { const m = mask("看這個 " + x + " 結束"); assert.ok(!/abcdefghijklmnop|a{36}|1234567890-abcdef|ABCDEFGHIJKLMNOP|eyJhbGci|hunter2|zzzz9999|abcd1234|b3BlbnNzaC1/.test(m), m); assert.match(m, /結束$/); }
  assert.equal(mask("tokens 192,109、token 數很多、sk-1"), "tokens 192,109、token 數很多、sk-1");   // 一般文字不動
  assert.equal(shortPaths("看 /private/tmp/claude-501/x/T1-report.md 和 /Volumes/USB/a.txt 跟 /a/b"), "看 …/x/T1-report.md 和 …/USB/a.txt 跟 /a/b");
  assert.equal(shortPaths("https://a.com/b/c/d 跟 A/B/C 組、~/Project/x/y/z"), "https://a.com/b/c/d 跟 A/B/C 組、~/Project/x/y/z");
  let v = waitView(run([[U("x"), T0], [A({ type: "tool_use", id: "b", name: "Bash", input: { command: "curl -H 'Authorization: Bearer ghp_" + "b".repeat(36) + "' https://api.github.com" } }), T0 + 10]]), T0 + 60000);
  assert.ok(!v.tool.desc.includes("bbbbbbbb"), v.tool.desc);
  v = waitView(run([[U("x"), T0], [A({ type: "tool_use", id: "r", name: "Read", input: { file_path: "/private/tmp/claude-501/s/notes.md" } }), T0 + 10]]), T0 + 60000);
  assert.equal(v.tool.desc, "…/s/notes.md");
  v = waitView(run([[U("x"), T0], [A({ type: "text", text: "金鑰是 sk" + "-proj-abcdefghijklmnopqrstu，檔案在 /private/var/a/b/c.md，要換掉嗎？" }), T0 + 100]]), T0 + 60000);
  assert.ok(!JSON.stringify(v).includes("abcdefghijklmnop") && !JSON.stringify(v).includes("/private/var"), JSON.stringify(v));
}
// R1（審查 wait-bubble B1-rev1）：沒有 wrap_up 時，句中引號裡的問句不算
assert.equal(questionOf("老闆 之前問：「要不要做 App？」我已經查完，結論在報告裡。"), null);
assert.equal(questionOf("他說『這樣可以嗎？』，我改好了。"), null);
assert.match(questionOf("老闆 問「要不要做 App？」：我查完了，要現在做嗎？"), /我查完了，要現在做嗎？$/);
console.log("wait ok");
process.exit(0);
