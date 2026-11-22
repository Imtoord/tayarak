import { WebSession } from './web-session.mjs';
export type BeneficiaryAttempt={id:string;flow:string;amountPiasters:number;currency:'EGP';beneficiaryLabel:string;merchantLabel:string;state:string;version:number;createdAt:string;acknowledgedAt:string|null;acknowledgedByBeneficiary:boolean;canAcknowledge:boolean};
export function beneficiaryAttempt(value:unknown):Readonly<BeneficiaryAttempt>;
export class BeneficiaryReceiptBook {
 constructor(session:WebSession,vendorOrderId:string,keyFactory?:()=>string);
 readonly actorId?:string;
 items:Readonly<BeneficiaryAttempt>[];
 nextBefore:string|null;
 pending:{readonly id:string;readonly key:string;readonly body:Readonly<{expectedVersion:number;amountPiasters:number;acknowledge:true}>}|null;
 clear():void;
 load(older?:boolean):Promise<void>;
 acknowledge(id:string,consent:boolean):Promise<void>;
 retry():Promise<void>;
}
