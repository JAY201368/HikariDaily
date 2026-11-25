// Offline contract sample. The gateway and all weather in this entry point are synthetic.
import { fixtureEdition } from '../tests/fixtures/journal-generation/synthetic';
import { checkJournal } from '../src/server/journal/generation/validation';

const {body, analysis, audit} = await fixtureEdition();
const checks = checkJournal(body, analysis.models, analysis.fusion, analysis.knowledge, audit);
if (!checks.passed) throw Error(checks.issues.join(', '));
console.log(JSON.stringify({sample: '人工合成离线样例', calls: audit.usage.calls, content: body}, null, 2));
