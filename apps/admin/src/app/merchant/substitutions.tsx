'use client';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { Badge } from '../ui';
import { appliesAtOnce, type Alternative, type Line, orderLines, preferenceLabels, type Preference, type Proposal, proposalBody, proposalStatusLabels, proposalStatusTones, proposalSummary, proposedDifference, type OrderItemRow } from '../substitutions.mjs';
import { Select } from '../select';

/** Missing items and substitutions (F10.9): the shop proposes, the customer's choice at checkout decides what waits. */
type View = { id: string; status: string; version: number; itemTotalPiasters: number; editable: boolean; substitutionPreference: Preference; items: OrderItemRow[]; proposals: Proposal[]; alternatives: Alternative[] };

function LineForm({ line, view, busy, send }: { line: Line; view: View; busy: boolean; send: (body: Record<string, unknown>) => void }) {
  const { t, money } = useI18n();
  const [kind, setKind] = useState<'REMOVE' | 'REPLACE'>('REMOVE'), [kept, setKept] = useState('0'), [productId, setProductId] = useState(''), [qty, setQty] = useState(String(line.remaining)), [problem, setProblem] = useState('');
  const product = view.alternatives.find(p => p.id === productId) ?? null;
  const difference = proposedDifference(line, kept, kind === 'REPLACE' ? product : null, qty);
  const now = appliesAtOnce(view.substitutionPreference, kind, difference);
  const submit = () => {
    try { setProblem(''); send(proposalBody({ line, kind, keptQty: kept, product, replacementQty: qty, version: view.version })); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : t('راجع البيانات.')); }
  };
  return <fieldset className="substitution-form">
    <legend>{t('«{name}» فيه مشكلة؟', { name: line.options ? `${line.name} (${line.options})` : line.name })}</legend>
    <div className="segments" role="group" aria-label={t('نوع التغيير')}>
      <button type="button" aria-pressed={kind === 'REMOVE'} onClick={() => setKind('REMOVE')}>{t('مش موجود')}</button>
      <button type="button" aria-pressed={kind === 'REPLACE'} disabled={!view.alternatives.length} onClick={() => setKind('REPLACE')}>{t('بديل من نفس الفرع')}</button>
    </div>
    <label>{t('هيفضل كام من «{name}»؟', { name: line.name })} <input type="number" inputMode="numeric" min={0} max={line.remaining - 1} value={kept} onChange={e => setKept(e.target.value)} /></label>
    {kind === 'REPLACE' && <>
      <label>{t('البديل')} <Select value={productId} onChange={e => setProductId(e.target.value)}>
        <option value="">{t('اختار منتج')}</option>
        {view.alternatives.filter(p => p.id !== line.productId).map(p => <option key={p.id} value={p.id}>{t('{name} • {price} • متاح {stock}', { name: p.name, price: money(p.pricePiasters), stock: p.stockQuantity })}</option>)}
      </Select></label>
      <label>{t('عدد البديل')} <input type="number" inputMode="numeric" min={1} max={999} value={qty} onChange={e => setQty(e.target.value)} /></label>
    </>}
    <p className="case-total muted"><span>{difference === 0 ? t('من غير فرق في السعر') : difference > 0 ? t('السعر هيزيد') : t('السعر هيقل')}</span><bdi>{money(Math.abs(difference))}</bdi></p>
    <p>{now ? t('هيتطبق على طول حسب اختيار العميل، والعميل هيشوفه في طلبه.') : t('هيستنى العميل يوافق. مينفعش تجهّز الطلب لحد ما يرد.')}</p>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <button className="primary" disabled={busy} onClick={submit}>{t('ابعت التغيير')}</button>
  </fieldset>;
}

export default function Substitutions({ session, vendorOrderId, expired, changed }: { session: WebSession; vendorOrderId: string; expired: () => void; changed: () => Promise<void> }) {
  const { t } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [view, setView] = useState<View | null>(null), [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { setView(await session.request<View>(`vendor-orders/${encodeURIComponent(vendorOrderId)}/substitutions`)); }, [session, vendorOrderId]);
  useEffect(() => { void run(load); }, [run, load]);
  if (!view) return busy ? <p role="status">{t('جاري التحميل…')}</p> : error ? <p role="alert" className="portal-error">{t(error)}</p> : null;
  const lines = orderLines(view.items), waiting = new Set(view.proposals.filter(p => p.status === 'PENDING').map(p => p.id));
  const send = (body: Record<string, unknown>) => void run(async () => {
    await session.request(`vendor-orders/${encodeURIComponent(vendorOrderId)}/substitutions`, { method: 'POST', key: crypto.randomUUID(), body });
    setOpen(null); await load(); await changed();
  });
  return <section className="substitutions" aria-label={t('منتجات ناقصة أو بديلة')}>
    <h4>{t('منتج ناقص؟')} <Badge tone="info">{t(preferenceLabels[view.substitutionPreference])}</Badge></h4>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {waiting.size > 0 && <p className="portal-error">{t('في تغيير مستني رد العميل. مينفعش تعلّم الطلب «جاهز» قبل ما يرد.')}</p>}
    {view.editable && <ul className="line-items">{lines.filter(line => line.remaining > 0).map(line => <li key={line.id}>
      <span>{line.name}{line.options && ` (${line.options})`} × {line.remaining}</span>
      {open === line.id ? <LineForm line={line} view={view} busy={busy} send={send} /> : <button disabled={busy} onClick={() => setOpen(line.id)}>{t('ناقص أو بديل')}</button>}
    </li>)}</ul>}
    {view.proposals.length > 0 && <ol className="substitution-history">{view.proposals.map(p => <li key={p.id}><span>{t(proposalSummary(p))}</span> <Badge tone={proposalStatusTones[p.status]}>{t(proposalStatusLabels[p.status])}</Badge></li>)}</ol>}
  </section>;
}
