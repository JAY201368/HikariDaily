import { GENRES, MANUAL_PARTS } from '../../../../content/journal';
import type { EditorialGroupPlan, EditorialPlan, EditorialSectionPlan } from './contracts';

export const EDITORIAL_GROUP_LIMIT = 10;
export const CROSS_GROUP = 'cross-group' as const;
export type ReviewUnitId = EditorialGroupPlan['id'] | typeof CROSS_GROUP;

export function isManualSection(sectionId: string): boolean {
    return GENRES.some(genre => MANUAL_PARTS.some(part => sectionId === `${genre}:${part}`));
}

export function planEditorialGroups(plan: Pick<EditorialPlan, 'sections'>): EditorialGroupPlan[] {
    return (['overview', ...GENRES] as const).flatMap((topic): EditorialGroupPlan[] => {
        const sections = plan.sections.filter(section => section.topic === topic);
        if (topic === 'overview' || sections.length <= EDITORIAL_GROUP_LIMIT) return [{id: topic, topic, sections}];
        return [
            {id: `${topic}:core`, topic, sections: sections.filter(section => !isManualSection(section.id))},
            {id: `${topic}:manual`, topic, sections: sections.filter(section => isManualSection(section.id))},
        ];
    });
}

export type EditorialUnit = Readonly<{id: ReviewUnitId; sections: readonly EditorialSectionPlan[]}>;

export function planReviewUnits(plan: EditorialPlan, groups: readonly EditorialGroupPlan[]): EditorialUnit[] {
    return [...groups, {id: CROSS_GROUP, sections: plan.sections.filter(section => section.crossGroup)}];
}
