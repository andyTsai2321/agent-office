// 交件預覽的 Markdown（R2 ①、T3）：先把整份文字跳脫（& < > " '），再套有限的語法 → 檔案裡的 HTML、script、事件屬性一律變成字，不會執行。
// 支援：# 標題、段落、- / 1. 清單、> 引用、``` 程式碼、| 表格 |、**粗**、*斜*、`code`、[連結](網址)、![圖](artifacts 裡的相對路徑)。
// 連結只留 http(s) 和相對路徑（相對路徑當作同一個 run 的檔案，交給 onLink），其他（javascript: 等）只顯示文字。純函式：瀏覽器和 node 測試共用
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ESC[c]);
// imgSrc(rel)：圖片相對路徑 → 網址（沒給就不顯示圖）；linkOf(href)：相對連結 → { href, data }（沒給就只顯示文字）
export function mdToHtml(src, { imgSrc = null, linkOf = null } = {}) {
  const lines = String(src ?? "").replace(/\r\n?/g, "\n").split("\n"), out = [];
  // 程式碼、圖片、連結先換成佔位符（\0n\0），粗斜體套完再填回：粗斜體不會改到網址和屬性（審查 office-polish B4 N3）
  const em = t => t.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>");
  const inline = t => { const keep = [], put = h => `\0${keep.push(h) - 1}\0`;
    return em(esc(t)
    .replace(/`([^`]+)`/g, (_, c) => put(`<code>${c}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, u) => { const src = /^[\w.\/-]+$/.test(u) && !u.includes("..") && imgSrc ? imgSrc(u) : null; return src ? put(`<img alt="${alt}" src="${esc(src)}">`) : alt; })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, txt, u) => {
      const raw = u.replace(/&amp;/g, "&");
      if (/^https?:\/\//i.test(raw)) return put(`<a href="${esc(raw)}" target="_blank" rel="noopener noreferrer">${em(txt)}</a>`);
      // 往上跳只收「../task-*.md」（交件連回派工單，B4 N5）：由 linkOf 決定對到哪個檔，server 照樣檢查
      const l = /^[\w.\/#-]+$/.test(raw) && (!raw.includes("..") || /^\.\.\/task-[\w.-]+\.md$/.test(raw)) && linkOf ? linkOf(raw) : null;
      return l ? put(`<a href="${esc(l.href)}" data-doc="${esc(l.data)}">${em(txt)}</a>`) : txt;
    })).replace(/\0(\d+)\0/g, (_, i) => keep[i]); };
  let i = 0;
  const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l); if (h) { const n = Math.min(h[1].length + 1, 6); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }   // # → h2（預覽面板的標頭已經是 h1 的位置）
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) {
      const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="docv-tbl"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`); continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(l)) {
      const ord = /^\s*\d+\./.test(l), items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/, ""));
      out.push(`<${ord ? "ol" : "ul"}>${items.map(t => `<li>${inline(t)}</li>`).join("")}</${ord ? "ol" : "ul"}>`); continue;
    }
    if (/^>\s?/.test(l)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, "")); out.push(`<blockquote>${inline(buf.join(" "))}</blockquote>`); continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
    if (!l.trim()) { i++; continue; }
    const buf = []; while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+\.)\s+|\s*\|)/.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  return out.join("\n");
}
