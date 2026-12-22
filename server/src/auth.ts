import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { Me, Role, UserInfo } from './api-types.js';
import type { DB } from './db.js';

// ---------------------------------------------------------------------------
// Passwords (scrypt, built into Node: no native add-on to maintain)

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 128 * 1024 * 1024 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, SCRYPT.keylen, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export const MIN_PASSWORD_LENGTH = 10;

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Passwords must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 512) return 'That password is too long.';
  return null;
}

// A hash of a random password, compared against when a username does not exist so the
// response time does not reveal which usernames exist.
let dummyHash: Promise<string> | undefined;

// ---------------------------------------------------------------------------
// Users

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: Role;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}

function toInfo(r: UserRow): UserInfo {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    role: r.role,
    disabled: !!r.disabled,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
  };
}

export class AuthError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export class UserService {
  constructor(private db: DB) {}

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }

  list(): UserInfo[] {
    return (this.db.prepare('SELECT * FROM users ORDER BY username').all() as UserRow[]).map(toInfo);
  }

  get(id: number): UserInfo | undefined {
    const r = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return r ? toInfo(r) : undefined;
  }

  async create(input: { username: string; displayName?: string; password: string; role: Role }): Promise<UserInfo> {
    const username = input.username.trim();
    if (!/^[A-Za-z0-9._@-]{2,64}$/.test(username)) {
      throw new AuthError('Usernames may use letters, numbers, dots, dashes, underscores and @ (2-64 characters).');
    }
    const problem = passwordProblem(input.password);
    if (problem) throw new AuthError(problem);
    if (this.db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new AuthError('That username is taken.', 409);
    const hash = await hashPassword(input.password);
    const info = this.db
      .prepare('INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(username, (input.displayName ?? '').trim() || username, hash, input.role, new Date().toISOString());
    return this.get(Number(info.lastInsertRowid))!;
  }

  async update(id: number, patch: { displayName?: string; role?: Role; disabled?: boolean; password?: string }): Promise<UserInfo> {
    const user = this.get(id);
    if (!user) throw new AuthError('User not found.', 404);
    const losingAdmin = user.role === 'admin' && ((patch.role && patch.role !== 'admin') || patch.disabled === true);
    if (losingAdmin && this.activeAdminCount() <= 1) throw new AuthError('There must always be at least one active admin.');
    if (patch.displayName !== undefined) this.db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(patch.displayName.trim() || user.username, id);
    if (patch.role) this.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(patch.role, id);
    if (patch.disabled !== undefined) {
      this.db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(patch.disabled ? 1 : 0, id);
      if (patch.disabled) this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    if (patch.password !== undefined) {
      const problem = passwordProblem(patch.password);
      if (problem) throw new AuthError(problem);
      this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(patch.password), id);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    return this.get(id)!;
  }

  delete(id: number): void {
    const user = this.get(id);
    if (!user) throw new AuthError('User not found.', 404);
    if (user.role === 'admin' && !user.disabled && this.activeAdminCount() <= 1) throw new AuthError('You cannot delete the last admin.');
    this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  private activeAdminCount(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }).n;
  }

  /** Returns the user when the credentials are right; null otherwise (without saying which part was wrong). */
  async authenticate(username: string, password: string): Promise<Me | null> {
    const row = this.db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim()) as UserRow | undefined;
    if (!row || row.disabled) {
      dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
      await verifyPassword(password, await dummyHash);
      return null;
    }
    if (!(await verifyPassword(password, row.password_hash))) return null;
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
  }

  /** Changes the password and signs the user out everywhere except the session in `keepToken`. */
  async changeOwnPassword(id: number, current: string, next: string, keepToken?: string): Promise<void> {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    if (!row || !(await verifyPassword(current, row.password_hash))) throw new AuthError('Your current password is not correct.', 403);
    const problem = passwordProblem(next);
    if (problem) throw new AuthError(problem);
    const hash = await hashPassword(next);
    this.db.transaction(() => {
      this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, id);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(id, keepToken ? sha256(keepToken) : '');
    })();
  }
}

// ---------------------------------------------------------------------------
// Sessions: a random token in an HttpOnly cookie; only its SHA-256 hash is stored.

export const SESSION_COOKIE = 'fa_session';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export class SessionService {
  constructor(private db: DB, private days: number) {}

  create(userId: number, userAgent?: string): { token: string; expires: Date } {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expires = new Date(now.getTime() + this.days * 86400_000);
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), userId, now.toISOString(), expires.toISOString(), (userAgent ?? '').slice(0, 200));
    return { token, expires };
  }

  /** Looks up a session; extends it when more than half of its lifetime has passed. */
  resolve(token: string | undefined): { user: Me; renewed?: Date } | null {
    if (!token || token.length > 100) return null;
    const row = this.db
      .prepare(
        `SELECT s.token_hash, s.expires_at, u.id, u.username, u.display_name, u.role, u.disabled
           FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      )
      .get(sha256(token)) as
      | { token_hash: string; expires_at: string; id: number; username: string; display_name: string; role: Role; disabled: number }
      | undefined;
    if (!row) return null;
    const expires = new Date(row.expires_at).getTime();
    if (expires < Date.now() || row.disabled) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
      return null;
    }
    const user: Me = { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
    const lifetime = this.days * 86400_000;
    if (expires - Date.now() < lifetime / 2) {
      const renewed = new Date(Date.now() + lifetime);
      this.db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(renewed.toISOString(), row.token_hash);
      return { user, renewed };
    }
    return { user };
  }

  destroy(token: string | undefined): void {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }

  purgeExpired(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  }
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(sha256(a));
  const bb = Buffer.from(sha256(b));
  return timingSafeEqual(ba, bb);
}

export const ROLE_RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };
