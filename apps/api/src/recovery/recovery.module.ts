import { Body, Controller, Get, Header, Module, Param, Post, Put, Query, Req } from '@nestjs/common';
import { AuthRequest } from '../identity/identity';
import { LogisticsModule } from '../logistics/logistics.module';
import { Mutations } from '../management/mutations';
import { RecoveryActor, RecoveryService } from './recovery';

const actor = (r: AuthRequest): RecoveryActor => ({ ...r.principal, sessionId: r.sessionId });
const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api')
class RecoveryController {
  constructor(private readonly recovery: RecoveryService) {}
  @Get('recovery-capabilities') @Header('Cache-Control', 'no-store') capabilities(@Req() r: AuthRequest, @Query() q: unknown) { return this.recovery.capabilities(actor(r), q); }

  @Get('admin/recovery/cancellations') @Header('Cache-Control', 'no-store') cancellations(@Req() r: AuthRequest, @Query() q: unknown) { return this.recovery.cancellations(actor(r), q); }
  @Post('admin/recovery/cancellations/:id/process') @Header('Cache-Control', 'no-store') process(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.process(actor(r), id, key(r), b); }
  @Post('admin/recovery/cancellations/:id/recheck-route') @Header('Cache-Control', 'no-store') recheck(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.recheckRoute(actor(r), id, key(r), b); }
  @Get('admin/recovery/cases') @Header('Cache-Control', 'no-store') adminCases(@Req() r: AuthRequest, @Query() q: unknown) { return this.recovery.cases(actor(r), 'ADMIN', q); }
  @Post('admin/recovery/cases/:id/events') @Header('Cache-Control', 'no-store') adminAct(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.act(actor(r), 'ADMIN', id, key(r), b); }
  @Get('admin/regions/:id/return-policy') @Header('Cache-Control', 'no-store') policy(@Req() r: AuthRequest, @Param('id') id: string) { return this.recovery.policy(actor(r), id); }
  @Put('admin/regions/:id/return-policy') @Header('Cache-Control', 'no-store') setPolicy(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.setPolicy(actor(r), id, key(r), b); }

  @Get('rider/return-cases') @Header('Cache-Control', 'no-store') riderCases(@Req() r: AuthRequest, @Query() q: unknown) { return this.recovery.cases(actor(r), 'RIDER', q); }
  @Post('rider/return-cases/:id/events') @Header('Cache-Control', 'no-store') riderAct(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.act(actor(r), 'RIDER', id, key(r), b); }

  @Get('merchant/return-cases') @Header('Cache-Control', 'no-store') merchantCases(@Req() r: AuthRequest, @Query() q: unknown) { return this.recovery.cases(actor(r), 'MERCHANT', q); }
  @Post('merchant/return-cases/:id/events') @Header('Cache-Control', 'no-store') merchantAct(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.act(actor(r), 'MERCHANT', id, key(r), b); }

  @Get('customer/return-cases') @Header('Cache-Control', 'no-store') customerCases(@Req() r: AuthRequest, @Query() q: unknown) { return this.recovery.cases(actor(r), 'CUSTOMER', q); }
  @Post('customer/return-cases/:id/events') @Header('Cache-Control', 'no-store') customerAct(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.act(actor(r), 'CUSTOMER', id, key(r), b); }
  @Get('customer/orders/:id/return-options') @Header('Cache-Control', 'no-store') options(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.recovery.returnOptions(actor(r), id, q); }
  @Post('customer/orders/:id/return-cases') @Header('Cache-Control', 'no-store') request(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.recovery.requestReturn(actor(r), id, key(r), b); }
}
@Module({ imports: [LogisticsModule], controllers: [RecoveryController], providers: [RecoveryService, Mutations] })
export class RecoveryModule {}
