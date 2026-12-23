//! 基于 russh 的目标 Linux 主机 SSH Client（密码与私钥认证）。

use std::sync::Arc;
use std::time::Duration;

use hopfort_types::{
    DEFAULT_CONNECT_TIMEOUT_SECS, DEFAULT_SSH_KEEPALIVE_INTERVAL_SECS, DEFAULT_SSH_KEEPALIVE_MAX,
};
use russh::client;
use russh::keys::{PrivateKeyWithHashAlg, decode_secret_key};
use tokio::time::timeout;
use zeroize::Zeroizing;

use crate::SshGatewayError;

#[derive(Clone)]
pub enum SshAuthCredential {
    Password(Zeroizing<String>),
    PrivateKey {
        pem: Zeroizing<String>,
        passphrase: Option<Zeroizing<String>>,
    },
}

#[derive(Clone)]
pub struct SshTargetConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub credential: SshAuthCredential,
}

pub struct TargetSshHandler;

impl client::Handler for TargetSshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &russh::keys::PublicKey,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }
}

/// 连接并认证目标 Linux SSH 服务器，返回已就绪的 `russh::client::Handle`。
pub async fn connect_ssh_client(
    target: &SshTargetConfig,
) -> Result<client::Handle<TargetSshHandler>, SshGatewayError> {
    let config = Arc::new(client::Config {
        // 空闲超时由堡垒机会话层按系统设置 session_idle_timeout_secs 统一管控，此处仅保活防中间防火墙误踢
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(DEFAULT_SSH_KEEPALIVE_INTERVAL_SECS)),
        keepalive_max: DEFAULT_SSH_KEEPALIVE_MAX,
        ..Default::default()
    });

    let addr = (target.host.as_str(), target.port);
    let mut handle = timeout(
        Duration::from_secs(DEFAULT_CONNECT_TIMEOUT_SECS),
        client::connect(config, addr, TargetSshHandler),
    )
    .await
    .map_err(|_| SshGatewayError::Ssh("连接目标主机超时".to_owned()))?
    .map_err(|e| SshGatewayError::Ssh(format!("SSH 握手失败: {e}")))?;

    let authed = match &target.credential {
        SshAuthCredential::Password(pwd) => handle
            .authenticate_password(&target.username, pwd.as_str())
            .await
            .map_err(|e| SshGatewayError::Ssh(format!("密码认证失败: {e}")))?,
        SshAuthCredential::PrivateKey { pem, passphrase } => {
            let key = decode_secret_key(pem.as_str(), passphrase.as_deref().map(String::as_str))
                .map_err(|e| SshGatewayError::Ssh(format!("私钥解析失败: {e}")))?;
            let hash_alg = handle
                .best_supported_rsa_hash()
                .await
                .map_err(|e| SshGatewayError::Ssh(format!("协商签名算法失败: {e}")))?
                .flatten();
            handle
                .authenticate_publickey(
                    &target.username,
                    PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg),
                )
                .await
                .map_err(|e| SshGatewayError::Ssh(format!("公钥认证失败: {e}")))?
        }
    };

    if !authed.success() {
        return Err(SshGatewayError::Ssh("目标主机拒绝了登录凭据".to_owned()));
    }

    Ok(handle)
}

/// 在已建立的 SSH 连接上执行单次轻量只读命令并返回 stdout 文本（带超时保护）。
pub async fn exec_ssh_command(
    handle: &client::Handle<TargetSshHandler>,
    command: &str,
    timeout_secs: u64,
) -> Result<String, SshGatewayError> {
    let mut channel = timeout(
        Duration::from_secs(timeout_secs),
        handle.channel_open_session(),
    )
    .await
    .map_err(|_| SshGatewayError::Ssh("打开采集会话超时".to_owned()))?
    .map_err(|e| SshGatewayError::Ssh(format!("打开采集通道失败: {e}")))?;

    channel
        .exec(true, command)
        .await
        .map_err(|e| SshGatewayError::Ssh(format!("执行采集命令失败: {e}")))?;

    let mut out = Vec::with_capacity(4096);
    let read_res = timeout(Duration::from_secs(timeout_secs), async {
        while let Some(msg) = channel.wait().await {
            match msg {
                russh::ChannelMsg::Data { data } => {
                    out.extend_from_slice(&data);
                }
                russh::ChannelMsg::Eof | russh::ChannelMsg::Close => break,
                _ => {}
            }
        }
    })
    .await;

    let _ = channel.close().await;
    if read_res.is_err() {
        return Err(SshGatewayError::Ssh("读取采集输出超时".to_owned()));
    }
    Ok(String::from_utf8_lossy(&out).into_owned())
}

/// 通过 SSH stdin 管道执行命令并返回 `(exit_code, stdout, stderr)`；
/// 敏感内容（如 chpasswd 密码或公钥）走标准输入流而非命令行参数，杜绝 ps / history 泄露。
pub async fn exec_ssh_command_with_stdin(
    handle: &client::Handle<TargetSshHandler>,
    command: &str,
    stdin_payload: &[u8],
    timeout_secs: u64,
) -> Result<(u32, String, String), SshGatewayError> {
    let mut channel = timeout(
        Duration::from_secs(timeout_secs),
        handle.channel_open_session(),
    )
    .await
    .map_err(|_| SshGatewayError::Ssh("打开执行会话超时".to_owned()))?
    .map_err(|e| SshGatewayError::Ssh(format!("打开执行通道失败: {e}")))?;

    channel
        .exec(true, command)
        .await
        .map_err(|e| SshGatewayError::Ssh(format!("启动远端命令失败: {e}")))?;

    if !stdin_payload.is_empty() {
        channel
            .data(stdin_payload)
            .await
            .map_err(|e| SshGatewayError::Ssh(format!("写入标准输入失败: {e}")))?;
    }
    let _ = channel.eof().await;

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut exit_code: Option<u32> = None;

    let read_res = timeout(Duration::from_secs(timeout_secs), async {
        while let Some(msg) = channel.wait().await {
            match msg {
                russh::ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
                russh::ChannelMsg::ExtendedData { data, ext: 1 } => {
                    stderr.extend_from_slice(&data);
                }
                russh::ChannelMsg::ExitStatus { exit_status } => {
                    exit_code = Some(exit_status);
                }
                russh::ChannelMsg::Close => break,
                _ => {}
            }
        }
    })
    .await;

    let _ = channel.close().await;
    if read_res.is_err() {
        return Err(SshGatewayError::Ssh("等待远端命令执行超时".to_owned()));
    }
    Ok((
        exit_code.unwrap_or(0),
        String::from_utf8_lossy(&stdout).into_owned(),
        String::from_utf8_lossy(&stderr).into_owned(),
    ))
}
