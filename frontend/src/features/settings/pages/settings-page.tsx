import { PageHeader } from '@/components/layout/page-header';
import { ThemeSelector } from '@/components/layout/theme-selector';
import { Card } from '@/components/ui/card';

export function Component() {
  return (
    <>
      <PageHeader title="Settings" description="Preferences for this browser." />
      <Card className="max-w-xl space-y-3">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <p className="text-sm text-muted">
          System follows your device setting. The choice is saved in this browser only.
        </p>
        <ThemeSelector showLabels />
      </Card>
    </>
  );
}
