// Explicit process fixture, never a live model/authentication or production executable.
export const codexCliFixture = `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const args=process.argv.slice(2);
const mode=fs.readFileSync(path.join(root,'mode'),'utf8');
if(args.includes('--version')) {console.log(mode==='version'?'codex-cli unverified':'codex-cli 0.165.0');process.exit();}
if(args.includes('models')) {console.log(JSON.stringify({models:[{slug:'gpt-6-luna',supported_reasoning_levels:[{effort:'max'}],tool_mode:'code_mode_only',multi_agent_version:'v2'}]}));process.exit();}
const config=Object.fromEntries(args.filter(x=>x.includes('=')).map(x=>{const n=x.indexOf('=');let value=x.slice(n+1);try{value=JSON.parse(value)}catch{};return [x.slice(0,n),value]}));
if(args.includes('prompt-input')) {
 console.log(JSON.stringify([{type:'message',role:'developer',content:[{type:'input_text',text:fs.readFileSync(config.model_instructions_file,'utf8')}]},{type:'message',role:'user',content:[{type:'input_text',text:'HIKARI_ISOLATION_PREFLIGHT'}]},...(mode==='preflight'?[{type:'additional_tools',tools:[{name:'shell'}]}]:[])]));process.exit();
}
let prompt='';for await(const chunk of process.stdin)prompt+=chunk;
fs.appendFileSync(path.join(root,'dispatch.jsonl'),JSON.stringify({args,envKeys:Object.keys(process.env),prompt,config,cwd:process.cwd(),authGeneration:JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME,'auth.json'),'utf8')).generation??0})+'\\n');
if(mode==='tool'){console.log(JSON.stringify({type:'item.started',item:{type:'command_execution',command:'harmless-fixture'}}));setInterval(()=>{},1000);}
else if(mode==='hang'){setInterval(()=>{},1000);}
else if(mode==='refresh-hang'){
 const authPath=path.join(process.env.CODEX_HOME,'auth.json');const auth=JSON.parse(fs.readFileSync(authPath,'utf8'));auth.generation=(auth.generation??0)+1;fs.writeFileSync(authPath,JSON.stringify(auth),{mode:0o600});
 fs.writeFileSync(path.join(root,'running.json'),JSON.stringify({pid:process.pid,supervisorPid:process.ppid}));setInterval(()=>{},1000);
}
else if(mode==='refresh-conflict'){
 const authPath=path.join(process.env.CODEX_HOME,'auth.json');const auth=JSON.parse(fs.readFileSync(authPath,'utf8'));auth.generation=(auth.generation??0)+1;fs.writeFileSync(authPath,JSON.stringify(auth),{mode:0o600});const current=JSON.parse(fs.readFileSync(path.join(root,'auth/auth.json'),'utf8'));current.generation=999;fs.writeFileSync(path.join(root,'auth/auth.json'),JSON.stringify(current),{mode:0o600});
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{}'}}));console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}));
}
else if(mode==='whole-journal'){
 const outputs=JSON.parse(fs.readFileSync(path.join(root,'outputs.json'),'utf8'));
 const text=outputs[JSON.parse(prompt).purpose];
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));
 console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:12,cached_input_tokens:3,output_tokens:4}}));
}
else if(mode==='reported-then-invalid'){
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{"answer":42}'}}));
 console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:0,cached_input_tokens:0,output_tokens:4}}));
 console.log('malformed CLI event');
}
else if(mode==='overflow'){process.stdout.write('x'.repeat(300000));setInterval(()=>{},1000);}
else if(mode==='quota'){console.log(JSON.stringify({type:'error',message:'quota exhausted fixture-secret'}));process.exitCode=1;}
else {
 const authPath=path.join(process.env.CODEX_HOME,'auth.json');const auth=JSON.parse(fs.readFileSync(authPath,'utf8'));auth.generation=(auth.generation??0)+1;fs.writeFileSync(authPath,JSON.stringify(auth),{mode:0o600});
 if(fs.existsSync(path.join(root,'active')))fs.writeFileSync(path.join(root,'overlap'),'bad');fs.writeFileSync(path.join(root,'active'),'active');
 await new Promise(resolve=>setTimeout(resolve,60));
 fs.unlinkSync(path.join(root,'active'));
 const events=[{type:'thread.started',thread_id:'fixture'}, {type:'turn.started'}, {type:'item.completed',item:{type:'agent_message',text:JSON.stringify({answer:'摄影'})}}, {type:'turn.completed',usage:{input_tokens:12,cached_input_tokens:3,output_tokens:4}}];
 const bytes=Buffer.from(events.map(x=>JSON.stringify(x)).join('\\n')+'\\n');
 for(let offset=0;offset<bytes.length;offset+=7){process.stdout.write(bytes.subarray(offset,offset+7));await new Promise(resolve=>setImmediate(resolve));}
}
`;
