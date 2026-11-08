// 外型組合（R7）：Kenney Mini Characters（CC0）的頭和身體任意組合＋服裝 8 色＋膚色 4 色；「待新人訓練」的灰色。
// 做法：不改調色盤原本的色塊，而是把「皮膚」「上衣」那幾個頂點的 UV 搬到調色盤沒用到的黑色區（第 0、1 列），那裡預先畫好新色塊。
// 全部人共用一張貼圖、一個材質（灰色是第二張貼圖、第二個材質）；每個人只複製自己的 geometry。
// 注意：材質是全部人共用的。之後要做「只讓某一個人發亮或變透明」的效果，改 ring、名牌，或換一個材質，不能改共用的這個，否則全部人一起變。
import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { OUTFIT_COLORS, SKIN_TONES, SKIN_SW, TOP_SW } from "/layout.mjs";

const OUT_SLOT = k => [0, k];        // 服裝色 k → 第 0 列第 k 欄（原本全黑、沒用到）
const SKIN_SLOT = k => [1, 1 + k];   // 膚色 k → 第 1 列第 1+k 欄（第 1 列第 0 欄是原本的粉紫色，不能用）

// ---- 貼圖：原調色盤＋12 個新色塊；另一張灰階版給「待新人訓練」 ----
let TEX = null;
export function textures() {
  return TEX ??= (async () => {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = "/assets/kenney/characters/Textures/colormap.png"; });
    const cv = document.createElement("canvas"); cv.width = cv.height = 512; const x = cv.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
    // 新色塊 = 目標色 × (來源格 ÷ 來源格的純色)，保留漸層明暗。服裝用白色 3:4 當來源，皮膚用淺膚 3:7。直接用 sRGB 數值（THREE.Color 會轉成線性，顏色會變深）
    const tint = ([sr, sc], [dr, dc], hex) => {
      const src = x.getImageData(sc * 64, sr * 128, 64, 128), a = src.data, ref = [a[40], a[41], a[42]], T = [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16));
      for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) a[i + k] = Math.min(255, T[k] * a[i + k] / ref[k]);
      x.putImageData(src, dc * 64, dr * 128);
    };
    OUTFIT_COLORS.forEach((h, k) => tint([3, 4], OUT_SLOT(k), h));
    SKIN_TONES.forEach((h, k) => tint([3, 7], SKIN_SLOT(k), h));
    const mk = c => { const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; return t; };
    // 灰階：亮度 → 跟暖白 #ece6dc 混 45%，看起來是「還沒上色」而不是「壞掉」
    const g = document.createElement("canvas"); g.width = g.height = 512; const gx = g.getContext("2d"); gx.drawImage(cv, 0, 0);
    const d = gx.getImageData(0, 0, 512, 512), b = d.data;
    for (let i = 0; i < b.length; i += 4) { const L = 0.3 * b[i] + 0.59 * b[i + 1] + 0.11 * b[i + 2]; b[i] = L * 0.55 + 236 * 0.45; b[i + 1] = L * 0.55 + 230 * 0.45; b[i + 2] = L * 0.55 + 220 * 0.45; }
    gx.putImageData(d, 0, 0);
    const mat = t => new THREE.MeshStandardMaterial({ map: mk(t), metalness: 0, roughness: 1 });
    return { color: mat(cv), grey: mat(g) };
  })();
}

// 換頭：用身體的骨頭＋頭自己的 boneInverses、bindMatrix 綁（R7）。直接用身體的 skeleton 時，female-f 的頭綁定矩陣跟別人不同，會浮在半空。
// 骨頭照名字對；有任何一根在身體上找不到（換了別的素材）→ 不換頭，印警告（B4 m12）
export function swapHead(obj, headGltf) {
  const src = SkeletonUtils.clone(headGltf.scene);
  const oldHead = obj.getObjectByName("head-mesh"), head = src.getObjectByName("head-mesh");
  if (!oldHead?.isSkinnedMesh || !head?.isSkinnedMesh) return false;
  const bones = head.skeleton.bones.map(b => obj.getObjectByName(b.name));
  if (bones.some(b => !b)) { console.warn("swapHead：身體缺骨頭，不換頭", head.skeleton.bones.filter((b, i) => !bones[i]).map(b => b.name)); return false; }
  obj.updateMatrixWorld(true); src.updateMatrixWorld(true);
  const at = root => root.getObjectByName("head").getWorldPosition(new THREE.Vector3());
  const d = at(obj).sub(at(src));
  head.geometry = head.geometry.clone();
  head.geometry.translate(d.x, d.y, d.z);
  head.bind(new THREE.Skeleton(bones, head.skeleton.boneInverses), head.bindMatrix);
  oldHead.parent.add(head); oldHead.removeFromParent();
  return true;
}

// 把 mesh 裡落在 from 格的頂點 UV 平移到 to 格（只動這個人的 geometry 複本）。keep(i) 可再篩頂點
const cell = (u, v) => `${Math.min(3, Math.floor(v * 4))}:${Math.min(7, Math.floor(u * 8))}`;
function remap(mesh, from, [tr, tc], keep = () => true) {
  const [fr, fc] = from.split(":").map(Number), uv = mesh.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    if (cell(u, v) === from && keep(i)) uv.setXY(i, u + (tc - fc) / 8, v + (tr - fr) / 4);
  }
  uv.needsUpdate = true;
}
const UPPER = new Set(["torso", "arm-left", "arm-right"]);
const boneOf = (mesh, i) => { const j = mesh.geometry.attributes.skinIndex, w = mesh.geometry.attributes.skinWeight; let best = 0; for (let k = 1; k < 4; k++) if (w.getComponent(i, k) > w.getComponent(i, best)) best = k; return mesh.skeleton.bones[j.getComponent(i, best)].name; };

// 組一個人：bodyGltf 的身體＋headGltf 的頭（null＝同一個模型）；look 有 outfit／skin 就搬 UV。回傳 three.js 物件（還沒套材質，用 paint()）
export function build(bodyGltf, headGltf, look) {
  const obj = SkeletonUtils.clone(bodyGltf.scene);
  const swapped = headGltf && headGltf !== bodyGltf ? swapHead(obj, headGltf) : false;
  const H = obj.getObjectByName("head-mesh"), B = obj.getObjectByName("body-mesh");
  if (H && !swapped) H.geometry = H.geometry.clone();
  if (B) B.geometry = B.geometry.clone();
  if (look && H && B) {
    const head = swapped ? look.head : look.body;
    if (look.skin != null) { remap(H, SKIN_SW[head], SKIN_SLOT(look.skin)); remap(B, SKIN_SW[look.body], SKIN_SLOT(look.skin)); }
    if (look.outfit != null) remap(B, TOP_SW[look.body], OUT_SLOT(look.outfit), i => UPPER.has(boneOf(B, i)));
  }
  obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  return obj;
}
// 套共用材質：pending＝待新人訓練（灰）
export async function paint(obj, pending = false) {
  const t = await textures(), m = pending ? t.grey : t.color;
  obj.traverse(o => { if (o.isMesh) o.material = m; });
}
