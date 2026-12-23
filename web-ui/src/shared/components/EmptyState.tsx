import { Inbox } from 'lucide-react';
import * as React from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius)] border border-dashed border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-6 py-16 text-center">
      <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]">
        <Inbox className="h-5 w-5" />
      </div>
      <p className="text-base font-semibold text-[hsl(var(--foreground))]">{title}</p>
      {description ? (
        <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
