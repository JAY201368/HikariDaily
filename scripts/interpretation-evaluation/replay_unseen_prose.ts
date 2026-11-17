/** Sealed supplementary prose review. Never changes frozen generation or calls a provider. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const fileSha = (path: string) => sha(readFileSync(path));
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const digest = (value: unknown) => sha(JSON.stringify(value));
const workspace = process.cwd();
const selectionPath = resolve(process.argv[2] ?? 'research/interpretation/evaluation/unseen-july-response-selection.json');
const selection = json(selectionPath);
if (selection.originalSelection) {
  if (fileSha(selection.originalSelection.path) !== selection.originalSelection.sha256) throw Error('ORIGINAL_PROSE_SELECTION_CHANGED');
  const originalSelection = json(selection.originalSelection.path);
  if (selection.caseIds.some((id: string) => !originalSelection.caseIds.includes(id))) throw Error('CASE_OUTSIDE_ORIGINAL_PROSE_SELECTION');
}
const requested = process.argv[3];
if (requested && !selection.caseIds.includes(requested)) throw Error('CASE_OUTSIDE_FIXED_PROSE_SELECTION');
const cases: string[] = requested ? [requested] : selection.caseIds;
const snapshot = selection.originalSnapshotRoot as string;
const originalManifest = json(join(snapshot, 'snapshot-manifest.json'));
if (fileSha(join(snapshot, 'snapshot-manifest.json')) !== snapshot.split('/').at(-1)) throw Error('SNAPSHOT_ID_CHANGED');
const freezePath = join(snapshot, 'research/interpretation/evaluation/parameter-freeze.json');
if (fileSha(freezePath) !== selection.originalFreezeSha256) throw Error('ORIGINAL_FREEZE_CHANGED');
if (originalManifest.parameterFreezeSha256 !== selection.originalFreezeSha256) throw Error('SNAPSHOT_FREEZE_BINDING_CHANGED');
const freeze = json(freezePath);
if (fileSha(selection.guardManifest.path) !== selection.guardManifest.sha256) throw Error('GUARD_MANIFEST_CHANGED');
const guard = json(selection.guardManifest.path);
const guardSources: Record<string, string> = Object.fromEntries([...guard.ownedFiles, ...guard.readOnlyDependencies].map((row: {path: string; sha256: string}) => [row.path, row.sha256]));
const overlayReceipt = json(resolve(selection.guardOverlayReceiptPath ?? 'research/interpretation/evaluation/guard-v9-source-overlay.json'));
const guardRoot = overlayReceipt.root as string;
const overlayPath = join(guardRoot, 'overlay-manifest.json');
if (fileSha(overlayPath) !== overlayReceipt.manifestSha256 || overlayReceipt.selectionSha256 !== fileSha(selectionPath) || overlayReceipt.guardManifestSha256 !== selection.guardManifest.sha256) throw Error('GUARD_OVERLAY_CHANGED');
const overlay = json(overlayPath);
if (Date.parse(selection.selectedAt) < Date.parse(guard.createdAt) || selection.responseBodiesReadBeforeSelection !== 0) throw Error('PROSE_SELECTION_CHRONOLOGY_CHANGED');
const checkSources = () => {
  for (const [name, expected] of Object.entries(freeze.sourceFiles) as [string, string][]) {
    if (fileSha(join(snapshot, name)) !== expected) throw Error('FROZEN_SOURCE_CHANGED:' + name);
    if (fileSha(join(guardRoot, name)) !== (guardSources[name] ?? expected)) throw Error('GUARD_OVERLAY_SOURCE_CHANGED:' + name);
  }
  for (const [name, expected] of Object.entries(overlay.sourceSha256) as [string, string][]) if (fileSha(join(guardRoot, name)) !== expected) throw Error('GUARD_SOURCE_CHANGED:' + name);
};
checkSources();
const research = join(snapshot, 'research/interpretation');
const series = json(join(research, 'evaluation/ai-series.json')).series;
for (const id of cases) if (!existsSync(join(research, 'evaluation', series, id + '.json'))) throw Error('SELECTED_CASE_NOT_FINISHED:' + id);
const output = resolve('research/interpretation/evaluation/unseen-prose-replays', new Date().toISOString().replace(/[:.]/g, '-'));
mkdirSync(output, {recursive: true});
const seal = {version: 't09-unseen-prose-source-seal-v1', sourceSealedAt: new Date().toISOString(), selectionPath, selectionSha256: fileSha(selectionPath), selection,
  scriptSha256: fileSha(fileURLToPath(import.meta.url)), guardSources, guardRoot, guardOverlayManifestSha256: overlayReceipt.manifestSha256, originalSourceFiles: freeze.sourceFiles, providerInferenceCalls: 0};
writeFileSync(join(output, 'source-seal.json'), JSON.stringify(seal, null, 2) + '\n');
const current = (name: string) => import(pathToFileURL(join(guardRoot, name)).href);
const frozen = (name: string) => import(pathToFileURL(join(snapshot, name)).href);
const {hasDefensiveDisclaimer} = await current('src/server/workspace/advice-policy.ts');
const {validateAIAnalysis} = await current('src/server/journal/generation/validation.ts');
const {AIAnalysisWireSchema, JOURNAL_VALIDATOR_VERSION} = await current('src/server/journal/generation/contracts.ts');
const {compileAnalysisQuantities} = await current('src/server/journal/generation/quantity-protocol.ts');
const {prepareJournalModels} = await frozen('src/server/journal/generation/service.ts');
const {calculateSolarEvents} = await frozen('src/domain/solar/index.ts');
const {decodePromptAliases} = await frozen('src/server/journal/generation/aliases.ts');
type Field = {pointer: string; text: string; guardRejected: boolean};
function fields(value: unknown, pointer = ''): Field[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => fields(item, pointer + '/' + index));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const path = pointer + '/' + key.replace(/~/g, '~0').replace(/\//g, '~1');
    return typeof item === 'string' && (key === 'explanation' || key === 'reason')
      ? [{pointer: path, text: item, guardRejected: hasDefensiveDisclaimer(item)}]
      : fields(item, path);
  });
}
const rows = [];
for (const id of cases) {
  const readingStartedAt = new Date().toISOString();
  const manifestPath = join(research, 'evaluation', series, id + '.json');
  const manifest = json(manifestPath);
  const bytes = readFileSync(join(snapshot, 'cache', manifest.asset.cachePath));
  if (sha(bytes) !== manifest.asset.sha256) throw Error('ORIGINAL_ASSET_CHANGED');
  const record = JSON.parse(gunzipSync(bytes).toString());
  const audit = record.outcome.result ?? record.outcome.audit;
  const inputManifest = json(join(research, 'exports-spatial', id + '.json'));
  const evidenceBytes = readFileSync(join(snapshot, 'cache', inputManifest.asset.cachePath));
  if (sha(evidenceBytes) !== inputManifest.asset.sha256) throw Error('ORIGINAL_WEATHER_CHANGED');
  const evidence = JSON.parse(gunzipSync(evidenceBytes).toString());
  const models = prepareJournalModels({evidence, solar: calculateSolarEvents(evidence.target.localDate, evidence.target), now: evidence.requestedRange.start, pointId: 'observer', sunsetParameters: json(join(research, 'evaluation/physical-parameters.json'))});
  if (audit.evidenceIdentity && digest(audit.evidenceIdentity) !== digest({weatherId: models.evidence.id, photographyInputHash: models.photography.inputHash, sunsetInputHash: models.sunset.input.hash})) throw Error('REBUILT_MODEL_IDENTITY_CHANGED');
  if (record.outcome.result?.models && digest(record.outcome.result.models) !== digest(models)) throw Error('ORIGINAL_MODEL_CONTEXT_CHANGED');
  let outputIndex = 0;
  const responses = record.captured.map((captured: any, invocationIndex: number) => {
    if (!captured.result) return {invocationIndex, responseReturned: false, originalError: captured.errorCode, execution: captured.execution ?? null, reviewFields: [], fullValidation: {status: 'no-returned-body'}};
    const wire = captured.result.output, saved = audit.outputs[outputIndex++];
    if (!saved || saved.digest !== digest(wire)) throw Error('WIRE_CUSTODY_CHANGED');
    const reviewFields = fields(wire);
    const decoded = decodePromptAliases(wire, audit.supportIndex);
    if (saved.output !== null && digest(decoded) !== digest(saved.output)) throw Error('DECODED_CUSTODY_CHANGED');
    let fullValidation;
    try {
      const rendered = compileAnalysisQuantities(AIAnalysisWireSchema.parse(decoded), models, audit.supportIndex);
      if (saved.renderedDigest && digest(rendered) !== saved.renderedDigest) throw Error('RENDERED_CUSTODY_CHANGED');
      fullValidation = {status: 'reconstructed-and-validated', renderedDigest: digest(rendered), issues: validateAIAnalysis(rendered, models, audit.knowledge, audit.supportIndex)};
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/^quantity-[a-z-]+(?::[^\n]*)?$/u.test(message) && (!(error instanceof Error) || error.name !== 'ZodError')) throw error;
      fullValidation = {status: 'original-response-not-reconstructable', error: message, originalRenderedDigest: saved.renderedDigest ?? null};
    }
    return {invocationIndex, responseReturned: true, wireDigest: digest(wire), originalDecodedDigest: saved.decodedDigest ?? null,
      originalRenderedDigest: saved.renderedDigest ?? null, fullValidation, reviewFields, manualQA: 'pending-all-fields', guardRejectedFields: reviewFields.filter(field => field.guardRejected).map(field => field.pointer)};
  });
  if (outputIndex !== audit.outputs.length) throw Error('RETURNED_RESPONSE_COVERAGE_CHANGED');
  rows.push({caseId: id, readingStartedAt, guardSealedBeforeRead: Date.parse(guard.createdAt) <= Date.parse(readingStartedAt), originalAutomaticStatus: record.outcome.status,
    originalFailure: record.outcome.code ?? null, originalPromptVersion: record.promptVersion, originalValidatorVersion: record.validatorVersion,
    originalManifestSha256: fileSha(manifestPath), originalAsset: manifest.asset, modelDigest: digest(models), sourceEvidence: inputManifest.asset,
    originalAnalysisChecks: audit.analysisChecks ?? null, responses});
}
checkSources();
const report = {...seal, version: 't09-unseen-july-all-response-prose-replay-v1', completedAt: new Date().toISOString(), currentValidatorVersion: JOURNAL_VALIDATOR_VERSION,
  originalStatusesParametersUsageFusionChanged: false, selectionFullyCovered: rows.length === selection.caseIds.length, casesInThisReplay: cases, rows};
const path = join(output, 'replay.json');
writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({path, sha256: fileSha(path), sourceSeal: join(output, 'source-seal.json'), rows: rows.map(row => ({...row, responses: row.responses.map((response: any) => ({...response, reviewFields: response.reviewFields.map((field: Field) => ({pointer: field.pointer, guardRejected: field.guardRejected}))}))}))}));
process.exit(0);
