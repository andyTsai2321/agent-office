// node dashboard/derive.test.mjs
import assert from "node:assert/strict";
process.env.OFFICE_PORT = "0";
const { derive } = await import("./server.mjs");

const ts = "2026-10-24T12:00:00Z";
assert.deepEqual(derive({ type: "user", timestamp: ts, message: { content: '<channel source="plugin:discord:discord" chat_id="1">幫我查課表</channel>' } }),
  [{ kind: "prompt", from: "Discord", text: "幫我查課表", ts }]);
assert.deepEqual(derive({ type: "user", timestamp: ts, message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } }),
  [{ kind: "tool_result", ts }]);
assert.deepEqual(derive({ type: "user", timestamp: ts, message: { content: "<system-reminder>x</system-reminder>" } }), []);
assert.deepEqual(derive({ type: "user", isSidechain: true, timestamp: ts, message: { content: "hi" } }), []);

const [tool] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "Grep", input: { pattern: "x" } }] } });
assert.equal(tool.kind, "tool"); assert.equal(tool.vault, true);
const [bash] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }] } });
assert.equal(bash.vault, false);
const [reply] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "mcp__plugin_discord_discord__reply", input: { text: "好" } }] } });
assert.deepEqual(reply, { kind: "reply", text: "好", ts });
const [disp] = derive({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "Explore", description: "找檔案" } }] } });
assert.deepEqual(disp, { kind: "dispatch", agent: "Explore", desc: "找檔案", ts });
const done = derive({ type: "assistant", timestamp: ts, message: { stop_reason: "end_turn", content: [{ type: "text", text: "完成" }] } });
assert.deepEqual(done.map(e => e.kind), ["text", "done"]);
// Desktop 版：部門收到訊息就開工、回完就交卷；狀態只在變化時發事件
const { deptEvents, resetDeptBusy } = await import("./server.mjs");
resetDeptBusy();
const msg = { type: "user", timestamp: ts, message: { content: "ATLAS 派工（task contract：/x/task-T1.md）\n\n加搜尋功能" } };
assert.deepEqual(deptEvents("dev-agent", msg), [{ kind: "dept_busy", agent: "dev-agent", value: true, desc: "加搜尋功能", ts }]);
assert.deepEqual(deptEvents("dev-agent", msg), [], "已經在忙就不重發");
assert.deepEqual(deptEvents("dev-agent", { type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "/r/a.js" } }] } }),
  [{ kind: "dept_tool", agent: "dev-agent", name: "Edit", summary: "a.js", vault: false, ts }]);
assert.deepEqual(deptEvents("dev-agent", { type: "user", timestamp: ts, message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } }), [], "工具結果不是新訊息");
assert.deepEqual(deptEvents("dev-agent", { type: "assistant", timestamp: ts, message: { stop_reason: "end_turn", content: [{ type: "text", text: "完成" }] } }),
  [{ kind: "dept_busy", agent: "dev-agent", value: false, ok: true, ts }]);
console.log("derive ok");

// server：擋外來 Host、壞掉的網址不能讓程序掛掉
const { server } = await import("./server.mjs");
await new Promise(r => server.listening ? r() : server.once("listening", r));
const port = server.address().port;
const http = await import("node:http");
// fetch 不能改 Host，所以用 http.request
const get = (p, host) => new Promise((ok, bad) => http.get({ port, path: p, headers: host ? { host } : {} }, r => { r.resume(); ok(r.statusCode); }).on("error", bad));
assert.equal(await get("/", "evil.example.com"), 403);
assert.equal(await get("/assets/%E0"), 400);
assert.equal(await get("/assets/../server.mjs"), 404);
assert.equal(await get("/"), 200);
assert.equal(await get("/team.json"), 200);
const { readTeam } = await import("./server.mjs");
assert.deepEqual(readTeam(), [], "範本的 team.json 要是空的：部門由使用者第一次用時建立");
// projOf：session 紀錄的資料夾名稱 = cwd 每個非英數字元換成 "-"（中日韓字元、空白、｜各算一個）。
// 最後一組是 2026-11-03 用 claude -p 在「測試 資料夾｜x」實測到的資料夾名稱結尾
const { projOf } = await import("./server.mjs");
const base = p => projOf(p).split("/").pop();
assert.equal(base("/srv/a b/ai-office/workspace"), "-srv-a-b-ai-office-workspace");
assert.equal(base("/opt/AI 總部/agents/zoe"), "-opt-AI----agents-zoe");
assert.equal(base("/tmp/測試 資料夾｜x"), "-tmp--------x");

console.log("server ok");
process.exit(0);
