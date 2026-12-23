//! TOTP 动态码生成与校验。

use hopfort_types::{DEFAULT_TOTP_DIGITS, DEFAULT_TOTP_ISSUER, DEFAULT_TOTP_STEP_SECS};
use rand::RngCore;
use rand::rngs::OsRng;
use sha2::{Digest, Sha256};
use totp_rs::{Algorithm, Secret, TOTP};
use zeroize::Zeroizing;

use crate::CryptoError;

const TOTP_SECRET_BYTES: usize = 20;
/// 应急恢复码字符集（剔除易混淆字符 0/O/1/I/L）
const RECOVERY_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// TOTP 绑定初始化信息。
#[derive(Debug)]
pub struct TotpSetup {
    pub secret_bytes: Zeroizing<Vec<u8>>,
    pub secret_base32: Zeroizing<String>,
    pub otpauth_url: String,
}

fn build_totp(secret_bytes: Vec<u8>, account_name: &str) -> Result<TOTP, CryptoError> {
    TOTP::new(
        Algorithm::SHA1,
        DEFAULT_TOTP_DIGITS,
        1,
        DEFAULT_TOTP_STEP_SECS,
        secret_bytes,
        Some(DEFAULT_TOTP_ISSUER.to_owned()),
        account_name.to_owned(),
    )
    .map_err(|e| CryptoError::TotpFailed(e.to_string()))
}

/// 为指定用户生成新的 TOTP 密钥与 `otpauth://` 绑定链接。
pub fn generate_totp_setup(account_name: &str) -> Result<TotpSetup, CryptoError> {
    let mut raw = vec![0u8; TOTP_SECRET_BYTES];
    OsRng.fill_bytes(&mut raw);
    let secret = Secret::Raw(raw);
    let bytes = secret
        .to_bytes()
        .map_err(|e| CryptoError::TotpFailed(e.to_string()))?;
    let base32 = secret.to_encoded().to_string();
    let totp = build_totp(bytes.clone(), account_name)?;
    let otpauth_url = totp.get_url();

    Ok(TotpSetup {
        secret_bytes: Zeroizing::new(bytes),
        secret_base32: Zeroizing::new(base32),
        otpauth_url,
    })
}

/// 校验用户输入的 6 位 TOTP 动态码（允许前后 1 个时间步长漂移）。
pub fn verify_totp_code(
    secret_bytes: &[u8],
    account_name: &str,
    code: &str,
) -> Result<bool, CryptoError> {
    let trimmed = code.trim();
    if trimmed.len() != DEFAULT_TOTP_DIGITS || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(false);
    }
    let totp = build_totp(secret_bytes.to_vec(), account_name)?;
    totp.check_current(trimmed)
        .map_err(|e| CryptoError::TotpFailed(e.to_string()))
}

/// 生成一组一次性 8 位应急恢复码（格式 `XXXX-XXXX`）。
pub fn generate_recovery_codes(count: usize) -> Vec<String> {
    let mut codes = Vec::with_capacity(count);
    let mut buf = [0u8; 8];
    for _ in 0..count {
        OsRng.fill_bytes(&mut buf);
        let chars: Vec<char> = buf
            .iter()
            .map(|b| RECOVERY_ALPHABET[(*b as usize) % RECOVERY_ALPHABET.len()] as char)
            .collect();
        let left: String = chars[..4].iter().collect();
        let right: String = chars[4..].iter().collect();
        codes.push(format!("{left}-{right}"));
    }
    codes
}

fn normalize_recovery_code(input: &str) -> String {
    input
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// 计算加盐 SHA-256 恢复码哈希（数据库中永不落明文）。
pub fn hash_recovery_code(salt: &str, code: &str) -> String {
    let normalized = normalize_recovery_code(code);
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update(b":");
    hasher.update(normalized.as_bytes());
    hex::encode(hasher.finalize())
}

/// 校验并原子消费匹配的一次性应急恢复码（命中时从哈希集合中移除）。
pub fn verify_and_consume_recovery_code(
    stored_hashes: &mut Vec<String>,
    salt: &str,
    input: &str,
) -> bool {
    let normalized = normalize_recovery_code(input);
    if normalized.len() != 8 {
        return false;
    }
    let candidate = hash_recovery_code(salt, &normalized);
    if let Some(pos) = stored_hashes.iter().position(|h| h == &candidate) {
        stored_hashes.remove(pos);
        true
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totp_generate_and_verify_current_code() -> Result<(), CryptoError> {
        let setup = generate_totp_setup("admin")?;
        assert!(setup.otpauth_url.starts_with("otpauth://totp/"));

        let totp = build_totp(setup.secret_bytes.to_vec(), "admin")?;
        let current = totp
            .generate_current()
            .map_err(|e| CryptoError::TotpFailed(e.to_string()))?;

        assert!(verify_totp_code(&setup.secret_bytes, "admin", &current)?);
        assert!(!verify_totp_code(&setup.secret_bytes, "admin", "000000")?);
        assert!(!verify_totp_code(&setup.secret_bytes, "admin", "abc")?);
        Ok(())
    }
}
