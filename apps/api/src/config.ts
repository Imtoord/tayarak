import { anythingProblems } from './anything/anything-config';
import { isIP } from 'node:net';
import { clientOrigins } from './client-origins';
import { logLevels } from './logger';
import { databaseUrl } from './database/url';
import { liveCodProblems } from './cod/live-config';
import { rideProblems } from './rides/ride-config';
import { parcelProblems } from './parcels/parcel-config';
import { osrmProblems } from './logistics/osrm';
import { mapTileProblems } from './maps/map-config';
import { reviewWindowProblems } from './reviews/review-config';
import { liveReturnProblems } from './cod/live-return-config';
import { commissionDueProblems } from './cod/commission-due';
import { emailProblems } from './identity/email-config';
import { googleProblems } from './identity/google-config';
import { pushProblems } from './notifications/push-config';
import { webPushProblems } from './notifications/web-push';
import { promotionsProblems } from './promotions/gate';
import { scheduledProblems } from './commerce/scheduled-config';
import { referralProblems } from './referrals/gate';
import { mediaProblems } from './media/media-config';

/**
 * Startup configuration, read once in main.ts before Nest starts.
 *
 * The sandbox gates already fail closed one by one in the code that uses them. This is a second layer: outside
 * NODE_ENV=test the API refuses to start at all while any sandbox switch is on, while it points at a `_test`
 * database, or while staff two-step sign-in is required but has no key. Problems name the setting, never its value.
 */
export const environments = ['development', 'test', 'staging', 'production'] as const;
export type Environment = (typeof environments)[number];

export interface ApiConfig {
  environment: Environment;
  host: string;
  port: number;
  clientOrigins: string[];
  staffMfaRequired: boolean;
  /** Express `trust proxy`: who may say, through X-Forwarded-For, which address a request came from. */
  trustProxy: string | number | string[];
  /** error, warn, log (default) or debug. */
  logLevel: (typeof logLevels)[number];
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`API configuration refused:\n${problems.map(p => `- ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

/** Switches that only the isolated test harness may turn on. New sandbox switches are caught by name. */
export function isSandboxSetting(name: string): boolean {
  return /(^|_)SANDBOX(_|$)/.test(name) || name.startsWith('ALLOW_SYNTHETIC_') || name === 'PHASE2_TEST_CHECKOUT';
}

const off = (value: string | undefined) => value === undefined || value.trim() === '' || value.trim().toLowerCase() === 'false';
const production = (environment: string | undefined) => environment === 'staging' || environment === 'production';

/**
 * Staff (SUPPORT, FINANCE, ADMIN, SUPER_ADMIN) must use two-step sign-in unless an opt-out is allowed:
 * - staging, production and any unknown NODE_ENV: always required; the switch is ignored.
 * - development: required unless IDENTITY_STAFF_MFA_REQUIRED=false.
 * - test: off unless IDENTITY_STAFF_MFA_REQUIRED=true, so each test suite opts in explicitly.
 */
export function staffMfaRequired(env: Env = process.env): boolean {
  const flag = env.IDENTITY_STAFF_MFA_REQUIRED?.trim().toLowerCase();
  if (env.NODE_ENV === 'test') return flag === 'true';
  if (env.NODE_ENV === 'development') return flag !== 'false';
  return true;
}

/**
 * TRUST_PROXY decides which X-Forwarded-For entries are believed, and so which address the per-address
 * sign-in limits count. Unset means `loopback`: a proxy on this machine (the portal's server, or Caddy on the host).
 * Otherwise a hop count from 1 to 5 (exactly that many proxies in front), or a comma-separated list of exact
 * addresses or CIDR ranges of the proxies, which may include `loopback`. `true`, `*` and catch-all ranges are refused:
 * they let any caller choose its own address and escape the limits.
 */
export function parseTrustProxy(value: string | undefined): string | number | string[] {
  const text = value?.trim() ?? '';
  if (text === '' || text === 'loopback') return 'loopback';
  if (/^\d+$/.test(text)) {
    const hops = Number(text);
    if (hops >= 1 && hops <= 5) return hops;
    throw new Error();
  }
  const entries = text.split(',').map(entry => entry.trim());
  if (!entries.length || entries.length > 10) throw new Error();
  for (const entry of entries) {
    if (entry === 'loopback') continue;
    const [address, prefix, extra] = entry.split('/');
    const family = isIP(address);
    if (!family || extra !== undefined) throw new Error();
    if (prefix !== undefined) {
      if (!/^\d{1,3}$/.test(prefix)) throw new Error();
      const bits = Number(prefix), max = family === 4 ? 32 : 128, min = family === 4 ? 8 : 32;
      if (bits < min || bits > max) throw new Error();
    } else if (address === '0.0.0.0' || address === '::') throw new Error();
  }
  return [...new Set(entries)];
}

/** Whether `.env` may be read. A deployed server takes its settings from its own environment only. */
export const mayLoadEnvFile = (env: Env = process.env): boolean => !production(env.NODE_ENV);

export function loadConfig(env: Env = process.env): ApiConfig {
  const problems: string[] = [];
  const environment = env.NODE_ENV as Environment;
  if (!environments.includes(environment)) problems.push(`NODE_ENV must be one of ${environments.join(', ')}`);
  const isTest = environment === 'test';

  let databaseName = '';
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    if (!['postgresql:', 'postgres:'].includes(url.protocol)) throw new Error();
    databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    problems.push('DATABASE_URL must be a postgresql:// URL');
  }

  if (!isTest) {
    const sandbox = Object.keys(env).filter(name => isSandboxSetting(name) && !off(env[name])).sort();
    if (sandbox.length) problems.push(`sandbox settings must be off outside NODE_ENV=test: ${sandbox.join(', ')}`);
    if (databaseName.endsWith('_test')) problems.push('DATABASE_URL names a _test database; those are for NODE_ENV=test only');
    const routes = env.ROUTES_PROVIDER?.trim();
    if (routes && !['disabled', 'graphhopper', 'osrm'].includes(routes)) problems.push('ROUTES_PROVIDER must be disabled, graphhopper or osrm');
    problems.push(...osrmProblems(env));
  }

  const mfa = staffMfaRequired(env);
  if (production(environment) && env.IDENTITY_STAFF_MFA_REQUIRED?.trim().toLowerCase() === 'false')
    problems.push('IDENTITY_STAFF_MFA_REQUIRED=false is allowed only in development and test');
  if ((mfa || env.SHOP_MFA_REQUIRED === 'true') && !/^[a-f0-9]{64}$/.test(env.IDENTITY_MFA_KEY ?? ''))
    problems.push('IDENTITY_MFA_KEY must be 64 lowercase hex characters (32 random bytes) while staff two-step sign-in is required');

  let origins: string[] = [];
  const originSetting = env.CLIENT_ORIGINS ?? env.ADMIN_ORIGIN;
  if (production(environment) && !env.CLIENT_ORIGINS) problems.push('CLIENT_ORIGINS must be set in staging and production');
  try {
    origins = clientOrigins(originSetting ?? 'http://localhost:3000');
    if (production(environment) && origins.some(origin => !origin.startsWith('https://'))) problems.push('CLIENT_ORIGINS must all be https:// in staging and production');
  } catch {
    problems.push('CLIENT_ORIGINS must be a comma-separated list of exact origins (https, or http on loopback)');
  }

  const port = Number(env.API_PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('API_PORT must be a port number');
  const host = env.API_HOST?.trim() || '127.0.0.1';
  let trustProxy: ApiConfig['trustProxy'] = 'loopback';
  try { trustProxy = parseTrustProxy(env.TRUST_PROXY); } catch {
    problems.push('TRUST_PROXY must be loopback, a hop count from 1 to 5, or a list of proxy addresses or ranges (IPv4 /8 or narrower, IPv6 /32 or narrower)');
  }

  problems.push(...liveCodProblems(env));
  problems.push(...anythingProblems(env));
  problems.push(...rideProblems(env));
  problems.push(...parcelProblems(env));
  problems.push(...reviewWindowProblems(env));
  problems.push(...liveReturnProblems(env));
  problems.push(...commissionDueProblems(env));
  problems.push(...emailProblems(env));
  problems.push(...googleProblems(env));
  problems.push(...pushProblems(env));
  problems.push(...webPushProblems(env));
  problems.push(...promotionsProblems(env));
  problems.push(...scheduledProblems(env));
  problems.push(...referralProblems(env));
  problems.push(...mapTileProblems(env));
  problems.push(...mediaProblems(env));
  if (databaseName) try { databaseUrl(env); } catch (error) { problems.push((error as Error).message); }

  const logLevel = (env.LOG_LEVEL?.trim() || 'log') as ApiConfig['logLevel'];
  if (!logLevels.includes(logLevel)) problems.push(`LOG_LEVEL must be one of ${logLevels.join(', ')}`);

  if (problems.length) throw new ConfigError(problems);
  return { environment, host, port, clientOrigins: origins, staffMfaRequired: mfa, trustProxy, logLevel };
}
