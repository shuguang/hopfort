//! Argon2id 密码哈希与校验。

use argon2::password_hash::SaltString;
use argon2::password_hash::rand_core::OsRng;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};

use crate::CryptoError;

/// 生成 Argon2id PHC 字符串哈希。
pub fn hash_password(password: &str) -> Result<String, CryptoError> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    let hash = argon2
        .hash_password(password.as_bytes(), &salt)
        .map_err(|_| CryptoError::HashFailed)?;
    Ok(hash.to_string())
}

/// 恒定时间校验明文密码与 Argon2id 哈希是否匹配。
pub fn verify_password(password: &str, phc_hash: &str) -> Result<bool, CryptoError> {
    let parsed = PasswordHash::new(phc_hash).map_err(|_| CryptoError::HashFailed)?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2id_hash_and_verify() -> Result<(), CryptoError> {
        let hashed = hash_password("HopFort#2026")?;
        assert!(verify_password("HopFort#2026", &hashed)?);
        assert!(!verify_password("WrongPassword", &hashed)?);
        Ok(())
    }
}
