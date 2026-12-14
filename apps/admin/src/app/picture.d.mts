export const maxBytes: number;
export const goodBytes: number;
export function fitPicture(width: number, height: number, longest?: number): { width: number; height: number };
export function preparePicture(file: Blob, shape?: 'square' | 'wide'): Promise<Blob>;
export function cropFor(width: number, height: number, shape?: 'square' | 'wide'): { sx: number; sy: number; sw: number; sh: number };
export function pictureSrc(url: unknown): string | null;
