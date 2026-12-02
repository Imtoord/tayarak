import { WebSession } from './web-session.mjs';
export const postingReasons:Readonly<Record<string,string>>;
export type PostingAssessment=Readonly<{id:string;version:number;state:string;flow:string;currency:'EGP';amountPiasters:number;beneficiaryLabel:string;assessedAt:string;prerequisitesSatisfied:boolean;completionEnabled:boolean;reasons:readonly string[];platformFundsPiasters:number|null;beneficiaryDuePiasters:number|null;otherReservationsPiasters:number|null;availableForAttemptPiasters:number|null}>;
export function postingAssessment(value:unknown,id:string):PostingAssessment;
export class OutgoingCompletionBook {
 constructor(session:WebSession,attemptId:string,keyFactory?:()=>string);
 assessment:PostingAssessment|null;
 pending:Readonly<{id:string;key:string;body:Readonly<{expectedVersion:number;acknowledge:true}>}>|null;
 clear():void;
 load():Promise<PostingAssessment>;
 complete(consent:boolean):Promise<void>;
 retry():Promise<void>;
}
