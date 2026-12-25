import { Link, useMatches } from 'react-router';

export interface RouteHandle {
  crumb: string;
}

function hasCrumb(handle: unknown): handle is RouteHandle {
  return typeof handle === 'object' && handle !== null && 'crumb' in handle;
}

export function Breadcrumbs() {
  const crumbs = useMatches().flatMap((match) =>
    hasCrumb(match.handle) ? [{ path: match.pathname, label: match.handle.crumb }] : [],
  );

  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex items-center gap-2 text-sm">
        {crumbs.map((crumb, index) => (
          <li key={crumb.path} className="flex items-center gap-2">
            {index > 0 && <span aria-hidden="true">/</span>}
            {index === crumbs.length - 1 ? (
              <span aria-current="page" className="font-medium">
                {crumb.label}
              </span>
            ) : (
              <Link to={crumb.path} className="text-muted hover:text-foreground">
                {crumb.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
