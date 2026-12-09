import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { Link, type UIMatch, useMatches } from 'react-router';

export interface RouteHandle {
  crumb?: (match: UIMatch) => ReactNode;
}

export function Breadcrumbs() {
  const matches = useMatches() as Array<UIMatch<unknown, RouteHandle>>;
  const crumbs = matches.filter((m) => m.handle?.crumb);
  if (crumbs.length === 0) return null;
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : undefined;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      {/* Mobile: a single back link to the parent level (full trail does not fit at 320-767px). */}
      {parent ? (
        <Link to={parent.pathname} className="flex min-w-0 items-center gap-1 rounded text-base text-muted hover:text-ink md:hidden">
          <ChevronLeft className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{parent.handle.crumb?.(parent)}</span>
        </Link>
      ) : (
        <span className="truncate text-base font-medium md:hidden">{crumbs[0]?.handle.crumb?.(crumbs[0])}</span>
      )}
      <ol className="hidden min-w-0 items-center gap-1 text-base md:flex">
        {crumbs.map((match, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={match.id}>
              {i > 0 ? (
                <li aria-hidden="true" className="text-muted">
                  <ChevronRight className="size-3.5" />
                </li>
              ) : null}
              <li className="min-w-0 truncate">
                {last ? (
                  <span aria-current="page" className="font-medium text-ink">
                    {match.handle.crumb?.(match)}
                  </span>
                ) : (
                  <Link to={match.pathname} className="rounded text-muted hover:text-ink">
                    {match.handle.crumb?.(match)}
                  </Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
