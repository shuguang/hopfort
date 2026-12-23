import * as Label from '@radix-ui/react-label';
import * as React from 'react';

export interface FormFieldRowProps {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}

export function FormFieldRow({ id, label, required, error, children }: FormFieldRowProps) {
  return (
    <div className="space-y-1.5">
      <Label.Root htmlFor={id} className="block text-xs font-medium text-[hsl(var(--foreground))]">
        {label}
        {required ? <span className="ml-0.5 text-[hsl(var(--destructive))]">*</span> : null}
      </Label.Root>
      {children}
      {error ? <p className="text-xs text-[hsl(var(--destructive))]">{error}</p> : null}
    </div>
  );
}

