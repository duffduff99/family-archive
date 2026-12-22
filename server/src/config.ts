import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** All settings come from environment variables (see docs/CONFIGURATION in README). */
export interface Config {
  port: number;
  host: string;
  dataDir: string;
  libraryDir: string;
  webDir: string;
  /** Face detection and recognition models (part of the app). */
  modelsDir: string;
  /** Trust X-Forwarded-* headers from a reverse proxy. */
  trustProxy: boolean | string;
  /** 'auto' = Secure cookies when the request arrived over HTTPS (as reported by the proxy). */
  secureCookies: 'auto' | boolean;
  sessionDays: number;
  /** Optional first admin account, created only when there are no users yet. */
  initialAdmin?: { username: string; password: string };
  /** How often to rescan the archive folder for new files, in minutes (0 = only on demand). */
  rescanMinutes: number;
  logLevel: string;
  appVersion: string;
}

function bool(v: string | undefined, dflt: boolean): boolean {
  if (v === undefined || v === '') return dflt;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const secure = (env.SECURE_COOKIES ?? 'auto').toLowerCase();
  const trust = env.TRUST_PROXY ?? 'true';
  return {
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    dataDir: resolve(env.DATA_DIR ?? '/data'),
    libraryDir: resolve(env.LIBRARY_DIR ?? '/library'),
    webDir: resolve(env.WEB_DIR ?? resolve(import.meta.dirname, '../web')),
    modelsDir: resolve(env.MODELS_DIR ?? resolve(import.meta.dirname, '../../models')),
    trustProxy: ['true', 'false', '1', '0', 'yes', 'no'].includes(trust.toLowerCase()) ? bool(trust, true) : trust,
    secureCookies: secure === 'auto' ? 'auto' : bool(secure, false),
    sessionDays: Number(env.SESSION_DAYS ?? 30),
    initialAdmin:
      env.INITIAL_ADMIN_USERNAME && env.INITIAL_ADMIN_PASSWORD
        ? { username: env.INITIAL_ADMIN_USERNAME, password: env.INITIAL_ADMIN_PASSWORD }
        : undefined,
    rescanMinutes: Number(env.RESCAN_MINUTES ?? 15),
    logLevel: env.LOG_LEVEL ?? 'info',
    appVersion: env.APP_VERSION ?? packageVersion(),
  };
}

/** The version in package.json (two folders up from both src/ and dist/server/). */
function packageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
