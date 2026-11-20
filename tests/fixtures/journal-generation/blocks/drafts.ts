import type { BlockContext, BlockDrafts, CompilerInputs } from '../../../../src/server/journal/generation/blocks';

const explanation = '移动机位调整主体与背景的距离，保留轮廓与层次。';

export function analysisWire({block, catalog}: BlockContext, inputs: CompilerInputs) {
    const fact = Object.entries(catalog.factKeys).find(([, id]) => id === block.objectId)?.[0] ??
        Object.keys(catalog.factKeys)[0];
    let factIds = [fact];
    let evidenceIds: string[] = [];
    if (catalog.scope && block.kind === 'opportunity' && catalog.evidenceKeys.length) {
        const rule = inputs.catalogs.references.rules.forScope(catalog.scope);
        const eligible = (facts: string[]) => {
            const supported = rule.evidence(facts.map(key => catalog.factKeys[key]));
            return catalog.evidenceKeys.find(key => supported(inputs.catalogs.supportIndex[key]));
        };
        let evidence = eligible(factIds);
        if (!evidence) {
            factIds = Object.keys(catalog.factKeys);
            evidence = eligible(factIds);
        }
        if (!evidence) throw new Error('fixture-evidence-missing');
        evidenceIds = [evidence];
    }
    const grounds = {factIds, evidenceIds, knowledgeKeys: [], reason: [{explanation, quantities: []}]};
    const factors = [{kind: 'composition', effect: 'neutral', factIds: [fact]}] as const;
    switch (block.kind) {
        case 'opportunity': return {...grounds, physicalLevel: null, imageLevel: 3, factors};
        case 'sunset': return {...grounds, physicalLevel: null, factors};
        case 'window': return grounds;
        case 'preferences': return {windowKeys: Object.keys(catalog.preferredWindowKeys).slice(0, 2).reverse()};
        case 'section': throw new Error('fixture-analysis-only');
    }
}
export function sectionWire(context: BlockContext, rank: number): BlockDrafts['section'] {
    const subjects = ['花瓶', '木椅', '书脊', '玻璃杯', '桌布', '纸袋', '窗框', '水壶', '窗帘'];
    const attributes = ['轮廓', '纹样', '高光', '曲线'];
    const subject = subjects[rank % subjects.length], attribute = attributes[Math.floor(rank / subjects.length)];
    const claim = context.block.objectId === 'timeline' ? Object.keys(context.claimKeys)[0] : undefined;
    const fact = context.block.objectId === 'light' ? Object.keys(context.catalog.factKeys).find(key => context.catalog.factKeys[key].startsWith('light:')) : undefined;
    return {
        short: [{text: `取景时保留${subject}的${attribute}。`}, ...(claim ? [{claim}] : []), ...(fact ? [{fact}] : [])],
        full: [{text: `移动机位，让${subject}的${attribute}落在干净的背景上。`}, ...(claim ? [{claim}] : [])],
        knowledgeKeys: [],
    };
}
