import { publicObjectUrl } from './media-config';

export type PictureSize = 'full' | 'small';
/** Where an approved product picture lives in the bucket. A new picture always gets a new id, so a key never changes content. */
export const productImageKey = (imageId: string, size: PictureSize) => `products/${imageId}/${size}.jpg`;
export const shopImageKey = (imageId: string, size: PictureSize) => `shops/${imageId}/${size}.jpg`;
export const clinicImageKey = (imageId: string, size: PictureSize) => `clinics/${imageId}/${size}.jpg`;
export const bannerImageKey = (bannerId: string, size: PictureSize) => `banners/${bannerId}/${size}.jpg`;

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

/** A shop's logo or cover in payloads, in the same shape: the bucket's address, or a path on the API meanwhile. */
export function shopPicture(image?: { id: string; storedAt?: Date | null } | null) {
  if (!image) return null;
  const link = (size: PictureSize) => (image.storedAt ? publicObjectUrl(shopImageKey(image.id, size)) : null) ?? `shop-images/${encodeURIComponent(image.id)}${size === 'small' ? '?size=small' : ''}`;
  return { imageId: image.id, imageUrl: link('full'), thumbUrl: link('small') };
}
/** A clinic's picture, in the same shape. */
export function clinicPicture(image?: { id: string; storedAt?: Date | null } | null) {
  if (!image) return null;
  const link = (size: PictureSize) => (image.storedAt ? publicObjectUrl(clinicImageKey(image.id, size)) : null) ?? `clinic-images/${encodeURIComponent(image.id)}${size === 'small' ? '?size=small' : ''}`;
  return { imageId: image.id, imageUrl: link('full'), thumbUrl: link('small') };
}
export const shownClinicImage = { where: { status: 'APPROVED' as const }, take: 1, select: { id: true, storedAt: true } };
/** Select for a vendor's approved logo and cover. */
export const shownShopImages = { where: { status: 'APPROVED' as const }, select: { id: true, kind: true, storedAt: true } };
/** `logo` and `cover` of a vendor payload, from the rows of [shownShopImages]. */
export function shopPictures(images: { id: string; kind: string; storedAt: Date | null }[] = []) {
  return { logo: shopPicture(images.find(image => image.kind === 'LOGO')), cover: shopPicture(images.find(image => image.kind === 'COVER')) };
}
