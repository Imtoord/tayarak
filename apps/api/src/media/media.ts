import { Global, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { bannerImageKey, clinicImageKey, PictureSize, productImageKey, shopImageKey } from './links';
import { mediaMode, r2Settings } from './media-config';
import { ObjectStore, S3Store, StoreError } from './s3';
import { makeThumbnail } from './thumbnail';

/** Bucket objects never change (a new picture gets a new id), so browsers and the CDN may keep them for a year. */
export const immutable = 'public, max-age=31536000, immutable';
const batch = 8;
const errorSummary = (error: unknown) => error instanceof StoreError ? { operation: error.operation, status: error.status } : { error: (error as Error)?.name ?? 'Error' };

export interface SweepResult { thumbnails: number; stored: number; unstored: number; failed: number }

/**
 * The media worker (docs/production/MEDIA.md). Each round:
 * 1. makes the small copy of approved pictures that have none (older pictures, in both modes);
 * 2. in `r2` mode, copies approved pictures to the bucket, checks the stored sizes, then drops the database copy;
 * 3. in `r2` mode, deletes the bucket copies of refused or removed pictures.
 * Every step is conditional on the row still being in the state it read, so two API instances or a crash at any
 * point leave nothing wrong: at worst an upload is repeated or an object is deleted a second time.
 */
/**
 * The small copy, or the picture itself when that is not smaller (a picture already about 480 pixels a side) or it
 * cannot be decoded here. Lists never load more than the full picture.
 */
export function smallCopy(jpeg: Buffer): Buffer {
  try { const small = makeThumbnail(jpeg).bytes; return small.length < jpeg.length ? small : jpeg; } catch { return jpeg; }
}

@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  /** The bucket, or null in `db` mode. Tests replace it with a MemoryStore. */
  store: ObjectStore | null = mediaMode() === 'r2' ? new S3Store(r2Settings()) : null;
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<SweepResult>;
  /** Pictures that failed in this process; skipped until restart so one bad row cannot hold up the queue. */
  private readonly failing = new Set<string>();
  private readonly logger = new Logger('Media');
  constructor(private readonly db: PrismaService) {}

  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.startWorker(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  startWorker() {
    if (this.timer) return;
    this.timer = setInterval(() => this.nudge(), 30_000); this.timer.unref();
    this.nudge();
  }
  /** Runs a round soon when the worker is on (after an approval or removal); a round already running is enough. */
  nudge() {
    if (!this.timer || this.running) return;
    this.running = this.sweep().catch(error => { this.logger.warn({ event: 'media.sweep.failed', ...errorSummary(error) }); return { thumbnails: 0, stored: 0, unstored: 0, failed: 1 }; }).finally(() => { this.running = undefined; });
  }

  async sweep(): Promise<SweepResult> {
    const result: SweepResult = { thumbnails: 0, stored: 0, unstored: 0, failed: 0 };
    for (const table of tables) await this.sweepTable(table, table.rows(this.db), result);
    return result;
  }

  private async sweepTable(table: Table, rows: Rows, result: SweepResult) {
    const attempt = async (id: string, step: (id: string) => Promise<boolean>, done: keyof SweepResult) => {
      try { if (await step(id)) result[done]++; } catch (error) { result.failed++; if (!(error instanceof StoreError)) this.failing.add(id); this.logger.warn({ event: `media.${done}.failed`, table: table.name, imageId: id, ...errorSummary(error) }); }
    };
    const skip = { id: { notIn: [...this.failing] } }, oldest = { select: { id: true }, orderBy: { uploadedAt: 'asc' }, take: batch } as const;
    for (const { id } of await rows.findMany({ where: { ...skip, status: 'APPROVED', storedAt: null, smallBytes: null }, ...oldest })) await attempt(id, id => this.thumbnail(rows, id), 'thumbnails');
    if (!this.store) return;
    for (const { id } of await rows.findMany({ where: { ...skip, status: 'APPROVED', storedAt: null }, ...oldest })) await attempt(id, id => this.storeOne(table, rows, id), 'stored');
    for (const { id } of await rows.findMany({ where: { status: { in: ['REJECTED', 'REMOVED'] }, storedAt: { not: null } }, ...oldest })) await attempt(id, id => this.unstore(table, rows, id), 'unstored');
  }

  private async thumbnail(rows: Rows, id: string) {
    const row = await rows.findFirst({ where: { id }, select: { bytes: true, smallBytes: true } });
    if (!row?.bytes) return false;
    const small = smallCopy(Buffer.from(row.bytes));
    const { count } = await rows.updateMany({ where: { id, status: 'APPROVED', storedAt: null, smallBytes: null }, data: { smallBytes: new Uint8Array(small) } });
    return count === 1;
  }

  private async storeOne(table: Table, rows: Rows, id: string) {
    const store = this.store!, row = await rows.findFirst({ where: { id, status: 'APPROVED', storedAt: null }, select: { bytes: true, smallBytes: true } });
    if (!row?.bytes) return false;
    const full = Buffer.from(row.bytes), small = row.smallBytes ? Buffer.from(row.smallBytes) : smallCopy(full);
    const copies: [string, Buffer][] = [[table.key(id, 'full'), full], [table.key(id, 'small'), small]];
    for (const [key, body] of copies) await store.put(key, body, 'image/jpeg', immutable);
    // Read back before dropping the only other copy.
    for (const [key, body] of copies) if (await store.head(key) !== body.length) throw new StoreError('verify', 409);
    const { count } = await rows.updateMany({ where: { id, status: 'APPROVED', storedAt: null }, data: { storedAt: new Date(), bytes: null, smallBytes: null } });
    if (count === 1) return true;
    // Somebody else changed the row meanwhile. Either another worker (the API and the worker process both run one) just
    // recorded the same two objects, which are now the only copy and must stay; or the picture was removed while it
    // was uploading, and then nothing may stay public.
    const now = await rows.findFirst({ where: { id, status: 'APPROVED', storedAt: { not: null } }, select: { bytes: true, smallBytes: true } });
    if (!now) for (const [key] of copies) await store.delete(key);
    return false;
  }

  private async unstore(table: Table, rows: Rows, id: string) {
    const store = this.store!;
    for (const size of ['full', 'small'] as const) await store.delete(table.key(id, size));
    const { count } = await rows.updateMany({ where: { id, status: { in: ['REJECTED', 'REMOVED'] }, storedAt: { not: null } }, data: { storedAt: null } });
    return count === 1;
  }
}

/** What the worker needs of a picture table; ProductImage and ShopImage share these columns and rules. */
interface Rows {
  findMany(args: { where: object; select: { id: true }; orderBy: { uploadedAt: 'asc' }; take: number }): Promise<{ id: string }[]>;
  findFirst(args: { where: object; select: { bytes: true; smallBytes: true } }): Promise<{ bytes: Uint8Array | null; smallBytes: Uint8Array | null } | null>;
  updateMany(args: { where: object; data: object }): Promise<{ count: number }>;
}
interface Table { name: string; key: (id: string, size: PictureSize) => string; rows: (db: PrismaService) => Rows }
const tables: Table[] = [
  { name: 'ProductImage', key: productImageKey, rows: db => db.productImage as unknown as Rows },
  { name: 'ShopImage', key: shopImageKey, rows: db => db.shopImage as unknown as Rows },
  { name: 'HomeBanner', key: bannerImageKey, rows: db => db.homeBanner as unknown as Rows },
  { name: 'ClinicImage', key: clinicImageKey, rows: db => db.clinicImage as unknown as Rows },
];

@Global()
@Module({ providers: [MediaService], exports: [MediaService] })
export class MediaModule {}
