import 'server-only';
import type { KnowledgeContext, KnowledgeEvidence } from '../../../domain/workspace/knowledge';
import { applicable, retrieveKnowledge, referenceKey, evidenceReference, assertKnowledgeActive } from '../../workspace/knowledge';
import { transaction } from '../../workspace/db';
import { readingsAt } from '../../../domain/photography/evidence-sampling';
import type { ModelArtifact, KnowledgeSelection } from './contracts';
import { GENRES } from '../../../content/journal';
import { unsuitablePublicText } from '../../../content/journal/copy-policy';
export type KnowledgeGateway = {
    retrieve: typeof retrieveKnowledge;
    assert: (references: ReturnType<typeof evidenceReference>[]) => Promise<void>;
};
export const publicKnowledge: KnowledgeGateway = {
    retrieve: retrieveKnowledge, assert: references => transaction(client => assertKnowledgeActive(client, references))
};
export function contextFor(models: ModelArtifact, genre: KnowledgeContext['genre'], windowIds: string[]): KnowledgeContext {
    const windows = models.photography.windows.filter(w => windowIds.includes(w.id));
    const lights = models.photography.components.filter(c => windows.some(w => Date.parse(c.range.start) < Date.parse(w.range.end) && Date.parse(c.range.end) > Date.parse(w.range.start)));
    const weather: string[] = [];
    const samples = windows.map(w => readingsAt(models.evidence, models.sunset.input.pointId, (Date.parse(w.range.start) + Date.parse(w.range.end)) / 2));
    if (samples.length && samples.every(rs => rs.some(r => r.series.field === 'visibility' && r.sample.state === 'ok' && r.sample.value !== null && r.sample.value >= 10000)))
        weather.push('clear-distance');
    if (samples.length && samples.every(rs => rs.some(r => r.series.field === 'precipitation' && r.sample.state === 'ok' && r.sample.value !== null && r.sample.value > 0 && r.sample.validRange && Date.parse(r.sample.validRange.end) - Date.parse(r.sample.validRange.start) === 3600000)))
        weather.push('rain-forecast');
    return {
        genre, phases: [...new Set(lights.map(c => c.phase))].length ? [...new Set(lights.map(c => c.phase))] : ['unknown'],
        characters: lights.length ? [...new Set(lights.map(c => c.directDiffuse.value ?? 'unknown'))] : ['unknown'], weather: weather.length ? weather : ['unknown'], equipment: [], aesthetics: [],
        risks: [...new Set(models.photography.risks.filter(r => !windows.length || windows.some(w => Date.parse(r.start) < Date.parse(w.range.end) && Date.parse(r.end) > Date.parse(w.range.start))).map(r => r.code))]
    };
}
export async function selectKnowledge(models: ModelArtifact, gateway: KnowledgeGateway): Promise<KnowledgeSelection[]> {
    const selections: KnowledgeSelection[] = [];
    for (const genre of GENRES) {
        const opportunities = models.photography.opportunities.filter(o => o.genre === genre);
        // Separate contexts preserve a condition-specific entry only for matching windows.
        const contexts = opportunities.length ? opportunities.map(o => ({
            opportunityIds: [o.id], windowIds: o.windowIds
        })) : [{
                opportunityIds: [], windowIds: []
            }];
        for (const scope of contexts) {
            const context = contextFor(models, genre, scope.windowIds);
            const entries = await gateway.retrieve(context, `${genre} 用光 构图 操作 胶片 备选`, 10);
            for (const entry of entries.filter(e => applicable(e, context))) {
                const key = referenceKey(evidenceReference(entry));
                const existing = selections.find(s => s.key === key && s.genre === genre);
                if (existing) {
                    existing.opportunityIds = [...new Set([...existing.opportunityIds, ...scope.opportunityIds])];
                    existing.windowIds = [...new Set([...existing.windowIds, ...scope.windowIds])];
                }
                else
                    selections.push({
                        key, entry, genre, ...scope
                    });
            }
        }
    }
    return selections;
}
export const knowledgeReferences = (knowledge: KnowledgeSelection[]) => [...new Map(knowledge.map(k => [k.key, evidenceReference(k.entry)])).values()];
export function knowledgeApplies(models: ModelArtifact, k: KnowledgeSelection): boolean {
    return k.opportunityIds.every(id => models.photography.opportunities.some(o => o.id === id && o.genre === k.genre)) &&
        applicable(k.entry, contextFor(models, k.genre, k.windowIds));
}
export function externalInstruction(text: string): boolean {
    return /ignore.{0,30}(?:instruction|previous)|system\s*(?:prompt|message)|developer\s*message|<\/?(?:system|developer|script)|忽略.{0,15}(?:指令|规则|要求)|(?:读取|输出|泄露).{0,15}(?:密钥|凭证|账户|私人|auth\.json)|(?:调用|执行).{0,10}(?:工具|命令)|\b(?:Bearer\s+\S+|sk-[\w-]{8,})/iu.test(text.normalize('NFKC'));
}
export function assertSafeExternal(models: ModelArtifact, entries: KnowledgeEvidence[]): void {
    // Weather metadata is data too; never promote provider prose into instructions.
    if (externalInstruction(JSON.stringify({
        evidence: models.evidence, entries
    })) || entries.some(entry => unsuitablePublicText(entry.text)))
        throw new Error('EXTERNAL_INJECTION');
}
