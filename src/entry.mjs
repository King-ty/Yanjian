import { DurableObject } from 'cloudflare:workers';
import {makeWorker} from './worker.mjs';

const te=new TextEncoder(), td=new TextDecoder();
export class DeskVault extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    if(!/^[a-f0-9]{64}$/.test(env.SESSION_KEY||'')) throw new Error('Missing key');
    this.key=crypto.subtle.importKey('raw',Uint8Array.from(env.SESSION_KEY.match(/../g),x=>parseInt(x,16)),'AES-GCM',false,['encrypt','decrypt']);
    this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS store(k TEXT PRIMARY KEY, v BLOB NOT NULL, expires INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS expiry ON store(expires)');
  }
  async seal(k,value) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:te.encode(k)},await this.key,te.encode(JSON.stringify(value)));
    const out=new Uint8Array(12+body.byteLength);
    out.set(iv); out.set(new Uint8Array(body),12);
    return out.buffer;
  }
  async unseal(k,row) {
    if(!row || (row.expires && row.expires<=Date.now()))return null;
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.v.slice(0,12),additionalData:te.encode(k)},await this.key,row.v.slice(12));
    return JSON.parse(td.decode(raw));
  }
  async readApp() {
    return this.unseal('app',this.sql.exec("SELECT v,expires FROM store WHERE k='app'").toArray()[0]);
  }
  async saveApp(app) {
    const v=await this.seal('app',app);
    return this.sql.exec("INSERT OR IGNORE INTO store VALUES ('app',?,0) RETURNING k",v).toArray().length===1;
  }
  async saveExpiring(k,value,expires) {
    const v=await this.seal(k,value);
    this.sql.exec("DELETE FROM store WHERE expires>0 AND expires<=?",Date.now());
    this.sql.exec("INSERT INTO store VALUES(?,?,?)",k,v,expires);
    const alarm=await this.ctx.storage.getAlarm();
    if(!alarm || expires<alarm)await this.ctx.storage.setAlarm(expires);
  }
  async issueFlow(id,flow) {await this.saveExpiring('flow:'+id,flow,Date.now()+900000)}
  async takeFlow(id) {
    const k='flow:'+id;
    return this.unseal(k,this.sql.exec("DELETE FROM store WHERE k=? RETURNING v,expires",k).toArray()[0]);
  }
  async createSession(id,token,expires) {await this.saveExpiring('session:'+id,token,expires)}
  async readSession(id) {
    const k='session:'+id;
    return this.unseal(k,this.sql.exec("SELECT v,expires FROM store WHERE k=?",k).toArray()[0]);
  }
  async dropSession(id) {this.sql.exec("DELETE FROM store WHERE k=?",'session:'+id)}
  async saveVaultSecret(name,value) {
    const k='sec:'+name;
    const v=await this.seal(k,value);
    this.sql.exec('INSERT OR REPLACE INTO store VALUES(?,?,0)',k,v);
  }
  async readVaultSecret(name) {
    const k='sec:'+name;
    return this.unseal(k,this.sql.exec('SELECT v,expires FROM store WHERE k=?',k).toArray()[0]);
  }
  async dropVaultSecret(name) {this.sql.exec('DELETE FROM store WHERE k=?','sec:'+name)}
  async createApiToken(id,meta,expires) {await this.saveExpiring('api:'+id,meta,expires)}
  async readApiToken(id) {
    const k='api:'+id;
    return this.unseal(k,this.sql.exec("SELECT v,expires FROM store WHERE k=?",k).toArray()[0]);
  }
  async dropApiToken(id) {this.sql.exec("DELETE FROM store WHERE k=?",'api:'+id)}
  async createAgentToken(id,meta,expires) {await this.saveExpiring('agt:'+id,meta,expires)}
  async readAgentToken(id) {
    const k='agt:'+id;
    return this.unseal(k,this.sql.exec("SELECT v,expires FROM store WHERE k=?",k).toArray()[0]);
  }
  async dropAgentToken(id) {this.sql.exec("DELETE FROM store WHERE k=?",'agt:'+id)}
  async listAgentTokens() {
    const now=Date.now(), out=[];
    const rows=this.sql.exec("SELECT k,v,expires FROM store WHERE k LIKE 'agt:%' AND (expires=0 OR expires>?)",now).toArray();
    for(const row of rows){
      try{
        const meta=await this.unseal(row.k,row);
        if(meta&&typeof meta==='object')out.push({
          id:row.k.slice(4),
          agent:typeof meta.agent==='string'?meta.agent:'',
          createdAt:Number.isSafeInteger(meta.createdAt)?meta.createdAt:0,
          expires:row.expires||0
        });
      }catch{}
    }
    return out.sort((a,b)=>b.createdAt-a.createdAt);
  }
  async listApiTokens() {
    const now=Date.now(), out=[];
    const rows=this.sql.exec("SELECT k,v,expires FROM store WHERE k LIKE 'api:%' AND (expires=0 OR expires>?)",now).toArray();
    for(const row of rows){
      try{
        const meta=await this.unseal(row.k,row);
        if(meta&&typeof meta==='object')out.push({
          id:row.k.slice(4),
          label:typeof meta.label==='string'?meta.label:'',
          createdAt:Number.isSafeInteger(meta.createdAt)?meta.createdAt:0,
          expires:row.expires||0
        });
      }catch{}
    }
    return out.sort((a,b)=>b.createdAt-a.createdAt);
  }
  async alarm() {
    this.sql.exec("DELETE FROM store WHERE expires>0 AND expires<=?",Date.now());
    const next=this.sql.exec('SELECT MIN(expires) AS t FROM store WHERE expires>0').one().t;
    if(next)await this.ctx.storage.setAlarm(next);
  }
}
export default makeWorker();
