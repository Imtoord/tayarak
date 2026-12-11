import { BadRequestException, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { maxImageBytes } from '../commerce/jpeg';
import { PictureSize } from './links';
import { publicObjectUrl } from './media-config';
import { object } from '../validation';

/** Reading, serving and redirecting reviewed pictures (product pictures, shop logos and covers). */
/** The JSON parser ignores pictures, so the body is still an unread stream here. */
export async function readPicture(request: AsyncIterable<Buffer> & { headers: Record<string, string | string[] | undefined> }): Promise<Buffer> {
  if (request.headers['content-type'] !== 'image/jpeg') throw new UnsupportedMediaTypeException('Send one JPEG picture');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > maxImageBytes) throw new PayloadTooLargeException('The picture is too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

export type Picture = { bytes: Buffer } | { redirect: string };
export function picture(key: (id: string, size: PictureSize) => string, row: { id: string; bytes: Uint8Array | null; smallBytes: Uint8Array | null; storedAt: Date | null } | null, size: PictureSize): Picture {
  const bytes = size === 'small' ? row?.smallBytes ?? row?.bytes : row?.bytes;
  if (bytes) return { bytes: Buffer.from(bytes) };
  const url = row?.storedAt ? publicObjectUrl(key(row.id, size)) : null;
  if (url) return { redirect: url };
  throw new NotFoundException();
}
export function send(res: ServerResponse, shown: Picture, cache: string) {
  res.setHeader('Cache-Control', cache);
  if ('redirect' in shown) { res.statusCode = 302; res.setHeader('Location', shown.redirect); res.setHeader('Content-Length', '0'); return res.end(); }
  res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Content-Length', String(shown.bytes.length)); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(shown.bytes);
}
export const sizeOf = (query: unknown): PictureSize => { const { size } = object(query ?? {}, ['size']); if (size === undefined || size === 'full') return 'full'; if (size === 'small') return 'small'; throw new BadRequestException('size must be full or small'); };
