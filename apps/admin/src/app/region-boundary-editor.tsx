'use client';
import { msg } from '../l10n/text.mjs';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useMemo, useState } from 'react';
import EditForm from './edit-form';
import { accepted } from './management.mjs';
import { boundaryChange, type BoundaryView, MAX_JSON_CHARS, outline, parseBoundaryText, parseBoundaryView } from './region-boundary.mjs';
import RecoveryStatus from './recovery-status';
import { Icon } from './ui';
import { useRecovery } from './use-recovery';
import { ApiError, type WebSession } from './web-session.mjs';

function Outline({ boundary, label, tone }: { boundary: Parameters<typeof outline>[0]; label: string; tone: string }) {
  const shape = useMemo(() => outline(boundary), [boundary]);
  return <svg className={`boundary-outline ${tone}`} viewBox={shape.viewBox} role="img" aria-label={label} width="320" height="220"><path d={shape.path} fillRule="evenodd" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>;
}

/** Paste or upload GeoJSON, see its outline and the history. The server validates again and keeps every version. */
export default function RegionBoundaryEditor({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, path = `admin/regions/${encodeURIComponent(regionId)}/boundary`;
  const [view, setView] = useState<BoundaryView | null>(null), [text, setText] = useState(''), [problem, setProblem] = useState(''), [editing, setEditing] = useState(false);
  const load = useCallback(async () => { setView(parseBoundaryView(await session.request(path))); setText(''); setProblem(''); }, [session, path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const draft = useMemo(() => { if (!text.trim()) return null; try { return parseBoundaryText(text); } catch (e) { return e instanceof ApiError ? e.message : msg('راجع الملف.'); } }, [text]);
  const choose = async (file: File | undefined) => {
    setProblem(''); if (!file) return;
    if (file.size > MAX_JSON_CHARS * 2) { setProblem(msg('الملف كبير أوي.')); return; }
    try { setText(await file.text()); } catch { setProblem(msg('تعذّرت قراءة الملف.')); }
  };
  const save = (reason: string) => {
    if (!view) return; const parsed = parseBoundaryText(text);
    desk.send(path, boundaryChange(view.version, parsed.boundary, reason), t('حدود المنطقة اتحفظت.'), load, 'PUT');
  };
  const remove = (reason: string) => { if (view) desk.send(path, boundaryChange(view.version, null, reason), t('حدود المنطقة اتشالت.'), load, 'PUT'); };
  return <section className="boundary-editor" aria-label={t('حدود المنطقة')}><RecoveryStatus {...desk} />
    {view && <>
      <p>{view.boundary ? t('في حدود محفوظة (النسخة {version}). العناوين والطلبات وفتح الفروع بره الحدود دي بيترفضوا.', { version: view.version }) : t('مفيش حدود لسه. المنطقة شغالة زي ما كانت من غير تحقق من الموقع.')}</p>
      {view.boundary && <Outline boundary={view.boundary} label={t('شكل الحدود الحالية')} tone="current" />}
      <button type="button" className="outline" aria-expanded={editing} onClick={() => setEditing(!editing)}><Icon name="edit" /><span>{t('عدّل الحدود')}</span></button>
      {editing && <>
      <EditForm submit={t('حفظ الحدود')} busy={locked} onSave={(_values, reason) => save(reason)}>
        <label>{t('ملف GeoJSON (Polygon أو MultiPolygon)')}<input type="file" accept=".json,.geojson,application/geo+json,application/json" onChange={event => void choose(event.target.files?.[0])} /></label>
        <label>{t('أو الصق النص هنا')}<textarea name="geojson" dir="ltr" rows={6} value={text} onChange={event => setText(event.target.value)} spellCheck={false} /></label>
        {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
        {typeof draft === 'string' && <p role="alert" className="portal-error">{t(draft)}</p>}
        {draft && typeof draft !== 'string' && <><p role="status" className="portal-success">{t('الملف سليم: {vertices} نقطة.', { vertices: draft.vertices })}</p><Outline boundary={draft.boundary} label={t('معاينة الحدود الجديدة')} tone="draft" /></>}
      </EditForm>
      {view.boundary && <details><summary>{t('إزالة الحدود')}</summary><EditForm submit={t('إزالة الحدود')} busy={locked} onSave={(_values, reason) => remove(reason)}><p>{t('بعد الإزالة، المنطقة بترجع من غير تحقق من الموقع.')}</p></EditForm></details>}
      <h4>{t('سجل التغييرات')}</h4>
      {!view.history.length ? <p>{t('لسه مفيش تغييرات.')}</p> : <ol className="boundary-history">{view.history.map(row => <li key={row.version}><strong>{t('النسخة {version}', { version: row.version })}</strong> • {row.removed ? t('اتشالت الحدود') : t('{vertices} نقطة', { vertices: row.vertices })} • {date(row.at)} • {row.by}<br /><small>{row.reason}</small></li>)}</ol>}</>}
    </>}</section>;
}
