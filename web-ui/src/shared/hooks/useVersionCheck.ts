import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { apiRequest } from '@/api/client';

export interface VersionCheckResponse {
  current_version: string;
  latest_version: string | null;
  has_update: boolean;
  published_at: string | null;
  release_url: string;
  release_notes: string | null;
  upgrade_cmd: string;
  checked_at: string | null;
  check_status: 'PENDING' | 'OK' | 'UNAVAILABLE' | string;
  message: string | null;
}

export const VERSION_CHECK_QUERY_KEY = ['system', 'version-check'] as const;

const VERSION_CHECK_STALE_MS = 30 * 60 * 1000;
const VERSION_CHECK_PENDING_POLL_MS = 15 * 1000;

export function useVersionCheck(enabled = true) {
  const queryClient = useQueryClient();
  const [checkingForce, setCheckingForce] = React.useState(false);

  const query = useQuery<VersionCheckResponse>({
    queryKey: VERSION_CHECK_QUERY_KEY,
    queryFn: () => apiRequest<VersionCheckResponse>('/settings/version-check'),
    enabled,
    staleTime: VERSION_CHECK_STALE_MS,
    refetchInterval: (q) =>
      q.state.data?.check_status === 'PENDING' ? VERSION_CHECK_PENDING_POLL_MS : false,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const checkNow = React.useCallback(async () => {
    setCheckingForce(true);
    try {
      const fresh = await apiRequest<VersionCheckResponse>('/settings/version-check?force=true');
      queryClient.setQueryData(VERSION_CHECK_QUERY_KEY, fresh);
      return fresh;
    } finally {
      setCheckingForce(false);
    }
  }, [queryClient]);

  return {
    ...query,
    checkingForce,
    checkNow,
  };
}

