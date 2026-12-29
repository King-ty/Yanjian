#!/usr/bin/env node
import { parseRecordFilters } from '../lib/domain/record-query.ts';
import { invoke } from './service.mjs';
import { check, safeError } from './store.mjs';

const [cmd='help', ...args] = process.argv.slice(2);
async function readStdin(maxBytes, label){
  const chunks=[];
  let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;
    check(size<=maxBytes, label);
    chunks.push(chunk);
  }
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
  catch{check(false,'Expected a UTF-8 JSON object on stdin.');}
}
async function parse(){
  if(cmd==='validate'||cmd==='submit'){
    check(!args.length,'Pass the report to stdin.');
    return readStdin(24*1024,'Report input exceeds 24 KiB.');
  }
  if(cmd==='check'){
    check(!args.length,'Pass JSON to stdin: {"items":[{"url":"https://..."}]} or {"urls":[...]}.');
    const data=await readStdin(64*1024,'Check input exceeds 64 KiB.');
    if(data && Array.isArray(data.urls) && !data.items) return {items:data.urls.map(url=>({url}))};
    return data&&typeof data==='object'&&!Array.isArray(data)?data:{};
  }
  if(cmd==='diagnostics'){
    if(!args.length)return {};
    check(args.length===1&&/^--platform=(android|ios|harmonyos)$/.test(args[0]),'Use --platform=android, ios or harmonyos.');
    return {platform:args[0].slice(11)};
  }
  if(cmd==='get'&&args.length===1)return {id:args[0]};
  if(cmd==='interests'&&!args.length)return {};
  if(cmd==='relations'){
    const input={id:args.shift()};
    for(const arg of args){
      const match=/^--(limit|offset|candidate)=(.+)$/.exec(arg);
      check(match&&!Object.hasOwn(input,match[1]),'Invalid or duplicate relation flag.');
      const [,name,value]=match;
      check(name==='candidate'||/^\d+$/.test(value),'Expected a numeric offset or limit.');
      input[name]=name==='candidate'?value:Number(value);
    }
    return input;
  }
  if(cmd==='inbox'||cmd==='feedback'){
    const allowed=cmd==='feedback'?new Set(['query','limit']):new Set(['date','task','source','status','query','limit','cursor']);
    const input={};
    for(const arg of args){
      const m=/^--([a-z]+)=(.*)$/s.exec(arg);
      check(m&&allowed.has(m[1])&&!Object.hasOwn(input,m[1]),'Unsupported or duplicate flag for command.');
      if(m[1]==='limit'){
        check(/^\d+$/.test(m[2]),'--limit must be an integer.');
        input.limit=Number(m[2]);
      }else input[m[1]]=m[2];
    }
    return input;
  }
  if(cmd==='search'||cmd==='list'){
    const input=cmd==='search'?{query:args.shift()}:{};
    const pairs=[], positions=[];
    for(const arg of args){
      const m=/^--([a-z]+)=(.*)$/s.exec(arg);
      if(m)pairs.push([m[1],m[2]]);
      else positions.push(arg);
    }
    Object.assign(input,parseRecordFilters(pairs,true));
    check(positions.length<=2 && positions.every(a=>/^\d+$/.test(a)),'Expected offset and limit.');
    if(positions.length)input.offset=Number(positions[0]);
    if(positions.length>1)input.limit=Number(positions[1]);
    return input;
  }
  check(false,'Invalid arguments. Use help for usage.');
}
if (['-h','--help','help'].includes(cmd)) {
  console.log([
    'node agents/cli.mjs <command>   (Node ^22.22.2 / ^24.15.0)',
    '  list [offset] [limit] | search "words" [offset] [limit]',
    '  list/search filters: --kind=paper|note|idea|question --topic=exact --link=Q1 --starred=true|false --from=YYYY-MM-DD --to=YYYY-MM-DD',
    '  inbox [--date=YYYY-MM-DD] [--status=pending|accepted|dismissed|all] [--task=daily] [--source=slug] [--query=words] [--limit=20] [--cursor=...]',
    '  feedback [--limit=30] [--query=words] | check < items.json (or {urls:[...]})',
    '  get <record-id> | interests',
    '  diagnostics [--platform=android|ios|harmonyos] (local or direct access only)',
    '  relations <question-id> [--offset=0] [--limit=8] [--candidate=reply-id]',
    '  validate < candidate.json | submit < candidate.json',
    '  submit supports optional batch, source on report and about on each item',
    'Set YANJIAN_DIR, or GitHub direct vars, or YANJIAN_GATEWAY_URL + YANJIAN_AGENT_TOKEN for the HTTP gateway (inbox defaults to today).',
    'Read only by default. Submit requires YANJIAN_ALLOW_SUBMIT=1.'
  ].join('\n'));
} else {
  try{console.log(JSON.stringify(await invoke(cmd,await parse())));}
  catch(error){console.error(JSON.stringify({error:safeError(error)}));process.exitCode=1;}
}
