// node dashboard/md.test.mjs — 交件預覽的 Markdown：語法、而且檔案裡的 HTML／script 一律不會執行
import assert from "node:assert/strict";
import { mdToHtml } from "./md.mjs";
let n = 0; const ok = (name, fn) => { fn(); n++; };
const img = u => `/api/artifact?run=r1&path=artifacts/${u}`, link = u => ({ href: "#", data: u });
// 輸出裡的每一個標籤都要在白名單裡，而且沒有 on…= 事件屬性、沒有 javascript: 網址
const ALLOW = new Set("h2 h3 h4 h5 h6 p ul ol li b i code pre a img blockquote hr div table thead tbody tr th td".split(" "));
const tagsOk = h => { for (const [, name, attrs] of h.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)) {
  const pairs = [...attrs.matchAll(/\s([a-z-]+)="([^"]*)"/gi)];
  if (!ALLOW.has(name.toLowerCase()) || pairs.map(m => m[0]).join("") !== attrs.replace(/\s*\/?$/, "") || pairs.some(([, k, v]) => /^on/i.test(k) || (/^(href|src)$/i.test(k) && /^\s*javascript:/i.test(v)))) return `${name}${attrs}`; } return true; };   // 屬性只能是 name="value"（值裡不能有真的引號）
ok("語法：標題、清單、表格、程式碼、粗體、連結", () => {
  const h = mdToHtml("# 報告\n\n- 一\n- **二**\n\n| a | b |\n|---|---|\n| 1 | `x` |\n\n```\nlet a = 1;\n```\n\n[官網](https://example.com)", { imgSrc: img, linkOf: link });
  assert.match(h, /<h2>報告<\/h2>/); assert.match(h, /<ul><li>一<\/li><li><b>二<\/b><\/li><\/ul>/); assert.match(h, /<th>a<\/th>/); assert.match(h, /<td><code>x<\/code><\/td>/);
  assert.match(h, /<pre><code>let a = 1;<\/code><\/pre>/); assert.match(h, /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">官網<\/a>/);
});
ok("XSS：<script>、<img onerror>、<svg onload>、iframe 都只是字", () => {
  for (const bad of ["<script>alert(1)</script>", '<img src=x onerror="alert(1)">', "<svg onload=alert(1)>", '<iframe src="javascript:alert(1)"></iframe>', "| <b onmouseover=alert(1)>x</b> | y |\n|---|---|\n| <script>1</script> | z |"]) {
    const h = mdToHtml(bad, { imgSrc: img, linkOf: link });
    assert.equal(tagsOk(h), true, bad + " → " + h);
  }
});
ok("連結：javascript:、data:、vbscript: 只留文字；相對路徑交給 linkOf，不能往上跳", () => {
  for (const u of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>", "vbscript:x"]) { const h = mdToHtml(`[點我](${u})`, { linkOf: link }); assert.ok(!/<a /.test(h) && tagsOk(h) === true, u + " → " + h); }
  assert.match(mdToHtml("[看](T2-report.md)", { linkOf: link }), /<a href="#" data-doc="T2-report.md">看<\/a>/);
  assert.ok(!/<a /.test(mdToHtml("[看](../../.env)", { linkOf: link })));
});
ok("圖片：只認 artifacts 裡的相對路徑，網址、往上跳、帶引號的都不顯示成 <img>", () => {
  assert.match(mdToHtml("![圖](shots/a.png)", { imgSrc: img }), /<img alt="圖" src="\/api\/artifact\?run=r1&amp;path=artifacts\/shots\/a.png">/);
  for (const u of ["https://evil.example/x.png", "../x.png", 'a.png"onerror="alert(1)', "javascript:alert(1)"]) assert.ok(!/<img/.test(mdToHtml(`![圖](${u})`, { imgSrc: img })), u);
});
ok("屬性跳脫：連結文字、alt 裡的引號不會跳出屬性", () => {
  const h = mdToHtml('![a" onerror="alert(1)](x.png) [b" onclick="x](https://e.com/" onmouseover="1)', { imgSrc: img, linkOf: link });
  assert.equal(tagsOk(h), true, h);
});
ok("B4 N3：粗斜體不會改到網址；粗體包住整個連結照樣是一個連結；程式碼裡的 * 不動", () => {
  assert.match(mdToHtml("[x](http://a.com/*b*)"), /<a href="http:\/\/a.com\/\*b\*" [^>]*>x<\/a>/);
  assert.match(mdToHtml("**[x](https://a.com/**)**"), /^<p><b><a href="https:\/\/a.com\/\*\*" [^>]*>x<\/a><\/b><\/p>$/);
  assert.match(mdToHtml("[**粗**](https://a.com)"), /<a [^>]*><b>粗<\/b><\/a>/);
  assert.match(mdToHtml("`a*b*c` 跟 *斜*"), /<code>a\*b\*c<\/code> 跟 <i>斜<\/i>/);
  assert.match(mdToHtml("![圖*x*](shots/a*b*.png)", { imgSrc: img }), /^<p>圖<i>x<\/i><\/p>$/);   // 檔名有 * 不收（白名單），alt 照樣是字
  assert.equal(tagsOk(mdToHtml("**[x](https://a.com/**\"onclick=\"1)**")), true);
});
ok("B4 N5：「../task-*.md」交給 linkOf；其他往上跳照樣只顯示文字", () => {
  assert.match(mdToHtml("[派工單](../task-T1.md)", { linkOf: link }), /<a href="#" data-doc="..\/task-T1.md">派工單<\/a>/);
  for (const u of ["../../task-T1.md", "../task-T1.md.env", "../secret.md", "../task-../x.md"]) assert.ok(!/<a /.test(mdToHtml(`[x](${u})`, { linkOf: link })), u);
});
console.log(`md ok（${n} 項）`);
