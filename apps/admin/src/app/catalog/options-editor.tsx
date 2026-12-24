'use client';
import { useT } from '../../l10n/provider';
import { useEffect, useState } from 'react';
import { choiceRule, draftsFrom, type GroupDraft, type OptionGroup, maxGroups, maxOptions, move, newGroup, newOption, type OptionDraft, optionKinds, optionsBody, parseOptionGroups } from '../product-options.mjs';
import { usePortalTask } from '../portal-task';
import { ApiError, type WebSession } from '../web-session.mjs';
import { parseProducts, type Product } from '../management.mjs';
import { optionsVersion } from '../menu.mjs';
import { Badge } from '../ui';

/**
 * A product's sizes and add-ons (F11.2c, docs/production/VARIANTS.md). The whole list is saved at once, in the order
 * shown, with a reason. Prices in pounds; the API keeps whole piasters. New wording from a merchant waits for review;
 * prices, order and availability apply at once. Beside the product form both stay open while the other one saves:
 * `onUnsaved` tells the page whether something typed here is not saved yet. When [round], the count of «تحديث», rises, the
 * sizes are read again, and what is typed over them stays as long as the service still has the sizes it was typed over.
 */
export default function OptionsEditor({ session, expired, product, staff, onSaved, onClose, onUnsaved, round }: { session: WebSession; expired: () => void; product: Product; staff: boolean; onSaved: (product: Product, message: string) => void; onClose: () => void; onUnsaved?: (unsaved: boolean) => void; round: number }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired);
  const [drafts, setDrafts] = useState<GroupDraft[] | null>(null), [read, setRead] = useState<{ version: number; groups: OptionGroup[] }>({ version: 0, groups: [] }), [reason, setReason] = useState(''), [problem, setProblem] = useState('');
  const productId = product.id, productName = product.name, path = `products/${encodeURIComponent(productId)}/options`;
  const show = (version: number, value: unknown) => { const groups = parseOptionGroups(value); setRead({ version, groups }); setDrafts(draftsFrom(groups)); setReason(''); };
  const load = () => run(async () => {
    setProblem(''); const now = await session.request<{ version: number; groups: unknown }>(path), groups = parseOptionGroups(now.groups);
    if (drafts && JSON.stringify(groups) === JSON.stringify(read.groups)) setRead({ version: now.version, groups }); else show(now.version, groups);
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [productId, round]);
  const unsaved = !!drafts && JSON.stringify(drafts) !== JSON.stringify(draftsFrom(read.groups));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onUnsaved?.(unsaved); return () => onUnsaved?.(false); }, [unsaved]);
  const group = (index: number, change: Partial<GroupDraft>) => setDrafts(list => list && list.map((g, i) => i === index ? { ...g, ...change } : g));
  const option = (gi: number, oi: number, change: Partial<OptionDraft>) => setDrafts(list => list && list.map((g, i) => i === gi ? { ...g, options: g.options.map((o, j) => j === oi ? { ...o, ...change } : o) } : g));
  const save = () => {
    setProblem('');
    let body;
    try { body = optionsBody(drafts ?? [], optionsVersion(read, product), reason); } catch (e) { setProblem(e instanceof ApiError ? e.message : t('راجع البيانات.')); return; }
    void run(async () => {
      const [saved] = parseProducts([await session.request(path, { method: 'PUT', key: crypto.randomUUID(), body })]);
      show(saved.version, saved.optionGroups); onSaved(saved, staff || saved.isApproved ? t('الأحجام والإضافات اتحفظت.') : t('الأحجام والإضافات اتحفظت. الأسماء الجديدة بتظهر للعملاء بعد مراجعة الإدارة.'));
    });
  };
  const hasSize = drafts?.some(g => g.kind === 'SIZE');
  return <section className="panel options-editor" aria-labelledby={`options-${productId}`}>
    <h3 id={`options-${productId}`}>{t('أحجام وإضافات «{name}»', { name: productName })}</h3>
    <p className="hint">{t('الحجم اختيار واحد لازم، وسعره بيبقى سعر المنتج. الإضافات اختيارية أو بعدد محدد، وكل إضافة ليها سعرها اللي بيتزود. لو قفلت اختيار، العميل مش هيقدر يطلبه.')}</p>
    {(error || problem) && <p role="alert" className="portal-error">{t(problem || error)}</p>}
    {drafts && !drafts.length && <p>{t('المنتج ده مفيهوش أحجام ولا إضافات، وبيتباع بسعره العادي.')}</p>}
    {drafts?.map((g, gi) => <fieldset key={gi} className="options-group">
      <legend><Badge tone={g.kind === 'SIZE' ? 'info' : 'neutral'}>{t(optionKinds[g.kind])}</Badge> {g.name || t('مجموعة جديدة')}</legend>
      <div className="field-grid">
        <label>{t('اسم المجموعة')}<input value={g.name} maxLength={60} onChange={e => group(gi, { name: e.target.value })} /></label>
        {g.kind === 'ADDONS' && <><label>{t('أقل عدد')}<input value={g.minChoices} inputMode="numeric" dir="ltr" maxLength={2} onChange={e => group(gi, { minChoices: e.target.value })} /></label>
          <label>{t('أكتر عدد')}<input value={g.maxChoices} inputMode="numeric" dir="ltr" maxLength={2} onChange={e => group(gi, { maxChoices: e.target.value })} /></label></>}
      </div>
      <p className="hint">{t(choiceRule(g))}</p>
      <ul className="options-list">{g.options.map((o, oi) => <li key={oi}>
        <label>{t('الاسم')}<input value={o.name} maxLength={60} onChange={e => option(gi, oi, { name: e.target.value })} /></label>
        <label>{g.kind === 'SIZE' ? t('السعر بالجنيه') : t('السعر الزيادة بالجنيه')}<input value={o.price} inputMode="decimal" dir="ltr" maxLength={12} onChange={e => option(gi, oi, { price: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={o.isAvailable} onChange={e => option(gi, oi, { isAvailable: e.target.checked })} />{t('متاح')}</label>
        <div className="button-row">
          <button type="button" aria-label={t('طلّع «{name}» لفوق', { name: o.name })} disabled={busy || oi === 0} onClick={() => group(gi, { options: move(g.options, oi, -1) })}>↑</button>
          <button type="button" aria-label={t('نزّل «{name}» لتحت', { name: o.name })} disabled={busy || oi === g.options.length - 1} onClick={() => group(gi, { options: move(g.options, oi, 1) })}>↓</button>
          <button type="button" className="danger" disabled={busy} onClick={() => group(gi, { options: g.options.filter((_, j) => j !== oi) })}>{t('شيل «{value}»', { value: o.name || t('الاختيار') })}</button>
        </div></li>)}</ul>
      <div className="button-row">
        <button type="button" disabled={busy || g.options.length >= maxOptions} onClick={() => group(gi, { options: [...g.options, newOption()] })}>{g.kind === 'SIZE' ? t('حجم كمان') : t('إضافة كمان')}</button>
        <button type="button" aria-label={t('طلّع مجموعة «{name}» لفوق', { name: g.name })} disabled={busy || gi === 0} onClick={() => setDrafts(list => list && move(list, gi, -1))}>{t('المجموعة لفوق')}</button>
        <button type="button" aria-label={t('نزّل مجموعة «{name}» لتحت', { name: g.name })} disabled={busy || gi === drafts.length - 1} onClick={() => setDrafts(list => list && move(list, gi, 1))}>{t('المجموعة لتحت')}</button>
        <button type="button" className="danger" disabled={busy} onClick={() => setDrafts(list => list && list.filter((_, i) => i !== gi))}>{t('امسح مجموعة «{value}»', { value: g.name || t('جديدة') })}</button>
      </div>
    </fieldset>)}
    {drafts && <>
      <div className="button-row">
        <button type="button" disabled={busy || hasSize || drafts.length >= maxGroups} onClick={() => setDrafts([newGroup('SIZE'), ...drafts])}>{t('ضيف أحجام')}</button>
        <button type="button" disabled={busy || drafts.length >= maxGroups} onClick={() => setDrafts([...drafts, newGroup('ADDONS')])}>{t('ضيف مجموعة إضافات')}</button>
      </div>
      <label>{t('سبب التغيير')}<input value={reason} maxLength={500} autoComplete="off" onChange={e => setReason(e.target.value)} /></label>
      <div className="button-row"><button className="primary" disabled={busy || !reason.trim()} onClick={save}>{t('احفظ الأحجام والإضافات')}</button><button type="button" disabled={busy} onClick={onClose}>{t('رجوع')}</button></div>
    </>}
  </section>;
}
