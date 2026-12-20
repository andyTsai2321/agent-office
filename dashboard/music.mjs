// 背景音樂的播放清單與送音檔（從舊版辦公室搬過來；授權見 assets/music/LICENSE-music.txt）
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// 固定的白名單，只回傳磁碟上真的有的檔案。
// 第 3 首（lowpass）只放在老闆本機的 assets/music/local/，整個資料夾用 .gitignore 排除不進 repo（授權只限本機個人使用）；
// 別台機器 clone 下來沒有這個檔，清單就是原本兩首。
export const MUSIC_TRACKS = [
  ["holizna-poor-but-happy.mp3", "audio/mpeg"],
  ["omfgdude-lofi-hip-hop-loop.ogg", 'audio/ogg; codecs="vorbis"'],
  ["local/omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg", 'audio/ogg; codecs="vorbis"'],   // 本機限定
];
export const musicTracks = (dir = path.join(HERE, "assets", "music")) =>
  MUSIC_TRACKS.filter(([f]) => { try { return fs.statSync(path.join(dir, f)).isFile(); } catch { return false; } })
    .map(([file, type]) => ({ url: "/assets/music/" + file.split("/").map(encodeURIComponent).join("/"), type }));

// Range（Safari 播 <audio> 一定要 206；Chrome 拖進度也要）
// 單一區段 bytes=a-b／a-／-n。回 { start, end } 或 "unsatisfiable"（416）；語法不對、多區段、沒有 Range → null（照常 200 全檔）
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  const a = m[1] === "" ? null : Number(m[1]), b = m[2] === "" ? null : Number(m[2]);
  if ((a !== null && !Number.isSafeInteger(a)) || (b !== null && !Number.isSafeInteger(b))) return null;
  if (a === null) return b === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(0, size - b), end: size - 1 };   // 最後 b bytes
  if (a >= size || (b !== null && a > b)) return "unsatisfiable";
  return { start: a, end: b === null ? size - 1 : Math.min(b, size - 1) };   // 終點超過檔尾就截斷
}
// 先開檔再送 header：檔案在檢查之後不見 → 乾淨的 500。pipeline：client 中途斷線會關掉讀檔串流
export function sendFile(req, res, f, headers) {
  let fd; try { fd = fs.openSync(f, "r"); } catch { return res.writeHead(500).end(); }
  const size = fs.fstatSync(fd).size, r = parseRange(req.headers.range, size);
  headers = { ...headers, "Accept-Ranges": "bytes" };
  if (r === "unsatisfiable") { fs.closeSync(fd); return res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` }).end(); }
  if (r) res.writeHead(206, { ...headers, "Content-Range": `bytes ${r.start}-${r.end}/${size}`, "Content-Length": r.end - r.start + 1 });
  else res.writeHead(200, { ...headers, "Content-Length": size });
  pipeline(fs.createReadStream(null, { fd, ...(r || {}) }), res, () => {});
}
