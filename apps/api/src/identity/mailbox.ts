import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { text } from '../validation';

/** One plain address, in small letters. The domain's dots are checked; whether it exists, the code shows. */
export function emailAddress(raw: unknown): string {
  const value = text(raw, 'email', 254).toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value) || value.includes('..')) throw new BadRequestException('Invalid email');
  return value;
}
/** The mailbox name without its dots, for an address Gmail runs; null for any other. */
export const gmailBox = (email: string) => /^([^@]+)@(?:gmail|googlemail)\.com$/.exec(email)?.[1].replace(/\./g, '') ?? null;
/** One name for one mailbox, whichever way its address is written: what is counted per mailbox is counted under it. */
export const mailboxKey = (email: string) => { const box = gmailBox(email); return box ? `${box}@gmail.com` : email; };

/**
 * The accounts on this mailbox. Gmail ignores the dots of an address, so ahmed.samy@gmail.com is also the person who
 * signed up as ahmedsamy@gmail.com: without this, Google did not know them and their recovery code never came. The
 * address as typed comes first; another spelling counts only when it points to one account of the kind asked for.
 */
export async function accountsAt(db: Prisma.TransactionClient, email: string, where: Prisma.UserWhereInput) {
  const select = { id: true, role: true, phone: true, isActive: true, googleSub: true } as const, exact = await db.user.findMany({ where: { email, ...where }, select, take: 2 });
  const box = gmailBox(email);
  if (exact.length || !box) return exact;
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "email" ~ '@(gmail|googlemail)[.]com$' AND replace(split_part("email", '@', 1), '.', '') = ${box} LIMIT 9`;
  const same = rows.length ? await db.user.findMany({ where: { id: { in: rows.map(row => row.id) }, ...where }, select, take: 2 }) : [];
  return same.length === 1 ? same : [];
}
