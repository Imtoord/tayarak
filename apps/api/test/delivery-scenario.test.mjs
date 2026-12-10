import '../dist/env.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFile } from 'node:fs/promises';
import { ownedScenarioOptions } from '../scripts/owned-scenario-options.mjs';
import { runOwnedDeliveryScenario } from '../scripts/run-owned-delivery-scenario.mjs';

it('owned delivery fixture variants require explicit mode reject duplicate aliases and refuse missing permission before any lab marker',async()=>{
 assert.deepEqual(ownedScenarioOptions([]),{pickupScenario:false,deliveryScenario:false,vendors:2,vehicle:'MOTORCYCLE',freeRider:false});
 assert.deepEqual(ownedScenarioOptions(['--pickup-scenario']),{pickupScenario:true,deliveryScenario:false,vendors:2,vehicle:'MOTORCYCLE',freeRider:false});
 assert.equal(ownedScenarioOptions(['--delivery-scenario','--free-rider']).freeRider,true);assert.throws(()=>ownedScenarioOptions(['--pickup-scenario','--free-rider']));
 for(const vendors of [1,4,30])for(const vehicle of ['BICYCLE','MOTORCYCLE','TUKTUK','CAR'])assert.deepEqual(ownedScenarioOptions(['--delivery-scenario',`--vendors=${vendors}`,`--vehicle=${vehicle}`]),{pickupScenario:true,deliveryScenario:true,vendors,vehicle,freeRider:false});
 for(const args of [['--unknown'],['--vendors=4'],['--pickup-scenario','--vendors=4'],['--delivery-scenario','--pickup-scenario'],['--delivery-scenario','--delivery-scenario'],['--delivery-scenario','--vendors=0'],['--delivery-scenario','--vendors=1','--vendors=4'],['--delivery-scenario','--vehicle=TRUCK'],['--delivery-scenario','--vehicle=CAR','--vehicle=CAR']])assert.throws(()=>ownedScenarioOptions(args));
 const marker=new URL('../../../.local/owned-finance-lab.json',import.meta.url);await assert.rejects(readFile(marker),/ENOENT/);await assert.rejects(runOwnedDeliveryScenario({allow:false}),/Explicit owned finance lab/);await assert.rejects(readFile(marker),/ENOENT/);
});
for(const[vendors,vehicle]of[[1,'BICYCLE'],[4,'MOTORCYCLE'],[30,'CAR'],[4,'TUKTUK']])
it(`executes the explicit original-owned full delivery cycle for ${vendors} vendors with ${vehicle} and preserves all public data`,{timeout:240000},async()=>{
 const result=await runOwnedDeliveryScenario({allow:true,vendors,vehicle});assert.equal(result.mode,'SYNTHETIC_OWNED_DELIVERY_CYCLE_ONLY');assert.equal(result.vendors,vendors);assert.equal(result.vehicle,vehicle);assert.equal(result.independentPickupEvents,vendors*2);assert.equal(result.deliveryStatements,2);assert.equal(result.completions,1);assert.equal(result.publicTablesChecked,22);assert.equal(result.publicPreserved,true);assert.equal(result.ownedChildStopped,true);assert.equal(result.physicalDeliveryVerified,false);assert.equal(result.financialMovement,false);assert.equal(result.providerSending,false);assert.ok(result.httpChecks>=24+vendors*4);
});
