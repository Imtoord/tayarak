import { Body, Controller, Get, Header, HttpCode, Module, Param, Post, Query, Req } from '@nestjs/common';
import { AuthRequest } from '../identity/identity';
import { vehicle } from '../logistics/controls';
import { LogisticsModule } from '../logistics/logistics.module';
import { Mutations } from '../management/mutations';
import { RideLines } from './ride-lines';
import { RideQuotes } from './ride-quotes';
import { RideService } from './rides';

/** Personal rides (مشوار شخصي). Every route answers 503 outside LIVE_RIDE_REGIONS; see docs/production/PERSONAL_RIDE.md. */
@Controller('api')
class RidesController {
  constructor(private readonly quotes: RideQuotes, private readonly rides: RideService) {}
  @Get('live/rides/regions/:id/status') @Header('Cache-Control', 'no-store') status(@Req() r: AuthRequest, @Param('id') id: string) { return this.quotes.status(r.principal, id); }
  @Post('live/rides/quotes') @Header('Cache-Control', 'no-store') quote(@Req() r: AuthRequest, @Body() b: unknown) { return this.quotes.create(r.principal, r.headers['idempotency-key'], b); }
  /** A read; a POST only so that the two places are never part of an address. */
  @Post('live/rides/plan') @HttpCode(200) @Header('Cache-Control', 'no-store') plan(@Req() r: AuthRequest, @Body() b: unknown) { return this.quotes.plan(r.principal, b); }
  @Get('admin/regions/:id/ride-tariffs') @Header('Cache-Control', 'no-store') tariffs(@Req() r: AuthRequest, @Param('id') id: string) { return this.quotes.tariffs(r.principal, id); }
  @Post('admin/regions/:id/vehicles/:vehicle/ride-tariffs') setTariff(@Req() r: AuthRequest, @Param('id') id: string, @Param('vehicle') v: string, @Body() b: unknown) { return this.quotes.setTariff(r.principal, id, vehicle(v), r.headers['idempotency-key'], b); }

  // The Rider's side. Declared before live/rides/:id so that "rider" and "active" are never read as a ride id.
  @Get('live/rides/rider') @Header('Cache-Control', 'no-store') riderHome(@Req() r: AuthRequest) { return this.rides.riderHome(r.principal); }
  @Get('live/rides/rider/history') @Header('Cache-Control', 'no-store') riderHistory(@Req() r: AuthRequest) { return this.rides.riderHistory(r.principal); }
  @Post('live/rides/offers/:id/accept') accept(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.accept(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/offers/:id/propose') propose(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.propose(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/offers/:id/reject') reject(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.reject(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/arrived') arrived(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.arrived(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/start') start(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.start(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/complete') complete(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.complete(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/release') release(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.release(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/no-show') noShow(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.noShow(r.principal, id, r.headers['idempotency-key'], b); }

  // The customer's side.
  @Post('live/rides') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.rides.create(r.principal, r.headers['idempotency-key'], b); }
  @Get('live/rides') @Header('Cache-Control', 'no-store') mine(@Req() r: AuthRequest) { return this.rides.mine(r.principal); }
  @Get('live/rides/active') @Header('Cache-Control', 'no-store') active(@Req() r: AuthRequest) { return this.rides.active(r.principal); }
  @Get('live/rides/:id') @Header('Cache-Control', 'no-store') one(@Req() r: AuthRequest, @Param('id') id: string) { return this.rides.one(r.principal, id); }
  @Get('live/rides/:id/line') @Header('Cache-Control', 'no-store') line(@Req() r: AuthRequest, @Param('id') id: string) { return this.rides.line(r.principal, id); }
  @Post('live/rides/:id/fare') raise(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.raise(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/offers/:offer/choose') choose(@Req() r: AuthRequest, @Param('id') id: string, @Param('offer') offer: string, @Body() b: unknown) { return this.rides.choose(r.principal, id, offer, r.headers['idempotency-key'], b); }
  @Post('live/rides/:id/cancel') cancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.cancel(r.principal, id, r.headers['idempotency-key'], b); }

  // Staff.
  @Get('admin/regions/:id/rides') @Header('Cache-Control', 'no-store') staffList(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.rides.staffList(r.principal, id, q); }
  @Post('admin/regions/:id/rides/tick') tick(@Req() r: AuthRequest, @Param('id') id: string) { return this.rides.tick(r.principal, id); }
  @Get('admin/rides/:id') @Header('Cache-Control', 'no-store') staffOne(@Req() r: AuthRequest, @Param('id') id: string) { return this.rides.staffOne(r.principal, id); }
  @Post('admin/rides/:id/cancel') staffCancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.staffCancel(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('admin/rides/:id/offers') staffOffer(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.rides.staffOffer(r.principal, id, r.headers['idempotency-key'], b); }
}

@Module({ imports: [LogisticsModule], controllers: [RidesController], providers: [RideLines, RideQuotes, RideService, Mutations] })
export class RidesModule {}
