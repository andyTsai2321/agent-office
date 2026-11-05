// node dashboard/wait.test.mjs — Atlas 卡住泡泡的判斷（規則搬自 pixel-agents，MIT）：等權限／等老闆／正常；部門 context 的 K 數
import assert from "node:assert/strict";
process.env.OFFICE_PORT = "0";
const { newWait, trackWait, waitState, PERMISSION_WAIT_MS, TEXT_IDLE_MS, ctxK } = await import("./server.mjs");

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
w = run([[U("今天天氣？"), T0], [A({ type: "thinking", thinking: "" }), T0 + 50], [A({ type: "text", text: "晴天" }), T0 + 100]]);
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
console.log("wait ok");
process.exit(0);
