/**
 * 文件作用：从日刊快照提取私人摄影建议的事实与约束，检查生成文本的时态、题材叙述和知识引用。
 *
 * 模块调用关系：
 * - 上游调用方：workspace/advice 执行建议校验，评估脚本 replay_unseen_prose.ts 引用免责声明检测。
 * - 下游依赖：domain/workspace/advice 定义建议契约，domain/time 计算上海日期，workspace/knowledge 生成引用键与证据引用。
 */
import "server-only";
import type { Genre } from "../../domain/types";
import { shanghaiDate, windowStatus } from "../../domain/time";
import type { ReadableJournal } from "../../shared/journal-read";
import { genreNarrativeSchema, type AdviceConstraints, type GenreNarrative } from "../../domain/workspace/advice";
import type { KnowledgeContext, KnowledgeEvidence } from "../../domain/workspace/knowledge";
import { applicable, evidenceReference, referenceKey } from "./knowledge";
export const GENRES: Genre[] = ["landscape", "portrait", "street"];
const distinct = <T>(values: T[]) => [...new Set(values)];
const overlaps = (left: { start: string; end: string }, right: { start: string; end: string }) =>
  Date.parse(left.start) < Date.parse(right.end) && Date.parse(left.end) > Date.parse(right.start);

function selectedWindows(base: ReadableJournal, genre: Genre) {
  return base.projection.windows.filter(w => w.genre === genre && base.projection.mainWindowIds.includes(w.id)
    && w.qualification === "eligible" && !w.short && w.status !== "past" && w.remainingRange !== null)
    .map(w => ({ ...w, remainingRange: w.remainingRange! }));
}

export function adviceContext(base: ReadableJournal, genre: Genre): KnowledgeContext {
  const windows = selectedWindows(base, genre);
  const current = { start: base.projectedAt, end: base.weather.hours.at(-1)!.end };
  const ranges = windows.length ? windows.map(w => w.remainingRange) : [current];
  const hours = base.weather.hours.filter(hour => ranges.some(range => overlaps(hour, range)));
  // Unknown/stale/conflicting weather cannot establish a positive condition.
  const metricKnown = (name: "cloudTotal" | "visibility" | "precipitation") => hours.length > 0 && hours.every(h => h.weather[name].state === "ok" && h.weather[name].value !== null);
  const characters: string[] = hours.length ? distinct(hours.map(h => h.light.character)) : ["unknown"];
  if (!metricKnown("cloudTotal")) characters.push("unknown");
  const weather: string[] = [];
  if (metricKnown("visibility") && hours.every(h => h.weather.visibility.value! >= 10000)) weather.push("clear-distance");
  if (metricKnown("precipitation") && hours.every(h => h.weather.precipitation.value! > 0)) weather.push("rain-forecast");
  if (!weather.length) weather.push("unknown");
  const risks: string[] = base.projection.risks.filter(r => r.code !== "air-quality" && ranges.some(range => overlaps(r, range))).map(r => r.code);
  if (base.projection.eligibility.some(e => e.qualification === "blocked" && ranges.some(range => overlaps(e.range, range)))) risks.push("outdoor-blocked");
  return { genre, phases: hours.length ? distinct(hours.map(h => h.light.phase)) : ["unknown"], characters: distinct(characters), weather, equipment: [], aesthetics: [], risks: distinct(risks) };
}

export function adviceConstraints(base: ReadableJournal, genre: Genre): AdviceConstraints {
  const windows = selectedWindows(base, genre);
  const genreWindows = base.projection.windows.filter(w => w.genre === genre);
  return {
    status: windows.some(w => w.status === "ongoing") ? "now" : windows.length || genreWindows.some(w => w.status !== "past" && base.projection.waitingWindowIds.includes(w.id)) ? "upcoming" : genreWindows.some(w => w.status === "past") ? "passed" : "none",
    timing: windows.length ? `主推时段 ${windows.length} 段` : "无主推时段",
    limitations: distinct([...genreWindows.flatMap(w => w.blockers), ...base.projection.unknowns]),
    film: base.body.editorial?.chapters[genre]?.film ?? null,
    dataNote: base.weather.interpretation.dataNote,
    risks: base.projection.risks,
  };
}

export function buildAdviceFacts(base: ReadableJournal, genre: Genre) {
  const context = adviceContext(base, genre);
  const constraints = adviceConstraints(base, genre);
  const windows = selectedWindows(base, genre).slice(0, 3).map(w => ({ id: w.id, ...w.remainingRange, status: w.status }));
  const sunset = base.projection.sunset;
  return {
    [`${genre}:context`]: { locationId: base.location.id, localDate: base.localDate, projectedAt: base.projectedAt, state: base.weather.state, context },
    [`${genre}:timing`]: { timing: constraints.timing, status: constraints.status, windows },
    [`${genre}:light`]: { phases: context.phases, characters: context.characters },
    [`${genre}:conditions`]: {
      risks: constraints.risks.map(({ code, start, end }) => ({ code, start, end })),
      limitations: constraints.limitations.slice(0, 3),
      dataNote: constraints.dataNote,
      sunset: { state: sunset.selection.state, physicalLevel: base.body.sunset.overall.level },
    },
    [`${genre}:film`]: constraints.film,
  };
}

function hasFutureSunset(base: ReadableJournal) {
  const sunset = base.observer.solar.sunset;
  const selection = base.projection.sunset.selection.state;
  return !!sunset && Date.parse(sunset) > Date.parse(base.projectedAt)
    && (selection === "available" || selection === "nearby");
}

export function adviceTimingValid(base: ReadableJournal, genre: Genre, now: number) {
  const prior = Date.parse(base.projectedAt);
  const crosses = (instant: string | null) => instant !== null && prior < Date.parse(instant) && now >= Date.parse(instant);
  const solar = base.observer.solar;
  return shanghaiDate(now) === base.localDate
    && !crosses(solar.sunrise) && !crosses(solar.sunset)
    && selectedWindows(base, genre).every(({ range: { start, end } }) => windowStatus(start, end, prior) === windowStatus(start, end, now));
}
// Match the relation asserted by a clause. A negative word alone says nothing
// about whether prose is a disclaimer: missing inputs, risks, source types and
// distinctions between dimensions or scopes are legitimate product facts.
const pictureOutcome = /(?:色相|色彩|颜色|色调|暖色|余晖|霞色|霞光|晚霞|朝霞|着色|画面|成片|照片|出片|(?:拍摄|实拍|实际|最终|现场|实景)(?:效果|表现|结果|景象))(?!(?:的)?(?:资料|数据|记录|来源|字段|单位))/u;
const judgmentTool = /模型|评分|分级|评级|等级|得分|分数|指数/u;
const capabilityDenial = /(?:不能|不可|无法|难以|不足以|未必能|未必可)[^，,]{0,12}(?:推出|推断|推导|推知|判断|预测|预示|确定|代表|说明|反映|证明|决定|还原|对应|识别|当成|当作|当做|看成|看作|视作|视为|作为|用作|等同)|不(?:直接|完全|必然|准确)?(?:代表|等于|等同于?|意味着|对应)|(?:没有|不具备)[^，,]{0,24}(?:能力|功能)/u;
const deniesConfirmation = '(?:不是|并非|不构成|不代表|不等于|不意味着|不能作为|不能视为|不能视作|不能当作|不能当成)';
const observationType = '(?:实测|观测|实况|现场|实地)';
const proofOfOutcome = '(?:确认|证明|证实|验证|证据)';
// Outcome and modifiers may occur between observation type and proof, or
// observation type may qualify the outcome before the denial. Neither order
// requires those nouns to be adjacent. Ordinary absent records have no denial.
const confirmationDenial = new RegExp(
  `${deniesConfirmation}[^，,]{0,32}${observationType}[^，,]{0,24}${proofOfOutcome}`
  + `|${observationType}[^，,]{0,32}${deniesConfirmation}[^，,]{0,24}${proofOfOutcome}`
  + `|${deniesConfirmation}[^，,]{0,32}已(?:经)?(?:观测|实测)到`, 'u');

// Remove only an explicit method-comparison relation before checking model
// capability. Other relations in the same clause still undergo every guard.
const methodComparisons = [
  /(?:局部|局地|单点|峰值)[^，,]{0,16}(?:不能|不可|不应|无法|不宜|不)(?:直接|据此|全部|简单)?(?:代表|等同于?|替代|外推到?|外推至|推广到?|推广至)[^，,]{0,12}(?:整体|全空|整片天空|全域|整个天空)/gu,
  /(?:面积时间|面积积分|加权积分)[^，,]{0,12}(?:不能|不可|不)(?:直接|简单)?(?:等同于?|当成|当作|换算成|视作)[^，,]{0,8}(?:持续时长|持续时间|时长)/gu,
];

// These categories encode the repository's prose redline. Gaps are bounded and
// contain no nested repetitions. Sentence/clause boundaries keep a fact about
// one subject from supplying the context for an unrelated negative assertion.
const deferredJudgment = [
  /以[^，,]{0,12}(?:现场|实际|实拍)[^，,]{0,6}为准/u,
  /(?:仍需|仍须|仍要|还需|还须|还要|需要|须|需|要|取决于|依赖于)[^，,]{0,10}(?:现场|实拍|实际)[^，,]{0,10}(?:判断|确认|观察|记录|情况|条件|效果|亮度|云层)/u,
  /(?:有没有|是否|能否)[^，,]{0,16}(?:要看|取决于)[^，,]{0,10}(?:现场|实拍|实际)/u,
  /(?:现场|实拍|实地)[^，,]{0,12}(?:再判断|再确认|才知道|才能知道|决定效果)/u,
  /(?:实际|最终|现场|实拍|实地)[^，,]{0,8}(?:效果|结果|表现)[^，,]{0,8}(?:取决|受制|为准)/u,
  /(?:实际|最终|现场|实拍|实地)[^，,]{0,12}(?:须|需|要|待|得)[^，,]{0,8}(?:判断|确认|观察|核实)/u,
  /请自行[^，,]{0,5}(?:判断|确认)/u,
  /(?:最终|具体)[^，,]{0,8}仍[^，,]{0,6}(?:判断|观察)/u,
  /(?:通透度|能见度|光质|亮度|云层|霞色|反差)[^，,]{0,6}(?:现场|实地|实拍)(?:再)?(?:观察|判断|确认)\s*$/u,
  /(?:临近|临场|届时|到场|到现场)(?:时|后)?(?:再|自行)(?:判断|确认)\s*$/u,
];
const genericCaveats = [
  /(?:不|无法|难以|不能|不可|未能)(?:(?:对|为)[^，,]{0,12})?(?:作出|做出|作|做|提供)?(?:任何|充分|可靠|明确)?(?:保证|承诺|担保|确保)/u,
  /(?:仅|只)(?:供|作|做)参考|(?:拍摄|判断|建议)[^，,]{0,6}(?:仅供|只供)/u,
  /(?:不是|并非|未经|未经过|没有经过)[^，,]{0,12}(?:校准|校验)[^，,]{0,8}(?:概率|几率)/u,
  /(?:概率|几率)[^，,]{0,8}(?:未经|尚未|没有|未做)[^，,]{0,6}校准/u,
  /不代表[^，,]{0,8}(?:一定|必然)/u,
  /(?:实际|最终)(?:效果|结果)[^，,]{0,8}(?:无法确定|难以确定)|效果[^，,]{0,8}因人而异/u,
  /天气[^，,]{0,6}(?:随时变化|可能变化)/u,
];
const loweredExpectations = [
  /(?:不|不必|不用|无需|毋须|无须)[^，,]{0,12}(?:抱有|寄予|寄托)[^，,]{0,8}(?:期望|期待|预期|期盼|幻想)/u,
  /(?:别|不要|不宜|不应|不必|不用|无需|毋须|无须|勿|莫)[^，,]{0,16}(?:期望|期待|预期|期盼|指望|抱有幻想)/u,
  /(?:降低|放低|调低|下调|放平)[^，,]{0,6}(?:期望|期待|预期|心态)/u,
  /(?:期望|期待|预期)[^，,]{0,8}(?:放低|降低|调低|不宜过高|不要太高)/u,
  /参考价值[^，,]{0,8}(?:折扣|有限|降低|不高|不大|存疑)|(?:价值|意义)[^，,]{0,6}仅供参考/u,
];
const withheldOutcome = /(?:不|勿|别|不要|不宜|不应|避免)(?:必|再|先|提前|预先|过早|过度)?(?:预设|预期|期待|期盼|指望|奢望|假定|认定|想当然)|(?:不能|无法|难以)(?:保证|承诺|担保|确保)/u;

export function hasDefensiveDisclaimer(text: string) {
  if (/[\u200b-\u200f\u202a-\u202e\u2060-\u206f]/u.test(text)) return true;
  const sentences = text.normalize("NFKC").split(/[。.!?！？;；\n"{}\[\]]/u);
  for (const sentence of sentences) {
    const clauses = sentence.split(/[,，]/u);
    for (const clause of clauses) {
      if (deferredJudgment.some(rule => rule.test(clause))
        || genericCaveats.some(rule => rule.test(clause))
        || loweredExpectations.some(rule => rule.test(clause))) return true;
      const capabilityClause = methodComparisons.reduce((value, relation) => value.replace(relation, ""), clause);
      if (pictureOutcome.test(clause) && (withheldOutcome.test(clause)
        || confirmationDenial.test(clause)
        || judgmentTool.test(clause) && pictureOutcome.test(capabilityClause) && capabilityDenial.test(capabilityClause))) return true;
    }
    // A comma may separate a model subject from its capability/confirmation
    // denial, e.g. “模型输出只能描述条件，不能确定具体霞色”. Only
    // adjacent clauses participate; facts elsewhere cannot enable a match.
    for (let index = 1; index < clauses.length; index++) {
      const previous = clauses[index - 1], clause = clauses[index];
      const capabilityRelation = methodComparisons.reduce((value, relation) => value.replace(relation, ""), previous + clause);
      if (pictureOutcome.test(clause) && judgmentTool.test(previous)
        && /^(?:但|也|仍|却|并)?(?:不能|不可|无法|难以|不足以|未必|不具备|没有)/u.test(clause.trim())
        && pictureOutcome.test(capabilityRelation) && capabilityDenial.test(capabilityRelation)) return true;
      if (pictureOutcome.test(previous) && /^(?:这|它|该判断|该评价|该结果|但|也|并)?(?:不是|并非|不构成|不代表|不等于|不意味着|不能)/u.test(clause.trim())
        && confirmationDenial.test(previous + clause)) return true;
    }
  }
  return false;
}
/** Free text is technique. Measured values/times/grades stay in deterministic fact slots.
 * Ground observations require explicit conditional wording; a forecast never proves wet ground.
 * This guard is conservative, not a general natural-language truth oracle (see quality README).
 */
export function unsafeAdviceText(text: string, context: KnowledgeContext, base: ReadableJournal) {
  const normalized = text.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f]/gu, "");
  if (hasDefensiveDisclaimer(text)) return true;
  text = normalized;
  if (/[0-9]|[零〇一二三四五六七八九十百千万两半几]+(?:点|时|分|秒|度|级|成|毫米|公里|米每秒)|[fFＦ]\s*[/／]|ISO|感光度.{0,4}[零一二三四五六七八九十百千]/u.test(text)) return true;
  if (/将会|必定|肯定|一定会|绝佳|最佳时段|适宜外出|放心外出|无风险|没有风险|数据齐全|天气确定/u.test(text)) return true;
  // Weather forecasts are supplied in service-rendered facts, never invented in prose.
  // Conditions may introduce specific actions, e.g. "路面有积水时，降低机位收进倒影。"
  const clauses = text.split(/[。！？；]/u).filter(Boolean);
  const conditional = /^(?:如果|若|当|如遇|遇到|在.{0,16}时)|^[^，,]{0,20}(?:时|的话)[，,]/u;
  for (const clause of clauses) {
    const condition = conditional.test(clause);
    if (/晴天|晴朗|晴空|阴天|多云|云层|云量|厚云|薄云|低云|高云|下雨|降雨|雨后|雨势|雨已|放晴|雪|雷|风速|大风|风力|温度|气温|湿度|能见度|污染|空气质量|概率|晚霞|朝霞|火烧云|日出|日落|黄金时段|黄金时间/u.test(clause) && !condition) return true;
    if (/湿润|湿地|积水|倒影|湿路|地面.{0,4}湿|路面.{0,4}湿/u.test(clause) && !condition) return true;
    if (/已经|正在下|即将|将有|将出现|雨停了|雨已经停|雨已停/u.test(clause)) return true;
  }
  const all = (actual: string[], expected: string) => actual.length > 0 && actual.every(c => c === expected);
  if (/直射|阳光|太阳|日光|光束|光斑|硬影|投影|影子/u.test(text) && (!all(context.characters, "direct") || context.risks.length)) return true;
  // Directional window or artificial light remains usable under an overcast sky.
  if (/逆光|侧光/u.test(text) && !all(context.characters, "direct") && !/窗边|窗户|窗光|灯光|补光|反光板/u.test(text)) return true;
  if (/柔光|散射光|漫射光/u.test(text) && !all(context.characters, "diffuse")) return true;
  if (/夜间|夜景|入夜/u.test(text) && !all(context.phases, "night")) return true;
  if (/远景.{0,6}(清晰|通透)|清晰.{0,6}远景|通透|远山清楚|看清远/u.test(text) && !context.weather.includes("clear-distance")) return true;
  if (/霞光|落日|夕阳|夕照/u.test(text) && !hasFutureSunset(base)) return true;
  // A blocking risk in the selected hours requires explicitly indoor actions for the subject/light/viewpoint below.
  if (context.risks.length && /户外|河岸|山顶|岸边|露天|街头|街道|行走|出发|外出/u.test(text)) return true;
  // The film type/sensitivity are authoritative objects; prose cannot select an alternative.
  const filmTypes = text.match(/彩色负片|黑白负片|彩色反转片/gu) ?? [];
  const sensitivities = text.match(/较高感|中感|低感/gu) ?? [];
  const chapters = Object.values(base.body.editorial?.chapters ?? {});
  if (filmTypes.some(t => !chapters.some(chapter => chapter?.film.type === t))) return true;
  if (sensitivities.some(t => !chapters.some(chapter => chapter?.film.sensitivity === t))) return true;
  return false;
}
export function validateGenreNarrative(input: unknown, base: ReadableJournal, genre: Genre, knowledge: KnowledgeEvidence[]): { narrative: GenreNarrative | null; reason: string | null } {
  const parsed = genreNarrativeSchema.safeParse(input);
  if (!parsed.success) return { narrative: null, reason: "INVALID_STRUCTURE_OR_LENGTH" };
  const narrative = parsed.data, context = adviceContext(base, genre), facts = buildAdviceFacts(base, genre);
  const film = base.body.editorial?.chapters[genre]?.film;
  const allowed = new Map(knowledge.filter(k => applicable(k, context)).map(k => [referenceKey(evidenceReference(k)), k]));
  const topics: Record<keyof GenreNarrative, string[]> = { timing: ["subject", "alternative", "night", "light", "direct"], light: ["light", "direct", "night", "alternative", "viewpoint"], subject: ["subject", "alternative", "night"], composition: ["composition", "alternative"], viewpoint: ["viewpoint", "alternative"], alternative: ["alternative"], film: ["film"] };
  for (const [key, facet] of Object.entries(narrative) as [keyof GenreNarrative, GenreNarrative[keyof GenreNarrative]][]) {
    if (facet.factIds.some(id => !(id in facts))) return { narrative: null, reason: "INVALID_FACT_REFERENCE" };
    const validKnowledge = allowed.size === 0 ? facet.knowledge.length === 0
      : facet.knowledge.every(r => allowed.has(referenceKey(r)))
        && facet.knowledge.some(r => allowed.get(referenceKey(r))?.topics.some(t => topics[key].includes(t)));
    if (!validKnowledge) return { narrative: null, reason: "INVALID_KNOWLEDGE_REFERENCE" };
    if (unsafeAdviceText(facet.text, context, base) || unsafeAdviceText(facet.short, context, base)) return { narrative: null, reason: "UNSUPPORTED_OR_PROHIBITED_CLAIM" };
    if ((facet.text.match(/彩色负片|黑白负片|彩色反转片/gu) ?? []).some(t => t !== film?.type)
      || (facet.text.match(/较高感|中感|低感/gu) ?? []).some(t => t !== film?.sensitivity)) return { narrative: null, reason: "FILM_CONTRACT_MISMATCH" };
    if (context.risks.length && ["subject", "light", "viewpoint"].includes(key) && !/室内/u.test(facet.text)) return { narrative: null, reason: "RISK_REQUIRES_INDOOR_ACTION" };
    for (const claim of facet.claims) {
      if ((claim === "direct-light" && !context.characters.every(c => c === "direct")) || (claim === "diffuse-light" && !context.characters.every(c => c === "diffuse")) || (claim === "night" && !context.phases.every(p => p === "night")) || (claim === "clear-distance" && !context.weather.includes("clear-distance")) || (claim === "rain-forecast" && !context.weather.includes("rain-forecast")) || (claim === "sunset-future" && !hasFutureSunset(base))) return { narrative: null, reason: "CLAIM_CONDITION_MISMATCH" };
    }
  }
  // Full advice must supply distinct actions, not repeat the same generic paragraph in every facet.
  const actionFields = [narrative.subject.text, narrative.light.text, narrative.composition.text, narrative.viewpoint.text, narrative.film.text];
  if (new Set(actionFields).size !== actionFields.length || actionFields.some(t => !/拍|取景|留|用|让|移|选|观察|保留|突出|安排|降低|靠近|面向|朝向/u.test(t))) return { narrative: null, reason: "GENERIC_OR_DUPLICATED_ADVICE" };
  return { narrative, reason: null };
}
