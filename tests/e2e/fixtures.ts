import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type APIRequestContext, expect, type Locator, request, test } from '@playwright/test';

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
    if (method === 'POST' && ACCOUNT_LINK.test(path)) await reserveAccountLink(role);
    const res = await ctx.fetch(`/api/v1${path}`, { method, headers: method === 'GET' ? {} : { 'X-CSRF-Token': csrf }, data: body });
    return { status: res.status(), json: await res.json().catch(() => null) };
  };
  return { ctx, csrf, call };
}

/*
 * Server rate limits the suite must respect (apps/api/server.mjs `throttle`): redeem 10 a minute per IP, and
 * invite/resend/password-reset ("account links", 0.13.0) 20 a minute per session. Every spec runs from one IP and
 * shares one stored session per role, so bursts across spec files add up. The suite runs in a single worker; this
 * module-level ledger waits before an action that would exceed a limit, instead of retrying after a 429.
 */
const ledger = new Map<string, number[]>();
const WINDOW_MS = 61_000;
async function reserve(key: string, max: number): Promise<void> {
  const now = Date.now();
  const recent = (ledger.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= max) {
    const wait = WINDOW_MS - (now - (recent[0] ?? now));
    // Waiting for the server's window is not the test being slow: extend this test's time limit by the wait.
    try {
      test.info().setTimeout(test.info().timeout + wait);
    } catch {
      /* outside a running test (global setup): no limit to extend */
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
    return reserve(key, max);
  }
  recent.push(now);
  ledger.set(key, recent);
}
/** Call before every request that reaches `POST /auth/redeem` (API or the Set password form). */
export const reserveRedeem = () => reserve('redeem', 10);
/** Call before every invite, resend or password reset a role's stored session sends (API or UI). */
export const reserveAccountLink = (role: RoleName = 'ceo') => reserve(`account-link:${role}`, 20);
const ACCOUNT_LINK = /^\/users\/(invite|[^/]+\/resend-invite|[^/]+\/password-reset)$/;

/**
 * Paged lists (People: 25 a page, oldest first) — click "More" until `row` is present or the last page is loaded.
 * Between clicks it waits for the list to settle: the row is there, the button is idle again, or the button is gone
 * (the last page arrived). Clicking a busy button that then disappears with the last page would otherwise hang.
 */
export async function loadUntil(row: Locator, more: Locator): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await expect(async () => {
      const settled = (await row.count()) > 0 || (await more.count()) === 0 || (await more.isEnabled({ timeout: 500 }).catch(() => false));
      expect(settled, 'list settles after loading a page').toBe(true);
    }).toPass({ timeout: 30_000 });
    if ((await row.count()) > 0 || (await more.count()) === 0) return;
    await more.click({ timeout: 5_000 }).catch(() => undefined); // re-rendered by a refetch: settle and look again
  }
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
