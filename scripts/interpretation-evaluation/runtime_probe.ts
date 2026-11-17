/** One separately authorized tiny technical inference. Never reads cohort labels. */
import {chmodSync,copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {z} from 'zod';
import {generateStructured,getSiteConfigView} from '../../src/server/journal/model';
import {evaluationCache,root,sha} from './run_models';

const reportPath=resolve(root,'evaluation/ai-v6/technical-runtime-probe.json');
if(existsSync(reportPath))throw Error('AUTHORIZED_SINGLE_TECHNICAL_PROBE_ALREADY_RECORDED');
const tag=Date.now().toString(36),directory=resolve(evaluationCache,'runtime-diagnostics',tag);
mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
const original=resolve('src/server/journal/model/supervisor.py'),wrapper=resolve(directory,'supervisor.py');
copyFileSync('scripts/interpretation-evaluation/runtime_probe_supervisor.py',wrapper);chmodSync(wrapper,0o600);
writeFileSync(resolve(directory,'probe-config.json'),JSON.stringify({sourceSupervisor:original,sourceSha256:sha(readFileSync(original))}),{mode:0o600});
const config=await getSiteConfigView();
if(config.version!==3||config.model!=='gpt-6-luna'||config.effort!=='max'||!config.enabled)throw Error('TECHNICAL_PROBE_CONFIGURATION_CHANGED');
const started=Date.now();
writeFileSync(reportPath,JSON.stringify({version:'t09-single-technical-runtime-probe-v1',tag,status:'in-progress',cohortMember:false,startedAt:new Date(started).toISOString()},null,2)+'\n',{flag:'wx'});
process.env.HIKARI_CODEX_SUPERVISOR_PATH=wrapper;
let outcome:unknown;
try{
  const result=await generateStructured({configVersion:config.version,requestId:'t09-technical-'+tag,purpose:'t09-technical-runtime-probe',
    promptVersion:'t09-runtime-probe-v1',input:{task:'Return exactly the JSON object with ok true.'},
    instructions:'Return only the JSON object {"ok":true}.',outputSchema:z.object({ok:z.literal(true)}).strict(),deadline:Date.now()+240000});
  outcome={status:'succeeded',requested:result.requested,observed:result.observed,runtimeVersion:result.runtimeVersion,usage:result.usage,durationMs:result.durationMs,output:result.output};
}catch(error){
  outcome={status:'failed',code:(error as {code?:string}).code??'unknown',execution:(error as {execution?:unknown}).execution??null};
}
const safePath=resolve(directory,'safe-report.json');
const supervisor=existsSync(safePath)?JSON.parse(readFileSync(safePath,'utf8')):null;
const report={version:'t09-single-technical-runtime-probe-v1',tag,cohortMember:false,authorizedInferenceAttempts:1,
  startedAt:new Date(started).toISOString(),finishedAt:new Date().toISOString(),durationMs:Date.now()-started,config,outcome,supervisor,
  privateDiagnosticDirectory:directory,rawLogsPolicy:'0600 files in 0700 private directory; no raw log text in this report',
  sourceSha256:{supervisor:sha(readFileSync(original)),wrapper:sha(readFileSync('scripts/interpretation-evaluation/runtime_probe_supervisor.py'))}};
writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({reportPath,tag,outcome,supervisor}));
process.exit(0);
