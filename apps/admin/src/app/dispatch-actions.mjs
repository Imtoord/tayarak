// What staff may do with a dispatch job on /operations (1.0.0 QA B1). Real and sandbox orders follow the same rules:
// the API checks the region grant, the job version, the Rider's eligibility and records the reason and the actor.

const closed = ['ASSIGNED', 'FROZEN', 'COMPLETED'];
/**
 * @param {{ state: string, offers: { state: string, expiresAt: string }[], order: { isSandbox: boolean } }} job
 * @param {number} [now]
 */
export function dispatchActions(job, now = Date.now()) {
  const openOffers = job.offers.some(offer => offer.state === 'OFFERED' && Date.parse(offer.expiresAt) > now);
  const available = !closed.includes(job.state) && !openOffers;
  return {
    openOffers,
    /** Start (or, for a job waiting for staff, restart) the automatic search: every free Rider at once (open offers). */
    canSearch: available,
    searchLabel: job.state === 'ADMIN' && job.offers.length ? 'ابدأ البحث التلقائي من جديد' : 'دوّر على مندوب تلقائي',
    /**
     * Offer the job to one chosen Rider; it is assigned only when that Rider accepts. Allowed over open offers too:
     * open offers stay up to an hour (logistics/dispatch.ts), and staff's choice replaces them.
     */
    canOffer: !closed.includes(job.state),
    real: !job.order.isSandbox,
  };
}
