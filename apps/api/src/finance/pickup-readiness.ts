/** Pure sandbox pickup prerequisite projection. No database/authentication,
 * payment verification, pickup permission or custody event is created here.
 * An eventual scoped adapter must build these facts from one consistent read,
 * including canonical receipt links and current holds. Never accept HTTP facts.
 */
import { Flow, FundingMode } from './funding';

type Receipt = Readonly<{
 id:string; vendorOrderId:string; amountPiasters:number; currency:'EGP';
 flow:Flow; source:'INCOMING_CONFIRMATION'|'OUTGOING_RECEIPT';
 riderId:string|null;
}>;
type Branch = Readonly<{
 vendorOrderId:string; status:string; goodsPiasters:number;
 mode:FundingMode; consentRecorded:boolean; held:boolean; regulated:boolean; operational:boolean;
 receipts:readonly Receipt[];
}>;
export type PickupSnapshot = Readonly<{
 isSandbox:true; orderId:string; orderStatus:string; cancellationPending:boolean;
 assignment:Readonly<{active:boolean; riderId:string; acceptedByRiderId:string|null;
 riderStatus:'ACTIVE'|'INACTIVE'|'SUSPENDED'; routeFrozen:boolean}>|null;
 branches:readonly Branch[];
}>;
const expected:Record<FundingMode,Flow>={RIDER_COD:'RIDER_TO_MERCHANT',CUSTOMER_DIRECT:'CUSTOMER_TO_MERCHANT',PLATFORM_MERCHANT:'PLATFORM_TO_MERCHANT',PLATFORM_RIDER:'RIDER_TO_MERCHANT'};
function identifier(s:unknown){if(typeof s!=='string'||!s.trim()||s.length>128)throw new RangeError('Invalid snapshot identifier');}
function flag(s:unknown){if(typeof s!=='boolean')throw new RangeError('Explicit current boolean required');}
function money(n:unknown):asserts n is number {if(!Number.isSafeInteger(n)||(n as number)<0||(n as number)>2147483647)throw new RangeError('Invalid integer goods piasters');}
/** A positive projection is informational only. Every write must independently
 * reauthorize and lock current assignment/cancellation/funding/custody state.
 * Historical receipts are retained even when later evidence freezes a pickup.
 */
export function projectPickupReadiness(snapshot:PickupSnapshot){
 if(snapshot.isSandbox!==true)throw new RangeError('Sandbox facts required');
 identifier(snapshot.orderId);flag(snapshot.cancellationPending);
 if(!['DRAFT','PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY','DELIVERED','CANCELLATION_REQUESTED','CANCELLED','DISPUTED'].includes(snapshot.orderStatus))throw new RangeError('Unknown master status');
 if(!Array.isArray(snapshot.branches)||!snapshot.branches.length)throw new RangeError('Complete nonempty branch snapshot required');
 const masterHolds:string[]=[];
 if(snapshot.cancellationPending||['CANCELLATION_REQUESTED','CANCELLED','DISPUTED'].includes(snapshot.orderStatus))masterHolds.push('WHOLE_ORDER_FROZEN');
 if(!['CONFIRMED','PICKING_UP'].includes(snapshot.orderStatus))masterHolds.push('MASTER_NOT_PICKUP_OPEN');
 const a=snapshot.assignment;
 if(!a)masterHolds.push('NO_ACCEPTED_ASSIGNMENT');
 else{
  identifier(a.riderId);if(a.acceptedByRiderId!==null)identifier(a.acceptedByRiderId);flag(a.active);flag(a.routeFrozen);
  if(!['ACTIVE','INACTIVE','SUSPENDED'].includes(a.riderStatus))throw new RangeError('Unknown Rider status');
  if(!a.active||a.riderId!==a.acceptedByRiderId)masterHolds.push('ASSIGNMENT_NOT_CURRENT_ACCEPTED');
  if(a.routeFrozen)masterHolds.push('ROUTE_FROZEN');
  // Inactive prevents new dispatch, not finishing already accepted work.
  if(a.riderStatus==='SUSPENDED')masterHolds.push('RIDER_SUSPENDED_REVIEW');
 }
 const vendors=new Set<string>(),receipts=new Map<string,string>();
 const branches=snapshot.branches.map((b:Branch)=>{
  identifier(b.vendorOrderId);money(b.goodsPiasters);flag(b.consentRecorded);flag(b.held);flag(b.regulated);flag(b.operational);
  if(vendors.has(b.vendorOrderId))throw new RangeError('Duplicate vendor snapshot');vendors.add(b.vendorOrderId);
  if(!Object.hasOwn(expected,b.mode)||!Array.isArray(b.receipts))throw new RangeError('Unknown funding snapshot');
  if(!['PENDING','ACCEPTED','PREPARING','READY','PICKED_UP','RETURN_REQUESTED','RETURNED','CANCELLED','DISPUTED'].includes(b.status))throw new RangeError('Unknown vendor status');
  const holds=[...masterHolds];
  if(b.status!=='READY')holds.push('VENDOR_NOT_READY');
  if(!b.consentRecorded)holds.push('MISSING_FUNDING_CONSENT');
  if(b.held)holds.push('FUNDING_REVIEW_HOLD');
  if(b.regulated)holds.push('REGULATED_GOODS_BLOCKED');
  if(!b.operational)holds.push('OPERATIONAL_SCOPE_UNAVAILABLE');
  let paid=0;const local=new Set<string>();
  for(const r of b.receipts){
   identifier(r.id);money(r.amountPiasters);
   if(r.amountPiasters===0||r.vendorOrderId!==b.vendorOrderId||r.currency!=='EGP'||r.flow!==expected[b.mode])throw new RangeError('Mismatched canonical merchant receipt');
   if(r.source!==(r.flow==='PLATFORM_TO_MERCHANT'?'OUTGOING_RECEIPT':'INCOMING_CONFIRMATION'))throw new RangeError('Canonical receipt source required');
   if(r.flow==='RIDER_TO_MERCHANT'){identifier(r.riderId);if(!a||r.riderId!==a.riderId)holds.push('ORIGINAL_PAYER_RIDER_MISMATCH');}
   else if(r.riderId!==null)throw new RangeError('Unexpected Rider on merchant receipt');
   const fingerprint=JSON.stringify([r.vendorOrderId,r.amountPiasters,r.flow,r.source,r.riderId]);
   const prior=receipts.get(r.id);if(prior!==undefined&&prior!==fingerprint)throw new RangeError('Conflicting canonical receipt id');
   receipts.set(r.id,fingerprint);if(local.has(r.id))continue;local.add(r.id);
   paid+=r.amountPiasters;money(paid);
  }
  if(paid>b.goodsPiasters)throw new RangeError('Overfunded merchant requires reconciliation');
  if(paid<b.goodsPiasters)holds.push('MERCHANT_PRINCIPAL_NOT_CONFIRMED');
  return Object.freeze({vendorOrderId:b.vendorOrderId,goodsPiasters:b.goodsPiasters,merchantConfirmedPiasters:paid,merchantRemainingPiasters:b.goodsPiasters-paid,prerequisitesSatisfied:holds.length===0,holds:Object.freeze([...new Set(holds)])});
 });
 return Object.freeze({orderId:snapshot.orderId,isSandbox:true,projectionOnly:true,pickupEnabled:false,physicalCustodyRecorded:false,financiallyComplete:false,branches:Object.freeze(branches)});
}
