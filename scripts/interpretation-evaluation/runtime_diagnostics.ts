/** Per-invocation safe traces; raw CLI bytes remain private and are never read here. */
import {chmodSync,copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {sha256} from './ai-records';

export function prepareRuntimeDiagnostics(directory:string){
  mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
  const source=resolve('src/server/journal/model/supervisor.py'),wrapper=resolve(directory,'supervisor.py');
  copyFileSync('scripts/interpretation-evaluation/runtime_probe_supervisor.py',wrapper);chmodSync(wrapper,0o600);
  const sourceSha256=sha256(readFileSync(source)),wrapperSha256=sha256(readFileSync(wrapper));
  writeFileSync(resolve(directory,'probe-config.json'),JSON.stringify({sourceSupervisor:source,sourceSha256,isolateInvocations:true}),{mode:0o600});
  return {directory,supervisorPath:wrapper,sourceSha256,wrapperSha256};
}
export function readRuntimeDiagnostics(directory:string){
  const folder=resolve(directory,'invocations');
  if(!existsSync(folder))return [];
  return readdirSync(folder).flatMap(name=>{
    const path=resolve(folder,name,'safe-report.json');
    if(!existsSync(path))return [];
    return [{invocationId:name,...JSON.parse(readFileSync(path,'utf8'))}];
  }).sort((a,b)=>a.startedAt.localeCompare(b.startedAt));
}
