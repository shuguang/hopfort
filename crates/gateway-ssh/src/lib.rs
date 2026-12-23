//! SSH / SFTP 中间人代理、vt100 命令提取、规则拦截、ZMODEM 嗅探与 SFTP 审计守卫。

pub mod client;
pub mod cmd_filter;
pub mod keygen;
pub mod native_parser;
pub mod sftp_guard;
pub mod vt_tracker;
pub mod zmodem;

use thiserror::Error;

pub use client::{
    SshAuthCredential, SshTargetConfig, connect_ssh_client, exec_ssh_command,
    exec_ssh_command_with_stdin,
};
pub use cmd_filter::{CmdFilterEngine, CmdRuleSpec, CmdVerdict, extract_pasted_lines};
pub use keygen::{GeneratedSshKeypair, extract_ssh_public_key, generate_ssh_keypair};
pub use native_parser::{NativeLoginTarget, TuiAssetEntry, parse_native_username, render_tui_menu};
pub use sftp_guard::{SftpFileHasher, SftpGuard};
pub use vt_tracker::VtCommandTracker;
pub use zmodem::{ZmodemDirection, detect_zmodem};

#[derive(Debug, Error)]
pub enum SshGatewayError {
    #[error("SSH error: {0}")]
    Ssh(String),
    #[error("SFTP error: {0}")]
    Sftp(String),
    #[error("Policy denied: {0}")]
    PolicyDenied(String),
    #[error("Invalid regex rule: {0}")]
    InvalidRule(String),
}
