// A small QR encoder (ISO/IEC 18004, byte mode, error level M, versions 1–10), so that the
// authenticator secret is drawn in this page and never sent to an image service.
const blocks = [null, [10, 16], [16, 28], [26, 44], [18, 32, 32], [24, 43, 43], [16, 27, 27, 27, 27], [18, 31, 31, 31, 31], [22, 38, 38, 39, 39], [22, 36, 36, 36, 37, 37], [26, 43, 43, 43, 43, 44]];
const alignment = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const exp = new Uint8Array(512), log = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { exp[i] = exp[i + 255] = x; log[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const multiply = (a, b) => a && b ? exp[log[a] + log[b]] : 0;

function correction(data, count) {
  let generator = [1];
  for (let i = 0; i < count; i++) generator = [...generator, 0].map((value, at) => value ^ multiply(at ? generator[at - 1] : 0, exp[i]));
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) { const lead = rest[i]; if (lead) for (let j = 0; j <= count; j++) rest[i + j] ^= multiply(generator[j], lead); }
  return rest.slice(data.length);
}
function codewords(bytes, version) {
  const [ec, ...sizes] = blocks[version], capacity = sizes.reduce((a, b) => a + b), bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push(value >>> i & 1); };
  push(4, 4); push(bytes.length, version < 10 ? 8 : 16); for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);
  let at = 0; const groups = sizes.map(size => data.slice(at, at += size)), checks = groups.map(group => correction(group, ec)), out = [];
  for (let i = 0; i < Math.max(...sizes); i++) for (const group of groups) if (i < group.length) out.push(group[i]);
  for (let i = 0; i < ec; i++) for (const check of checks) out.push(check[i]);
  return out;
}
const check = (value, polynomial, length) => { let rest = value << length; for (let i = 31 - Math.clz32(rest || 1); i >= length; i = 31 - Math.clz32(rest || 1)) { if (!(rest >>> length)) break; rest ^= polynomial << i - length; } return value << length | rest; };
const masks = [(r, c) => (r + c) % 2, r => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r, c) => r * c % 2 + r * c % 3, (r, c) => (r * c % 2 + r * c % 3) % 2, (r, c) => ((r + c) % 2 + r * c % 3) % 2];

function penalty(grid) {
  const size = grid.length; let score = 0, dark = 0;
  for (const read of [(a, b) => grid[a][b], (a, b) => grid[b][a]]) for (let a = 0; a < size; a++) {
    const line = Array.from({ length: size }, (_, b) => read(a, b)).join('');
    for (const run of line.match(/(.)\1{4,}/g) ?? []) score += run.length - 2;
    for (let b = 0; b + 11 <= size; b++) if (['10111010000', '00001011101'].includes(line.slice(b, b + 11))) score += 40;
  }
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) { dark += grid[r][c]; if (r && c && grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3; }
  return score + Math.floor(Math.abs(dark * 20 / (size * size) - 10)) * 10;
}

/** Rows of 0 and 1, without the white border. */
export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text), version = blocks.findIndex((row, v) => row && row.slice(1).reduce((a, b) => a + b) * 8 >= 4 + (v < 10 ? 8 : 16) + bytes.length * 8);
  if (version < 1) throw new RangeError('Text is too long for this QR encoder');
  const size = version * 4 + 17, fixed = Array.from({ length: size }, () => Array(size).fill(null));
  const square = (row, col, rings) => { const half = rings.length - 1; for (let r = -half; r <= half; r++) for (let c = -half; c <= half; c++) if (fixed[row + r]?.[col + c] !== undefined) fixed[row + r][col + c] = rings[Math.max(Math.abs(r), Math.abs(c))]; };
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(r, c, [1, 1, 0, 1, 0]);
  const last = alignment[version].at(-1); for (const r of alignment[version]) for (const c of alignment[version]) if (!(r === 6 && c === 6 || r === 6 && c === last || r === last && c === 6)) square(r, c, [1, 0, 1]);
  for (let i = 8; i < size - 8; i++) fixed[6][i] = fixed[i][6] = (i + 1) % 2;
  const format = (grid, mask) => {
    const bits = check(mask, 0x537, 10) ^ 0x5412; // level M is 00
    for (let i = 0; i < 15; i++) {
      const bit = bits >>> i & 1, near = i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, side = i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i;
      grid[near][8] = bit; grid[8][side] = bit;
    }
    grid[size - 8][8] = 1;
  };
  format(fixed, 0);
  if (version > 6) { const bits = check(version, 0x1f25, 12); for (let i = 0; i < 18; i++) { const a = Math.floor(i / 3), b = size - 11 + i % 3; fixed[a][b] = fixed[b][a] = bits >>> i & 1; } }
  const stream = codewords(bytes, version).flatMap(byte => Array.from({ length: 8 }, (_, i) => byte >>> 7 - i & 1)), path = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) { if (right === 6) right--; for (let i = 0; i < size; i++) for (const c of [right, right - 1]) { const r = up ? size - 1 - i : i; if (fixed[r][c] === null) path.push([r, c]); } }
  let best = null;
  masks.forEach((mask, index) => {
    const grid = fixed.map(row => [...row]); path.forEach(([r, c], i) => { grid[r][c] = (stream[i] ?? 0) ^ (mask(r, c) === 0 ? 1 : 0); }); format(grid, index);
    const score = penalty(grid); if (!best || score < best.score) best = { score, grid };
  });
  return best.grid;
}
/** One SVG path with the four white modules that scanners need around the code. */
export function qrPath(text) {
  const grid = qrMatrix(text);
  return { size: grid.length + 8, path: grid.flatMap((row, r) => row.map((dark, c) => dark ? `M${c + 4} ${r + 4}h1v1h-1z` : '')).join('') };
}
