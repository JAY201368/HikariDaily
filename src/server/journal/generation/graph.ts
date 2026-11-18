import 'server-only';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { createHash } from 'node:crypto';
import { createGenerationServices, type GenerationExecution, type GenerationDependencies, type JournalGenerationInput } from './service';
const State = Annotation.Root({
    input: Annotation<JournalGenerationInput>, execution: Annotation<GenerationExecution>
});
/** This exact compiled LangGraph is used by the normal business entry below. */
export function createJournalGenerationGraph(dependencies: GenerationDependencies = {}) {
    const services = createGenerationServices(dependencies);
    const node = (fn: (x: GenerationExecution) => unknown | Promise<unknown>) => async (state: typeof State.State) => {
        await fn(state.execution);
        return {
            execution: state.execution
        };
    };
    return new StateGraph(State)
        .addNode('prepare_evidence_models', async (state) => ({
        execution: await services.prepare(state.input)
    }))
        .addNode('select_public_knowledge', node(services.retrieve))
        .addNode('ai_analysis', node(services.analyze))
        .addNode('program_fusion', node(services.fuse))
        .addNode('edit_issue', node(services.edit))
        .addNode('check_facts_semantics', node(services.validate))
        .addNode('bounded_correction', node(services.repair))
        .addNode('recheck_all', node(services.validate))
        .addNode('encapsulate_candidate', node(services.encapsulate))
        .addEdge(START, 'prepare_evidence_models').addEdge('prepare_evidence_models', 'select_public_knowledge')
        .addEdge('select_public_knowledge', 'ai_analysis').addEdge('ai_analysis', 'program_fusion')
        .addEdge('program_fusion', 'edit_issue').addEdge('edit_issue', 'check_facts_semantics')
        .addEdge('check_facts_semantics', 'bounded_correction').addEdge('bounded_correction', 'recheck_all')
        .addEdge('recheck_all', 'encapsulate_candidate').addEdge('encapsulate_candidate', END).compile();
}
export function createJournalGenerator(dependencies: GenerationDependencies = {}) {
    const services = createGenerationServices(dependencies), graph = createJournalGenerationGraph(dependencies);
    const requests = new Map<string, {
        identity: string;
        promise: Promise<GenerationExecution>;
    }>();
    return async function generateJournal(input: JournalGenerationInput) {
        // Snapshot caller-owned data before any await; public material only.
        const snapshot = {
            ...input, evidence: structuredClone(input.evidence), solar: structuredClone(input.solar),
            photographyParameters: input.photographyParameters ? structuredClone(input.photographyParameters) : undefined,
            sunsetParameters: input.sunsetParameters ? structuredClone(input.sunsetParameters) : undefined,
            fusionParameters: input.fusionParameters ? structuredClone(input.fusionParameters) : undefined
        };
        const identity = createHash('sha256').update(JSON.stringify({
            ...snapshot, signal: undefined, authorize: undefined, deadline: undefined, recordDiagnostic: undefined
        })).digest('hex');
        let entry = requests.get(input.requestId);
        if (entry && entry.identity !== identity)
            throw new Error('JOURNAL_REQUEST_CONFLICT');
        if (!entry) {
            const promise = graph.invoke({
                input: snapshot
            }).then(s => s.execution);
            entry = {
                identity, promise
            };
            requests.set(input.requestId, entry);
            // Bound cached full artifacts. Durable cross-process dedupe belongs to T07.
            if (requests.size > 8)
                requests.delete(requests.keys().next().value!);
            promise.catch(() => {
                if (requests.get(input.requestId)?.promise === promise)
                    requests.delete(input.requestId);
            });
        }
        const x = await entry.promise;
        // Cached calls also recheck lifecycle authority; no stale published candidate.
        if (x.result?.status === 'generated') {
            try {
                await services.guard({
                    ...x, input: {
                        ...x.input, signal: input.signal, authorize: input.authorize
                    }
                });
            }
            catch {
                x.input = {
                    ...x.input, signal: input.signal
                };
                await services.encapsulate(x);
            }
        }
        return structuredClone(x.result!);
    };
}
export const generateJournal = createJournalGenerator();

/** Trusted continuation after a recorded validator revision. The caller restores
 * the exact public execution/audit and revalidates the selected real analysis.
 * The original two calls and correction remain charged to the same deadline.
 * Every remaining node uses the same production service as the normal graph. */
export function createJournalEditorialContinuationGraph(dependencies: GenerationDependencies = {}) {
    const services = createGenerationServices(dependencies);
    const node = (fn: (x: GenerationExecution) => unknown | Promise<unknown>) => async (state: typeof State.State) => {
        await fn(state.execution);
        return {execution: state.execution};
    };
    return new StateGraph(State)
        .addNode('program_fusion', node(services.fuse))
        .addNode('edit_issue', node(services.edit))
        .addNode('check_facts_semantics', node(services.validate))
        .addNode('bounded_correction', node(services.repair))
        .addNode('recheck_all', node(services.validate))
        .addNode('encapsulate_candidate', node(services.encapsulate))
        .addEdge(START, 'program_fusion').addEdge('program_fusion', 'edit_issue')
        .addEdge('edit_issue', 'check_facts_semantics').addEdge('check_facts_semantics', 'bounded_correction')
        .addEdge('bounded_correction', 'recheck_all').addEdge('recheck_all', 'encapsulate_candidate').addEdge('encapsulate_candidate', END).compile();
}
