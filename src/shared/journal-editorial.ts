/**
 * 文件作用：定义日刊编辑内容的跨端契约，校验头版短讯、题材专栏及胶卷建议的结构。
 *
 * 模块调用关系：
 * - 上游调用方：server/journal/generation/v3/contracts、domain/workspace/advice 和 journal-read 使用契约，日刊 editorial 与 film-illustration 按其类型渲染。
 * - 下游依赖：domain/schemas 提供题材定义及胶卷类型和感光度的取值。
 */

import { z } from 'zod';
import { GenreAdviceSchema, GenreSchema } from '../domain/schemas';

export const FilmStockTypeSchema = GenreAdviceSchema.shape.film.shape.type.unwrap();
export const FilmSensitivitySchema = GenreAdviceSchema.shape.film.shape.sensitivity.unwrap();

const prose = (min: number, max: number) => z.string().min(min).max(max);
const keys = z.array(z.string().min(1)).max(4);
export const FrontPageDispatchSchema = z.strictObject({
    headline: prose(8, 42), paragraphs: z.array(prose(20, 280)).min(2).max(4),
    genreHighlights: z.strictObject({landscape: prose(8, 90), portrait: prose(8, 90), street: prose(8, 90)}),
    knowledgeKeys: keys,
});
export const GenreColumnSectionSchema = z.strictObject({heading: prose(3, 22), paragraphs: z.array(prose(20, 360)).min(1).max(3)});
export const GenreFilmCardSchema = z.strictObject({type: FilmStockTypeSchema, sensitivity: FilmSensitivitySchema, note: prose(12, 180)});
export const GenreColumnSchema = z.strictObject({
    lead: prose(14, 180), sections: z.array(GenreColumnSectionSchema).min(2).max(3), film: GenreFilmCardSchema, knowledgeKeys: keys,
});
export type FrontPageDispatch = z.infer<typeof FrontPageDispatchSchema>;
export type GenreColumn = z.infer<typeof GenreColumnSchema>;
export const JournalEditorialSchema = z.strictObject({
    frontPage: FrontPageDispatchSchema,
    chapters: z.strictObject({landscape: GenreColumnSchema.nullable(), portrait: GenreColumnSchema.nullable(), street: GenreColumnSchema.nullable()}),
    pendingGenres: z.array(GenreSchema).max(3),
}).refine(ed => new Set(ed.pendingGenres).size === ed.pendingGenres.length &&
    GenreSchema.options.every(g => (ed.chapters[g] === null) === ed.pendingGenres.includes(g)), 'pendingGenres 与各章空值不一致');
export type JournalEditorial = z.infer<typeof JournalEditorialSchema>;
