export const initialState = () => ({ tick: 0, running: false, offline: false, stale: false, age: 0, frozen: false, accepted: false, offerSeconds: 45 });
export function transition(state, action, routeLength) {
  switch (action) {
    case 'reset': return initialState();
    case 'play': return state.frozen ? state : { ...state, running: !state.running };
    case 'offline': return { ...state, offline: !state.offline, age: 0 };
    case 'stale': return { ...state, stale: !state.stale, age: 0 };
    case 'freeze': return { ...state, frozen: true, running: false };
    case 'accept': return state.accepted || state.frozen || state.offline || state.stale || state.offerSeconds <= 0 ? state : { ...state, accepted: true };
    case 'tick': return { ...state, offerSeconds: state.accepted ? state.offerSeconds : Math.max(0, state.offerSeconds - 1), age: state.offline || state.stale ? state.age + 1 : 0, tick: state.running && !state.offline && !state.stale && !state.frozen ? Math.min((routeLength - 1) * 20, state.tick + 1) : state.tick };
    default: return state;
  }
}
export function position(route, tick) {
  const index = Math.min(Math.floor(tick / 20), route.length - 2);
  const fraction = tick >= (route.length - 1) * 20 ? 1 : (tick % 20) / 20;
  return route[index].map((value, axis) => value + (route[index + 1][axis] - value) * fraction);
}
