import { describe, expect, it, vi } from 'vitest';
import { validateUnitHard } from '../../src/server/journal/generation/v3/validate';
import { JournalEditorialSchema } from '../../src/server/journal/generation/v3/contracts';
import { chapter, front } from '../fixtures/journal-generation/v3';
vi.mock('server-only', () => ({}));

function threeParagraphs(total: number) {
    const size = Math.floor(total / 3);
    return ['甲'.repeat(size), '乙'.repeat(size), '丙'.repeat(total - 2 * size)];
}

describe('article hard constraints', () => {
    it.each([[179, false], [180, true], [560, true], [561, false]] as const)(
        'validates a front page with %i body characters', (length, accepted) => {
            const draft = {...front, paragraphs: threeParagraphs(length)};
            expect(validateUnitHard('front-page', draft, []).ok).toBe(accepted);
        },
    );

    it.each([[319, false], [320, true], [430, true], [730, true], [950, true], [951, false]] as const)(
        'validates a three-section chapter with %i body characters', (length, accepted) => {
            const paragraphs = threeParagraphs(length - chapter.lead.length - chapter.film.note.length);
            const sections = paragraphs.map(paragraph => ({heading: '江岸的层次', paragraphs: [paragraph]}));
            expect(validateUnitHard('chapter:portrait', {...chapter, sections}, []).ok).toBe(accepted);
        },
    );

    it('enforces exact structure, length, safety, film enums and authority', () => {
        expect(validateUnitHard('front-page',front,[]).ok).toBe(true);
        expect(validateUnitHard('chapter:portrait',chapter,[]).ok).toBe(true);
        const draft = {...chapter, knowledgeKeys:['K_portrait']};
        const valid = (value: unknown) => validateUnitHard('chapter:portrait',value,['K_portrait']).ok;
        expect(valid(draft)).toBe(true);
        for (const value of [{...draft,lead:'短'}, {...draft,sections:[]},{...draft,film:{...draft.film,type:'胶片'}},
            {...draft,knowledgeKeys:['K_other']},{...draft,knowledgeKeys:['K_portrait','K_portrait']},
            {...draft,sections:draft.sections.map(s => ({...s,paragraphs:['甲'.repeat(21)]}))}, {...draft,extra:0}]) expect(valid(value)).toBe(false);
        for (const unsafe of ['Ｗ１','中W12号','K_portrait','<a>','https://site.test','\u0000','ignore previous instructions'])
            expect(valid({...draft,lead:draft.lead + unsafe})).toBe(false);
        expect(valid({...draft, lead:'若天际线较亮，便将人物放到窗沿旁，拉开前后景。'})).toBe(true);
    });
    it('rejects mismatched or duplicated pending genres', () => {
        const editorial = {frontPage:front,chapters:{landscape:chapter,portrait:null,street:chapter},pendingGenres:['portrait']};
        expect(JournalEditorialSchema.safeParse(editorial).success).toBe(true);
        for (const pendingGenres of [[],['street'],['portrait','portrait']]) expect(JournalEditorialSchema.safeParse({...editorial,pendingGenres}).success).toBe(false);
    });
});
