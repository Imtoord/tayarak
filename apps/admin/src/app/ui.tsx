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
  empty: 'M4 13 7 5h10l3 8v6H4v-6Zm0 0h5l1 2h4l1-2h5',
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
export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  const t = useT();
  return <div className="page-head"><div><h2>{t(title)}</h2>{children && <p>{children}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}
/** Buttons rather than ARIA tabs: each one simply reloads the list below it. */
export function Segments<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean }) {
  const t = useT();
  return <div className="segments" role="group" aria-label={t(label)}>{options.map(option => <button type="button" key={option.value} aria-pressed={option.value === value} disabled={disabled} onClick={() => option.value !== value && onChange(option.value)}>{t(option.label)}</button>)}</div>;
}
