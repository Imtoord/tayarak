export const maxBytes: number;
export function fitPicture(width: number, height: number, longest?: number): { width: number; height: number };
export function preparePicture(file: Blob): Promise<Blob>;
export function pictureSrc(url: unknown): string | null;
