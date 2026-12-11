import { Body, Controller, Get, Header, Module, Param, Post, Req } from '@nestjs/common';
import { AuthRequest } from '../identity/identity';
import { vehicle } from '../logistics/controls';
import { LogisticsModule } from '../logistics/logistics.module';
import { Mutations } from '../management/mutations';
import { RideQuotes } from './ride-quotes';

/** Personal rides (مشوار شخصي). Every route answers 503 outside LIVE_RIDE_REGIONS; see docs/production/PERSONAL_RIDE.md. */
@Controller('api')
class RidesController {
  constructor(private readonly quotes: RideQuotes) {}
  @Get('live/rides/regions/:id/status') @Header('Cache-Control', 'no-store') status(@Req() r: AuthRequest, @Param('id') id: string) { return this.quotes.status(r.principal, id); }
  @Post('live/rides/quotes') @Header('Cache-Control', 'no-store') quote(@Req() r: AuthRequest, @Body() b: unknown) { return this.quotes.create(r.principal, r.headers['idempotency-key'], b); }
  @Get('admin/regions/:id/ride-tariffs') @Header('Cache-Control', 'no-store') tariffs(@Req() r: AuthRequest, @Param('id') id: string) { return this.quotes.tariffs(r.principal, id); }
  @Post('admin/regions/:id/vehicles/:vehicle/ride-tariffs') setTariff(@Req() r: AuthRequest, @Param('id') id: string, @Param('vehicle') v: string, @Body() b: unknown) { return this.quotes.setTariff(r.principal, id, vehicle(v), r.headers['idempotency-key'], b); }
}

@Module({ imports: [LogisticsModule], controllers: [RidesController], providers: [RideQuotes, Mutations] })
export class RidesModule {}
