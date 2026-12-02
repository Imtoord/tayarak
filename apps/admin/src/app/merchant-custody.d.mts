import { WebSession } from './web-session.mjs';
export type CustodyEvent = Readonly<{id:string;version:number;kind:string;occurredAt:string;occurredAtCairo:string;authoredByMe:boolean}>;
export type CustodyHistory = Readonly<{vendorOrderId:string;orderId:string;version:number;phase:string;declarationId:string|null;acknowledgementId:string|null;events:readonly CustodyEvent[];snapshotAt:string;snapshotAtCairo:string;vendorStatus:string;masterStatus:string;wholeCancellationRequested:boolean;routeFrozen:boolean}>;
export type CustodyCapabilities = Readonly<{historyEnabled:boolean;declarationEnabled:boolean}>;
export type DeclarationSnapshot = Readonly<{vendorVersion:number;routeVersion:number|null;canDeclareHint:boolean;holds:readonly string[]}>;
export type DeclarationReceipt = Readonly<{id:string;occurredAt:string;occurredAtCairo:string;vendorVersion:number;routeVersion:number}>;
export const declarationHolds:Readonly<Record<string,string>>;
export function merchantCustodyCapabilities(value:unknown):CustodyCapabilities;
export function merchantCustodyHistory(value:unknown,vendor:string):CustodyHistory;
export function merchantDeclarationSnapshot(value:unknown,vendor:string):DeclarationSnapshot;
export class MerchantCustodyBook {
 constructor(session:WebSession,vendor:string,keyFactory?:()=>string);
 readonly active:boolean;
 readonly canDeclare:boolean;
 readonly capabilities:CustodyCapabilities|null;
 readonly history:CustodyHistory|null;
 readonly snapshot:DeclarationSnapshot|null;
 readonly receipt:DeclarationReceipt|null;
 readonly hold:string|null;
 readonly pending:Readonly<{key:string;body:Readonly<{protocolVersion:1;expectedVendorVersion:number;expectedRouteVersion:number;confirm:true}>}>|null;
 clear():void;
 dispose():void;
 load():Promise<void>;
 refreshHistory():Promise<void>;
 declare(consent:boolean):Promise<DeclarationReceipt>;
 retry():Promise<DeclarationReceipt>;
}
