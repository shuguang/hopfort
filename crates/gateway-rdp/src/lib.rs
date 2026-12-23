//! guacd UDS 协议客户端、长度前缀编解码、细粒度指令拦截与沙箱网盘管理。

pub mod client;
pub mod filter;
pub mod protocol;

use thiserror::Error;

pub use client::{
    RdpConnectParams, RdpSandboxDrive, TelnetConnectParams, VncConnectParams, connect_guacd_telnet,
    connect_guacd_uds, connect_guacd_vnc, join_guacd_readonly,
};
pub use filter::{FlowDirection, RdpInstructionFilter};
pub use protocol::{GuacInstruction, GuacParser, encode_instruction};

#[derive(Debug, Error)]
pub enum RdpGatewayError {
    #[error("Guacd IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Guacamole protocol error: {0}")]
    Protocol(String),
}
