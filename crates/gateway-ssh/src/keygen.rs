//! SSH 密钥对在线生成与私钥公钥提取（基于 russh::keys 标准 OpenSSH 格式）。

use hopfort_types::{
    DEFAULT_SSH_KEY_COMMENT, SSH_KEY_ALG_ED25519, SSH_KEY_ALG_RSA_2048, SSH_KEY_ALG_RSA_4096,
};
use russh::keys::ssh_key::private::{KeypairData, RsaKeypair};
use russh::keys::ssh_key::{HashAlg, LineEnding};
use russh::keys::{Algorithm, PrivateKey, decode_secret_key};

use crate::SshGatewayError;

#[derive(Debug, Clone)]
pub struct GeneratedSshKeypair {
    pub algorithm: String,
    pub private_key: String,
    pub public_key: String,
    pub fingerprint: String,
}

/// 生成标准 OpenSSH 密钥对（支持 Ed25519 / RSA 2048 / RSA 4096）。
pub fn generate_ssh_keypair(
    algorithm: &str,
    comment: Option<&str>,
) -> Result<GeneratedSshKeypair, SshGatewayError> {
    let alg_upper = algorithm.trim().to_ascii_uppercase();
    let comment_str = comment
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_SSH_KEY_COMMENT);

    let (normalized_alg, mut key) = match alg_upper.as_str() {
        "" | SSH_KEY_ALG_ED25519 => {
            let k = PrivateKey::random(&mut rand::rngs::OsRng, Algorithm::Ed25519)
                .map_err(|e| SshGatewayError::Ssh(format!("生成 Ed25519 密钥失败: {e}")))?;
            (SSH_KEY_ALG_ED25519, k)
        }
        SSH_KEY_ALG_RSA_2048 => {
            let rsa = RsaKeypair::random(&mut rand::rngs::OsRng, 2048)
                .map_err(|e| SshGatewayError::Ssh(format!("生成 RSA 2048 密钥失败: {e}")))?;
            let k = PrivateKey::new(KeypairData::Rsa(rsa), comment_str)
                .map_err(|e| SshGatewayError::Ssh(format!("封装 RSA 2048 密钥失败: {e}")))?;
            (SSH_KEY_ALG_RSA_2048, k)
        }
        SSH_KEY_ALG_RSA_4096 => {
            let rsa = RsaKeypair::random(&mut rand::rngs::OsRng, 4096)
                .map_err(|e| SshGatewayError::Ssh(format!("生成 RSA 4096 密钥失败: {e}")))?;
            let k = PrivateKey::new(KeypairData::Rsa(rsa), comment_str)
                .map_err(|e| SshGatewayError::Ssh(format!("封装 RSA 4096 密钥失败: {e}")))?;
            (SSH_KEY_ALG_RSA_4096, k)
        }
        other => {
            return Err(SshGatewayError::Ssh(format!(
                "不支持的密钥算法: {other}（支持 ED25519 / RSA_2048 / RSA_4096）"
            )));
        }
    };

    key.set_comment(comment_str);

    let private_key = key
        .to_openssh(LineEnding::LF)
        .map_err(|e| SshGatewayError::Ssh(format!("导出 OpenSSH 私钥失败: {e}")))?
        .to_string();
    let public_key = key
        .public_key()
        .to_openssh()
        .map_err(|e| SshGatewayError::Ssh(format!("导出 OpenSSH 公钥失败: {e}")))?;
    let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();

    Ok(GeneratedSshKeypair {
        algorithm: normalized_alg.to_owned(),
        private_key,
        public_key,
        fingerprint,
    })
}

/// 校验导入/粘贴的 SSH 私钥并提取对应的 OpenSSH 公钥字符串。
pub fn extract_ssh_public_key(
    pem: &str,
    passphrase: Option<&str>,
) -> Result<String, SshGatewayError> {
    let key = decode_secret_key(pem.trim(), passphrase)
        .map_err(|e| SshGatewayError::Ssh(format!("SSH 私钥格式无效或口令不正确: {e}")))?;
    key.public_key()
        .to_openssh()
        .map_err(|e| SshGatewayError::Ssh(format!("提取 SSH 公钥失败: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_and_extracts_ed25519_keypair() {
        let pair = generate_ssh_keypair(SSH_KEY_ALG_ED25519, Some("ops@hopfort")).unwrap();
        assert!(pair.private_key.contains("BEGIN OPENSSH PRIVATE KEY"));
        assert!(pair.public_key.starts_with("ssh-ed25519 "));
        assert!(pair.public_key.ends_with("ops@hopfort"));
        assert!(pair.fingerprint.starts_with("SHA256:"));

        let extracted = extract_ssh_public_key(&pair.private_key, None).unwrap();
        assert_eq!(extracted, pair.public_key);
    }

    #[test]
    fn generates_and_extracts_rsa2048_keypair() {
        let pair = generate_ssh_keypair(SSH_KEY_ALG_RSA_2048, None).unwrap();
        assert!(pair.private_key.contains("BEGIN OPENSSH PRIVATE KEY"));
        assert!(pair.public_key.starts_with("ssh-rsa "));

        let extracted = extract_ssh_public_key(&pair.private_key, None).unwrap();
        assert_eq!(extracted, pair.public_key);
    }
}

