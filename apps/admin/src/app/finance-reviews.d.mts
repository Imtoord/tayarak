import { WebSession } from './web-session.mjs';
export const reviewStates:Readonly<Record<string,string>>;
export const reviewReasons:Readonly<Record<string,string>>;
export type ReviewRow=Readonly<{version:number;state:string;reason:string;createdAt:string}>;
export type ReviewPage=Readonly<{id:string;items:readonly ReviewRow[];nextBefore:number|null;currentReason:string|null;latestVersion:number;latestState:string|null;latestReason:string|null;reviewEnabled:boolean;allowedStates:readonly string[]}>;
export function reviewPage(value:unknown,id:string):ReviewPage;
export class FinanceReviewBook {
 constructor(session:WebSession,id:string,keyFactory?:()=>string);
 page:ReviewPage|null;
 pending:Readonly<{key:string;body:Readonly<{expectedVersion:number;expectedReason:string;state:string;acknowledge:true}>}>|null;
 clear():void;
 load(older?:boolean):Promise<ReviewPage>;
 record(state:string,consent:boolean):Promise<void>;
 retry():Promise<void>;
}
