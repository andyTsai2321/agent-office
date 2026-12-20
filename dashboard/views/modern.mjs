// C 高樓層的兩個現代版本（R4 modern.js）：C1 玻璃帷幕、C2 白色樓板。辦公室在 20 樓，往下看是別棟的屋頂，沒有地面
// C1：藍灰玻璃＋細直框，鄰棟分段退縮、退縮平台和屋頂綠化；黃昏、夜晚轉角和屋頂有 LED 細線，部分樓層一條暖色燈帶
// C2：深色玻璃芯＋每層外凸的白樓板（自己這棟每 2 層一片），夜晚樓板底下一條暖色 LED
import { rng, uvFit } from "./kit.mjs";
const FH = 3.2, TOP = -0.3;
export function buildModern(k, F, C1) {
  const { THREE } = k, r = rng(5), { x0: X0, x1: X1, z0: Z0, z1: Z1 } = F, W0 = X1 - X0, D0 = Z1 - Z0;
  k.sky({ day: [["#b9d6ea", 0], ["#e6f0f4", 0.75], ["#f4f2ec", 1]], dusk: [["#6c6a9a", 0], ["#e9a184", 0.6], ["#ffd9b0", 1]], night: [["#0f1626", 0], ["#1e2a44", 0.7], ["#3a3550", 1]] });
  // 帷幕貼圖：一格＝6m 寬 × 4 層；每 1.5m 一根細直框、每層一條窄樓板帶。顏色交給 material.color；亮的樓層用 emissiveMap（只有一條細暖色帶）
  const curtain = lit => k.tex(256, 256, (c, w, h) => {
    if (lit) { c.fillStyle = "#000"; c.fillRect(0, 0, w, h); let s = 31; const q = () => (s = (s * 9301 + 49297) % 233280) / 233280;
      for (let f = 0; f < 4; f++) { if (q() < 0.6) continue; const a = Math.floor(q() * 3) * 64, b = Math.min(256, a + 64 + Math.floor(q() * 2) * 64); c.fillStyle = q() > 0.4 ? "#c8924e" : "#d9b07a"; c.fillRect(a + 2, f * 64 + 26, b - a - 4, 18); } return; }
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, "#ffffff"); g.addColorStop(1, "#d9dee3"); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = "rgba(255,255,255,.55)"; for (let i = 0; i < 4; i++) c.fillRect(i * 64, 0, 2, h);
    c.fillStyle = "rgba(60,70,85,.18)"; for (let f = 0; f < 4; f++) c.fillRect(0, f * 64 + 56, w, 8);
  });
  const CT = curtain(false), CL = curtain(true), glassCache = new Map();
  const glass = col => { const key = col.join(); if (!glassCache.has(key)) glassCache.set(key, k.std({ color: col, map: CT, roughness: 0.25, metalness: 0.35, emissive: 0xffffff, emissiveMap: CL, emissiveIntensity: [0, 0.2, 0.6] })); return glassCache.get(key); };
  const ROOF = k.lam({ color: ["#d4d8dc", "#c9b2a6", "#2a303c"] }), GREEN = k.lam({ color: ["#8fbf6a", "#9a9a58", "#26382d"] }), WHITE = k.std({ color: ["#f6f6f3", "#f1dccd", "#3a4050"], roughness: 0.6, emissive: "#e8cf9f", emissiveIntensity: [0, 0.12, 0.85] });   // C2 夜晚：樓板邊緣整條是暖色燈帶（R4 C2-night）
  const LEAF = [["#86b366", "#8f9a52", "#2c4032"], ["#6f9f55", "#7a8446", "#24362a"], ["#9cc47a", "#a3a35c", "#33493a"]].map(c => k.lam({ color: c }));
  // LED：白天不畫，黃昏 0.6 淡入，夜晚 1（R4）
  const LED = k.led({ color: ["#ffffff", "#ffe9d2", "#bfe9ff"], opacity: [0, 0.6, 1] }), LEDW = k.led({ color: ["#ffffff", "#ffd7b0", "#ffcf8a"], opacity: [0, 0.6, 1] });
  const B = (w, h, d, m, x, y, z) => k.put(new THREE.BoxGeometry(w, h, d), m, x, y, z);
  const ledEdges = (x, z, w, d, y0, y1) => { const t = 0.12, h = y1 - y0;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B(t, h, t, LED, x + sx * w / 2, y0 + h / 2, z + sz * d / 2);
    B(w + t, t, t, LED, x, y1, z - d / 2); B(w + t, t, t, LED, x, y1, z + d / 2); B(t, t, d + t, LED, x - w / 2, y1, z); B(t, t, d + t, LED, x + w / 2, y1, z); };
  const treeTop = (x, y, z, s = 1) => k.put(new THREE.IcosahedronGeometry(0.9 * s, 0), LEAF[Math.floor(r() * 3)], x, y + 0.9 * s, z, { sy: 0.85 });
  const COLS = [["#9fb6c8", "#a493a4", "#1d2636"], ["#b7c6d2", "#b49b9f", "#222b3b"], ["#a7b9c4", "#9c8fa6", "#1a2232"]], CORE = ["#8797a6", "#8a7d8e", "#151c28"];
  // 一棟塔樓：從頂部 top 往下 60m；steps＝[寬比, 深比, 層數] 由下往上退縮，每個退縮平台做綠化
  function tower(cx, cz, w, d, top, steps, ci) {
    let y = top - 60;
    steps.forEach(([kw, kd, fl], i) => {
      const bw = w * kw, bd = d * kd, h = i === steps.length - 1 ? top - y : fl * FH;
      if (C1) k.put(uvFit(new THREE.BoxGeometry(bw, h, bd), bw, h, bd, 6, FH * 4), glass(COLS[ci % 3]), cx, y + h / 2, cz);
      else {
        B(bw - 0.6, h, bd - 0.6, glass(CORE), cx, y + h / 2, cz);
        const n = Math.round(h / FH); for (let j = 1; j <= n; j++) { const yy = y + j * FH - 0.12; if (yy > top - 0.2) break; B(bw + 0.5, 0.24, bd + 0.5, WHITE, cx, yy, cz); B(bw + 0.52, 0.04, bd + 0.52, LEDW, cx, yy - 0.15, cz); }
      }
      const ny = y + h;
      if (i < steps.length - 1) { B(bw - 0.4, 0.3, bd - 0.4, GREEN, cx, ny + 0.15, cz); for (let j = 0; j < 3; j++) treeTop(cx + (r() - 0.5) * (bw - 2), ny + 0.3, cz + (r() - 0.5) * (bd - 2), 0.8 + r() * 0.5); }
      else { B(bw, 0.35, bd, ROOF, cx, ny + 0.17, cz); if (C1) B(bw * 0.45, 1.6, bd * 0.4, glass(COLS[(ci + 1) % 3]), cx, ny + 1.1, cz); }
      if (C1) ledEdges(cx, cz, bw, bd, y, ny);
      y = ny;
    });
  }
  // 自己這棟：只畫到辦公室樓板底下
  if (C1) { k.put(uvFit(new THREE.BoxGeometry(W0 + 0.4, 60, D0 + 0.4), W0, 60, D0, 6, FH * 4), glass(["#a9bccb", "#ad9aab", "#1c2433"]), (X0 + X1) / 2, TOP - 30, (Z0 + Z1) / 2);
    const t = 0.14; B(W0 + 0.6, t, t, LED, (X0 + X1) / 2, TOP - 0.05, Z1 + 0.22); B(t, t, D0 + 0.6, LED, X1 + 0.22, TOP - 0.05, (Z0 + Z1) / 2); }
  else { B(W0 - 0.2, 60, D0 - 0.2, glass(CORE), (X0 + X1) / 2, TOP - 30, (Z0 + Z1) / 2);
    for (let j = 0; j < 9; j++) { const yy = TOP - 0.15 - j * FH * 2; B(W0 + 0.8, 0.26, D0 + 0.8, WHITE, (X0 + X1) / 2, yy, (Z0 + Z1) / 2); B(W0 + 0.82, 0.04, D0 + 0.82, LEDW, (X0 + X1) / 2, yy - 0.16, (Z0 + Z1) / 2); } }
  // 鄰棟：屋頂都在辦公室樓板以下（往下看），高低錯開；每棟 2～3 段退縮
  const spots = [[-24, -20, 14, 12, -4], [-38, 2, 12, 16, -9], [-22, -42, 16, 12, -3], [-44, -26, 14, 14, -12], [-6, -34, 12, 12, -14], [-40, 26, 14, 12, -6], [10, -40, 14, 14, -8], [28, -30, 12, 12, -5]];
  spots.forEach(([dx, dz, w, d, top], i) => tower(X0 + dx + (dx > 0 ? W0 : 0), Z0 + dz, w, d, top, i % 3 === 0 ? [[1, 1, 14], [0.75, 0.8, 0]] : i % 3 === 1 ? [[1, 1, 12], [0.8, 0.7, 3], [0.55, 0.55, 0]] : [[1, 1, 16], [0.7, 0.85, 0]], i));
  // 雲：白天、黃昏才有（夜晚透明度 0）
  const CLD = k.lam({ color: ["#ffffff", "#ffe2cf", "#ffffff"], opacity: [0.8, 0.8, 0], transparent: true });
  for (const [x, y, z, s] of [[X0 - 30, -10, Z0 + 6, 3], [X0 - 10, -15, Z0 - 28, 3.6], [X0 - 46, -16, Z0 - 12, 4], [X1 + 8, -12, Z0 - 34, 3]]) for (let j = 0; j < 3; j++) k.put(new THREE.IcosahedronGeometry(s * (1 - j * 0.2), 0), CLD, x + j * s * 0.9, y, z + j * 0.6, { sy: 0.45 });
  return k.flush();
}
