import { apiRequest, AUTH_TOKEN_STORAGE_KEY } from '@/api/client';

export type RoleCode = string;

export interface UserProfile {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  dept_id: string;
  role_code: RoleCode;
  permissions: string[];
  totp_enabled: boolean;
  recovery_codes_remaining: number;
  ssh_public_keys: string[];
  password_expires_in_days?: number | null;
}

export interface LoginPayload {
  username: string;
  password: string;
  totp_code?: string;
}

export interface LoginResponse {
  token: string;
  user: UserProfile | null;
  mfa_enroll_required?: boolean;
  enroll_ticket?: string | null;
  secret_base32?: string | null;
  otpauth_url?: string | null;
  password_change_required?: boolean;
  pwd_reset_ticket?: string | null;
  password_change_reason?: string | null;
}

export interface TotpSetupResponse {
  secret_base32: string;
  otpauth_url: string;
}

export interface TotpConfirmResponse {
  totp_enabled: boolean;
  recovery_codes: string[];
}

export interface TotpRegenerateResponse {
  recovery_codes: string[];
}

export interface TotpEnrollCompleteResponse {
  token: string;
  user: UserProfile;
  recovery_codes: string[];
}

export interface LoginSessionItem {
  id: string;
  client_ip: string;
  user_agent: string | null;
  created_at: string;
  last_active_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface PasskeyItem {
  id: string;
  passkey_name: string;
  created_at: string;
  last_used_at: string | null;
}

export const authApi = {
  login: async (payload: LoginPayload): Promise<LoginResponse> => {
    const res = await apiRequest<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.token && !res.mfa_enroll_required && !res.password_change_required) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, res.token);
    }
    return res;
  },
  logout: async (): Promise<void> => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } finally {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  },
  me: () => apiRequest<UserProfile>('/auth/me'),
  changePassword: (old_password: string, new_password: string) =>
    apiRequest('/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ old_password, new_password }),
    }),
  completeExpiredPasswordReset: async (
    pwd_reset_ticket: string,
    new_password: string,
  ): Promise<LoginResponse> => {
    const res = await apiRequest<LoginResponse>('/auth/password/expired-reset', {
      method: 'POST',
      body: JSON.stringify({ pwd_reset_ticket, new_password }),
    });
    if (res.token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, res.token);
    }
    return res;
  },
  updateSshKeys: (ssh_public_keys: string[]) =>
    apiRequest<{ ssh_public_keys: string[] }>('/auth/ssh-keys', {
      method: 'PUT',
      body: JSON.stringify({ ssh_public_keys }),
    }),
  setupTotp: () => apiRequest<TotpSetupResponse>('/auth/totp/setup', { method: 'POST' }),
  confirmTotp: (code: string) =>
    apiRequest<TotpConfirmResponse>('/auth/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disableTotp: (code: string) =>
    apiRequest<{ totp_enabled: boolean }>('/auth/totp/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  regenerateRecoveryCodes: (code: string) =>
    apiRequest<TotpRegenerateResponse>('/auth/totp/recovery-codes/regenerate', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  completeMfaEnroll: async (
    enroll_ticket: string,
    code: string,
  ): Promise<TotpEnrollCompleteResponse> => {
    const res = await apiRequest<TotpEnrollCompleteResponse>('/auth/totp/enroll-complete', {
      method: 'POST',
      body: JSON.stringify({ enroll_ticket, code }),
    });
    if (res.token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, res.token);
    }
    return res;
  },
  listLoginSessions: () => apiRequest<LoginSessionItem[]>('/auth/sessions'),
  revokeLoginSession: (id: string) =>
    apiRequest<{ ok: boolean }>(`/auth/sessions/${id}`, { method: 'DELETE' }),
  revokeOtherLoginSessions: () =>
    apiRequest<{ revoked: number }>('/auth/sessions/revoke-others', { method: 'POST' }),
  listPasskeys: () => apiRequest<PasskeyItem[]>('/auth/passkeys'),
  startPasskeyRegister: () =>
    apiRequest<{ challenge_id: string; options: unknown }>('/auth/passkeys/register/start', {
      method: 'POST',
    }),
  finishPasskeyRegister: (
    challenge_id: string,
    passkey_name: string,
    credential: Record<string, unknown>,
  ) =>
    apiRequest<PasskeyItem>('/auth/passkeys/register/finish', {
      method: 'POST',
      body: JSON.stringify({ challenge_id, passkey_name, credential }),
    }),
  deletePasskey: (id: string) =>
    apiRequest<{ ok: boolean }>(`/auth/passkeys/${id}`, { method: 'DELETE' }),
  startPasskeyLogin: (username?: string) =>
    apiRequest<{ challenge_id: string; options: unknown }>('/auth/passkeys/login/start', {
      method: 'POST',
      body: JSON.stringify({ username: username || undefined }),
    }),
  finishPasskeyLogin: async (
    challenge_id: string,
    credential: Record<string, unknown>,
  ): Promise<LoginResponse> => {
    const res = await apiRequest<LoginResponse>('/auth/passkeys/login/finish', {
      method: 'POST',
      body: JSON.stringify({ challenge_id, credential }),
    });
    if (res.token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, res.token);
    }
    return res;
  },
};
