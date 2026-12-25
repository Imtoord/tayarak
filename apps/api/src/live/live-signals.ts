import { Controller, Get, Injectable, Logger, Module, OnModuleDestroy, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { Client } from 'pg';
import { databaseUrl } from '../database/url';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest } from '../identity/identity';
import { errorSummary } from '../logger';

/**
 * The open line to the apps (docs/production/LIVE_SIGNALS.md): server-sent events that say "something of yours changed",
 * so an app reads again at once instead of asking every few seconds.
 *
 * - The database sends a signal when a change is saved (migration 20261225120000_live_signals), whichever process made it.
 *   One connection per API process listens, and only while somebody is on the line.
 * - An event names a kind and, for an offer that is over, the offer's id. What changed is read through the ordinary
 *   routes, with their own checks: this line never carries order, person, place or money data.
 * - A line ends by itself after about ten minutes, and the app opens a new one with its session as it is then.
 * - When the database connection is lost every line ends: an app must not believe that it would hear of a change. It
 *   asks by itself until a new line is open, and reads once then, because signals are not kept.
 */
export interface Signal { u?: string; r?: string; v?: string; k: 'change' | 'position'; x?: string; g?: boolean }
interface Line { userId: string; riders: string | null; send(text: string): void; end(): void }

export const linesPerPerson = 5;
const lines = 5000, lifeMs = 10 * 60_000, beatMs = 20_000, connectMs = 5000;

/** What goes on the line for a signal, or null when it is not one of ours. */
export function eventOf(payload: string): { signal: Signal; text: string } | null {
  let signal: Signal;
  try { signal = JSON.parse(payload) as Signal; } catch { return null; }
  if (!signal || (signal.k !== 'change' && signal.k !== 'position') || (!signal.u && !(signal.r && signal.v))) return null;
  return { signal, text: `event: ${signal.k}\ndata: ${JSON.stringify(signal.x ? { gone: signal.x } : {})}\n\n` };
}

/** The address without Prisma's own parameters, which PostgreSQL's client does not know. */
export function listenUrl(env = process.env): string {
  const url = new URL(databaseUrl(env)), ssl = url.searchParams.get('sslmode');
  url.search = ''; if (ssl) url.searchParams.set('sslmode', ssl);
  return url.href;
}

@Injectable()
export class LiveSignals implements OnModuleDestroy {
  private readonly logger = new Logger('Live');
  private readonly open = new Set<Line>();
  private readonly attempts = new AttemptLimit('live:line', 60, 'Too many connections; retry in a minute', 429);
  private listening: Promise<Client> | null = null;
  private stopped = false;
  constructor(private readonly db: PrismaService) {}

  onModuleDestroy() { this.stopped = true; this.drop(); }

  /** One connection for the whole process. Lost: every line ends, and the next app that calls opens a new one. */
  private listen(): Promise<Client> {
    return this.listening ??= (async () => {
      const client = new Client({ connectionString: listenUrl(), application_name: 'tayarak-live', keepAlive: true, connectionTimeoutMillis: connectMs });
      const lost = (error?: unknown) => {
        if (error) this.logger.warn({ event: 'live.listen.lost', ...errorSummary(error) });
        if (this.client === client || !this.client) this.drop();
        void client.end().catch(() => undefined);
      };
      client.on('error', lost); client.on('end', () => { if (this.client === client) lost(); });
      client.on('notification', message => { if (message.payload) this.tell(message.payload); });
      try { await client.connect(); await client.query('LISTEN tayarak_live'); } catch (error) { this.listening = null; void client.end().catch(() => undefined); throw error; }
      if (this.stopped) { void client.end().catch(() => undefined); this.listening = null; throw new Error('stopped'); }
      return this.client = client;
    })();
  }
  private client: Client | null = null;
  private drop() {
    const client = this.client; this.client = null; this.listening = null;
    for (const line of [...this.open]) line.end();
    if (client) void client.end().catch(() => undefined);
  }
  private tell(payload: string) {
    const event = eventOf(payload);
    if (!event) return;
    const { u, r, v, g } = event.signal, group = r ? `${r}:${v}` : null;
    // Another region or vehicle: the app opens a new line, which belongs to the right Riders and reads once.
    if (g) { for (const line of [...this.open]) if (line.userId === u) line.end(); return; }
    for (const line of this.open) if (u ? line.userId === u : line.riders === group) line.send(event.text);
  }

  async line(req: AuthRequest, res: ServerResponse) {
    const { id: userId, role } = req.principal;
    await this.attempts.hit(this.db, userId);
    if (this.stopped || this.open.size >= lines) throw new ServiceUnavailableException('Live updates are not available now');
    const rider = role === 'RIDER' ? await this.db.rider.findUnique({ where: { userId }, select: { regionId: true, vehicleType: true } }) : null;
    try { await this.listen(); } catch (error) { this.logger.warn({ event: 'live.listen.failed', ...errorSummary(error) }); throw new ServiceUnavailableException('Live updates are not available now'); }
    if (res.destroyed) return;
    const mine = [...this.open].filter(l => l.userId === userId);
    for (const old of mine.slice(0, Math.max(0, mine.length + 1 - linesPerPerson))) old.end();
    // no-transform: the proxy must not hold events back to compress them.
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    // A phone that is gone without a word stops taking data; what waits for it is not kept.
    const send = (text: string) => { if (res.writableLength > 65_536) line.end(); else res.write(text); };
    const beat = setInterval(() => send(': \n\n'), beatMs);
    // Not all at the same second after a restart.
    const life = setTimeout(() => line.end(), lifeMs * (0.8 + Math.random() * 0.4));
    const line: Line = { userId, riders: rider ? `${rider.regionId}:${rider.vehicleType}` : null, send, end: () => { if (!this.open.delete(line)) return; clearInterval(beat); clearTimeout(life); res.end(); } };
    this.open.add(line);
    res.on('close', () => line.end()); res.on('error', () => line.end());
    send('event: ready\ndata: {}\n\n');
  }
  /** For the tests. */
  get size() { return this.open.size; }
}

@Controller('api/live-signals')
class LiveSignalsController {
  constructor(private readonly s: LiveSignals) {}
  @Get() open(@Req() r: AuthRequest, @Res() res: ServerResponse) { return this.s.line(r, res); }
}

@Module({ controllers: [LiveSignalsController], providers: [LiveSignals] })
export class LiveSignalsModule {}
