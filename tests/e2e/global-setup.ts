import { mkdirSync } from 'node:fs';
import { request } from '@playwright/test';
import { AUTH_DIR, BASE, credentials, OPTIONAL_ROLES, ROLES, stateFile } from './fixtures';

/** Sign each seeded role in once through the real API and persist the cookie jar for the tests. */
export default async function globalSetup() {
  mkdirSync(AUTH_DIR, { recursive: true });
  const creds = credentials();
  const health = await (await request.newContext({ baseURL: BASE })).get('/api/v1/health/ready');
  if (!health.ok()) throw new Error(`API not ready through ${BASE}/api (status ${health.status()}). Start it first: npm run dev (repo root).`);
  for (const role of ROLES) {
    const login = creds[role];
    if (!login) {
      if (OPTIONAL_ROLES.includes(role)) continue;
      throw new Error(`No ${role} login in the credentials file. Seed a fresh database.`);
    }
    const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
    const { csrfToken } = await (await ctx.get('/api/v1/auth/csrf')).json();
    const res = await ctx.post('/api/v1/auth/login', { headers: { 'X-CSRF-Token': csrfToken }, data: login });
    if (res.status() !== 200) throw new Error(`Login failed for ${role}: ${res.status()}`);
    await ctx.storageState({ path: stateFile(role) });
    await ctx.dispose();
  }
}
