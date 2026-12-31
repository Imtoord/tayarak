'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Tone } from './recovery.mjs';

const paths: Record<string, string> = {
  dispatch: 'M6 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM18 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8.5 18.5H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5',
  returns: 'M4 9h11a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4',
  chat: 'M4 5h16v11H9l-5 4V5Zm4 4h8m-8 3h5',
  ledger: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6',
  settle: 'M4 7h13m0 0-3-3m3 3-3 3M20 17H7m0 0 3-3m-3 3 3 3',
  overview: 'M4 4h7v9H4V4Zm9 0h7v5h-7V4Zm0 7h7v9h-7v-9Zm-9 4h7v5H4v-5Z',
  orders: 'M6 4h12v16H6V4Zm3 5h6m-6 4h6m-6 4h3',
  rider: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 10c0-4 3-7 7-7s7 3 7 7',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.500 2.600-6 6-6s6 2.500 6 6m1-9a3 3 0 1 0-1-5.800M17 14c2.500.500 4 2.800 4 6',
  picture: 'M4 5h16v14H4V5Zm3 11 4-5 3 3 2-2 3 4M9 10a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3Z',
  price: 'M4 12V4h8l8 8-8 8-8-8Zm4-5v1',
  box: 'M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0 8 4 8-4m-8 4v8',
  store: 'M4 10v10h16V10M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Zm6 10v-5h6v5',
  logout: 'M10 4H5v16h5m4-12 4 4-4 4m4-4H9',
  refresh: 'M20 11a8 8 0 1 0-2 6m2-11v5h-5',
  shield: 'M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Zm-3 9 2 2 4-4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2',
  check: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-4-9 3 3 5-6',
  star: 'm12 4 2.400 5 5.600.700-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9 12 4Z',
  map: 'M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11Zm0-8.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  disk: 'M5 6c0-1.700 3-3 7-3s7 1.300 7 3-3 3-7 3-7-1.300-7-3Zm0 0v12c0 1.700 3 3 7 3s7-1.300 7-3V6M5 12c0 1.700 3 3 7 3s7-1.300 7-3',
  menu: 'M4 7h16M4 12h16M4 17h16',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Zm4 4h4',
  close: 'm6 6 12 12M18 6 6 18',
  empty: 'M4 13 7 5h10l3 8v6H4v-6Zm0 0h5l1 2h4l1-2h5',
  // Design v5 (2026-12-19)
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.5-11.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5v.7m0 3h.01',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3c0-.4 0-.8-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z',
  food: 'M7 3v18M4.5 3v5a2.5 2.5 0 0 0 5 0V3M18 21V3c-2.2 1.3-3.5 4-3.5 7.5V13H18',
  chart: 'M5 20V11m7 9V5m7 15v-6M3 20h18',
  wallet: 'M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7Zm0 0 12-3v3m0 7h1',
  phone: 'M6.5 3H9l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v2.5a2.5 2.5 0 0 1-2.5 2.5A15.5 15.5 0 0 1 4 5.5 2.5 2.5 0 0 1 6.5 3Z',
  chevron: 'm14.5 6-6 6 6 6',
  timer: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-12v4l2.5 2M10 2.5h4',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4',
  tick: 'm5 12.5 4.5 4.5L19 7.5',
  headset: 'M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1v-5Zm16 0h-3v6h2a1 1 0 0 0 1-1v-5Z',
  megaphone: 'M3 10v4h3l8 4.5v-13L6 10H3Zm14-1.5a4.5 4.5 0 0 1 0 7',
  more: 'M4 7h16M4 12h16M4 17h10',
  target: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm0-5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0-12v3m0 14v3M2 12h3m14 0h3',
  // Clinics (docs/production/CLINICS.md)
  queue: 'M10 6h10M10 12h10M10 18h10M4 5l1-.5V8M4 11.2c1.600-1 2.200.300 1 1.300L4 13.700h2M4 16.500h1.500l-.800 1.200c1.700 0 1.300 2-.700 1.500',
  userPlus: 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 10c0-4 3-7 7-7 1.500 0 2.800.400 4 1.100M18 14v6m-3-3h6',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM5.700 5.700l12.600 12.600',
  next: 'M18 6 9 12l9 6V6ZM6 6v12',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  calendarOff: 'M5 5h14v15H5V5Zm0 5h14M8.500 3v4m7-4v4m-5.500 6 4 4m0-4-4 4',
  calendar: 'M5 5h14v15H5V5Zm0 5h14M8.500 3v4m7-4v4M9 14h.01M12 14h.01M15 14h.01M9 17h.01M12 17h.01',
  badge: 'M5 6h14v14H5V6Zm5 0V3.500h4V6m-2 7.500a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm-3.500 4c.300-1.500 1.700-2.500 3.500-2.500s3.200 1 3.500 2.500',
  clinic: 'M4 8h16v12H4V8Zm5 0V5h6v3m-3 3v6m-3-3h6',
  lock: 'M6 11h12v9H6v-9Zm2.500 0V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2',
  camera: 'M4 7.500h3.500L9 5h6l1.500 2.500H20v11.500H4V7.500Zm8 9.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7Z',
};
export function Icon({ name }: { name: keyof typeof paths | string }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={paths[name] ?? paths.empty} /></svg>;
}
/** «طيارك» in the brand red, and under it (or beside it) the part of the portal: «للمحلات», «الإدارة»… */
export function Brand({ area }: { area?: string }) {
  const t = useT();
  return <span className="brand"><span className="brand-word">{t('طيارك')}</span>{area && <small>{t(area)}</small>}</span>;
}
/** Text children are passed through t(), so a status label from a helper follows the language. */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const t = useT();
  return <span className="badge" data-tone={tone}>{typeof children === 'string' ? t(children) : children}</span>;
}
/** Nothing to show yet: one quiet picture, what is missing, and the step that fills it when there is one. */
export function Empty({ title, children, icon = 'empty', action }: { title: string; children?: ReactNode; icon?: string; action?: ReactNode }) {
  const t = useT();
  return <div className="empty-state"><span className="empty-icon"><Icon name={icon} /></span><h3>{t(title)}</h3>{children && <p>{children}</p>}{action}</div>;
}
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const t = useT();
  return <div className="skeletons" role="status"><span className="visually-hidden">{t('جاري التحميل…')}</span>{Array.from({ length: rows }, (_, index) => <div className="skeleton" key={index} aria-hidden="true" />)}</div>;
}
/** The name of the open screen, as the top bar shows it. */
export const ScreenTitle = createContext('');
/** The longer explanation of a screen, one press away (design v6): the page itself opens on its work, not on a paragraph. */
export function About({ children }: { children: ReactNode }) {
  const t = useT();
  return <details className="about"><summary>{t('إزاي بتشتغل؟')}</summary><div>{children}</div></details>;
}
/** A head that only repeats the screen's name keeps it for screen readers. `children` is one short line, `more` the rest of it. */
export function PageHead({ title, children, actions, greeting, more }: { title: string; children?: ReactNode; actions?: ReactNode; greeting?: string; more?: ReactNode }) {
  const t = useT(), repeated = t(title) === t(useContext(ScreenTitle));
  return <div className={greeting ? 'page-head welcome' : 'page-head'}><div>{greeting && <p className="greeting">{greeting}</p>}<h2 className={repeated ? 'visually-hidden' : undefined}>{t(title)}</h2>{children && <p>{children}</p>}{more && <About>{more}</About>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}
export type Figure = { icon: string; label: string; value: ReactNode; tone?: Tone };
/** Today's figures: an icon, what it counts, and the number. */
export function Figures({ items, className }: { items: Figure[]; className?: string }) {
  return <div className={className ? `metrics figures ${className}` : 'metrics figures'}>{items.map(item => <article key={item.label} data-tone={item.tone ?? 'neutral'}><span className="figure-icon"><Icon name={item.icon} /></span><div><span>{item.label}</span><strong>{item.value}</strong></div></article>)}</div>;
}
/** Buttons rather than ARIA tabs: each one simply reloads the list below it. */
export function Segments<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean }) {
  const t = useT();
  return <div className="segments" role="group" aria-label={t(label)}>{options.map(option => <button type="button" key={option.value} aria-pressed={option.value === value} disabled={disabled} onClick={() => option.value !== value && onChange(option.value)}>{t(option.label)}</button>)}</div>;
}

/**
 * The white bar on top of every signed-in screen has room for the screen's own tools: the shop's open switch, the
 * region, a search box or the main button. A screen puts them there with <TopBar>; they stay part of that screen.
 */
export const TopbarSlot = createContext<HTMLElement | null>(null);
export function TopBar({ children }: { children: ReactNode }) {
  const slot = useContext(TopbarSlot);
  return slot ? createPortal(children, slot) : null;
}
/** Reading the screen again is the same round button in the same place on every screen. */
export function Refresh({ busy, onClick, label }: { busy: boolean; onClick: () => void; label?: string }) {
  const t = useT();
  return <TopBar><button type="button" className="icon-button" disabled={busy} aria-label={t(label ?? msg('تحديث'))} onClick={onClick}><Icon name="refresh" /></button></TopBar>;
}
/** The arrow at the end of a row: opens its details, and turns down while they are open. */
export function RowOpen({ open, label, onClick, disabled }: { open: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="row-link" disabled={disabled} aria-expanded={open} aria-label={label} onClick={onClick}><Icon name="chevron" /></button>;
}
/** Counts beside the menu's links (red), published by the screen or the bell that already knows them. */
export const NavCounts = createContext<(href: string, count: number) => void>(() => {});
export function useNavCount(href: string, count: number | null) {
  const set = useContext(NavCounts);
  useEffect(() => { if (count !== null) set(href, count); }, [set, href, count]);
}
/** On or off, said aloud as a switch; the words beside it say what on means. */
export function Switch({ on, label, children, disabled, onChange, tone }: { on: boolean; label: string; children?: ReactNode; disabled?: boolean; onChange: (on: boolean) => void; tone?: 'quiet' }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={tone === 'quiet' ? 'switch quiet' : 'switch'} disabled={disabled} onClick={() => onChange(!on)}><span className="knob" aria-hidden="true" />{children}</button>;
}
/** The star, the average and the count beside a shop's or a Rider's name (design v5); nothing before the first rating. */
export function Rating({ value }: { value?: { average: number | null; count: number } | null }) {
  const t = useT();
  if (!value || value.average === null || !(value.count > 0)) return null;
  return <span className="rating" aria-label={t('تقييم {average} من 5، {count} تقييم', { average: value.average.toFixed(1), count: value.count })}><span aria-hidden="true" className="star">★</span><b>{value.average.toFixed(1)}</b> <em>({value.count})</em></span>;
}
/** The shops of an order, each with its rating; the count when the service gave no names. */
export function ShopNames({ shops, fallback }: { shops?: { branchId: string; name: string; rating?: { average: number | null; count: number } | null }[]; fallback: string }) {
  if (!shops?.length) return <>{fallback}</>;
  return <span className="shop-names">{shops.map(shop => <span key={shop.branchId}>{shop.name} <Rating value={shop.rating} /></span>)}</span>;
}
