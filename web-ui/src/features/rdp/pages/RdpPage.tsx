import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { RdpSessionPane } from '@/features/rdp/components/RdpSessionPane';
import { APP_NAME } from '@/shared/constants/defaults';

export function RdpPage() {
  const [params] = useSearchParams();
  const assetId = params.get('asset_id') ?? '';
  const assetName = params.get('asset_name') ?? 'Windows RDP';
  const account = params.get('account') ?? 'Administrator';
  const rawProto = (params.get('protocol') ?? 'RDP').toUpperCase();
  const protocol: 'RDP' | 'VNC' | 'TELNET' =
    rawProto === 'VNC' || rawProto === 'TELNET' ? rawProto : 'RDP';

  React.useEffect(() => {
    document.title = `${assetName} (${account}) · ${protocol} - ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [assetName, account, protocol]);

  return (
    <div className="h-screen w-screen overflow-hidden">
      <RdpSessionPane
        assetId={assetId}
        assetName={assetName}
        protocol={protocol}
        account={account}
      />
    </div>
  );
}
