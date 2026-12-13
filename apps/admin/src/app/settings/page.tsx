'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import Link from 'next/link';
import { screens, sections } from '../session-gate';
import SessionGate from '../session-gate';
import { Icon } from '../ui';

/**
 * The poster's الإعدادات والتحكم: six tiles over the settings a platform admin reaches. Four of the six have a screen
 * in the console and open it; إعدادات عامة and التنبيهات have nothing behind them yet, so they are not drawn as tiles
 * that go nowhere. Below the tiles sits the whole console, so no screen is left without a way in now that the rail is
 * the poster's eleven items.
 */
const tiles = [
  { label: msg('إعدادات التوصيل'), href: '/pricing', icon: 'rider', opens: msg('الأسعار والحدود') },
  { label: msg('طرق الدفع'), href: '/finance/payments', icon: 'ledger', opens: msg('تأكيد المدفوعات') },
  { label: msg('إدارة المستخدمين'), href: '/accounts', icon: 'people', opens: msg('الحسابات') },
  { label: msg('الأمان'), href: '/audit', icon: 'shield', opens: msg('سجل المراجعة') },
];

function Settings() {
  const t = useT();
  return <>
    <p className="page-note">{t('إعدادات المنصة، وكل شاشة في البوابة من مكان واحد.')}</p>
    <div className="tile-grid">{tiles.map(tile => <Link className="tile" key={tile.href} href={tile.href}>
      <span className="tile-icon"><Icon name={tile.icon} /></span>
      <strong>{t(tile.label)}</strong>
      <small>{t(tile.opens)}</small>
    </Link>)}</div>
    <p className="small-note">{t('«إعدادات عامة» و«التنبيهات» من البوستر لسه مفيش شاشة ليهم، فمش مرسومين هنا.')}</p>
    <section className="card" aria-labelledby="all-screens">
      <header className="card-head"><h3 id="all-screens">{t('كل الشاشات')}</h3></header>
      <div className="screen-index">{sections.map(section => <div key={section.label}>
        <h4>{t(section.label)}</h4>
        <ul>{section.hrefs.flatMap(href => screens.filter(screen => screen.href === href)).map(screen => <li key={screen.href}>
          <Link href={screen.href}><Icon name={screen.icon} />{t(screen.label)}</Link>
        </li>)}</ul>
      </div>)}</div>
    </section>
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('الإعدادات')} roles={['ADMIN', 'SUPER_ADMIN']}>{() => <Settings />}</SessionGate>;
}
