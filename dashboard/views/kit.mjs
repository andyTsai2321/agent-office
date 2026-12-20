// 窗外景主題共用的工具（R4）：主題模組只建遠景，顏色、亮度、透明度都寫成 [白天, 黃昏, 夜晚] 三個值，
// 換時段時 apply(mix) 只改材質的值（不重建）；同一種材質的幾何合併成一個 mesh；dispose() 把這個主題建的東西全部釋放。
// 主題模組：export default { id, build(k, F) }（名字、說明在 index.html 的 VIEWS），F 是樓層 { x0, x1, z0, z1 }
const IDX = { day: 0, dusk: 1, night: 2 };
export function makeKit(THREE, mergeGeometries) {
  const group = new THREE.Group(), tints = [], textures = [], buckets = new Map();
  group.name = "view";
  const lerpVal = (spec, mix) => {
    const a = spec[IDX[mix.from]], b = spec[IDX[mix.to]];
    if (typeof a === "number") return a + (b - a) * mix.t;
    return new THREE.Color(a).lerp(new THREE.Color(b), mix.t);
  };
  // 材質：spec 裡 [d, u, n] 的欄位會跟著時段換；其他欄位直接給 three.js
  const tint = (m, spec) => { tints.push([m, spec]); return m; };
  const split = (o = {}) => { const fixed = {}, live = {}; for (const [k, v] of Object.entries(o)) (Array.isArray(v) && v.length === 3 && typeof v[0] !== "object" ? live : fixed)[k] = v; return [fixed, live]; };
  const make = (Ctor, o, extra = {}) => { const [fixed, live] = split(o); const m = new Ctor({ ...fixed, ...extra }); for (const [k, v] of Object.entries(live)) m[k] = typeof v[0] === "number" ? v[0] : new THREE.Color(v[0]); return tint(m, live); };
  const k = {
    THREE, group,
    std: o => make(THREE.MeshStandardMaterial, o),
    lam: o => make(THREE.MeshLambertMaterial, o, { flatShading: true }),
    // 本身會亮的細線（LED）：不受光照、不加真的光源；opacity 0 時整個不畫，2D 模式也藏（index.html 看 userData.led）
    led: o => { const m = make(THREE.MeshBasicMaterial, o, { transparent: true }); m.userData.led = true; return m; },
    tex(w, h, draw, rep = [1, 1]) {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h; draw(cv.getContext("2d"), w, h);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); t.anisotropy = 4; textures.push(t); return t;
    },
    // 天空：每個時段一組漸層色標 [[顏色, 位置], …]（三組的色標數要一樣）；A、B 用單色就寫兩個一樣的色標
    sky(spec) {
      const cv = document.createElement("canvas"); cv.width = 4; cv.height = 256;
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; textures.push(t);
      k.skyTex = t; k.skySpec = spec; return t;
    },
    // 把一個幾何放進材質 m 的那一桶（位置、旋轉、縮放先烤進頂點），flush() 時同一桶合併成一個 mesh
    put(geo, m, x = 0, y = 0, z = 0, { rx = 0, ry = 0, sx = 1, sy = 1, sz = 1 } = {}) {
      const g = geo.index ? geo.toNonIndexed() : geo; if (g !== geo) geo.dispose();
      if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
      if (rx) g.rotateX(rx); if (ry) g.rotateY(ry);
      g.translate(x, y, z);
      if (!buckets.has(m)) buckets.set(m, []); buckets.get(m).push(g);
    },
    flush() {
      for (const [m, geos] of buckets) {
        const g = mergeGeometries(geos, false); for (const x of geos) x.dispose();
        const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = false; o.matrixAutoUpdate = false; o.updateMatrix();   // 遠景不投影、不收影（R4）
        if (m.userData.led) o.userData.led = true;
        group.add(o);
      }
      buckets.clear();
      return group;
    },
    apply(mix) {
      for (const [m, spec] of tints) for (const [key, v] of Object.entries(spec)) { const x = lerpVal(v, mix); if (x?.isColor) m[key].copy(x); else m[key] = x; }
      for (const [m] of tints) if (m.userData.led) m.visible = m.opacity > 0.01;
      if (k.skyTex) {
        const a = k.skySpec[mix.from], b = k.skySpec[mix.to], c = k.skyTex.image.getContext("2d"), gr = c.createLinearGradient(0, 0, 0, 256);
        a.forEach(([col, at], i) => gr.addColorStop(at + (b[i][1] - at) * mix.t, "#" + new THREE.Color(col).lerp(new THREE.Color(b[i][0]), mix.t).getHexString()));
        c.fillStyle = gr; c.fillRect(0, 0, 4, 256); k.skyTex.needsUpdate = true;
      }
    },
    dispose() {
      group.traverse(o => { if (!o.isMesh) return; o.geometry.dispose(); const m2 = o.userData.mat2d; if (m2 && m2 !== o.userData.mat3d) m2.dispose(); });   // 2D 的平面材質也放掉（審查 office-polish B3 N1）
      for (const [m] of tints) m.dispose();
      for (const t of textures) t.dispose();
      group.removeFromParent();
    },
  };
  return k;
}
// 主題裡常用的：立面貼圖照實際尺寸重複（每 bay 公尺一格、每 floors 層一格）
export function uvFit(g, w, h, d, bay, rowH) {
  const uv = g.attributes.uv;
  for (let f = 0; f < 6; f++) { const across = f < 2 ? d : w; for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * across / bay, uv.getY(i) * h / rowH); }
  return g;
}
export const rng = seed => () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
