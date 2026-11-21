import { z } from 'zod';
import { TimeRangeSchema } from '../../../domain/schemas/primitives';
const text = z.string().min(1);
export const SCOPED_REFERENCE_VERSION = 'journal-scoped-references-v1' as const;
export const QuantityReferenceSchema = z.strictObject({
    kind: z.enum(['component', 'weather', 'opportunity', 'window', 'sunset', 'solar', 'comparison']),
    id: text,
    path: z.array(z.union([text, z.number().int().nonnegative()])).min(1).max(8),
});
export const QuantityDisplaySchema = z.strictObject({
    unit: text,
    precision: z.number().int().min(0).max(6),
    mode: z.enum(['exact', 'approximate', 'lt', 'lte', 'gt', 'gte']),
    threshold: z.number().finite().nullable(),
});
export const QuantityRequestSchema = z.strictObject({
    ref: QuantityReferenceSchema,
    display: QuantityDisplaySchema
});
export const ReasonBlockSchema = z.strictObject({
    quantities: z.array(QuantityRequestSchema).max(3),
    explanation: z.string().min(8).max(120),
});
export const WireReasonSchema = z.array(ReasonBlockSchema).min(1).max(2);
export const ScopedQuantityRequestSchema = z.strictObject({
    id: z.string().max(36).regex(/^q(?:x?\d+\.\d+|w\d+\.\d+\.[vnxm]|[fdcest]\d+(?:\.\d+){1,3})$/u),
    display: QuantityDisplaySchema.extend({precision: QuantityDisplaySchema.shape.precision.nullable()}),
});
export const ScopedWireReasonSchema = z.array(ReasonBlockSchema.extend({
    quantities: z.array(ScopedQuantityRequestSchema).max(3),
})).min(1).max(2);
export type ScopedQuantityRequest = z.infer<typeof ScopedQuantityRequestSchema>;
export const QuantitySnapshotSchema = z.strictObject({
    field: text,
    unit: text,
    value: z.number().finite(),
    precision: z.number().positive().nullable(),
    ranges: z.array(TimeRangeSchema).min(1),
    evidenceIds: z.array(text),
    semanticIdentity: z.json(),
    provenance: z.json(),
});
export const QuantityAssertionSchema = z.strictObject({
    field: text,
    value: z.number().finite(),
    unit: text,
    approximate: z.boolean(),
    exact: z.boolean(),
    digits: z.number().int().min(0).max(6),
    comparison: z.enum(['eq', 'lt', 'lte', 'gt', 'gte']),
});
export const BoundQuantitySchema = z.strictObject({
    ref: QuantityReferenceSchema,
    originalRef: QuantityReferenceSchema,
    display: QuantityDisplaySchema,
    assertion: QuantityAssertionSchema,
    originalSupport: QuantitySnapshotSchema,
    originalSupportDigest: text.regex(/^[a-f0-9]{64}$/),
    originalText: text,
});
export const ReasonBindingSchema = z.strictObject({
    scope: z.strictObject({
        kind: z.enum(['opportunity', 'sunset', 'tradeoff']),
        id: text
    }),
    blocks: z.array(z.strictObject({
        quantities: z.array(BoundQuantitySchema).max(3),
        explanation: z.string().min(8).max(120)
    })).min(1).max(2),
    renderedReason: text,
    renderedDigest: text.regex(/^[a-f0-9]{64}$/),
});
export const BlockExplanationSchema = z.string().min(1).max(120);
export const BlockReasonBindingSchema = ReasonBindingSchema.extend({
    blocks: ReasonBindingSchema.shape.blocks.element.extend({explanation: BlockExplanationSchema}).array().min(1).max(2),
});
export const QuantityProtocolSchema = z.strictObject({
    version: z.literal('journal-quantity-protocol-v1'),
    reasons: z.array(ReasonBindingSchema),
});
export const BlockQuantityProtocolSchema = QuantityProtocolSchema.extend({reasons: z.array(BlockReasonBindingSchema)});
export type QuantityReference = z.infer<typeof QuantityReferenceSchema>;
export type QuantityRequest = z.infer<typeof QuantityRequestSchema>;
export type QuantitySnapshot = z.infer<typeof QuantitySnapshotSchema>;
export type QuantityAssertion = z.infer<typeof QuantityAssertionSchema>;
export type BoundQuantity = z.infer<typeof BoundQuantitySchema>;
export type ReasonBinding = z.infer<typeof ReasonBindingSchema>;
export type WireReason = z.infer<typeof WireReasonSchema>;

/** Transient compiler feedback; never added to persisted quantity proofs. */
export type QuantityUnitGuidance = { expectedUnit: string; allowedUnits: string[] };
export class QuantityUnitError extends Error {
    constructor(readonly guidance: QuantityUnitGuidance, location?: string) {
        super(`quantity-unit${location ? ':' + location : ''}`);
        this.name = 'QuantityUnitError';
    }
}
