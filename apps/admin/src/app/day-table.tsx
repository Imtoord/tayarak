import { useI18n } from '../l10n/provider';
import { type Day, type Money, dayLabel, formatCount, formatPounds } from './insights.mjs';

export type Line = { name: string; pick: (day: Day) => Money; money?: boolean };
/** The period day by day, as a table (the owner asked for no charts). Amounts are in pounds without the currency beside each one, so a day fits one line of a phone; [note] names the currency once. */
export default function DayTable({ title, days, lines, note }: { title: string; days: Day[]; lines: Line[]; note?: string }) {
  const { t, locale } = useI18n();
  return <details className="case-card day-table"><summary>{t(title)}</summary>
    {note && <p className="small-note">{t(note)}</p>}
    <div className="table-scroll"><table><caption className="visually-hidden">{t(title)}</caption>
      <thead><tr><th scope="col">{t('اليوم')}</th>{lines.map(line => <th scope="col" key={line.name}>{t(line.name)}</th>)}</tr></thead>
      <tbody>{days.map(day => <tr key={day.date}><th scope="row"><time dateTime={day.date}>{dayLabel(day.date, locale)}</time></th>{lines.map(line => <td key={line.name}><bdi>{line.money ? formatPounds(line.pick(day)) : formatCount(Number(line.pick(day)))}</bdi></td>)}</tr>)}</tbody></table></div>
  </details>;
}
