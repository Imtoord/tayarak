import { Body, Controller, Get, Header, Module, Param, Post, Put, Query, Req } from '@nestjs/common';
import { AuthRequest } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { text } from '../validation';
import { LogisticsControls, vehicle } from './controls';
import { DispatchService } from './dispatch';
import { QuoteService } from './quotes';
import { GraphHopperProvider, ROAD_PROVIDER, RoadRouting } from './routing';
import { DIRECTIONS_PROVIDER, DirectionsRouting, GraphHopperDirections } from './directions';
import { OsrmDirections, OsrmProvider, SelectedDirections, SelectedRoadProvider } from './osrm';
import { LiveArrivals } from './live-arrivals';
import { OrderTracking, OrderTrackingController } from './order-tracking';
import { RouteViews } from './route-views';
import { SandboxCustomerJourney, SandboxCustomerJourneyController } from './sandbox-journey';

@Controller('api')
class LogisticsController {
  constructor(private readonly controls: LogisticsControls, private readonly dispatch: DispatchService, private readonly quotes: QuoteService, private readonly routes: RouteViews) {}
  @Get('rider/route') @Header('Cache-Control', 'no-store') ownRoute(@Req() r: AuthRequest) { return this.routes.read(r.principal); }
  @Get('admin/riders/:id/route') @Header('Cache-Control', 'no-store') riderRoute(@Req() r: AuthRequest, @Param('id') id: string) { return this.routes.read(r.principal, text(id, 'riderId', 64)); }
  @Post('quotes') @Header('Cache-Control','no-store') quote(@Req() r: AuthRequest,@Body() b: unknown) { return this.quotes.create(r.principal,r.headers['idempotency-key'],b); }
  @Get('admin/regions/:id/logistics') settings(@Req() r: AuthRequest,@Param('id') id: string) { return this.controls.settings(r.principal,id); }
  @Put('admin/regions/:id/vehicles/:vehicle/policy') policy(@Req() r: AuthRequest,@Param('id') id: string,@Param('vehicle') v: string,@Body() b: unknown) { return this.controls.policy(r.principal,id,vehicle(v),r.headers['idempotency-key'],b); }
  @Post('admin/regions/:id/vehicles/:vehicle/tariffs') tariff(@Req() r: AuthRequest,@Param('id') id: string,@Param('vehicle') v: string,@Body() b: unknown) { return this.controls.tariff(r.principal,id,vehicle(v),r.headers['idempotency-key'],b); }
  @Put('admin/riders') rider(@Req() r: AuthRequest,@Body() b: unknown) { return this.controls.rider(r.principal,r.headers['idempotency-key'],b); }
  @Post('rider/availability') availability(@Req() r: AuthRequest,@Body() b: unknown) { return this.controls.availability(r.principal,r.headers['idempotency-key'],b); }
  @Post('rider/location') location(@Req() r: AuthRequest,@Body() b: unknown) { return this.controls.location(r.principal,b); }
  @Get('rider/self') self(@Req() r: AuthRequest) { return this.dispatch.self(r.principal); }
  @Post('vendor-orders/:id/readiness') ready(@Req() r: AuthRequest,@Param('id') id: string,@Body() b: unknown) { return this.controls.readiness(r.principal,id,r.headers['idempotency-key'],b); }
  @Post('admin/dispatch/orders/:id/match') match(@Req() r: AuthRequest,@Param('id') id: string,@Body() b: unknown) { return this.dispatch.match(r.principal,id,r.headers['idempotency-key'],b); }
  @Post('admin/dispatch/jobs/:id/manual-assign') manual(@Req() r: AuthRequest,@Param('id') id: string,@Body() b: unknown) { return this.dispatch.manual(r.principal,id,r.headers['idempotency-key'],b); }
  @Post('dispatch/offers/:id/accept') accept(@Req() r: AuthRequest,@Param('id') id: string,@Body() b: unknown) { return this.dispatch.accept(r.principal,id,r.headers['idempotency-key'],b); }
  @Post('dispatch/offers/:id/reject') reject(@Req() r: AuthRequest,@Param('id') id: string,@Body() b: unknown) { return this.dispatch.reject(r.principal,id,r.headers['idempotency-key'],b); }
  @Get('admin/dispatch/jobs/:id') @Header('Cache-Control', 'no-store') job(@Req() r: AuthRequest,@Param('id') id: string) { return this.dispatch.job(r.principal,text(id,'jobId',64)); }
  @Get('admin/dispatch/jobs') @Header('Cache-Control', 'no-store') monitor(@Req() r: AuthRequest,@Query('regionId') id: string) { return this.dispatch.monitor(r.principal,text(id,'regionId',64)); }
  @Get('admin/riders') riders(@Req() r: AuthRequest,@Query('regionId') id: string,@Query('after') after?: string) { return this.dispatch.riders(r.principal,text(id,'regionId',64),after===undefined?undefined:text(after,'after',64)); }
  @Get('admin/riders/without-profile') ridersWithoutProfile(@Req() r: AuthRequest,@Query('regionId') id: string) { return this.dispatch.ridersWithoutProfile(r.principal,text(id,'regionId',64)); }
  @Post('admin/dispatch/tick/:regionId') tick(@Req() r: AuthRequest,@Param('regionId') id: string) { return this.dispatch.tick(r.principal,id); }
}

@Module({ controllers: [LogisticsController,SandboxCustomerJourneyController,OrderTrackingController], providers: [LogisticsControls, LiveArrivals, OrderTracking, DispatchService, QuoteService, SandboxCustomerJourney, Mutations, RoadRouting, DirectionsRouting, RouteViews, GraphHopperProvider, GraphHopperDirections, OsrmProvider, OsrmDirections, { provide: ROAD_PROVIDER, useClass: SelectedRoadProvider }, { provide: DIRECTIONS_PROVIDER, useClass: SelectedDirections }], exports: [LiveArrivals,QuoteService,RoadRouting,DirectionsRouting] })
export class LogisticsModule {}
