import { apiRequest } from '@/api/client';

export type WsTicketChannel = 'SSH' | 'RDP' | 'METRICS' | 'WATCH_SSH' | 'WATCH_RDP';

export interface IssueWsTicketRequest {
  channel: WsTicketChannel;
  asset_id?: string;
  account?: string;
  session_id?: string;
}

export interface IssueWsTicketResponse {
  ticket: string;
  expires_in_secs: number;
}

/**
 * 申请一次性短期 WebSocket 建连票据（30 秒过期、用完即焚、服务端绑定资产/账号或会话），
 * 避免在 WebSocket URL 查询参数中暴露长效 JWT 或目标账号。
 */
export async function issueWsTicket(req: IssueWsTicketRequest): Promise<string> {
  const res = await apiRequest<IssueWsTicketResponse>('/sessions/ws-ticket', {
    method: 'POST',
    body: JSON.stringify(req),
  });
  return res.ticket;
}

