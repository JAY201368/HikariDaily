import type { Genre, GenreAdvice, LightAssessment } from "../domain/types";

/** P6.5: generic style choices tied to light, without exposure measurements or brands. */
export function suggestFilm(genre: Genre, light: LightAssessment | null, stable: boolean): GenreAdvice["film"] {
  const caveat = "仅作色彩与颗粒风格参考，不保证预报中的效果；数码相机同样可用这些思路，现场曝光需自行判断。";
  if (genre === "street" && light?.character === "direct" && light.altitude !== null && light.altitude > 30) {
    return { type: "黑白负片", sensitivity: "中感", reason: "强反差街头光影可用黑白明暗与适度颗粒强调结构。", caveat };
  }
  if (light?.phase === "day" && light.character === "direct" && stable) {
    return genre === "landscape" ? { type: "彩色反转片", sensitivity: "低感",
      reason: "明亮且相对稳定的直射光可尝试细颗粒与鲜明色彩层次。", caveat: `反转片曝光宽容度有限，需现场谨慎测光。${caveat}` }
      : { type: "彩色负片", sensitivity: "低感", reason: "明亮且相对稳定的光线可选择细颗粒与柔和色彩倾向。", caveat };
  }
  return { type: "彩色负片", sensitivity: genre === "street" || light?.phase === "blue" ? "较高感" : "中感",
    reason: light ? "阴天、低照度或变化光线可用中高感与可见颗粒保留氛围，手持仍需现场判断。"
      : "光线依据不足，暂以中感负片作宽容的通用风格参考，待现场再调整。", caveat };
}
