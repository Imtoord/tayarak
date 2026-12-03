import { Body, Controller, Get, Header, Injectable, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { currentCustomer } from '../commerce/access';
import { QuoteService } from './quotes';
import { assertSandboxJourney, sandboxJourneyReady } from './sandbox-journey-gate';
import { assertOwnedSandboxCheckout } from '../commerce/sandbox-checkout';
const disabled=()=>({isSandbox:true,quoteEnabled:false,checkoutEnabled:false,sandboxCheckoutEnabled:false,cartVersion:null,configuredVehicles:[] as string[],onlineVehicles:[] as string[],providerMode:'SYNTHETIC_ONLY'});
@Injectable()
export class SandboxCustomerJourney {
 constructor(private readonly db:PrismaService,private readonly quotes:QuoteService){}
 async capabilities(user:Principal){
  await currentCustomer(this.db,user);if(!sandboxJourneyReady())return disabled();
  const result=await this.db.$transaction(async tx=>{
   await currentCustomer(tx,user);
   const cart=await tx.cart.findUnique({where:{customerId:user.id},select:{version:true,regionId:true,items:{select:{productId:true}}}});if(!cart)return disabled();
   const now=new Date(),policies=await tx.vehiclePolicy.findMany({where:{regionId:cart.regionId,region:{isActive:true}},select:{vehicleType:true}}),tariffs=await tx.pricingRule.findMany({where:{regionId:cart.regionId,effectiveFrom:{lte:now},OR:[{effectiveUntil:null},{effectiveUntil:{gt:now}}]},select:{vehicleType:true}});
   const configured=['BICYCLE','MOTORCYCLE','TUKTUK','CAR'].filter(v=>policies.some(p=>p.vehicleType===v)&&tariffs.some(t=>t.vehicleType===v));
   // Only whether somebody is on the road now, never who or where.
   const online=await tx.rider.groupBy({by:['vehicleType'],where:{regionId:cart.regionId,status:'ACTIVE',online:true,user:{isActive:true}}});
   return {isSandbox:true,onlineVehicles:configured.filter(v=>online.some(o=>o.vehicleType===v)),quoteEnabled:!!cart.items.length&&!!configured.length,checkoutEnabled:false,cartVersion:cart.version,configuredVehicles:configured,providerMode:'SYNTHETIC_ONLY'};
  },{isolationLevel:'RepeatableRead'});
  let sandboxCheckoutEnabled=false;
  if(result.quoteEnabled)try{await assertOwnedSandboxCheckout(this.db);sandboxCheckoutEnabled=true;}catch(error){if(!(error instanceof ServiceUnavailableException))throw error;}
  await currentCustomer(this.db,user);return sandboxJourneyReady()?{...result,sandboxCheckoutEnabled}:disabled();
 }
 async quote(user:Principal,key:unknown,body:unknown){await currentCustomer(this.db,user);assertSandboxJourney();return this.quotes.create(user,key,body,true);}
}
@Controller('api/customer/sandbox-journey')
export class SandboxCustomerJourneyController {
 constructor(private readonly journey:SandboxCustomerJourney){}
 @Get('capabilities') @Header('Cache-Control','no-store') capabilities(@Req() r:AuthRequest){return this.journey.capabilities(r.principal);}
 @Post('quotes') @Header('Cache-Control','no-store') quote(@Req() r:AuthRequest,@Body() body:unknown){return this.journey.quote(r.principal,r.headers['idempotency-key'],body);}
}
