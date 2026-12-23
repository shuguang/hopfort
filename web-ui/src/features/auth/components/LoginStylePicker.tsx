import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, Palette } from 'lucide-react';

import { Button } from '@/shared/components/Button';
import { LOGIN_STYLES } from '@/shared/constants/login-styles';

export function LoginStylePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" variant="ghost" className="login-picker">
          <Palette className="size-4" />
          切换风格
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-44 overflow-auto rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--popover))] p-1.5 text-[hsl(var(--popover-foreground))] shadow-lg"
        >
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {LOGIN_STYLES.map(({ id, code, label }) => (
              <DropdownMenu.RadioItem
                key={id}
                value={id}
                className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm outline-none focus:bg-[hsl(var(--accent))] data-[state=checked]:text-[hsl(var(--primary))]"
              >
                <span className="w-4 font-mono">{code}</span>
                {label}
                <DropdownMenu.ItemIndicator className="ml-auto">
                  <Check className="size-4" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
