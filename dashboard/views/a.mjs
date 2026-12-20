// A 街角（R1）：人行道 → 行道樹 → 雙線道 → 對面 2～4 層淺色公寓，晚上窗戶隨機亮、路燈亮
import { rng } from "./kit.mjs";
import { parts } from "./parts.mjs";
const flatSky = (d, u, n) => ({ day: [[d, 0], [d, 1]], dusk: [[u, 0], [u, 1]], night: [[n, 0], [n, 1]] });
export default {
  id: "A",   // 名字、說明在 index.html 的 VIEWS（選單要在載入主題之前就顯示）
  build(k, F) {
    const { THREE } = k, r = rng(5), P = parts(k, r), { x0: X0, x1: X1, z0: Z0, z1: Z1 } = F, SW = 3, RD = 5.5;
    k.sky(flatSky("#e7eef0", "#e8c3aa", "#1a2130"));
    P.ground(X0 - 80, Z0 - 80, X1 + 40, Z1 + 40, k.lam({ color: ["#cbdcae", "#c9b48e", "#2c3a3a"] }), -0.32);
    P.ground(X0 - SW, Z0 - SW, X1 + SW, Z1 + SW, P.paving(["#ece6dc", "#e8cdb6", "#4c5262"], 18), -0.28);
    const ROAD = k.lam({ color: ["#a9abaf", "#a08f8d", "#353c4c"] }), DASH = k.lam({ color: ["#f4f1ea", "#efd9c0", "#7a7d86"] }), SW2 = k.lam({ color: ["#e6e0d5", "#e2c5af", "#474d5d"] });
    P.ground(X0 - 80, Z0 - SW - RD, X1 + 40, Z0 - SW, ROAD, -0.29); P.ground(X0 - SW - RD, Z0 - 80, X0 - SW, Z1 + 40, ROAD, -0.29);
    for (let x = X0 - 60; x < X1 + 30; x += 4) P.ground(x, Z0 - SW - RD / 2 - 0.08, x + 2, Z0 - SW - RD / 2 + 0.08, DASH, -0.27);
    for (let z = Z0 - 60; z < Z1 + 30; z += 4) P.ground(X0 - SW - RD / 2 - 0.08, z, X0 - SW - RD / 2 + 0.08, z + 2, DASH, -0.27);
    P.ground(X0 - 80, Z0 - SW - RD - 2.5, X1 + 40, Z0 - SW - RD, SW2, -0.28); P.ground(X0 - SW - RD - 2.5, Z0 - 80, X0 - SW - RD, Z1 + 40, SW2, -0.28);
    const COLS = [["#f2ece2", "#f0d6c2", "#5d6579"], ["#e9e1d4", "#e8cdb8", "#666d80"], ["#e3e7ea", "#dcd0cc", "#585f73"], ["#f1e6da", "#efd2bd", "#6a6578"]].map(c => P.bldMat(c));
    const fz = Z0 - SW - RD - 2.5, fx = X0 - SW - RD - 2.5;
    for (let x = X0 - 34; x < X1 + 26;) { const w = 8 + Math.round(r() * 2) * 2, d = 10; P.building(x + w / 2, fz - d / 2, w, d, 2 + Math.floor(r() * 3), COLS[Math.floor(r() * 4)]); x += w + 0.4; }
    for (let z = fz; z < Z1 + 26;) { const d = 8 + Math.round(r() * 2) * 2, w = 10; P.building(fx - w / 2, z + d / 2, w, d, 2 + Math.floor(r() * 3), COLS[Math.floor(r() * 4)]); z += d + 0.4; }
    for (let x = X0 + 1; x < X1 + 4; x += 6) P.tree(x, Z0 - SW + 0.9, 0.9 + r() * 0.25);
    for (let z = Z0 + 4; z < Z1 + 4; z += 6) P.tree(X0 - SW + 0.9, z, 0.9 + r() * 0.25);
    for (let x = X0 + 4; x < X1; x += 12) P.lamp(x, Z0 - SW + 0.4); for (let z = Z0 + 7; z < Z1; z += 12) P.lamp(X0 - SW + 0.4, z);
    const HEDGE = k.lam({ color: ["#7aa65a", "#7f8a49", "#26372b"] });   // 前面兩邊（鏡頭這側，沒有牆）：人行道外一圈矮花圃
    P.box(X1 - X0 + 2 * SW, 0.5, 0.8, HEDGE, (X0 + X1) / 2, -0.05, Z1 + SW - 0.4); P.box(0.8, 0.5, Z1 - Z0 + 2 * SW, HEDGE, X1 + SW - 0.4, -0.05, (Z0 + Z1) / 2);
    return k.flush();
  },
};
