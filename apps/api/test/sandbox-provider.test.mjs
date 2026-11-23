import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { createHmac, randomBytes } from 'node:crypto';
import { verifySandboxProviderEvent, InvalidSandboxProviderEvent } from '../dist/finance/sandbox-provider.js';
const names=['NODE_ENV','DATABASE_URL','FINANCE_SANDBOX_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED','FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED','FINANCE_SANDBOX_MOCK_HMAC_KEY'];
const previous=new Map(names.map(n=>[n,process.env[n]]));
const key=randomBytes(32).toString('hex'),now=new Date('2026-11-22T00:00:00.000Z');
const values={NODE_ENV:'test',DATABASE_URL:'postgresql://synthetic@127.0.0.1/synthetic_test',FINANCE_SANDBOX_ENABLED:'true',FINANCE_SANDBOX_WRITES_ENABLED:'true',FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED:'true',FINANCE_SANDBOX_MOCK_HMAC_KEY:key};
before(()=>Object.assign(process.env,values));
after(()=>{for(const [n,v] of previous)if(v===undefined)delete process.env[n];else process.env[n]=v;});
const event=(extra={})=>({version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_0123456789abcdef',intentId:'intent-a',claimId:'claim-a',purpose:'GOODS_PRINCIPAL',flow:'CUSTOMER_TO_MERCHANT',amountPiasters:12345,currency:'EGP',payerKind:'CUSTOMER',payerId:'customer-a',payeeKind:'MERCHANT_BRANCH',payeeId:'branch-a',outcome:'CONFIRMED',occurredAt:now.toISOString(),isSandbox:true,...extra});
const sign=(body,k=key)=>'v1='+createHmac('sha256',Buffer.from(k,'hex')).update(body).digest('hex');
const verify=(e)=>{const raw=Buffer.from(JSON.stringify(e));return verifySandboxProviderEvent(raw,sign(raw),now);};
const bad=e=>assert.throws(()=>verify(e),InvalidSandboxProviderEvent);
it('authenticates the four claim-associated synthetic flows and returns immutable exact fields',()=>{
 for(const [flow,payerKind,payeeKind,payeeId] of [['CUSTOMER_TO_MERCHANT','CUSTOMER','MERCHANT_BRANCH','branch-a'],['RIDER_TO_MERCHANT','RIDER','MERCHANT_BRANCH','branch-a'],['CUSTOMER_TO_RIDER','CUSTOMER','RIDER','rider-a'],['CUSTOMER_TO_PLATFORM','CUSTOMER','PLATFORM','TAYARAK_SANDBOX_PLATFORM']]){
  const input=event({flow,payerKind,payeeKind,payeeId}),out=verify(input);assert.deepEqual(out,input);assert(Object.isFrozen(out));assert.throws(()=>{out.amountPiasters=0;});assert.equal(out.transferId,undefined);assert.equal(out.verifiedFunds,undefined);
 }
});
it('fails closed on every missing gate, real environment/database and malformed or absent key',()=>{
 const raw=Buffer.from(JSON.stringify(event()));
 for(const [name,value] of [['NODE_ENV','production'],['NODE_ENV','development'],['DATABASE_URL','postgresql://synthetic@localhost/synthetic_dev'],['DATABASE_URL','not-a-url'],['FINANCE_SANDBOX_ENABLED','false'],['FINANCE_SANDBOX_WRITES_ENABLED','false'],['FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED','false'],['FINANCE_SANDBOX_MOCK_HMAC_KEY',''],['FINANCE_SANDBOX_MOCK_HMAC_KEY','a'.repeat(63)],['FINANCE_SANDBOX_MOCK_HMAC_KEY','A'.repeat(64)]]){
  try{process.env[name]=value;assert.throws(()=>verifySandboxProviderEvent(raw,sign(raw),now),e=>e.getStatus?.()===503&&!e.message.includes(key));}finally{process.env[name]=values[name];}
 }
});
it('rejects wrong-key and altered signed bytes, malformed signatures and non-buffer/oversized bodies',()=>{
 const raw=Buffer.from(JSON.stringify(event()));
 for(const sig of ['',sign(raw).toUpperCase(),sign(raw)+', '+sign(raw),'v1='+'0'.repeat(64),sign(raw,randomBytes(32).toString('hex')),sign(raw).slice(0,-1),'v2='+sign(raw).slice(3)])assert.throws(()=>verifySandboxProviderEvent(raw,sig,now),InvalidSandboxProviderEvent);
 const changed=Buffer.from(JSON.stringify(event({amountPiasters:12346})));assert.throws(()=>verifySandboxProviderEvent(changed,sign(raw),now),InvalidSandboxProviderEvent);
 for(const body of ['',Buffer.alloc(0),Buffer.alloc(4097),raw.toString()])assert.throws(()=>verifySandboxProviderEvent(body,sign(raw),now),InvalidSandboxProviderEvent);
});
it('rejects even correctly signed malformed JSON, duplicate/unknown fields and noncanonical aliases',()=>{
 const canonical=JSON.stringify(event());
 const candidates=['null','[]','"receipt"','{',canonical.replace('12345','1.2345e4'),canonical.replace('"intentId"','"intentId":"other","intentId"'),canonical.replace('"intent-a"','"intent-\\u0061"'),canonical.replace('{','{ '),canonical+'\n',JSON.stringify({...event(),receiptUrl:'https://example.invalid/private'}),JSON.stringify(Object.fromEntries(Object.entries(event()).reverse()))];
 for(const s of candidates){const raw=Buffer.from(s);assert.throws(()=>verifySandboxProviderEvent(raw,sign(raw),now),InvalidSandboxProviderEvent);}
 const utf8=Buffer.concat([Buffer.from('{"bad":"'),Buffer.from([0xff]),Buffer.from('"}')]);assert.throws(()=>verifySandboxProviderEvent(utf8,sign(utf8),now),InvalidSandboxProviderEvent);
});
it('binds synthetic environment, provider, principal purpose, identities and exact positive integer EGP',()=>{
 for(const extra of [{version:2},{provider:'PAYMOB'},{isSandbox:false},{currency:'USD'},{purpose:'COMMISSION'},{outcome:'PENDING'},{eventId:'receipt-url'},{intentId:''},{intentId:'../intent'},{claimId:null},{payerId:'a'.repeat(65)},{payerId:' customer-a'},{payeeId:'customer-a'},{payerKind:'PLATFORM'},{payeeKind:'RIDER'},{payeeId:'TAYARAK_SANDBOX_PLATFORM'},{payerId:'TAYARAK_SANDBOX_PLATFORM'},{flow:'PLATFORM_TO_MERCHANT'},{flow:'PLATFORM_TO_RIDER'},{flow:'toString'},{flow:'__proto__'},{amountPiasters:0},{amountPiasters:-1},{amountPiasters:1.5},{amountPiasters:'12345'},{amountPiasters:2147483648},{amountPiasters:null}])bad(event(extra));
 bad(event({flow:'CUSTOMER_TO_PLATFORM',payeeKind:'PLATFORM',payeeId:'arbitrary-platform'}));
 for(const amountPiasters of [1,2147483647])assert.equal(verify(event({amountPiasters})).amountPiasters,amountPiasters);
});
it('enforces exact UTC and freshness boundaries with no local-time assumptions',()=>{
 for(const offset of [-300000,30000])assert.equal(verify(event({occurredAt:new Date(now.getTime()+offset).toISOString()})).isSandbox,true);
 for(const offset of [-300001,30001])bad(event({occurredAt:new Date(now.getTime()+offset).toISOString()}));
 for(const occurredAt of ['2026-11-22T00:00:00Z','2026-11-22T02:00:00.000+02:00','2026-02-30T00:00:00.000Z','tomorrow',null])bad(event({occurredAt}));
 const raw=Buffer.from(JSON.stringify(event()));assert.throws(()=>verifySandboxProviderEvent(raw,sign(raw),new Date('invalid')),InvalidSandboxProviderEvent);
});
it('authenticating an event twice has no replay-consumption or financial side effects',()=>{
 const e=event();assert.deepEqual(verify(e),verify(e));
 // No store is injected and no transfer/journal is returned: duplicate detection
 // must be added atomically by the canonical consumer, never assumed here.
 assert.deepEqual(Object.keys(verify(e)),Object.keys(e));
});
