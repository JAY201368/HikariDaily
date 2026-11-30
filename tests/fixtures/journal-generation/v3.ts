import type { FrontPageDispatch, GenreColumn } from '../../../src/server/journal/generation/v3/contracts';

// Long enough to exercise the real pagination-oriented limits.
const sentence = '沿窗框收住画面的边缘，再移开半步把主体与背景分开。';
export const front: FrontPageDispatch = {
    headline: '从江岸的轮廓看一日的城市', paragraphs: [sentence.repeat(6),sentence.repeat(6)],
    genreHighlights: {landscape:'沿岸线收拢远处的楼群。',portrait:'以窗框给人物留出空间。',street:'让街角的几何线条相接。'},knowledgeKeys:[],
};
export const chapter: GenreColumn = {
    lead: sentence.repeat(2), sections: [{heading:'江岸的层次',paragraphs:[sentence.repeat(8)]},
        {heading:'城市的轮廓',paragraphs:[sentence.repeat(8)]}],
    film:{type:'彩色负片',sensitivity:'中感',note:sentence.repeat(2)},knowledgeKeys:[],
};
