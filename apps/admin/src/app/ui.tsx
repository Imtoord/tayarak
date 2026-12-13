'use client';
import { useT } from '../l10n/provider';
import type { ReactNode } from 'react';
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
  bell: 'M12 4a5 5 0 0 0-5 5v3.5L5 16h14l-2-3.5V9a5 5 0 0 0-5-5Zm-2 12a2 2 0 0 0 4 0',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'm6 6 12 12M18 6 6 18',
  empty: 'M4 13 7 5h10l3 8v6H4v-6Zm0 0h5l1 2h4l1-2h5',
  chart: 'M4 20h16M7 20V11m5 9V5m5 15v-6',
  cart: 'M3 4h2.4l2.3 9.6h10.4l2.3-7H6.3M9.5 20a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Zm8 0a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Z',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-1.9 1.1l-.3 2h-4l-.3-2a7 7 0 0 1-1.9-1.1l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-2.2L4.8 8l2-3.4 1.9.7a7 7 0 0 1 1.9-1.1l.3-2h4l.3 2a7 7 0 0 1 1.9 1.1l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 2.3Z',
};
export function Icon({ name }: { name: keyof typeof paths | string }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={paths[name] ?? paths.empty} /></svg>;
}
export function Brand() {
  const t = useT();
  return <span className="brand"><span className="brand-word">{t('طيارك')}</span><svg viewBox="0 0 96 14" aria-hidden="true" focusable="false"><path d="M3 4c24 11 62 11 90-1" /></svg></span>;
}
/** Text children are passed through t(), so a status label from a helper follows the language. */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const t = useT();
  return <span className="badge" data-tone={tone}>{typeof children === 'string' ? t(children) : children}</span>;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  const t = useT();
  return <div className="empty-state"><Icon name="empty" /><h3>{t(title)}</h3>{children && <p>{children}</p>}</div>;
}
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const t = useT();
  return <div className="skeletons" role="status"><span className="visually-hidden">{t('جاري التحميل…')}</span>{Array.from({ length: rows }, (_, index) => <div className="skeleton" key={index} aria-hidden="true" />)}</div>;
}
/** `greeting` turns the head into the red welcome card of a home screen (design v2). */
export function PageHead({ title, children, actions, greeting }: { title: string; children?: ReactNode; actions?: ReactNode; greeting?: string }) {
  const t = useT();
  return <div className={greeting ? 'page-head welcome' : 'page-head'}><div>{greeting && <p className="greeting">{greeting}</p>}<h2>{t(title)}</h2>{children && <p>{children}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}
export type Figure = { icon: string; label: string; value: ReactNode; tone?: Tone };
/** Today's figures: an icon, what it counts, and the number. */
export function Figures({ items }: { items: Figure[] }) {
  return <div className="metrics figures">{items.map(item => <article key={item.label} data-tone={item.tone ?? 'neutral'}><span className="figure-icon"><Icon name={item.icon} /></span><div><span>{item.label}</span><strong>{item.value}</strong></div></article>)}</div>;
}
/** Buttons rather than ARIA tabs: each one simply reloads the list below it. */
export function Segments<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { value: T; label: string; tone?: string }[]; onChange: (value: T) => void; disabled?: boolean }) {
  const t = useT();
  return <div className="segments" role="group" aria-label={t(label)}>{options.map(option => <button type="button" key={option.value} data-tone={option.tone} aria-pressed={option.value === value} disabled={disabled} onClick={() => option.value !== value && onChange(option.value)}>{t(option.label)}</button>)}</div>;
}
