#!/usr/bin/env node
import { invoke } from './service.mjs';
import { check, safeError } from './store.mjs';

const [cmd='help', ...args] = process.argv.slice(2);
async function parse(){
  if(cmd==='validate'||cmd==='submit'){
    check(!args.length,'Pass the report to stdin.');
    const chunks=[];
    let size=0;
    for await(const chunk of process.stdin){
      size+=chunk.length;
      check(size<=24*1024,'Report input exceeds 24 KiB.');
      chunks.push(chunk);
    }
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
    catch{check(false,'Expected a UTF-8 JSON report on stdin.');}
  }
  if(cmd==='get'&&args.length===1)return {id:args[0]};
  if(cmd==='interests'&&!args.length)return {};
  if(cmd==='inbox'){
    const allowed=new Set(['date','task','status','query','limit','cursor']);
    const input={};
    for(const arg of args){
      const m=/^--([a-z]+)=(.*)$/s.exec(arg);
      check(m&&allowed.has(m[1])&&!Object.hasOwn(input,m[1]),'Use unique --date=, --task=, --status=, --query=, --limit=, --cursor= flags.');
      if(m[1]==='limit'){
        check(/^\d+$/.test(m[2]),'--limit must be an integer.');
        input.limit=Number(m[2]);
      }else input[m[1]]=m[2];
    }
    return input;
  }
  if(cmd==='search'||cmd==='list'){
    const input=cmd==='search'?{query:args.shift()}:{};
    check(args.length<=2 && args.every(a=>/^\d+$/.test(a)),'Expected offset and limit.');
    if(args.length)input.offset=Number(args[0]);
    if(args.length>1)input.limit=Number(args[1]);
    return input;
  }
  check(false,'Invalid arguments. Use help for usage.');
}
if (['-h','--help','help'].includes(cmd)) {
  console.log([
    'node agents/cli.mjs <command>   (Node ^22.22.2 / ^24.15.0)',
    '  list [offset] [limit] | search "words" [offset] [limit]',
    '  inbox [--date=YYYY-MM-DD] [--status=pending|accepted|dismissed|all] [--task=daily] [--query=words] [--limit=20] [--cursor=...]',
    '  get <record-id> | interests',
    '  validate < candidate.json | submit < candidate.json',
    'Set YANJIAN_DIR or see agents/README.md for GitHub configuration.',
    'Read only by default. Submit requires YANJIAN_ALLOW_SUBMIT=1.'
  ].join('\n'));
} else {
  try{console.log(JSON.stringify(await invoke(cmd,await parse())));}
  catch(error){console.error(JSON.stringify({error:safeError(error)}));process.exitCode=1;}
}
