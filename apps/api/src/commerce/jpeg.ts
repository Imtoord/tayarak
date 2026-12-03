import { BadRequestException } from '@nestjs/common';

export const maxImageBytes = 400_000;
const minSide = 200, maxSide = 1600;
const refuse = (): never => { throw new BadRequestException('Not a usable JPEG picture'); };

/**
 * Rebuilds a JPEG from only the parts that draw it: tables, frame and scans. Camera details, GPS position,
 * embedded previews, comments and anything after the end never reach the database or a customer.
 * The portal already redraws each picture; this makes the same promise for every other client.
 */
export function cleanJpeg(input: Buffer): { bytes: Buffer; width: number; height: number } {
  if (input.length < 100 || input.length > maxImageBytes || input.readUInt16BE(0) !== 0xffd8) return refuse();
  const parts: Buffer[] = [input.subarray(0, 2)];
  let at = 2, width = 0, height = 0, scans = 0;
  while (at + 4 <= input.length) {
    if (input[at] !== 0xff) return refuse();
    const marker = input[at + 1];
    if (marker === 0xff) { at++; continue; } // padding before a marker
    if (marker === 0xd9) break;
    const length = input.readUInt16BE(at + 2), end = at + 2 + length;
    if (length < 2 || end > input.length || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) return refuse();
    const segment = input.subarray(at, end);
    if (marker >= 0xc0 && marker <= 0xc2) { // baseline, extended or progressive frame
      if (width || length < 11 || segment[4] !== 8 || ![1, 3].includes(segment[9]) || length !== 8 + 3 * segment[9]) return refuse();
      height = segment.readUInt16BE(5); width = segment.readUInt16BE(7);
      if (Math.min(width, height) < minSide || Math.max(width, height) > maxSide) throw new BadRequestException(`Each side must be ${minSide}–${maxSide} pixels`);
      parts.push(segment);
    } else if ([0xc4, 0xdb, 0xdd].includes(marker) || (marker === 0xee && length === 14 && segment.toString('latin1', 4, 9) === 'Adobe')) parts.push(segment);
    else if (marker === 0xda) {
      if (!width || ++scans > 100) return refuse();
      let next = end;
      // Compressed data runs to the next marker that is neither a stuffed byte nor a restart.
      while (next + 1 < input.length && !(input[next] === 0xff && input[next + 1] !== 0 && !(input[next + 1] >= 0xd0 && input[next + 1] <= 0xd7))) next++;
      if (next + 1 >= input.length || next === end) return refuse();
      parts.push(input.subarray(at, next)); at = next; continue;
    } else if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) return refuse();
    at = end;
  }
  if (!scans || input[at] !== 0xff || input[at + 1] !== 0xd9) return refuse();
  return { bytes: Buffer.concat([...parts, Buffer.from([0xff, 0xd9])]), width, height };
}
