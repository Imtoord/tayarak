import { assertInvoiceDeliverable, lineCargo } from '../prescriptions/basket';
import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { currentCustomer } from '../commerce/access';
import { available, cartInclude, checkedMoney, lineUnitPrice, productQty } from '../commerce/cart';
import { tariffPrice } from './tariff-math';
import { assertBranchOrderable } from '../commerce/hours';
import { assertInsideRegion } from '../commerce/service-area';
import { Mutations } from '../management/mutations';
import { coordinate, integer, object, text } from '../validation';
import { vehicle } from './controls';
import { RoadRouting, roadPlan, Stop } from './routing';
import { assertSandboxJourney } from './sandbox-journey-gate';
import { requestOrigin } from '../request-context';

type CartData = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
export function cartFingerprint(cart: CartData): string {
  return createHash('sha256').update(JSON.stringify({ id: cart.id, customer: cart.customerId, region: cart.regionId, version: cart.version, items: cart.items.map(l => ({ id: l.productId, qty: l.qty, price: l.observedUnitPricePiasters, ...(l.optionIds.length ? { options: l.optionIds, unit: lineUnitPrice(l) } : {}), product: { name: l.product.name, price: l.product.pricePiasters, approved: l.product.isApproved, available: l.product.isAvailable, weight: l.product.weightGrams, volume: l.product.volumeCm3, cargo: l.product.cargoClass }, branch: (({ hours, closures, ...branch }) => branch)(l.product.branch) })), invoiceLines: cart.invoiceLines.map(l => ({ id: l.invoiceId, name: l.name, qty: l.qty, price: l.unitPricePiasters, substituteFor: l.substituteFor, branch: l.invoice.branchId, region: l.invoice.regionId, status: l.invoice.status })) })).digest('hex');
}

@Injectable()
export class QuoteService {
  private readonly attempts = new AttemptLimit('quote:create', 10, 'Quote rate limit; retry later', 503);
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting, private readonly mutations: Mutations) {}
  async create(user: Principal, key: unknown, body: unknown, syntheticOnly=false) {
    await currentCustomer(this.db,user);if(syntheticOnly)assertSandboxJourney();
    const input = object(body,['cartVersion','vehicleType','destinationText','destinationLat','destinationLng','locationConsent']);
    if (input.locationConsent !== true) throw new ConflictException('Customer location consent required');
    const version = integer(input.cartVersion,'cartVersion'), kind = vehicle(input.vehicleType);
    const destination = { destinationText: text(input.destinationText,'destinationText',500), lat: coordinate(input.destinationLat,'destinationLat',90), lng: coordinate(input.destinationLng,'destinationLng',180) };
    const operation=syntheticOnly?'quote:create:sandbox-journey':'quote:create';
    const replay = await this.mutations.replay(user,key,operation,body); if (replay) {await currentCustomer(this.db,user);if(syntheticOnly){assertSandboxJourney();if(typeof replay!=='object'||Array.isArray(replay)||(replay as Record<string,unknown>).isMock!==true)throw new ServiceUnavailableException('Synthetic quote required');}return replay;}
    await this.attempts.hit(this.db, user.id);
    const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
    if (!cart || cart.version !== version || !cart.items.length) throw new ConflictException('Cart empty or changed');
    await assertInsideRegion(this.db, cart.regionId, destination.lat, destination.lng);
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: cart.regionId, vehicleType: kind } } });
    const now = Date.now();
    const tariff = await this.db.pricingRule.findFirst({ where: { regionId: cart.regionId, vehicleType: kind, effectiveFrom: { lte: new Date(now) }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date(now) } }] }, orderBy: { version: 'desc' } });
    if (!policy || !tariff) throw new ServiceUnavailableException('Vehicle policy and approved tariff required');
    const groups = new Map<string, Stop>(); let weight = 0, volume = 0, principal = 0; const cargo = new Set<string>(); const cargoSet = cargo;
    for (const line of cart.items) {
      const p = line.product;
      assertBranchOrderable(p.branch);
      const unit = lineUnitPrice(line);
      if (!available(p,productQty(cart,p.id),cart.regionId) || unit !== line.observedUnitPricePiasters || p.weightGrams === null || p.volumeCm3 === null || !p.cargoClass || p.branch.readyInSeconds === null) throw new ConflictException('Approved cargo, inventory, acknowledged prices and readiness required');
      if (!policy.cargoClasses.includes(p.cargoClass)) throw new ConflictException('Vehicle cannot carry this cargo');
      cargo.add(p.cargoClass); principal = checkedMoney(principal + unit * line.qty);
      const w = checkedMoney(p.weightGrams * line.qty), v = checkedMoney(p.volumeCm3 * line.qty);
      weight = checkedMoney(weight + w); volume = checkedMoney(volume + v);
      const stop = groups.get(p.branchId) ?? { key: p.branchId, orderId: 'quote', kind: 'PICKUP', lat: Number(p.branch.latitude), lng: Number(p.branch.longitude), weightGrams: 0, volumeCm3: 0, readyAt: now + p.branch.readyInSeconds * 1000, deadline: now + policy.maxDeliverySeconds * 1000 };
      stop.weightGrams += w; stop.volumeCm3 += v; groups.set(p.branchId,stop);
    }
    // Pharmacy lines ride in the same basket and are collected from the pharmacy like any other shop (owner decision,
    // 13 December 2026). They are priced from the invoice the pharmacy wrote, never from a catalogue, and nothing is
    // reserved: the pharmacy already has the goods. The invoice carries no weight or volume, so the leg adds none.
    for (const line of cart.invoiceLines) {
      const branch = assertInvoiceDeliverable({ ...line.invoice, needsPrescription: line.invoice.needsPrescription, prescriptionKey: line.invoice.prescriptionKey, codeUsedAt: line.invoice.codeUsedAt }, cart.regionId);
      if (branch.readyInSeconds === null) throw new ConflictException('Pharmacy readiness required');
      principal = checkedMoney(principal + checkedMoney(line.unitPricePiasters * line.qty));
      const cargo = lineCargo(line), w = checkedMoney(cargo.weightGrams * line.qty), v = checkedMoney(cargo.volumeCm3 * line.qty);
      weight = checkedMoney(weight + w); volume = checkedMoney(volume + v); cargoSet.add(cargo.cargoClass);
      const stop = groups.get(branch.id) ?? { key: branch.id, orderId: 'quote', kind: 'PICKUP', lat: Number(branch.latitude), lng: Number(branch.longitude), weightGrams: 0, volumeCm3: 0, readyAt: now + branch.readyInSeconds * 1000, deadline: now + policy.maxDeliverySeconds * 1000 };
      stop.weightGrams += w; stop.volumeCm3 += v;
      groups.set(branch.id, stop);
    }
    if (policy.incompatibleCargoPairs.some(pair => pair.split(':').every(c => cargo.has(c))) || principal > policy.maxCashPiasters) throw new ConflictException('Cargo compatibility or cash-exposure limit exceeded');
    const stops: Stop[] = [...groups.values(), { key: 'destination', orderId: 'quote', kind: 'DROPOFF', lat: destination.lat, lng: destination.lng, weightGrams: weight, volumeCm3: volume, readyAt: now, deadline: now + policy.maxDeliverySeconds * 1000 }];
    const plan = await roadPlan(this.routing,stops,kind,policy,now);
    if(syntheticOnly&&!plan.road.isMock)throw new ServiceUnavailableException('Synthetic road quote required');
    const { fee, commission } = tariffPrice(tariff, plan.meters, groups.size);
    const grandTotal=checkedMoney(principal+fee);
    const fingerprint = cartFingerprint(cart);
    const expiresAt = new Date(now + Math.min(policy.quoteTtlSeconds,policy.routeMaxAgeSeconds) * 1000);
    const result=await this.mutations.run(user,key,operation,body,async tx => {
      await currentCustomer(tx,user);if(syntheticOnly)assertSandboxJourney();
      const current = await tx.cart.findUniqueOrThrow({ where: { id: cart.id }, include: cartInclude });
      const currentPolicy = await tx.vehiclePolicy.findUnique({ where: { id: policy.id } });
      if (cartFingerprint(current) !== fingerprint || currentPolicy?.version !== policy.version || expiresAt.valueOf() <= Date.now()) throw new ConflictException('Quote inputs changed; requote');
      const quote = await tx.deliveryQuote.create({ data: { customerId: user.id, cartId: cart.id, cartVersion: version, regionId: cart.regionId, vehicleType: kind, fingerprint, tariffId: tariff.id, tariffVersion: tariff.version, policyVersion: policy.version, routeMeters: plan.meters, routeSeconds: plan.seconds, feePiasters: fee, commissionBps: tariff.commissionBps, commissionPiasters: commission, productsPiasters: principal, snapshot: JSON.parse(JSON.stringify({ destination, plan, weightGrams: weight, volumeCm3: volume, cargoClasses: [...cargo], consentAt: now, deliveryBy: stops[stops.length-1].deadline, tariff })), provider: plan.road.provider, profile: plan.road.profile, isMock: plan.road.isMock, expiresAt } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'QUOTE_CREATED', entityKind: 'DeliveryQuote', entityId: quote.id, detailJson: { vehicleType: kind, provider: quote.provider, isMock: quote.isMock } } });
      return { id: quote.id, expiresAt, vehicleType: kind, currency:'EGP',vendorCount:groups.size,productsTotalPiasters: principal, deliveryFeePiasters: fee,grandTotalPiasters:grandTotal, routeMeters: plan.meters, routeSeconds: plan.seconds, provider: quote.provider, profile: quote.profile, isMock: quote.isMock,isSandbox:quote.isMock,checkoutEnabled:false, finalCheckoutAvailable: false };
    }, { ownRows: true }); // The order checks the quote, the policy and the goods again.
    await currentCustomer(this.db,user);if(syntheticOnly)assertSandboxJourney();return result;
  }
  async bind(tx: Prisma.TransactionClient, user: Principal, cart: CartData, id: string, destination: { destinationText: string; destinationLat: number; destinationLng: number }) {
    await currentCustomer(tx,user);
    const q = await tx.deliveryQuote.findFirst({ where: { id, customerId: user.id, cartId: cart.id, kind: 'STORE' } });
    if (!q) throw new NotFoundException();
    const snap = q.snapshot as unknown as { destination: { destinationText: string; lat: number; lng: number }; plan: { stops: Stop[] }; deliveryBy: number; consentAt: number };
    const policy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: q.regionId, vehicleType: q.vehicleType } } });
    if (q.expiresAt <= new Date() || q.cartVersion !== cart.version || q.fingerprint !== cartFingerprint(cart) || policy?.version !== q.policyVersion || snap.destination.destinationText !== destination.destinationText || snap.destination.lat !== destination.destinationLat || snap.destination.lng !== destination.destinationLng || await tx.order.count({ where: { quoteId: q.id } })) throw new ConflictException('Quote expired, consumed or inputs changed');
    return { quote: q, snapshot: snap };
  }
}
