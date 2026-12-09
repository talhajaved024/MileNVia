import { QueryClient } from '@tanstack/react-query';
import { isApiError } from '@/api/errors';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        // Bounded retries for transient failures only; never for auth/permission/validation outcomes.
        retry: (failureCount, error) => {
          if (isApiError(error) && ['unauthenticated', 'forbidden', 'not_found', 'validation', 'conflict', 'aborted'].includes(error.kind)) return false;
          return failureCount < 2;
        },
        retryDelay: (attempt, error) => (isApiError(error) && error.retryAfterSeconds ? error.retryAfterSeconds * 1000 : Math.min(1000 * 2 ** attempt, 8000)),
        refetchOnWindowFocus: false,
      },
      // Writes are never auto-retried: an ambiguous write could commit twice (spec §10).
      mutations: { retry: false },
    },
  });
}
