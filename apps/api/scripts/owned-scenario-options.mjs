/** Fixture variants only, never a business/vendor-count limit. No side effects. */
export function ownedScenarioOptions(args) {
 let mode='none',vendors,vehicle,freeRider=false;const seen=new Set();
 for(const arg of args){
  const key=arg.split('=')[0];if(seen.has(key))throw new Error('Duplicate owned scenario option');seen.add(key);
  if(arg==='--pickup-scenario'||arg==='--delivery-scenario'){if(mode!=='none')throw new Error('Choose one owned scenario');mode=arg==='--delivery-scenario'?'delivery':'pickup';}
  else if(/^--vendors=(1|4|30)$/.test(arg))vendors=Number(arg.slice('--vendors='.length));
  // Demo videos: the Rider starts online with no trip, so the order placed in the app is the only one.
  else if(arg==='--free-rider')freeRider=true;
  else if(/^--vehicle=(BICYCLE|MOTORCYCLE|TUKTUK|CAR)$/.test(arg))vehicle=arg.slice('--vehicle='.length);
  else throw new Error('Unknown owned scenario option');
 }
 if(mode!=='delivery'&&(vendors!==undefined||vehicle!==undefined||freeRider))throw new Error('Delivery fixture options require explicit delivery scenario');
 return Object.freeze({pickupScenario:mode!=='none',deliveryScenario:mode==='delivery',vendors:mode==='delivery'?(vendors??4):2,vehicle:mode==='delivery'?(vehicle??'MOTORCYCLE'):'MOTORCYCLE',freeRider});
}
