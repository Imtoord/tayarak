import { Prisma } from '@prisma/client';

/**
 * Puts goods back on the shelf. Always in the order of the product ids, like the orders that take them: two writes that
 * touch the same products then wait for each other in turn, and never each for the other.
 */
export async function putBack(tx: Prisma.TransactionClient, goods: { productId: string | null; qty: number }[]): Promise<number> {
  let units = 0;
  for (const { productId, qty } of [...goods].sort((a, b) => (a.productId ?? '') < (b.productId ?? '') ? -1 : 1)) {
    if (!productId || qty < 1) continue;
    await tx.product.update({ where: { id: productId }, data: { stockQuantity: { increment: qty }, version: { increment: 1 } } }); units += qty;
  }
  return units;
}
