import assert from 'node:assert/strict';
import {after,before,it} from 'node:test';
import {createHmac,randomBytes} from 'node:crypto';
import {verifySandboxOutgoingEvent,InvalidSandboxOutgoingEvent,sandboxOutgoingReady} from '../dist/finance/sandbox-outgoing-provider.js';
import {verifySandboxProviderEvent} from '../dist/finance/sandbox-provider.js';
const settings={NODE_ENV:'test',DATABASE_URL:'postgresql://synthetic@localhost/synthetic_test',FINANCE_SANDBOX_ENABLED:'true',FINANCE_SANDBOX_WRITES_ENABLED:'true',FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED:'true',FINANCE_SANDBOX_OUTGOING_ENABLED:'true',FINANCE_SANDBOX_MOCK_HMAC_KEY:randomBytes(32).toString('hex')};
const previous=new Map(Object.keys(settings).map(k=>[k,process.env[k]]));before(()=>Object.assign(process.env,settings));after(()=>{for(const[k,v]of previous)if(v===undefined)delete process.env[k];else process.env[k]=v;});
const now=new Date('2026-11-22T04:00:00.000Z');
const event=(extra={})=>({version:1,provider:'TAYARAK_SIGNED_MOCK_OUTGOING_V1',eventId:'sandbox_outgoing_0123456789abcdef',instructionId:'instruction-a',attemptId:'attempt-a',attemptNonce:'a'.repeat(64),purpose:'GOODS_PRINCIPAL',flow:'PLATFORM_TO_MERCHANT',amountPiasters:10000,currency:'EGP',payerKind:'PLATFORM',payerId:'TAYARAK_SANDBOX_PLATFORM',payeeKind:'MERCHANT_BRANCH',payeeId:'branch-a',outcome:'CONFIRMED',occurredAt:now.toISOString(),isSandbox:true,...extra});
const digest=(raw,key=settings.FINANCE_SANDBOX_MOCK_HMAC_KEY)=>createHmac('sha256',Buffer.from(key,'hex')).update(raw).digest('hex');
const verify=e=>{const raw=Buffer.from(JSON.stringify(e));return verifySandboxOutgoingEvent(raw,'outgoing-v1='+digest(raw),now);};
const bad=e=>assert.throws(()=>verify(e),InvalidSandboxOutgoingEvent);
it('authenticates exact outgoing attempt observations for both beneficiaries and distinguishes unknown from no-funds rejection',()=>{
 for(const outcome of ['CONFIRMED','REJECTED_NO_FUNDS_MOVED','UNKNOWN'])for(const extra of [{},{flow:'PLATFORM_TO_RIDER',payeeKind:'RIDER',payeeId:'rider-profile-a'}]){const input=event({outcome,...extra}),result=verify(input);assert.deepEqual(result,input);assert(Object.isFrozen(result));assert.equal(result.verifiedFunds,undefined);assert.equal(result.transferId,undefined);assert.throws(()=>{result.amountPiasters=0;});}
});
it('fails closed on absent outgoing/mock/read/write gates, wrong environment/database and malformed keys',()=>{
 assert.equal(sandboxOutgoingReady(),true);
 for(const[k,v]of [['FINANCE_SANDBOX_OUTGOING_ENABLED','false'],['FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED','false'],['FINANCE_SANDBOX_ENABLED','false'],['FINANCE_SANDBOX_WRITES_ENABLED','false'],['NODE_ENV','production'],['DATABASE_URL','postgresql://synthetic@localhost/synthetic_dev'],['FINANCE_SANDBOX_MOCK_HMAC_KEY',''],['FINANCE_SANDBOX_MOCK_HMAC_KEY','A'.repeat(64)]]){try{process.env[k]=v;assert.equal(sandboxOutgoingReady(),false);assert.throws(()=>verify(event()),e=>e.getStatus?.()===503);}finally{process.env[k]=settings[k];}}
});
it('rejects byte tampering, wrong keys, ambiguous signature headers and invalid or oversized bodies',()=>{
 const raw=Buffer.from(JSON.stringify(event()));
 for(const signature of ['','v1='+digest(raw),'outgoing-v1='+'0'.repeat(64),'outgoing-v1='+digest(raw,randomBytes(32).toString('hex')),'outgoing-v1='+digest(raw)+', other','outgoing-v1='+digest(raw).toUpperCase()])assert.throws(()=>verifySandboxOutgoingEvent(raw,signature,now),InvalidSandboxOutgoingEvent);
 assert.throws(()=>verifySandboxOutgoingEvent(Buffer.from(JSON.stringify(event({amountPiasters:10001}))),'outgoing-v1='+digest(raw),now),InvalidSandboxOutgoingEvent);
 for(const body of [raw.toString(),Buffer.alloc(0),Buffer.alloc(4097)])assert.throws(()=>verifySandboxOutgoingEvent(body,'outgoing-v1='+digest(raw),now),InvalidSandboxOutgoingEvent);
});
it('rejects signed noncanonical, duplicate/unknown-key or invalid UTF-8 payloads',()=>{
 const body=JSON.stringify(event());for(const text of ['null','[]','{',body+'\n',body.replace('10000','1e4'),body.replace('"attemptId"','"attemptId":"different","attemptId"'),body.replace('"instruction-a"','"instruction-\\u0061"'),JSON.stringify({...event(),bankAccount:'not-accepted'}),JSON.stringify(Object.fromEntries(Object.entries(event()).reverse()))]){const raw=Buffer.from(text);assert.throws(()=>verifySandboxOutgoingEvent(raw,'outgoing-v1='+digest(raw),now),InvalidSandboxOutgoingEvent);}
 const utf8=Buffer.from([0xff]);assert.throws(()=>verifySandboxOutgoingEvent(utf8,'outgoing-v1='+digest(utf8),now),InvalidSandboxOutgoingEvent);
});
it('binds protocol purpose, synthetic parties, server attempt identity/nonce and positive exact EGP without accepting generic failure',()=>{
 for(const extra of [{version:2},{provider:'PAYMOB'},{eventId:'sandbox_event_0123456789abcdef'},{instructionId:''},{attemptId:'../attempt'},{attemptNonce:'A'.repeat(64)},{attemptNonce:'a'.repeat(63)},{purpose:'COMMISSION'},{isSandbox:false},{currency:'USD'},{payerKind:'CUSTOMER'},{payerId:'different-platform'},{payeeKind:'RIDER'},{payeeId:'TAYARAK_SANDBOX_PLATFORM'},{flow:'CUSTOMER_TO_PLATFORM'},{outcome:'FAILED'},{outcome:'TIMEOUT'},{amountPiasters:0},{amountPiasters:-1},{amountPiasters:0.5},{amountPiasters:'10000'},{amountPiasters:2147483648}])bad(event(extra));
 for(const amountPiasters of [1,2147483647])assert.equal(verify(event({amountPiasters})).amountPiasters,amountPiasters);
});
it('enforces exact UTC freshness boundaries and does not accept a client time alias',()=>{
 for(const n of [-300000,30000])assert.equal(verify(event({occurredAt:new Date(now.getTime()+n).toISOString()})).isSandbox,true);
 for(const n of [-300001,30001])bad(event({occurredAt:new Date(now.getTime()+n).toISOString()}));for(const occurredAt of ['2026-11-22T04:00:00Z','2026-11-22T06:00:00.000+02:00','2026-02-30T04:00:00.000Z',null])bad(event({occurredAt}));
 const raw=Buffer.from(JSON.stringify(event()));assert.throws(()=>verifySandboxOutgoingEvent(raw,'outgoing-v1='+digest(raw),new Date('invalid')),InvalidSandboxOutgoingEvent);
});
it('separates incoming and outgoing domains even if each payload is re-signed with the other valid header',()=>{
 const incoming={version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_0123456789abcdef',intentId:'intent-a',claimId:'claim-a',purpose:'GOODS_PRINCIPAL',flow:'CUSTOMER_TO_PLATFORM',amountPiasters:10000,currency:'EGP',payerKind:'CUSTOMER',payerId:'customer-a',payeeKind:'PLATFORM',payeeId:'TAYARAK_SANDBOX_PLATFORM',outcome:'CONFIRMED',occurredAt:now.toISOString(),isSandbox:true};
 const input=Buffer.from(JSON.stringify(incoming)),output=Buffer.from(JSON.stringify(event()));assert.equal(verifySandboxProviderEvent(input,'v1='+digest(input),now).flow,'CUSTOMER_TO_PLATFORM');assert.equal(verify(event()).flow,'PLATFORM_TO_MERCHANT');
 assert.throws(()=>verifySandboxOutgoingEvent(input,'outgoing-v1='+digest(input),now),InvalidSandboxOutgoingEvent);assert.throws(()=>verifySandboxProviderEvent(output,'v1='+digest(output),now));
});
