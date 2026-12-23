import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import {
  AccessPolicyDialog,
  type AccessPolicyPreset,
  type PolicyAssetGroupOption,
  type PolicyAssetOption,
  type PolicyCmdGroupOption,
  type PolicyDeptOption,
  type PolicyGroupOption,
  type PolicyUserOption,
} from '@/features/policies/components/AccessPolicyDialog';

export interface QuickPolicyModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 上下文预填：从用户/用户组/部门/资产入口点开时自动带入 */
  preset?: AccessPolicyPreset & {
    defaultAccount?: string;
  };
}

/**
 * 上下文一键授权弹窗：直接复用新版四步联动 AccessPolicyDialog，全站授权交互 100% 统一。
 */
export function QuickPolicyModal({ open, onOpenChange, preset }: QuickPolicyModalProps) {
  const { data: users = [] } = useQuery({
    queryKey: ['iam', 'users'],
    enabled: open,
    queryFn: () => apiRequest<PolicyUserOption[]>('/iam/users'),
  });
  const { data: userGroups = [] } = useQuery({
    queryKey: ['iam', 'groups'],
    enabled: open,
    queryFn: () => apiRequest<PolicyGroupOption[]>('/iam/groups'),
  });
  const { data: depts = [] } = useQuery({
    queryKey: ['iam', 'depts'],
    enabled: open,
    queryFn: () => apiRequest<PolicyDeptOption[]>('/iam/depts'),
  });
  const { data: assets = [] } = useQuery({
    queryKey: ['assets'],
    enabled: open,
    queryFn: () => apiRequest<PolicyAssetOption[]>('/assets'),
  });
  const { data: assetGroups = [] } = useQuery({
    queryKey: ['asset-groups'],
    enabled: open,
    queryFn: () => apiRequest<PolicyAssetGroupOption[]>('/asset-groups'),
  });
  const { data: cmdGroups = [] } = useQuery({
    queryKey: ['policies', 'cmd-groups'],
    enabled: open,
    queryFn: () => apiRequest<PolicyCmdGroupOption[]>('/policies/cmd-groups'),
  });

  return (
    <AccessPolicyDialog
      open={open}
      onOpenChange={onOpenChange}
      editingPolicy={null}
      preset={preset}
      users={users}
      userGroups={userGroups}
      depts={depts}
      assets={assets}
      assetGroups={assetGroups}
      cmdGroups={cmdGroups}
    />
  );
}
