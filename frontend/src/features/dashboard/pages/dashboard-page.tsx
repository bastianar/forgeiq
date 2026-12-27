import { EmptyState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';

export function Component() {
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Transforming Manufacturing Data into Intelligent Decisions."
      />
      <EmptyState
        title="No operational data yet"
        description="Production, inventory, quality and maintenance indicators appear here once those modules are available."
      />
    </>
  );
}
