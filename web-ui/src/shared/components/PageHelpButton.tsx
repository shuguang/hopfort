import { HelpCircle } from 'lucide-react';
import * as React from 'react';

import { AppDialog } from '@/shared/components/AppDialog';
import { Button } from '@/shared/components/Button';

export interface HelpSection {
  title: string;
  items: string[];
}

export interface PageHelpButtonProps {
  title: string;
  summary?: string;
  sections: HelpSection[];
  buttonTitle?: string;
}

/**
 * 统一的页面右上角「使用说明」图标按钮：点击弹出标准居中说明弹窗，避免大段说明文字挤占主业务视图。
 */
export function PageHelpButton({
  title,
  summary,
  sections,
  buttonTitle = '查看规则说明',
}: PageHelpButtonProps) {
  const [open, setOpen] = React.useState(false);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-6 w-6 rounded-full text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
        onClick={() => setOpen(true)}
        data-tooltip={buttonTitle}
        aria-label={buttonTitle}
      >
        <HelpCircle className="h-4 w-4" />
      </Button>

      <AppDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={summary}
        size="MD"
        closeOnOutsideClick
        footer={
          <div className="flex justify-end">
            <Button variant="outline" onClick={() => setOpen(false)}>
              我知道了
            </Button>
          </div>
        }
      >
        <div className="space-y-4 text-sm">
          {sections.map((sec) => (
            <div
              key={sec.title}
              className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] p-3.5"
            >
              <div className="mb-2 text-[13px] font-semibold text-[hsl(var(--foreground))]">
                {sec.title}
              </div>
              <ul className="space-y-1.5 text-[13px] leading-relaxed text-[hsl(var(--muted-foreground))]">
                {sec.items.map((item) => (
                  <li key={item} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--primary)/0.7)]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </AppDialog>
    </>
  );
}

