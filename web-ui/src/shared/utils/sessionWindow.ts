export function buildAccessConsoleUrl(
  assetId?: string,
  account?: string,
  options?: { pure?: boolean },
): string {
  if (!assetId) return '/access';
  const query = new URLSearchParams({ asset_id: assetId });
  if (account) query.set('account', account);
  if (options?.pure) query.set('pure', '1');
  return `/access?${query.toString()}`;
}

export function buildTerminalUrl(assetId: string, assetName: string, account: string): string {
  const query = new URLSearchParams({
    asset_id: assetId,
    asset_name: assetName,
    account,
  });
  return `/terminal?${query.toString()}`;
}

export function buildRdpUrl(assetId: string, assetName: string, account: string): string {
  const query = new URLSearchParams({
    asset_id: assetId,
    asset_name: assetName,
    account,
  });
  return `/rdp?${query.toString()}`;
}

export function buildWatchUrl(
  sessionId: string,
  sessionCode: string,
  assetName: string,
  protocol: string,
): string {
  const query = new URLSearchParams({
    session_id: sessionId,
    session_code: sessionCode,
    asset_name: assetName,
    protocol,
  });
  return `/watch?${query.toString()}`;
}

export interface ReplayWindowParams {
  sessionId: string;
  sessionCode?: string;
  protocol: 'SSH' | 'RDP';
  username?: string;
  assetName?: string;
  accountName?: string;
  startedAt?: string;
  endedAt?: string | null;
  seekMs?: number;
}

export function buildReplayUrl(params: ReplayWindowParams): string {
  const query = new URLSearchParams({
    session_id: params.sessionId,
    protocol: params.protocol,
  });
  if (params.sessionCode) query.set('session_code', params.sessionCode);
  if (params.username) query.set('username', params.username);
  if (params.assetName) query.set('asset_name', params.assetName);
  if (params.accountName) query.set('account_name', params.accountName);
  if (params.startedAt) query.set('started_at', params.startedAt);
  if (params.endedAt) query.set('ended_at', params.endedAt);
  if (params.seekMs && params.seekMs > 0) query.set('seek_ms', String(params.seekMs));
  return `/replay?${query.toString()}`;
}

export function openSessionWindow(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

