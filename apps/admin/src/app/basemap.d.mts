import type { StyleSpecification } from 'maplibre-gl';
export type MapProvider = 'protomaps' | 'raster' | 'none';
export function mapProvider(value?: string, tiles?: string | null): MapProvider;
export const protomapsAttribution: string;
export function basemapStyle(origin: string, provider?: MapProvider, tiles?: string | null): StyleSpecification;
