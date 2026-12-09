import { Megaphone, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { MarketingBrand } from '@/api/contract';
import { useMarketingBrands } from '@/api/marketing';
import { flattenPages } from '@/api/queries';
import { useAccess } from '@/auth/access';
import { Button } from '@/design-system/button';
import { PageHeader } from '@/design-system/page';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { UnsavedGuard } from '@/features/tasks/shared';
import { BrandSection } from './BrandSection';
import { CreateBrandDialog, CreateMarketingTaskDialog, EditBrandDialog } from './dialogs';
import { MarketingTaskSheet } from './TaskSheet';

/**
 * Marketing brand tracker (contract 0.9.0, BE-MKT-01), modelled on the owner's BRAND MATRIX task tracker: rows
 * grouped by brand. The server scopes everything: managers see their brands, contributors only brands and rows
 * that contain their own tasks, the CEO everything.
 */
export function MarketingPage() {
  return (
    <UnsavedGuard>
      <Tracker />
    </UnsavedGuard>
  );
}

function Tracker() {
  const access = useAccess();
  const brands = useMarketingBrands();
  const list = flattenPages(brands.data);
  const byId = useMemo(() => new Map(list.map((b) => [b.id, b])), [list]);
  const [creating, setCreating] = useState(false);
  const [addingTo, setAddingTo] = useState<MarketingBrand | null>(null);
  const [editing, setEditing] = useState<MarketingBrand | null>(null);
  // Dialogs follow the latest server copy of a brand (e.g. after a stale-version reload).
  const current = (b: MarketingBrand | null) => (b ? (byId.get(b.id) ?? b) : null);

  const newBrand = access.manageMarketing ? <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New brand</Button> : undefined;

  return (
    <>
      <PageHeader
        title="Brand tracker"
        description={access.manageMarketing ? 'Marketing tasks by brand: plan the work, assign owners and follow progress.' : 'Your marketing tasks, by brand. Update progress, status and remarks as the work moves.'}
        actions={newBrand}
      />
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 p-4 md:p-6">
        {brands.isPending ? (
          <div className="flex flex-col gap-4" role="status" aria-label="Loading brands">
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </div>
        ) : brands.isError ? (
          <ErrorState error={brands.error} onRetry={() => void brands.refetch()} />
        ) : list.length === 0 ? (
          access.manageMarketing ? (
            <EmptyState title="No brands yet" icon={<Megaphone />} action={newBrand}>Create a brand to start tracking its marketing tasks.</EmptyState>
          ) : (
            <EmptyState title="Nothing assigned to you yet" icon={<Megaphone />}>Brands appear here when a marketing manager makes you an owner of one of their tasks.</EmptyState>
          )
        ) : (
          list.map((brand) => <BrandSection key={brand.id} brand={brand} onAddTask={() => setAddingTo(brand)} onEdit={() => setEditing(brand)} />)
        )}
        <LoadMore hasMore={Boolean(brands.hasNextPage)} loading={brands.isFetchingNextPage} onLoadMore={() => void brands.fetchNextPage()} label="More brands" />
      </div>

      {access.manageMarketing ? <CreateBrandDialog open={creating} onOpenChange={setCreating} /> : null}
      {addingTo ? <CreateMarketingTaskDialog brand={current(addingTo) ?? addingTo} onClose={() => setAddingTo(null)} /> : null}
      {editing ? <EditBrandDialog key={editing.id} brand={current(editing) ?? editing} onClose={() => setEditing(null)} /> : null}
      <MarketingTaskSheet brands={byId} />
    </>
  );
}
