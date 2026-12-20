// node dashboard/music.test.mjs — 背景音樂清單（只列存在的檔）、Range 解析與送檔
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { MUSIC_TRACKS, musicTracks, parseRange, sendFile } from "./music.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "music-"));
try {
  // 清單：資料夾不存在 → 空；兩首 → 兩首（順序照白名單）；第 3 首在 local/ → 三首；資料夾冒充檔名、白名單外的檔不算
  assert.deepEqual(musicTracks(path.join(dir, "none")), []);
  fs.writeFileSync(path.join(dir, "omfgdude-lofi-hip-hop-loop.ogg"), "o");
  fs.writeFileSync(path.join(dir, "holizna-poor-but-happy.mp3"), "m");
  fs.writeFileSync(path.join(dir, "evil.mp3"), "x");
  fs.mkdirSync(path.join(dir, "local", "omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg"), { recursive: true });
  const two = musicTracks(dir);
  assert.deepEqual(two, [
    { url: "/assets/music/holizna-poor-but-happy.mp3", type: "audio/mpeg" },
    { url: "/assets/music/omfgdude-lofi-hip-hop-loop.ogg", type: 'audio/ogg; codecs="vorbis"' },
  ]);
  fs.rmdirSync(path.join(dir, "local", "omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg"));
  fs.writeFileSync(path.join(dir, "local", "omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg"), "l");
  const three = musicTracks(dir);
  assert.equal(three.length, 3);
  assert.equal(three[2].url, "/assets/music/local/omfgdude-funky-hip-hop-lofi-jam-lowpass.ogg");   // 「/」保留、檔名有 encode
  assert.equal(MUSIC_TRACKS.length, 3);

  // repo 裡的兩首一定在（第 3 首看本機）
  const real = musicTracks().map(t => t.url.split("/").pop());
  assert.deepEqual(real.slice(0, 2), ["holizna-poor-but-happy.mp3", "omfgdude-lofi-hip-hop-loop.ogg"]);

  // parseRange
  assert.equal(parseRange(undefined, 100), null);
  assert.equal(parseRange("bytes=-", 100), null);
  assert.equal(parseRange("bytes=0-1,5-6", 100), null);   // 多區段 → 照常 200
  assert.equal(parseRange("items=0-1", 100), null);
  assert.deepEqual(parseRange("bytes=0-1", 100), { start: 0, end: 1 });
  assert.deepEqual(parseRange("bytes=10-", 100), { start: 10, end: 99 });
  assert.deepEqual(parseRange("bytes=90-500", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange("bytes=-30", 100), { start: 70, end: 99 });
  assert.deepEqual(parseRange("bytes=-300", 100), { start: 0, end: 99 });
  assert.equal(parseRange("bytes=100-", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=5-2", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=-0", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=99999999999999999999-", 100), null);

  // sendFile：200 全檔、206 區段、416
  const f = path.join(dir, "data.bin"); fs.writeFileSync(f, "0123456789");
  const sv = http.createServer((req, res) => sendFile(req, res, req.url === "/gone" ? f + ".x" : f, { "Content-Type": "audio/mpeg" }));
  await new Promise(r => sv.listen(0, "127.0.0.1", r));
  const get = (p, range) => fetch(`http://127.0.0.1:${sv.address().port}${p}`, { headers: range ? { Range: range } : {} }).then(async r => [r.status, r.headers.get("content-range"), r.headers.get("accept-ranges"), await r.text()]);
  try {
    assert.deepEqual(await get("/"), [200, null, "bytes", "0123456789"]);
    assert.deepEqual(await get("/", "bytes=2-4"), [206, "bytes 2-4/10", "bytes", "234"]);
    assert.deepEqual(await get("/", "bytes=20-"), [416, "bytes */10", "bytes", ""]);
    assert.equal((await get("/gone"))[0], 500);
  } finally { sv.close(); }
  console.log("music.test ok");
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
