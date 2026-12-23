//! KEK / DEK 双层 AES-256-GCM 信封加密与 Zeroizing 内存保护。

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use hopfort_types::DEFAULT_MASTER_KEY_BYTES;
use rand::RngCore;
use rand::rngs::OsRng;
use zeroize::{Zeroize, Zeroizing};

use crate::CryptoError;

const AES_GCM_NONCE_BYTES: usize = 12;

/// 落盘存储的信封密文结构，对应 `tb_vault_credentials` 字段。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncryptedEnvelope {
    pub encrypted_dek: Vec<u8>,
    pub dek_nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
    pub payload_nonce: Vec<u8>,
}

/// 使用主密钥（KEK）执行双层信封加解密。
pub struct EnvelopeCipher {
    kek: Zeroizing<[u8; DEFAULT_MASTER_KEY_BYTES]>,
}

impl EnvelopeCipher {
    /// 从原始 32 字节主密钥构造。
    pub fn from_bytes(key: &[u8]) -> Result<Self, CryptoError> {
        if key.len() != DEFAULT_MASTER_KEY_BYTES {
            return Err(CryptoError::InvalidKeyLength {
                expected: DEFAULT_MASTER_KEY_BYTES,
                actual: key.len(),
            });
        }
        let mut buf = [0u8; DEFAULT_MASTER_KEY_BYTES];
        buf.copy_from_slice(key);
        Ok(Self {
            kek: Zeroizing::new(buf),
        })
    }

    /// 从 Base64 编码的 32 字节主密钥构造。
    pub fn from_base64(encoded: &str) -> Result<Self, CryptoError> {
        let raw = Zeroizing::new(
            STANDARD
                .decode(encoded.trim())
                .map_err(|_| CryptoError::InvalidBase64)?,
        );
        Self::from_bytes(&raw)
    }

    /// 生成随机 256 位 DEK，加密明文并用 KEK 包裹 DEK。
    pub fn encrypt(&self, plaintext: &[u8]) -> Result<EncryptedEnvelope, CryptoError> {
        let mut dek = Zeroizing::new([0u8; DEFAULT_MASTER_KEY_BYTES]);
        OsRng.fill_bytes(dek.as_mut());

        let mut payload_nonce = [0u8; AES_GCM_NONCE_BYTES];
        OsRng.fill_bytes(&mut payload_nonce);

        let data_cipher =
            Aes256Gcm::new_from_slice(dek.as_ref()).map_err(|_| CryptoError::EncryptFailed)?;
        let ciphertext = data_cipher
            .encrypt(Nonce::from_slice(&payload_nonce), plaintext)
            .map_err(|_| CryptoError::EncryptFailed)?;

        let mut dek_nonce = [0u8; AES_GCM_NONCE_BYTES];
        OsRng.fill_bytes(&mut dek_nonce);

        let kek_cipher =
            Aes256Gcm::new_from_slice(self.kek.as_ref()).map_err(|_| CryptoError::EncryptFailed)?;
        let encrypted_dek = kek_cipher
            .encrypt(Nonce::from_slice(&dek_nonce), dek.as_ref())
            .map_err(|_| CryptoError::EncryptFailed)?;

        Ok(EncryptedEnvelope {
            encrypted_dek,
            dek_nonce: dek_nonce.to_vec(),
            ciphertext,
            payload_nonce: payload_nonce.to_vec(),
        })
    }

    /// 解开信封，返回带自动清零保护的明文字节。
    pub fn decrypt(&self, envelope: &EncryptedEnvelope) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
        if envelope.dek_nonce.len() != AES_GCM_NONCE_BYTES {
            return Err(CryptoError::InvalidNonceLength {
                expected: AES_GCM_NONCE_BYTES,
                actual: envelope.dek_nonce.len(),
            });
        }
        if envelope.payload_nonce.len() != AES_GCM_NONCE_BYTES {
            return Err(CryptoError::InvalidNonceLength {
                expected: AES_GCM_NONCE_BYTES,
                actual: envelope.payload_nonce.len(),
            });
        }

        let kek_cipher =
            Aes256Gcm::new_from_slice(self.kek.as_ref()).map_err(|_| CryptoError::DecryptFailed)?;
        let mut dek = Zeroizing::new(
            kek_cipher
                .decrypt(
                    Nonce::from_slice(&envelope.dek_nonce),
                    envelope.encrypted_dek.as_ref(),
                )
                .map_err(|_| CryptoError::DecryptFailed)?,
        );

        let data_cipher =
            Aes256Gcm::new_from_slice(dek.as_ref()).map_err(|_| CryptoError::DecryptFailed)?;
        let plaintext = data_cipher
            .decrypt(
                Nonce::from_slice(&envelope.payload_nonce),
                envelope.ciphertext.as_ref(),
            )
            .map_err(|_| CryptoError::DecryptFailed)?;

        dek.zeroize();
        Ok(Zeroizing::new(plaintext))
    }

    /// 单层 AES-256-GCM 打包（用于 TOTP 密钥等短字段，输出 `nonce(12B) || ciphertext`）。
    pub fn seal_compact(&self, plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        let mut nonce = [0u8; AES_GCM_NONCE_BYTES];
        OsRng.fill_bytes(&mut nonce);
        let cipher =
            Aes256Gcm::new_from_slice(self.kek.as_ref()).map_err(|_| CryptoError::EncryptFailed)?;
        let mut ct = cipher
            .encrypt(Nonce::from_slice(&nonce), plaintext)
            .map_err(|_| CryptoError::EncryptFailed)?;
        let mut out = Vec::with_capacity(AES_GCM_NONCE_BYTES + ct.len());
        out.extend_from_slice(&nonce);
        out.append(&mut ct);
        Ok(out)
    }

    /// 解开 `seal_compact` 生成的紧凑密文。
    pub fn open_compact(&self, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
        if sealed.len() <= AES_GCM_NONCE_BYTES {
            return Err(CryptoError::DecryptFailed);
        }
        let (nonce, ct) = sealed.split_at(AES_GCM_NONCE_BYTES);
        let cipher =
            Aes256Gcm::new_from_slice(self.kek.as_ref()).map_err(|_| CryptoError::DecryptFailed)?;
        let pt = cipher
            .decrypt(Nonce::from_slice(nonce), ct)
            .map_err(|_| CryptoError::DecryptFailed)?;
        Ok(Zeroizing::new(pt))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_key(byte: u8) -> [u8; DEFAULT_MASTER_KEY_BYTES] {
        [byte; DEFAULT_MASTER_KEY_BYTES]
    }

    #[test]
    fn envelope_roundtrip_and_wrong_key_reject() -> Result<(), CryptoError> {
        let cipher = EnvelopeCipher::from_bytes(&sample_key(0x42))?;
        let secret = b"super-secret-ssh-private-key";

        let env = cipher.encrypt(secret)?;
        assert_ne!(env.ciphertext, secret);

        let decrypted = cipher.decrypt(&env)?;
        assert_eq!(decrypted.as_slice(), secret);

        let wrong_cipher = EnvelopeCipher::from_bytes(&sample_key(0x99))?;
        assert!(matches!(
            wrong_cipher.decrypt(&env),
            Err(CryptoError::DecryptFailed)
        ));
        Ok(())
    }

    #[test]
    fn compact_seal_roundtrip_and_base64_init() -> Result<(), CryptoError> {
        let encoded = STANDARD.encode(sample_key(0x11));
        let cipher = EnvelopeCipher::from_base64(&encoded)?;
        let sealed = cipher.seal_compact(b"totp-secret")?;
        let opened = cipher.open_compact(&sealed)?;
        assert_eq!(opened.as_slice(), b"totp-secret");
        Ok(())
    }

    #[test]
    fn invalid_key_length_rejected() {
        assert!(matches!(
            EnvelopeCipher::from_bytes(&[1, 2, 3]),
            Err(CryptoError::InvalidKeyLength { .. })
        ));
    }
}
