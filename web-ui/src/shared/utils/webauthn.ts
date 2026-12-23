/**
 * 标准 WebAuthn / Passkey (FIDO2) 浏览器工具函数（Base64URL ↔ ArrayBuffer 编解码，与 webauthn-rs 协议完全对齐）。
 */

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = window.atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function isPasskeyBrowserSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined';
}

export function isLoopbackIpHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

/** 判断当前主机名是否为纯 IP 地址（IPv4 或 IPv6），WebAuthn 规范要求 RP ID 必须为合法域名或 localhost */
export function isIpAddressHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (host.includes(':')) return true;
  return false;
}

export interface PasskeyUnavailableReason {
  title: string;
  description: string;
  canSwitchLocalhost?: boolean;
}

/** 返回当前访问环境无法启用 Passkey 的明确原因；可用时返回 null */
export function getPasskeyUnavailableReason(): PasskeyUnavailableReason | null {
  if (typeof window === 'undefined') return null;
  if (isLoopbackIpHost()) {
    return {
      title: `当前正通过回环 IP（${window.location.hostname}）访问`,
      description:
        '浏览器 WebAuthn 安全规范不允许将纯 IP 作为 Passkey 绑定主体，请切换为 localhost 或 HTTPS 域名后再绑定。',
      canSwitchLocalhost: true,
    };
  }
  const isLocalhost = window.location.hostname === 'localhost';
  const isHttps = window.location.protocol === 'https:';
  if (!isHttps && !isLocalhost) {
    return {
      title: '当前为 HTTP 非安全访问，无法启用 Passkey',
      description:
        'W3C WebAuthn / FIDO2 浏览器规范强制要求必须通过「HTTPS + 域名」访问（不支持纯 HTTP 或纯 IP 地址，仅本机开发允许 localhost）。请配置受信任的 HTTPS 域名后再绑定。',
    };
  }
  if (isIpAddressHost()) {
    return {
      title: `当前通过纯 IP（${window.location.hostname}）访问，无法启用 Passkey`,
      description:
        'W3C WebAuthn / FIDO2 浏览器规范不允许纯 IP 地址作为凭证主体，请绑定域名并通过 HTTPS 域名访问后再添加 Passkey。',
    };
  }
  if (!isPasskeyBrowserSupported()) {
    return {
      title: '当前浏览器不支持 Passkey（WebAuthn）',
      description: '请使用新版 Chrome、Edge、Safari 或 Firefox 浏览器访问后再绑定。',
    };
  }
  return null;
}

export function buildLocalhostEquivalentUrl(): string {
  const { protocol, port, pathname, search, hash } = window.location;
  const portSuffix = port ? `:${port}` : '';
  return `${protocol}//localhost${portSuffix}${pathname}${search}${hash}`;
}

export function suggestDefaultPasskeyName(): string {
  const ua = navigator.userAgent;
  const os = ua.includes('Mac OS X')
    ? 'Mac Touch ID'
    : ua.includes('Windows')
      ? 'Windows Hello'
      : ua.includes('iPhone') || ua.includes('iPad')
        ? 'iPhone / iPad'
        : ua.includes('Android')
          ? 'Android Passkey'
          : '本机 Passkey';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : '';
  return browser ? `${os} (${browser})` : os;
}

interface RawCreationOptions {
  publicKey: {
    challenge: string;
    rp: PublicKeyCredentialRpEntity;
    user: {
      id: string;
      name: string;
      displayName: string;
    };
    pubKeyCredParams: PublicKeyCredentialParameters[];
    timeout?: number;
    excludeCredentials?: Array<{
      id: string;
      type: PublicKeyCredentialType;
      transports?: AuthenticatorTransport[];
    }>;
    authenticatorSelection?: AuthenticatorSelectionCriteria;
    attestation?: AttestationConveyancePreference;
    extensions?: AuthenticationExtensionsClientInputs;
  };
}

interface RawRequestOptions {
  publicKey: {
    challenge: string;
    timeout?: number;
    rpId?: string;
    allowCredentials?: Array<{
      id: string;
      type: PublicKeyCredentialType;
      transports?: AuthenticatorTransport[];
    }>;
    userVerification?: UserVerificationRequirement;
    extensions?: AuthenticationExtensionsClientInputs;
  };
}

export async function runPasskeyRegistration(rawOptions: unknown): Promise<Record<string, unknown>> {
  const opts = rawOptions as RawCreationOptions;
  const publicKey: PublicKeyCredentialCreationOptions = {
    ...opts.publicKey,
    challenge: base64UrlToBuffer(opts.publicKey.challenge),
    user: {
      ...opts.publicKey.user,
      id: base64UrlToBuffer(opts.publicKey.user.id),
    },
    excludeCredentials: opts.publicKey.excludeCredentials?.map((c) => ({
      ...c,
      id: base64UrlToBuffer(c.id),
    })),
  };

  const cred = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential | null;
  if (!cred) {
    throw new Error('未获取到 Passkey 凭证，可能已取消验证');
  }
  const resp = cred.response as AuthenticatorAttestationResponse;
  const transports =
    typeof resp.getTransports === 'function' ? resp.getTransports() : undefined;

  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    response: {
      attestationObject: bufferToBase64Url(resp.attestationObject),
      clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
      ...(transports ? { transports } : {}),
    },
    extensions: cred.getClientExtensionResults(),
  };
}

export async function runPasskeyAuthentication(
  rawOptions: unknown,
): Promise<Record<string, unknown>> {
  const opts = rawOptions as RawRequestOptions;
  const publicKey: PublicKeyCredentialRequestOptions = {
    ...opts.publicKey,
    challenge: base64UrlToBuffer(opts.publicKey.challenge),
    allowCredentials: opts.publicKey.allowCredentials?.map((c) => ({
      ...c,
      id: base64UrlToBuffer(c.id),
    })),
  };

  const cred = (await navigator.credentials.get({
    publicKey,
  })) as PublicKeyCredential | null;
  if (!cred) {
    throw new Error('未完成 Passkey 验证，可能已取消操作');
  }
  const resp = cred.response as AuthenticatorAssertionResponse;

  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: bufferToBase64Url(resp.authenticatorData),
      clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
      signature: bufferToBase64Url(resp.signature),
      userHandle:
        resp.userHandle && resp.userHandle.byteLength > 0
          ? bufferToBase64Url(resp.userHandle)
          : null,
    },
    extensions: cred.getClientExtensionResults(),
  };
}

