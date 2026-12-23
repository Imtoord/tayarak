/**
 * The region staff work in, chosen once and kept while they move between screens. It lives beside the session, in memory
 * only: another account, a reload or a closed tab starts again.
 */
const kept = new WeakMap(), none = { region: '', regions: null };

/** What was chosen, and the regions read last, so a screen opens at once and reads them again behind. */
export function workRegion(session) {
  const row = kept.get(session);
  return row && row.actor === (session.actor?.id ?? '') ? row : none;
}
export function keepWorkRegion(session, changes) {
  kept.set(session, { ...workRegion(session), ...changes, actor: session.actor?.id ?? '' });
}
/** The region to open with: the only one there is, or the kept one while it is still in the list. */
export function openingRegion(session, regions) {
  if (regions.length === 1) return regions[0].id;
  const { region } = workRegion(session);
  return regions.some(row => row.id === region) ? region : '';
}
