// B 綠地（R1）：辦公室在公園邊，窗外是草地、步道、成群的樹；遠處一排很淡的低樓，晚上步道燈亮
import { rng } from "./kit.mjs";
import { parts } from "./parts.mjs";
const flatSky = (d, u, n) => ({ day: [[d, 0], [d, 1]], dusk: [[u, 0], [u, 1]], night: [[n, 0], [n, 1]] });
export default {
  id: "B",
  build(k, F) {
    const r = rng(5), P = parts(k, r), { x0: X0, x1: X1, z0: Z0, z1: Z1 } = F;
    k.sky(flatSky("#e7eef0", "#e8c3aa", "#1a2130"));
    P.ground(X0 - 90, Z0 - 90, X1 + 40, Z1 + 40, k.lam({ color: ["#bcd59c", "#c4b98a", "#283833"] }), -0.32);
    P.ground(X0 - 2.5, Z0 - 2.5, X1 + 2.5, Z1 + 2.5, P.paving(["#ece6dc", "#e3c8b2", "#3a3f48"], 12), -0.28);
    const PATH = k.lam({ color: ["#efe7d6", "#e6cdb2", "#3b4048"] }), HEDGE = k.lam({ color: ["#79a457", "#7f8a49", "#22322a"] });
    P.ground(X0 - 60, Z0 - 12, X1 + 30, Z0 - 9.6, PATH, -0.29); P.ground(X0 - 12, Z0 - 60, X0 - 9.6, Z1 + 30, PATH, -0.29);
    P.box(X1 - X0 + 5, 0.55, 0.7, HEDGE, (X0 + X1) / 2, -0.05, Z0 - 3.2); P.box(0.7, 0.55, Z1 - Z0 + 5, HEDGE, X0 - 3.2, -0.05, (Z0 + Z1) / 2);
    const ok = (x, z) => !(x > X0 - 4 && z > Z0 - 4) && !(Math.abs(z - (Z0 - 10.8)) < 2.2) && !(Math.abs(x - (X0 - 10.8)) < 2.2);
    for (let i = 0; i < 140; i++) { const x = X0 - 45 + r() * (X1 - X0 + 75), z = Z0 - 45 + r() * (Z1 - Z0 + 75); if ((x < X0 - 4.5 || z < Z0 - 4.5) && ok(x, z) && (x < X0 - 5 || z < Z0 - 5)) P.tree(x, z, 0.8 + r() * 0.7); }
    for (let x = X0 - 2; x < X1; x += 10) P.lamp(x, Z0 - 9.2); for (let z = Z0 + 2; z < Z1; z += 10) P.lamp(X0 - 9.2, z);
    const FAR = [["#d7e0e4", "#e2bfa9", "#2a3242"], ["#dde3e3", "#dcb7a6", "#2e3546"]].map(c => P.bldMat(c));   // 遠景：很淡的低樓（顏色接近背景）
    for (let x = X0 - 50; x < X1 + 30;) { const w = 10 + r() * 8; P.building(x + w / 2, Z0 - 52, w, 10, 3 + Math.floor(r() * 3), FAR[Math.floor(r() * 2)]); x += w + 3; }
    for (let z = Z0 - 40; z < Z1 + 30;) { const d = 10 + r() * 8; P.building(X0 - 52, z + d / 2, 10, d, 3 + Math.floor(r() * 3), FAR[Math.floor(r() * 2)]); z += d + 3; }
    for (const [x, z] of [[X1 + 5, Z1 - 4], [X1 + 6, Z0 + 6], [X0 + 8, Z1 + 5], [X1 + 4.5, Z1 + 4.5]]) P.tree(x, z, 1);
    return k.flush();
  },
};
