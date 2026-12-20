// 窗外的時段（R1、R4）：照台北每個月的日出日落切白天／黃昏／夜晚，兩個時段之間 20 分鐘慢慢換。
// 純函式：index.html 和 node 測試（time.test.mjs）共用。用這台電腦的本地時間；表是台北的整數值，出國差幾十分鐘可以接受（R1）
// 每個月 [日出, 日落]（分鐘，從 0:00 算）
const SUN = [[400, 1045], [390, 1065], [365, 1080], [335, 1095], [315, 1110], [305, 1125], [315, 1125], [330, 1110], [340, 1085], [350, 1055], [370, 1030], [390, 1030]];
export const FADE = 20;   // 過渡分鐘數
// 一天裡時段開始的分鐘（照順序）：清晨黃昏（日出前 30）→ 白天（日出後 30）→ 黃昏（日落前 45）→ 夜晚（日落後 30）
export function bounds(month) {
  const [rise, set] = SUN[month];
  return [[rise - 30, "dusk"], [rise + 30, "day"], [set - 45, "dusk"], [set + 30, "night"]];
}
// 現在的時段：{ from, to, t }。t 是 0～1，從 from 換到 to 的進度；不在過渡中就是 from === to、t = 1。
// 過渡放在邊界前後各 10 分鐘（邊界那一刻剛好換一半）
export function todAt(d = new Date()) {
  const m = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60, B = bounds(d.getMonth());
  let cur = "night";   // 午夜到清晨黃昏之前
  for (const [at, tod] of B) if (m >= at) cur = tod;
  for (let i = 0; i < B.length; i++) {
    const [at, tod] = B[i], prev = i ? B[i - 1][1] : "night";
    if (m >= at - FADE / 2 && m < at + FADE / 2) return { from: prev, to: tod, t: (m - (at - FADE / 2)) / FADE };
  }
  return { from: cur, to: cur, t: 1 };
}
// 只要一個時段（給 ?t= 指定、縮圖、畫面上的字）：過渡中取比較接近的那一邊
export const todOf = mix => (mix.t < 0.5 ? mix.from : mix.to);
export const TOD_NAME = { day: "白天", dusk: "黃昏", night: "夜晚" };
