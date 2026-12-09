'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PackageCheck, PackageX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { products } from '@/lib/db/schema';
import { deactivateProduct } from '@/lib/actions/products/deactivate-product';
import { reactivateProduct } from '@/lib/actions/products/reactivate-product';
import { SERVER_UNREACHABLE_MESSAGE } from '@/lib/actions/_shared/client-errors';
import { useCanEdit } from '@/components/app/current-user-role';

export function ProductActions({ product }: { product: typeof products.$inferSelect }) {
  const canEdit = useCanEdit();
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canEdit) {
    return null;
  }

  const isActive = product.is_active;
  const confirmMessage = isActive
    ? 'Are you sure you want to deactivate this product? It will not appear in active lists, but existing invoices will be preserved.'
    : 'Are you sure you want to reactivate this product?';

  const handleConfirmToggle = async () => {
    setIsPending(true);
    setError(null);
    try {
      const res = isActive
        ? await deactivateProduct({ id: product.id })
        : await reactivateProduct({ id: product.id });

      if (res.success) {
        router.refresh();
      } else {
        setError(res.error.message || 'Action failed. Please try again.');
      }
    } catch {
      setError(SERVER_UNREACHABLE_MESSAGE);
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      <div className="flex flex-col items-start lg:items-end gap-1 shrink-0">
        <Button
          variant={isActive ? 'destructive' : 'outline'}
          onClick={() => {
            setError(null);
            setConfirmOpen(true);
          }}
          disabled={isPending}
          className="h-9 px-3.5 text-sm font-bold rounded-lg shadow-xs hover:shadow-sm cursor-pointer transition-all hover:-translate-y-px active:translate-y-px whitespace-nowrap shrink-0"
        >
          {isPending ? 'Updating...' : isActive ? 'Deactivate Product' : 'Reactivate Product'}
        </Button>
        {error && <p role="alert" className="text-xs text-destructive font-medium">{error}</p>}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (open) setError(null);
          setConfirmOpen(open);
        }}
        title={isActive ? 'Deactivate product?' : 'Reactivate product?'}
        category={isActive ? 'danger' : 'tools'}
        icon={isActive ? PackageX : PackageCheck}
        description={confirmMessage}
        confirmLabel={isActive ? 'Deactivate' : 'Reactivate'}
        tone={isActive ? 'destructive' : 'default'}
        onConfirm={handleConfirmToggle}
      />
    </>
  );
}
