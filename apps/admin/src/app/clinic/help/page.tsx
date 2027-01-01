'use client';
import { msg } from '../../../l10n/text.mjs';
import HelpDesk from '../../help-desk';
import Notifications from '../../notifications';
import SessionGate from '../../session-gate';

/** The clinic's way to Tayarak, and its alerts, which have no other page to live on. */
export default function Page() {
  return <SessionGate title={msg('المساعدة')} roles={['MERCHANT']}>{(session, expired) => <><HelpDesk session={session} expired={expired} clinic /><Notifications session={session} expired={expired} clinic /></>}</SessionGate>;
}
