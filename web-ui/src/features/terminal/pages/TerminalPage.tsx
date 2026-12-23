import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { apiRequest } from '@/api/client';
import { SshTerminalPane } from '@/features/terminal/components/SshTerminalPane';
import { APP_NAME } from '@/shared/constants/defaults';
import type { UserAssetGrant } from '@/shared/types/workbench';

export function TerminalPage() {
  const [params] = useSearchParams();
  const assetId = params.get('asset_id') ?? '';
  const assetName = params.get('asset_name') ?? 'SSH Terminal';
  const account = params.get('account') ?? 'root';

  const { data: grants = [] } = useQuery({
    queryKey: ['workbench', 'assets'],
    queryFn: () => apiRequest<UserAssetGrant[]>('/workbench/assets'),
  });
  const grant = React.useMemo(
    () => grants.find((g) => g.asset_id === assetId),
    [grants, assetId],
  );

  React.useEffect(() => {
    document.title = `${assetName} (${account}) · SSH - ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [assetName, account]);

  return (
    <div className="h-screen w-screen overflow-hidden">
      <SshTerminalPane
        assetId={assetId}
        assetName={assetName}
        account={account}
        capabilities={grant?.capabilities}
      />
    </div>
  );
}
