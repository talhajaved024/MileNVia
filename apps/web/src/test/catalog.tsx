/*
 * TEST-ONLY catalog (docs/backend/claude-lookups.md: "Static examples are limited to isolated tests. Do not import the
 * fixture into the production client"). Built from the contract's published fixture so component tests render the same
 * vocabulary the API serves; ESLint forbids importing this module or the fixture from production code.
 */
import type { ReactNode } from 'react';
import fixture from '../../../../packages/contracts/fixtures/lookups.json';
import { buildCatalog, CatalogContext, type Catalog, type Lookups } from '@/api/lookups';

export const fixtureLookups = fixture as unknown as Lookups;

/** A deep copy of the fixture, optionally changed (reordered, renamed or removed options), as a catalog. */
export function testCatalog(change?: (lookups: Lookups) => void): Catalog {
  const lookups = structuredClone(fixtureLookups);
  change?.(lookups);
  return buildCatalog(lookups);
}

export const TEST_CATALOG = testCatalog();

export function CatalogProvider({ catalog = TEST_CATALOG, children }: { catalog?: Catalog; children: ReactNode }) {
  return <CatalogContext.Provider value={catalog}>{children}</CatalogContext.Provider>;
}
