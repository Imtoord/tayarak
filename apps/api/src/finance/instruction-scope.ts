import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Principal } from '../identity/identity';

/** Financial history remains readable after operational cancellation. New spend
 * authorization is separately enforced by the database budget function. */
export async function authorizeInstructionIntent(tx:Prisma.TransactionClient,user:Principal,id:string){
 if(!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))throw new ForbiddenException();
 if(!await tx.user.findFirst({where:{id:user.id,role:user.role,isActive:true}}))throw new NotFoundException();
 const row=await tx.sandboxFundingIntent.findFirst({where:{id,isSandbox:true,consent:{isNot:null},vendorOrder:{order:{isSandbox:true},branch:{vendor:{category:{not:'PHARMACY'}}}}},include:{consent:true,vendorOrder:{include:{order:true,branch:true}}}});
 if(!row||row.vendorOrder.branch.regionId!==row.vendorOrder.order.regionId||row.consent!.customerId!==row.vendorOrder.order.customerId||row.consent!.merchantBranchId!==row.vendorOrder.branchId||user.role!=='SUPER_ADMIN'&&!await tx.regionMembership.findUnique({where:{userId_regionId:{userId:user.id,regionId:row.vendorOrder.order.regionId}}}))throw new NotFoundException();
 return row;
}
