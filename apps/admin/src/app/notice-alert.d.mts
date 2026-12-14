export function newNotices<T extends { id: string; read: boolean }>(seen: Set<string> | null, items: T[]): { seen: Set<string>; fresh: T[] };
export function readySound(): void;
export function ring(): boolean;
