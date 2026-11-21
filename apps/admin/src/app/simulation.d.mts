export interface DemoState { tick: number; running: boolean; offline: boolean; stale: boolean; age: number; frozen: boolean; accepted: boolean; offerSeconds: number }
export function initialState(): DemoState;
export function transition(state: DemoState, action: string, routeLength: number): DemoState;
export function position(route: number[][], tick: number): [number, number];
