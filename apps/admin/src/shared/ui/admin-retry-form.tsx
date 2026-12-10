import { Button } from '@ovranto/ui-web';
import type { ReactNode } from 'react';

export function AdminRetryForm({
  action,
  label,
  children,
}: {
  action: string;
  label: string;
  children?: ReactNode;
}) {
  return (
    <form action={action} method="get" className="mt-3">
      {children}
      <Button type="submit" variant="outline">
        {label}
      </Button>
    </form>
  );
}
