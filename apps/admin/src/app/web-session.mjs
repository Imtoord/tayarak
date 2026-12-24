import { fill, keepArabic } from '../l10n/text.mjs';
import { refusalText } from './refusals.mjs';

/** `explained`: the message is the service's own reason in clear words (refusals.mjs), so no screen should replace it. */
/** What a service that is switched off on this server answers with (503). A screen that knows it shows the way on instead of an error. */
export const serviceOff = 'الخدمة دي غير مفعّلة حاليًا.';
/** A request gives up after this time. Phones that stay on an older system (iOS 15) have no AbortSignal.timeout. */
export function timeLimit(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const limit = new AbortController(); setTimeout(() => limit.abort(), ms); return limit.signal;
}
/** The answer took too long (timeLimit): what was asked may have been done all the same. */
export const isLate = problem => problem?.name === 'TimeoutError' || problem?.name === 'AbortError';
export class ApiError extends Error {
  constructor(status, message, explained = false) { super(message); this.status = status; this.explained = explained; }
}
export class WebSession {
  #token = null;
  #expires = 0;
  #generation = 0;
  #ticket = null;
  actor = null;
  constructor(fetcher = (...args) => fetch(...args)) { this.fetcher = fetcher; }
  get revision() { return this.#generation; }
  get authenticated() { return !!this.#token && this.#expires > Date.now() && !!this.actor; }
  /** After the person turned on their second step, the same session opens everything. */
  enrolled() { if (this.actor) this.actor = { ...this.actor, mustEnroll: false }; return this.actor; }
  renamed(displayName) { if (this.actor) this.actor = { ...this.actor, displayName }; return this.actor; }
  clear() { this.#token = null; this.#expires = 0; this.actor = null; this.#generation++; }
  async request(path, { method = 'GET', body, key, public: isPublic = false, picture, asPicture = false } = {}) {
    // encodeURIComponent leaves these as they are, and people search for names that have them: «Papa John's (1)».
    path = path.replace(/[!'()*~]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    if (!/^[a-zA-Z0-9_/?=&%.-]+$/.test(path) || path.startsWith('/') || path.split('?', 1)[0].includes('..')) throw new ApiError(0, 'مسار خدمة غير صالح');
    if (!isPublic && (!this.#token || this.#expires <= Date.now())) { this.clear(); throw new ApiError(401, 'الجلسة انتهت. سجّل دخولك من جديد.'); }
    const epoch = this.#generation, sent = picture ?? (body === undefined ? undefined : JSON.stringify(body));
    let response;
    try {
      response = await this.fetcher(`/api/${path}`, { method, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: timeLimit(picture || sent?.length > 100_000 ? 40000 : 12000), headers: { Accept: 'application/json', ...(picture ? { 'Content-Type': 'image/jpeg' } : body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(isPublic ? {} : { Authorization: `Bearer ${this.#token}` }), ...(key ? { 'Idempotency-Key': key } : {}) }, ...(sent === undefined ? {} : { body: sent }) });
    } catch { throw new ApiError(0, 'مفيش اتصال بالخدمة. حدّث البيانات قبل إعادة أي تعديل.'); }
    if (epoch !== this.#generation) throw new ApiError(401, 'الجلسة اتغيّرت.');
    if (response.status === 401 && isPublic) throw new ApiError(401, 'رقم الموبايل أو كلمة المرور غلط.');
    if (response.status === 401) { this.clear(); throw new ApiError(401, 'الجلسة انتهت. سجّل دخولك من جديد.'); }
    const reason = response.ok ? null : await refusalText(response);
    if (reason) throw new ApiError(response.status, reason, true);
    if (!response.ok) throw new ApiError(response.status, ({ 403: 'الحساب مش مسموح له بالخطوة دي.', 404: 'البيانات مش متاحة للحساب.', 409: 'البيانات اتغيّرت. حدّثها وراجعها قبل المحاولة.', 429: 'محاولات كتير. استنى شوية وجرب تاني.', 503: serviceOff })[response.status] ?? 'تعذّر تنفيذ الخطوة.');
    if (response.status === 204) return null;
    let data;
    try { data = asPicture ? await response.blob() : await response.json(); } catch { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); }
    if (epoch !== this.#generation) throw new ApiError(401, 'الجلسة اتغيّرت.');
    return data;
  }
  /** Returns null when the account still needs its second step; then call finishLogin. */
  async login(phone, password, roles) {
    this.clear(); this.#ticket = null;
    const login = await this.request('auth/login', { method: 'POST', body: { phone, password }, public: true });
    if (login.mfaRequired) { if (!/^[A-Za-z0-9_-]{43}$/.test(login.ticket)) throw new ApiError(502, 'جلسة غير صالحة'); this.#ticket = login.ticket; return null; }
    return this.#open(login, roles);
  }
  async finishLogin(code, roles) {
    let login;
    try { login = await this.request('auth/login/second-step', { method: 'POST', body: { ticket: this.#ticket, code }, public: true }); }
    catch (error) { throw error instanceof ApiError && error.status === 400 ? new ApiError(400, 'الكود غلط أو خلص وقته. لو اتكرر، ابدأ الدخول من الأول.') : error; }
    this.#ticket = null;
    return this.#open(login, roles);
  }
  async #open(login, roles) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(login.accessToken) || !Number.isFinite(Date.parse(login.expiresAt)) || Date.parse(login.expiresAt) <= Date.now()) throw new ApiError(502, 'جلسة غير صالحة');
    this.#token = login.accessToken; this.#expires = Date.parse(login.expiresAt);
    try {
      const actor = await this.request('auth/me');
      if (!actor.id || !actor.displayName || !roles.includes(actor.role)) { await this.logout(); throw new ApiError(403, 'استخدم حساب مناسب للبوابة دي.'); }
      this.actor = { ...actor, mustEnroll: login.mfaEnrollmentRequired === true }; return this.actor;
    } catch (error) { this.clear(); throw error; }
  }
  /** [device] reads this browser's push subscription, so the next person on this computer gets no one else's alerts. */
  async logout(device) {
    const token = this.#token; this.clear();
    const subscription = token && device ? await device().catch(() => null) : null;
    if (subscription) try { await this.fetcher('/api/devices', { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: subscription }), cache: 'no-store', credentials: 'omit', redirect: 'error', signal: timeLimit(5000) }); } catch { /* The server forgets it when someone else signs in here. */ }
    if (token) try { await this.fetcher('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: timeLimit(5000) }); } catch { /* Local session cleared. Server expiry still applies if offline. */ }
  }
}
/** The screen's own words for a refused step, by status, unless the service named a reason that says what to do. */
export async function explain(action, texts) {
  try { return await action; } catch (problem) { throw problem instanceof ApiError && !problem.explained && texts[problem.status] ? new ApiError(problem.status, texts[problem.status]) : problem; }
}
/** Every row of a list the service gives 50 at a time, each page starting after the last id of the one before. `onPage` can show the rows as they come. */
export async function readAllPages(session, path, onPage) {
  const rows = [];
  for (let cursor = ''; ;) {
    const page = await session.request(cursor ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : path);
    if (!Array.isArray(page)) throw new ApiError(502, 'استجابة غير صالحة من الخدمة.');
    rows.push(...page); onPage?.(page);
    if (page.length < 50) return rows;
    cursor = page[page.length - 1].id;
  }
}
/** Accepts the way people write Egyptian numbers: 010…, ٠١٠…, 2010…, +20 10…, and +20 010… with the 0 left in. */
export function phoneNumber(input) {
  const digits = String(input ?? '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).replace(/[\s().\-\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
  const egyptian = /^(?:(?:\+|00)?20)?0?(1\d{9})$/.exec(digits);
  const value = egyptian && digits !== egyptian[1] ? `+20${egyptian[1]}` : digits.startsWith('00') ? `+${digits.slice(2)}` : digits;
  if (!/^\+[1-9]\d{7,14}$/.test(value)) throw new ApiError(400, 'رقم الموبايل مش مظبوط. اكتبه زي 01012345678.');
  return value;
}
export function egp(piasters) {
  if (!Number.isSafeInteger(piasters) || piasters < 0 || piasters > 2147483647) throw new ApiError(502, 'قيمة مالية غير صالحة من الخدمة');
  return fill('{amount} ج.م', { amount: `${Math.floor(piasters / 100)}.${String(piasters % 100).padStart(2, '0')}` });
}
export function parseEgpPiasters(input) {
  if (typeof input !== 'string' || input.length > 32) throw new ApiError(400, 'اكتب مبلغ موجب بالجنيه لحد رقمين قروش.');
  const value = input.trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).replace(keepArabic('٫'), '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new ApiError(400, 'اكتب مبلغ موجب بالجنيه لحد رقمين قروش.');
  const [whole, fraction = ''] = value.split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (amount < 1n || amount > 2147483647n) throw new ApiError(400, 'المبلغ خارج الحدود المسموحة.');
  return Number(amount);
}
