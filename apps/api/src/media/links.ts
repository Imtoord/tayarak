import { publicObjectUrl } from './media-config';

export type PictureSize = 'full' | 'small';
/** Where an approved product picture lives in the bucket. A new picture always gets a new id, so a key never changes content. */
export const productImageKey = (imageId: string, size: PictureSize) => `products/${imageId}/${size}.jpg`;

/**
 * The picture fields of a product in every payload. `imageUrl` and `thumbUrl` are either the bucket's public
 * https address or, while the picture is still in the database, a path relative to the API base (`api/`).
 * Clients resolve them against the API base, which leaves an absolute address unchanged. `imageId` stays for
 * older app versions; its route redirects to the bucket.
 */
export function productPicture(image?: { id: string; storedAt?: Date | null } | null) {
  if (!image) return { imageId: null, imageUrl: null, thumbUrl: null };
  const link = (size: PictureSize) => (image.storedAt ? publicObjectUrl(productImageKey(image.id, size)) : null) ?? `product-images/${encodeURIComponent(image.id)}${size === 'small' ? '?size=small' : ''}`;
  return { imageId: image.id, imageUrl: link('full'), thumbUrl: link('small') };
}
