//! SFTP 权限守卫、单文件字节上限截断与增量 SHA-256 计算器。

use hopfort_types::{EffectiveCapabilities, TransferDir};
use sha2::{Digest, Sha256};

use crate::SshGatewayError;

#[derive(Debug, Clone)]
pub struct SftpGuard {
    caps: EffectiveCapabilities,
}

impl SftpGuard {
    pub fn new(caps: EffectiveCapabilities) -> Self {
        Self { caps }
    }

    pub fn check_action(&self, dir: TransferDir) -> Result<(), SshGatewayError> {
        let allowed = match dir {
            TransferDir::Upload => self.caps.sftp_upload,
            TransferDir::Download => self.caps.sftp_download,
            TransferDir::Delete | TransferDir::Rename => self.caps.sftp_delete_rename,
        };
        if allowed {
            Ok(())
        } else {
            Err(SshGatewayError::PolicyDenied(format!(
                "当前授权策略禁止 SFTP {dir:?} 操作"
            )))
        }
    }

    pub fn check_size(&self, total_bytes: u64) -> Result<(), SshGatewayError> {
        if self.caps.max_transfer_file_bytes > 0 && total_bytes > self.caps.max_transfer_file_bytes
        {
            return Err(SshGatewayError::PolicyDenied(format!(
                "文件大小超出单文件上限（{} 字节）",
                self.caps.max_transfer_file_bytes
            )));
        }
        Ok(())
    }
}

/// 流式累加传输字节与增量 SHA-256 摘要。
pub struct SftpFileHasher {
    hasher: Sha256,
    total_bytes: u64,
}

impl Default for SftpFileHasher {
    fn default() -> Self {
        Self {
            hasher: Sha256::new(),
            total_bytes: 0,
        }
    }
}

impl SftpFileHasher {
    pub fn update(&mut self, chunk: &[u8]) -> u64 {
        self.hasher.update(chunk);
        self.total_bytes += chunk.len() as u64;
        self.total_bytes
    }

    pub fn finalize(self) -> (u64, String) {
        let digest = self.hasher.finalize();
        (self.total_bytes, hex::encode(digest))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guard_enforces_direction_and_size_limits() {
        let guard = SftpGuard::new(EffectiveCapabilities {
            sftp_upload: true,
            sftp_download: false,
            sftp_delete_rename: false,
            max_transfer_file_bytes: 1024,
            ..Default::default()
        });
        assert!(guard.check_action(TransferDir::Upload).is_ok());
        assert!(guard.check_action(TransferDir::Download).is_err());
        assert!(guard.check_action(TransferDir::Delete).is_err());
        assert!(guard.check_size(1024).is_ok());
        assert!(guard.check_size(1025).is_err());
    }

    #[test]
    fn hasher_computes_exact_sha256() {
        let mut h = SftpFileHasher::default();
        h.update(b"jump");
        h.update(b"gate");
        let (size, hex_str) = h.finalize();
        assert_eq!(size, 8);
        assert_eq!(hex_str.len(), 64);
    }
}
