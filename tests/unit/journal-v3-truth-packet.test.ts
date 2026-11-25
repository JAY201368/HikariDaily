import { describe, expect, it, vi } from 'vitest';
import { rangeText } from '../../src/content/journal';
import { buildTruthPacket } from '../../src/server/journal/generation/v3/truth-packet';
import { compileDirectorDecision } from '../../src/server/journal/generation/v3/director';
import { digest } from '../../src/server/journal/store/contracts';
import { frozenCapture, frozenKnowledge } from '../fixtures/journal-generation/v2/samples';
vi.mock('server-only', () => ({}));

describe('closed-world truth packet', () => {
    it('retains positive light anchors when either quality or contrast is missing', () => {
        const models = frozenCapture('multi-window');
        const [a,b] = models.photography.components;
        models.photography.components = [{...a, phase:'golden', directDiffuse:{...a.directDiffuse,value:null}},
            {...b, phase:'blue', contrast:{...b.contrast,value:null}}];
        const packet = buildTruthPacket(models, []);
        expect(packet.text).toContain('光质与反差未知');
        expect(packet.text).toContain('已知通透度');
        expect(packet.text).not.toMatch(/黄金时段|蓝调/u);
        expect(packet.text).toContain('若路面湿润');
        expect(packet.text).toContain('空气质量提醒保留原有窗口资格');
        expect(packet.windows.map(w => w.id).sort()).toEqual(models.photography.windows.filter(w =>
            w.status !== 'past' && w.qualification === 'eligible' && !w.short).map(w => w.id).sort());
        expect(packet.windows.map(w => w.key)).toEqual(packet.windows.map((_, i) => 'W' + (i + 1)));
        expect(packet.text.split('\n').filter(s => s.startsWith('其余时段边界'))).toHaveLength(1);
        expect(packet.text).toContain('已结束');
    });
    it('names the four fully assessed solar periods with their exact astronomical bounds', () => {
        const models = frozenCapture('multi-window');
        const solar = models.solar;
        delete solar.occurrences; // Stored solar captures may contain primary ranges only.
        const periods = [
            [solar.morningBlue!, 'blue', '晨间蓝调时段'],
            [solar.morningGolden!, 'golden', '晨间黄金时段'],
            [solar.eveningGolden!, 'golden', '傍晚黄金时段'],
            [solar.eveningBlue!, 'blue', '傍晚蓝调时段'],
        ] as const;
        const light = models.photography.components[0];
        models.photography.components = periods.map(([range, phase]) => ({...light, range, phase,
            directDiffuse: {...light.directDiffuse, value: 'mixed'}, contrast: {...light.contrast, value: 'moderate'}}));
        const {text} = buildTruthPacket(models, []);
        for (const [range, , label] of periods) {
            expect(text).toContain(`${label} ${rangeText(range)}`);
            expect(text).toContain(`${rangeText(range)} ${label.slice(2)}，云隙混合光，反差适中`);
        }
    });
    it('retains full geometric ranges across unknown or uncovered intervals and names only assessed segments', () => {
        const models = frozenCapture('multi-window');
        const day = models.evidence.target.localDate;
        const interval = (start: string, end: string) => ({start: `${day}T${start}:00+08:00`, end: `${day}T${end}:00+08:00`});
        const morning = interval('06:00', '07:00'), first = interval('06:00', '06:20'), rest = interval('06:20', '07:00');
        models.solar.occurrences = {sunrise: [], sunset: [], morningGolden: [morning], morningBlue: [], eveningBlue: [],
            eveningGolden: [interval('17:00', '17:20'), interval('23:10', '23:20')]};
        const light = models.photography.components[0];
        const known = {...light, range: first, phase: 'golden' as const,
            directDiffuse: {...light.directDiffuse, value: 'mixed' as const}, contrast: {...light.contrast, value: 'moderate' as const}};
        models.photography.components = [known, {...known, range: rest, contrast: {...known.contrast, value: null}}];
        const {text} = buildTruthPacket(models, []);
        expect(text).toContain(`晨间太阳高度 −4° 至 +6° ${rangeText(morning)}`);
        expect(text).toContain(`${rangeText(first)} 黄金时段，云隙混合光`);
        expect(text).toContain(`${rangeText(rest)} 低太阳高度，光质与反差未知`);
        expect(text.match(/黄金时段/g)).toHaveLength(1);
        expect(text).toContain('傍晚太阳高度 +6° 至 −4° 17:00—17:20');
        expect(text).toContain('傍晚太阳高度 +6° 至 −4° 23:10—23:20');
        expect(text).toContain('晨间太阳高度 −6° 至 −4°：无对应区间');
        expect(text).not.toContain('蓝调');
    });
    it('binds selected knowledge to authorized genres and source keys', async () => {
        const models = frozenCapture('multi-window');
        const {knowledge} = await frozenKnowledge(models);
        const packet = buildTruthPacket(models,knowledge);
        expect(packet.sources.length).toBeGreaterThan(0);
        for (const source of packet.sources) {
            expect(packet.unitKeys[`chapter:${source.genre}`]).toContain(source.alias);
            expect(knowledge.some(k => k.key === source.key && k.genre === source.genre)).toBe(true);
        }
        expect(() => buildTruthPacket(models,[{...knowledge[0],key:'wrong'}])).toThrow();
    });
    it('freezes deterministic reasons and enforces the exact director scope', () => {
        const models = frozenCapture('multi-window');
        const packet = buildTruthPacket(models,[]);
        const raw = {internalAngle:'把主体与天空的关系作为今天的叙事线索。',goals:packet.goals.map(goal => ({goal,physicalLevel:3,imageLevel:4})),
            preferredWindowIds:[packet.windows[0].key],sunsetPhysicalLevel:null};
        const compile = (input: unknown) => compileDirectorDecision(input,packet,models,{configVersion:1,evidenceId:models.evidence.id,knowledgeDigest:digest([])});
        const {plan,prefix} = compile(raw);
        expect(JSON.stringify(plan.fusion)).not.toContain(raw.internalAngle);
        expect(prefix.user).toContain(raw.internalAngle);
        expect(compile(raw).plan).toEqual(plan);
        expect(() => compile({...raw, preferredWindowIds:['W99999']})).toThrow();
        expect(() => compile({...raw, goals:[]})).toThrow();
        models.sunset.overall.level = null;
        expect(() => compile({...raw, sunsetPhysicalLevel:4})).toThrow();
    });
});
