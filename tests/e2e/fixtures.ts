import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type APIRequestContext, expect, request } from '@playwright/test';

/**
 * Seeded role logins; contract 0.8.0 adds `team_lead`, 0.9.0 the two marketing roles, 0.11.0 the marketing department
 * Manager (fresh seeds write all nine).
 */
export type RoleName = 'ceo' | 'manager' | 'team_lead' | 'senior' | 'junior' | 'trainee' | 'marketing_department_manager' | 'marketing_manager' | 'marketing_contributor';
export const ROLES: RoleName[] = ['ceo', 'manager', 'team_lead', 'senior', 'junior', 'trainee', 'marketing_department_manager', 'marketing_manager', 'marketing_contributor'];
/** Roles an older credentials file does not have; specs that need them skip when absent. */
export const OPTIONAL_ROLES: RoleName[] = ['marketing_department_manager', 'marketing_manager', 'marketing_contributor'];
export const BASE = process.env.PM_E2E_BASE_URL ?? 'http://localhost:5173';
export const AUTH_DIR = resolve(import.meta.dirname, '../../apps/web/test-results/.auth');
export const stateFile = (role: RoleName) => resolve(AUTH_DIR, `${role}.json`);

/**
 * Seeded role logins. `npm run dev` (Codex, apps/api/dev.mjs) writes them on first start to
 * `PM_E2E_CREDENTIALS` or, by default, the gitignored `.local/dev/credentials.json`.
 */
export const CREDENTIALS_FILE = resolve(process.env.PM_E2E_CREDENTIALS ?? resolve(import.meta.dirname, '../../.local/dev/credentials.json'));

export function credentials(): Partial<Record<RoleName, { email: string; password: string }>> {
  if (!existsSync(CREDENTIALS_FILE)) {
    throw new Error(`No seeded credentials at ${CREDENTIALS_FILE}. Start the API once on a fresh database (npm run dev at the repo root) or set PM_E2E_CREDENTIALS.`);
  }
  return JSON.parse(readFileSync(CREDENTIALS_FILE, 'utf8'));
}

/** API client authenticated like the browser (cookie + session CSRF + Origin), for setup and verification. */
export async function apiAs(role: RoleName): Promise<{ ctx: APIRequestContext; csrf: string; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }> }> {
  const ctx = await request.newContext({ baseURL: BASE, storageState: stateFile(role), extraHTTPHeaders: { Origin: BASE } });
  const me = await ctx.get('/api/v1/auth/me');
  expect(me.status(), `session for ${role}`).toBe(200);
  const csrf = (await me.json()).csrfToken as string;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await ctx.fetch(`/api/v1${path}`, { method, headers: method === 'GET' ? {} : { 'X-CSRF-Token': csrf }, data: body });
    return { status: res.status(), json: await res.json().catch(() => null) };
  };
  return { ctx, csrf, call };
}

export const uniqueKey = (prefix = 'E') => `${prefix}${Date.now().toString(36).toUpperCase().slice(-6)}`.slice(0, 10);

/** True when the credentials file has a login for this role (older seeds lack the marketing roles). */
export const hasRole = (role: RoleName) => Boolean(credentials()[role]);

/** The seeded login for a role; throws when the credentials file does not have it. */
export function loginFor(role: RoleName): { email: string; password: string } {
  const login = credentials()[role];
  if (!login) throw new Error(`No ${role} login in ${CREDENTIALS_FILE}. Seed a fresh database.`);
  return login;
}
