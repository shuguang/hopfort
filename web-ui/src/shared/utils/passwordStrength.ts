const QWERTY_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'] as const;

/** 检测是否包含 4 位及以上连续重复、递增/递减字符或 QWERTY 键盘顺子 */
function hasWeakSequence(password: string): boolean {
  const lower = password.toLowerCase();
  if (lower.length < 4) return false;
  for (let i = 0; i <= lower.length - 4; i += 1) {
    const seg = lower.slice(i, i + 4);
    if (seg[0] === seg[1] && seg[1] === seg[2] && seg[2] === seg[3]) {
      return true;
    }
    if (/^[a-z0-9]{4}$/.test(seg)) {
      const c0 = seg.charCodeAt(0);
      const c1 = seg.charCodeAt(1);
      const c2 = seg.charCodeAt(2);
      const c3 = seg.charCodeAt(3);
      if (
        (c1 - c0 === 1 && c2 - c1 === 1 && c3 - c2 === 1) ||
        (c1 - c0 === -1 && c2 - c1 === -1 && c3 - c2 === -1)
      ) {
        return true;
      }
    }
    const rev = seg.split('').reverse().join('');
    if (QWERTY_ROWS.some((row) => row.includes(seg) || row.includes(rev))) {
      return true;
    }
  }
  return false;
}

export interface PasswordPolicyRule {
  minLen: number;
  requireComplex: boolean;
}

export interface PasswordStrengthResult {
  /** 0 = 未输入, 1 = 弱, 2 = 中, 3 = 强, 4 = 极强 */
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  valid: boolean;
  errorMessage?: string;
  meetsLength: boolean;
  meetsCharKinds: boolean;
  noUsername: boolean;
  noWeakSequence: boolean;
}

export function evaluatePasswordStrength(
  password: string,
  policy: PasswordPolicyRule,
  fieldLabel = '密码',
  username?: string,
): PasswordStrengthResult {
  const minLen = Math.max(8, policy.minLen || 8);
  if (!password) {
    return {
      score: 0,
      label: '',
      valid: false,
      errorMessage: `${fieldLabel}长度不能少于 ${minLen} 位`,
      meetsLength: false,
      meetsCharKinds: false,
      noUsername: true,
      noWeakSequence: true,
    };
  }

  const len = Array.from(password).length;
  const meetsLength = len >= minLen;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(password);
  const charKinds =
    Number(hasUpper) + Number(hasLower) + Number(hasDigit) + Number(hasSpecial);
  const meetsCharKinds = charKinds >= 3;

  const cleanUser = (username ?? '').trim().toLowerCase();
  const containsUsername = cleanUser.length >= 3 && password.toLowerCase().includes(cleanUser);
  const noUsername = !containsUsername;
  const noWeakSequence = !hasWeakSequence(password);

  let score: 0 | 1 | 2 | 3 | 4 = 1;
  if (!meetsLength || containsUsername || !noWeakSequence) {
    score = 1;
  } else if (charKinds === 1) {
    score = 1;
  } else if (charKinds === 2) {
    score = 2;
  } else if (charKinds === 3) {
    score = len >= Math.max(minLen + 4, 12) ? 4 : 3;
  } else {
    score = len >= Math.max(minLen + 2, 10) ? 4 : 3;
  }

  const labelMap: Record<0 | 1 | 2 | 3 | 4, string> = {
    0: '',
    1: '弱',
    2: '中',
    3: '强',
    4: '极强',
  };

  let errorMessage: string | undefined;
  if (!meetsLength) {
    errorMessage = `${fieldLabel}长度不能少于 ${minLen} 位`;
  } else if (policy.requireComplex) {
    if (!meetsCharKinds) {
      errorMessage = `${fieldLabel}需至少包含大写字母、小写字母、数字、特殊字符中的 3 种`;
    } else if (!noUsername) {
      errorMessage = `${fieldLabel}不能包含用户名`;
    } else if (!noWeakSequence) {
      errorMessage = `${fieldLabel}不能包含 4 位及以上连续重复、递增/递减或键盘顺子字符`;
    }
  }

  return {
    score,
    label: labelMap[score],
    valid: !errorMessage,
    errorMessage,
    meetsLength,
    meetsCharKinds,
    noUsername,
    noWeakSequence,
  };
}
