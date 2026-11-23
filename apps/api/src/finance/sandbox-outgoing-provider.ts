import { createHmac, timingSafeEqual } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { assertSandboxFinance } from './gate';
const provider='TAYARAK_SIGNED_MOCK_OUTGOING_V1' as const;
const platform='TAYARAK_SANDBOX_PLATFORM';
export type SandboxOutgoingEvent=Readonly<{version:1;provider:typeof provider;eventId:string;instructionId:string;attemptId:string;attemptNonce:string;purpose:'GOODS_PRINCIPAL';flow:'PLATFORM_TO_MERCHANT'|'PLATFORM_TO_RIDER';amountPiasters:number;currency:'EGP';payerKind:'PLATFORM';payerId:typeof platform;payeeKind:'MERCHANT_BRANCH'|'RIDER';payeeId:string;outcome:'CONFIRMED'|'REJECTED_NO_FUNDS_MOVED'|'UNKNOWN';occurredAt:string;isSandbox:true}>;
export class InvalidSandboxOutgoingEvent extends Error {constructor(){super('Invalid sandbox outgoing event');this.name='InvalidSandboxOutgoingEvent';}}
const invalid=():never=>{throw new InvalidSandboxOutgoingEvent();};
function signingKey(){
 assertSandboxFinance(true);const secret=process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY;
 if(process.env.FINANCE_SANDBOX_OUTGOING_ENABLED!=='true'||process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED!=='true'||!secret||!/^[a-f0-9]{64}$/.test(secret))throw new ServiceUnavailableException('Sandbox outgoing controls disabled');
 return Buffer.from(secret,'hex');
}
export function assertSandboxOutgoing(){signingKey();}
export function sandboxOutgoingReady(){try{signingKey();return true;}catch{return false;}}
const identifier=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
/** Synthetic authentication only: no network, receipt consumption, financial
 * posting or proof of actual bank movement. Future consumers must independently
 * bind the instruction, immutable server-created attempt/nonce, beneficiary,
 * amount and current authority; UNKNOWN never releases a reservation. */
export function verifySandboxOutgoingEvent(rawBody:Buffer,signature:string,now=new Date()):SandboxOutgoingEvent {
 const key=signingKey();
 if(!Buffer.isBuffer(rawBody)||rawBody.length<1||rawBody.length>4096||typeof signature!=='string'||!/^outgoing-v1=[a-f0-9]{64}$/.test(signature)||!(now instanceof Date)||!Number.isFinite(now.getTime()))invalid();
 const expected=createHmac('sha256',key).update(rawBody).digest();if(!timingSafeEqual(expected,Buffer.from(signature.slice('outgoing-v1='.length),'hex')))invalid();
 let body:unknown;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(rawBody));}catch{invalid();}
 if(!body||typeof body!=='object'||Array.isArray(body))invalid();const b=body as Record<string,unknown>;
 if(b.version!==1||b.provider!==provider||b.isSandbox!==true||b.purpose!=='GOODS_PRINCIPAL'||b.currency!=='EGP'||b.payerKind!=='PLATFORM'||b.payerId!==platform||typeof b.eventId!=='string'||!/^sandbox_outgoing_[A-Za-z0-9_-]{16,80}$/.test(b.eventId)||!identifier(b.instructionId)||!identifier(b.attemptId)||typeof b.attemptNonce!=='string'||!/^[a-f0-9]{64}$/.test(b.attemptNonce)||!identifier(b.payeeId)||b.payeeId===platform||(b.flow!=='PLATFORM_TO_MERCHANT'&&b.flow!=='PLATFORM_TO_RIDER')||!Number.isSafeInteger(b.amountPiasters)||(b.amountPiasters as number)<1||(b.amountPiasters as number)>2147483647||!['CONFIRMED','REJECTED_NO_FUNDS_MOVED','UNKNOWN'].includes(b.outcome as string))invalid();
 const flow=b.flow as SandboxOutgoingEvent['flow'],payeeKind=flow==='PLATFORM_TO_MERCHANT'?'MERCHANT_BRANCH':'RIDER';if(b.payeeKind!==payeeKind)invalid();
 if(typeof b.occurredAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(b.occurredAt))invalid();
 const occurredAt=b.occurredAt as string,time=new Date(occurredAt);if(!Number.isFinite(time.getTime())||time.toISOString()!==occurredAt||now.getTime()-time.getTime()>300000||time.getTime()-now.getTime()>30000)invalid();
 const event:SandboxOutgoingEvent={version:1,provider,eventId:b.eventId as string,instructionId:b.instructionId as string,attemptId:b.attemptId as string,attemptNonce:b.attemptNonce as string,purpose:'GOODS_PRINCIPAL',flow,amountPiasters:b.amountPiasters as number,currency:'EGP',payerKind:'PLATFORM',payerId:platform,payeeKind,payeeId:b.payeeId as string,outcome:b.outcome as SandboxOutgoingEvent['outcome'],occurredAt,isSandbox:true};
 if(!rawBody.equals(Buffer.from(JSON.stringify(event),'utf8')))invalid();return Object.freeze(event);
}
