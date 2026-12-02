import { Body, Controller, Get, Header, Module, Param, Post, Query, Req } from '@nestjs/common';
import { AuthRequest } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { SettlementActor, SettlementService } from './settlements';

const actor = (request: AuthRequest): SettlementActor => ({ ...request.principal, sessionId: request.sessionId });
const key = (request: AuthRequest) => request.headers['idempotency-key'];

@Controller('api')
class SettlementController {
  constructor(private readonly settlements: SettlementService) {}
  @Get('settlement-capabilities') @Header('Cache-Control', 'no-store') capabilities(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.capabilities(actor(r), q); }

  @Get('finance/settlements') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.list(actor(r), 'STAFF', q); }
  @Get('finance/settlements/due') @Header('Cache-Control', 'no-store') due(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.due(actor(r), q); }
  @Get('finance/settlements/report') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.report(actor(r), q); }
  @Post('finance/settlements') @Header('Cache-Control', 'no-store') close(@Req() r: AuthRequest, @Body() b: unknown) { return this.settlements.close(actor(r), key(r), b); }
  @Get('finance/settlements/:id') @Header('Cache-Control', 'no-store') detail(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.settlements.detail(actor(r), 'STAFF', id, q); }
  @Post('finance/settlements/:id/events') @Header('Cache-Control', 'no-store') act(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.settlements.act(actor(r), 'STAFF', id, key(r), b); }

  @Get('rider/settlements') @Header('Cache-Control', 'no-store') mine(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.list(actor(r), 'RIDER', q); }
  @Get('rider/settlements/current') @Header('Cache-Control', 'no-store') current(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.current(actor(r), q); }
  @Get('rider/settlements/:id') @Header('Cache-Control', 'no-store') myDetail(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.settlements.detail(actor(r), 'RIDER', id, q); }
  @Post('rider/settlements/:id/events') @Header('Cache-Control', 'no-store') myAct(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.settlements.act(actor(r), 'RIDER', id, key(r), b); }

  @Get('merchant/goods-statement') @Header('Cache-Control', 'no-store') goods(@Req() r: AuthRequest, @Query() q: unknown) { return this.settlements.goodsStatement(actor(r), q); }
}
@Module({ controllers: [SettlementController], providers: [SettlementService, Mutations] })
export class SettlementModule {}
