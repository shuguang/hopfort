import * as React from 'react';

import { PAGE_STYLES } from '@/shared/constants/page-styles';
import { cn } from '@/shared/utils/cn';

export interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** 紧贴 h1 标题文字右侧的帮助图标按钮 */
  help?: React.ReactNode;
  /** 统一固定在页头最右侧的操作按钮组（次要按钮在左，主 CTA 在最右） */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * 全站统一页头骨架：
 * - 左侧：页面标题 h1 + 紧贴标题右侧的帮助图标（如有）+ 副标题说明；
 * - 右侧：页面级操作按钮组，确保所有栏目切换时右上角按钮坐标、高度与对齐边界完全一致。
 */
export function PageHeader({
  title,
  description,
  help,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <div className={cn('flex shrink-0 items-center justify-between gap-4 pt-1', className)}>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <h1 className={cn('truncate', PAGE_STYLES.title)}>{title}</h1>
          {help ? <span className="inline-flex shrink-0 items-center">{help}</span> : null}
        </div>
        {description ? (
          <p className={PAGE_STYLES.description}>{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
