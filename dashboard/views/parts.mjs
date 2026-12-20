// A 街角、B 綠地共用的零件（照 R1 outside.js 拆出來）：地面、樹、路燈、對面公寓。全部放進 kit 的桶，最後合併
import { uvFit } from "./kit.mjs";
export const FLOOR_H = 3.2, BAY = 4;
export function parts(k, r) {
  const { THREE } = k;
  const ground = (x0, z0, x1, z1, m, top, th = 0.05) => k.put(new THREE.BoxGeometry(x1 - x0, th, z1 - z0), m, (x0 + x1) / 2, top - th / 2, (z0 + z1) / 2);
  const box = (w, h, d, m, x, y, z) => k.put(new THREE.BoxGeometry(w, h, d), m, x, y, z);
  // 樹：3 種葉色、一種樹幹；每棵 1 根樹幹＋4 團樹冠，同一種材質的全部合併成一個 mesh
  const LEAF = [k.lam({ color: ["#86b366", "#8f9a52", "#2c4032"] }), k.lam({ color: ["#6f9f55", "#7a8446", "#24362a"] }), k.lam({ color: ["#9cc47a", "#a3a35c", "#33493a"] })];
  const TRUNK = k.lam({ color: ["#8a6a4f", "#6f5242", "#3a2e28"] });
  const tree = (x, z, s = 1) => {
    k.put(new THREE.CylinderGeometry(0.11 * s, 0.15 * s, 1.7 * s, 6), TRUNK, x, 0.85 * s - 0.3, z);
    const L = LEAF[Math.floor(r() * 3)];
    for (const [dx, dy, dz, rad] of [[0, 2.5, 0, 1.25], [0.55, 2.2, 0.25, 0.85], [-0.5, 2.3, -0.2, 0.9], [0.1, 3.05, 0.1, 0.8]]) k.put(new THREE.IcosahedronGeometry(rad * s, 0), L, x + dx * s, dy * s - 0.3, z + dz * s);
  };
  // 路燈：燈頭是自己會亮的球（emissive），晚上地上一片半透明暖色光圈；不加真的光源（R1）
  const POLE = k.lam({ color: ["#4a4d52", "#4a4d52", "#3a3d42"] });
  const BULB = k.std({ color: "#fff4d6", emissive: "#ffd58a", emissiveIntensity: [0, 0.6, 3] });
  const POOL = k.led({ color: ["#ffcf7a", "#ffcf7a", "#ffcf7a"], opacity: [0, 0, 0.22], depthWrite: false });
  const lamp = (x, z) => {
    k.put(new THREE.CylinderGeometry(0.05, 0.06, 3.2, 6), POLE, x, 1.3, z);
    k.put(new THREE.SphereGeometry(0.22, 10, 8), BULB, x, 3.0, z);
    k.put(new THREE.CircleGeometry(2.2, 24), POOL, x, -0.27, z, { rx: -Math.PI / 2 });
  };
  // 公寓立面：每層 3.2m、每 4m 一扇大窗；晚上亮窗用 emissiveMap（35% 的窗）。貼圖 4×4 格＝4 層×4 扇，照實際尺寸重複
  const facade = lit => k.tex(256, 256, (c, w, h) => {
    c.fillStyle = lit ? "#000" : "#fff"; c.fillRect(0, 0, w, h);
    let s2 = 17; const r2 = () => (s2 = (s2 * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x = i * 64 + 12, y = j * 64 + 14, ww = 40, hh = 36;
      if (lit) { if (r2() > 0.65) { c.fillStyle = r2() > 0.3 ? "#e8a95a" : "#f3cf96"; c.fillRect(x + 3, y + 3, ww - 6, hh - 6); } continue; }
      c.fillStyle = "#f7f4ee"; c.fillRect(x - 3, y - 3, ww + 6, hh + 6);
      c.fillStyle = "#56647a"; c.fillRect(x, y, ww, hh); c.fillStyle = "rgba(255,255,255,.22)"; c.fillRect(x, y, ww * 0.45, hh);
      c.fillStyle = "#cfc8bc"; c.fillRect(x - 6, y + hh + 6, ww + 12, 4);
    }
  });
  const FT = facade(false), FL = facade(true);
  const bldMat = col => k.std({ color: col, map: FT, roughness: 0.9, emissive: 0xffffff, emissiveMap: FL, emissiveIntensity: [0, 0.15, 0.9] });
  const ROOF = k.lam({ color: ["#d9d2c6", "#c9a995", "#3a3f4d"] });
  const building = (x, z, w, d, floors, m) => {
    const h = floors * FLOOR_H + 0.6;
    k.put(uvFit(new THREE.BoxGeometry(w, h, d), w, h, d, BAY * 4, FLOOR_H * 4), m, x, h / 2 - 0.3, z);
    box(w + 0.2, 0.25, d + 0.2, ROOF, x, h - 0.3 + 0.12, z);   // 女兒牆（蓋住屋頂那一面的立面貼圖）
  };
  // 人行道地磚：貼圖只畫白底和縫，顏色交給 material.color（跟著時段換）
  const paving = (col, n) => k.std({ color: col, roughness: 0.95, map: k.tex(128, 128, (c, w, h) => { c.fillStyle = "#fff"; c.fillRect(0, 0, w, h); c.fillStyle = "rgba(0,0,0,.09)"; for (let i = 0; i < 4; i++) { c.fillRect(0, i * 32, w, 2); c.fillRect(i * 32, 0, 2, h); } }, [n, n]) });
  return { ground, box, tree, lamp, building, bldMat, paving };
}
