//! ZMODEM (`rz` / `sz`) 字节流魔数嗅探与取消序列。

use hopfort_types::{EffectiveCapabilities, ZMODEM_CANCEL_BYTES};

/// ZMODEM 帧头前缀（`**\x18B`）。
const ZMODEM_HEADER_PREFIX: &[u8] = b"**\x18B";
/// ZRQINIT (rz 发起接收 / 客户端上传) 帧类型 `"00"`。
const ZMODEM_ZRQINIT: &[u8] = b"**\x18B00";
/// ZRINIT (sz 发起发送 / 客户端下载) 帧类型 `"01"`。
const ZMODEM_ZRINIT: &[u8] = b"**\x18B01";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZmodemDirection {
    Upload,
    Download,
}

/// 检测字节流中是否包含 ZMODEM 传输握手魔数。
pub fn detect_zmodem(bytes: &[u8]) -> Option<ZmodemDirection> {
    if bytes
        .windows(ZMODEM_ZRQINIT.len())
        .any(|w| w == ZMODEM_ZRQINIT)
    {
        return Some(ZmodemDirection::Upload);
    }
    if bytes
        .windows(ZMODEM_ZRINIT.len())
        .any(|w| w == ZMODEM_ZRINIT)
    {
        return Some(ZmodemDirection::Download);
    }
    if bytes
        .windows(ZMODEM_HEADER_PREFIX.len())
        .any(|w| w == ZMODEM_HEADER_PREFIX)
    {
        return Some(ZmodemDirection::Download);
    }
    None
}

/// 判断是否应拦截该 ZMODEM 传输；若应拦截则返回标准取消序列 `5 * 0x18`。
pub fn zmodem_cancel_if_blocked(
    direction: ZmodemDirection,
    caps: &EffectiveCapabilities,
) -> Option<&'static [u8]> {
    let allowed = match direction {
        ZmodemDirection::Upload => caps.sftp_upload,
        ZmodemDirection::Download => caps.sftp_download,
    };
    if allowed {
        None
    } else {
        Some(&ZMODEM_CANCEL_BYTES)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_and_blocks_zmodem_by_capabilities() {
        let caps = EffectiveCapabilities {
            sftp_upload: true,
            sftp_download: false,
            ..Default::default()
        };
        assert_eq!(
            detect_zmodem(b"rz\r**\x18B00000000"),
            Some(ZmodemDirection::Upload)
        );
        assert_eq!(
            detect_zmodem(b"**\x18B01000000"),
            Some(ZmodemDirection::Download)
        );
        assert!(zmodem_cancel_if_blocked(ZmodemDirection::Upload, &caps).is_none());
        assert_eq!(
            zmodem_cancel_if_blocked(ZmodemDirection::Download, &caps),
            Some(ZMODEM_CANCEL_BYTES.as_slice())
        );
    }
}
