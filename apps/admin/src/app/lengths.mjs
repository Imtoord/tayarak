// Lengths of time and counts as people say them: «دقيقتين», «5 دقايق», «من 12 دقيقة», «3 رسايل». Pure helpers: no DOM, no network.
import { fill } from '../l10n/text.mjs';

/** Arabic says a number in four ways: one and two have their own words, 3 to 10 (and 103 to 110 …) take the plural, everything else the singular. */
export const counted = (text, count) => fill(count === 1 ? text.one : count === 2 ? text.two : count % 100 >= 3 && count % 100 <= 10 ? text.few : text.many, { count });

const second = { one: 'ثانية واحدة', two: 'ثانيتين', few: '{count} ثواني', many: '{count} ثانية' };
const minute = { one: 'دقيقة واحدة', two: 'دقيقتين', few: '{count} دقايق', many: '{count} دقيقة' };
const hour = { one: 'ساعة واحدة', two: 'ساعتين', few: '{count} ساعات', many: '{count} ساعة' };
const secondsAgo = { one: 'من ثانية', two: 'من ثانيتين', few: 'من {count} ثواني', many: 'من {count} ثانية' };
const minutesAgo = { one: 'من دقيقة', two: 'من دقيقتين', few: 'من {count} دقايق', many: 'من {count} دقيقة' };
const hoursAgo = { one: 'من ساعة', two: 'من ساعتين', few: 'من {count} ساعات', many: 'من {count} ساعة' };
const daysAgo = { one: 'من يوم واحد', two: 'من يومين', few: 'من {count} أيام', many: 'من {count} يوم' };

export const minutesText = count => counted(minute, count);
/** Hours that more words follow: «ساعة و5 دقايق», «ساعتين». */
export const hoursText = count => counted({ ...hour, one: 'ساعة' }, count);
export const messagesText = count => counted({ one: 'رسالة واحدة', two: 'رسالتين', few: '{count} رسايل', many: '{count} رسالة' }, count);
/** Seconds up to two minutes, then whole minutes. */
export const secondsText = seconds => seconds < 120 ? counted(second, seconds) : counted(minute, Math.round(seconds / 60));
/** A wait in minutes: minutes up to two hours, then whole hours. */
export const waitText = minutes => minutes < 1 ? 'أقل من دقيقة' : minutes < 120 ? counted(minute, minutes) : counted(hour, Math.floor(minutes / 60));
/** How long ago, in the one unit that says it best. */
export const agoText = seconds => seconds < 1 ? 'دلوقتي' : seconds < 120 ? counted(secondsAgo, seconds) : seconds < 7200 ? counted(minutesAgo, Math.round(seconds / 60)) : counted(hoursAgo, Math.round(seconds / 3600));
/** The age of an order on a shop's board: minutes, then hours, then days. */
export const oldText = minutes => minutes < 60 ? counted(minutesAgo, minutes) : minutes < 1440 ? counted(hoursAgo, Math.floor(minutes / 60)) : counted(daysAgo, Math.floor(minutes / 1440));
