//! KEK/DEK 信封加密、Argon2id 密码哈希与 TOTP 动态码基础能力。

pub mod envelope;
pub mod password;
pub mod totp;

use thiserror::Error;

pub use envelope::{EncryptedEnvelope, EnvelopeCipher};
pub use password::{hash_password, verify_password};
pub use totp::{
    TotpSetup, generate_recovery_codes, generate_totp_setup, hash_recovery_code,
    verify_and_consume_recovery_code, verify_totp_code,
};

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("Invalid master key length: expected {expected} bytes, got {actual}")]
    InvalidKeyLength { expected: usize, actual: usize },
    #[error("Invalid base64 key encoding")]
    InvalidBase64,
    #[error("Invalid nonce length: expected {expected} bytes, got {actual}")]
    InvalidNonceLength { expected: usize, actual: usize },
    #[error("Encryption failed")]
    EncryptFailed,
    #[error("Decryption failed")]
    DecryptFailed,
    #[error("Password hashing failed")]
    HashFailed,
    #[error("TOTP operation failed: {0}")]
    TotpFailed(String),
}
