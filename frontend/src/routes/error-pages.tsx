import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/feedback/states';

export function NotFoundPage() {
  return (
    <EmptyState
      title="Page not found"
      description="The page you requested does not exist."
      action={
        <Link to="/" className="text-sm font-medium text-primary underline">
          Back to dashboard
        </Link>
      }
    />
  );
}

/** Route error boundary; the error itself is not shown to users. */
export function RouteErrorPage() {
  return (
    <div className="p-4 lg:p-8">
      <ErrorState
        description="This page could not be displayed."
        // A failed lazy import is only fetched again after a full reload.
        onRetry={() => window.location.reload()}
      />
    </div>
  );
}
