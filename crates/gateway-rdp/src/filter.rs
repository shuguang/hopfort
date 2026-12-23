//! RDP 策略指令流拦截器（剪贴板方向独立控制、文件上下传控制、只读观察屏蔽键鼠）。

use std::collections::HashSet;

use hopfort_types::EffectiveCapabilities;

use crate::protocol::GuacInstruction;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlowDirection {
    /// 浏览器 → guacd（上行：键鼠输入、本地剪贴板粘贴到远端、上传文件）
    ClientToServer,
    /// guacd → 浏览器（下行：图形帧、远端剪贴板复制到本地、下载文件）
    ServerToClient,
}

#[derive(Debug)]
pub struct RdpInstructionFilter {
    caps: EffectiveCapabilities,
    blocked_client_streams: HashSet<String>,
    blocked_server_streams: HashSet<String>,
}

const GUAC_STREAM_INDEX_MIMETYPE: &str = "application/vnd.glyptodon.guacamole.stream-index+json";
const MAX_BLOCKED_STREAMS: usize = 256;

/// 校验 Guacamole 文件/目录路径，拒绝 `..` 目录穿越、反斜杠、空字节及控制字符。
fn is_safe_guac_path(path: &str) -> bool {
    if path.is_empty() || path.len() > 1024 {
        return false;
    }
    if path.bytes().any(|b| b == 0 || b < 0x20 || b == b'\\') {
        return false;
    }
    !path.split('/').any(|seg| seg == "..")
}

impl RdpInstructionFilter {
    pub fn new(caps: EffectiveCapabilities) -> Self {
        Self {
            caps,
            blocked_client_streams: HashSet::new(),
            blocked_server_streams: HashSet::new(),
        }
    }

    fn track_blocked(set: &mut HashSet<String>, stream_id: String) {
        if set.len() < MAX_BLOCKED_STREAMS {
            set.insert(stream_id);
        }
    }

    /// 返回 `true` 表示允许转发，返回 `false` 表示静默丢弃拦截。
    pub fn allow(&mut self, dir: FlowDirection, instr: &GuacInstruction) -> bool {
        match dir {
            FlowDirection::ClientToServer => self.allow_client_to_server(instr),
            FlowDirection::ServerToClient => self.allow_server_to_client(instr),
        }
    }

    fn allow_client_to_server(&mut self, instr: &GuacInstruction) -> bool {
        match instr.opcode.as_str() {
            "key" | "mouse" => !self.caps.rdp_readonly_input,
            "clipboard" => {
                if !self.caps.rdp_clipboard_up {
                    if let Some(stream_id) = instr.args.first() {
                        Self::track_blocked(&mut self.blocked_client_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            "file" => {
                let path_ok = instr
                    .args
                    .get(2)
                    .map(|p| is_safe_guac_path(p))
                    .unwrap_or(false);
                if !self.caps.rdp_file_upload || !path_ok {
                    if let Some(stream_id) = instr.args.first() {
                        Self::track_blocked(&mut self.blocked_client_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            // Guacamole put 格式: put <object_idx> <stream_idx> <mimetype> <name>
            "put" => {
                let path_ok = instr
                    .args
                    .get(3)
                    .map(|p| is_safe_guac_path(p))
                    .unwrap_or(false);
                if !self.caps.rdp_file_upload || !path_ok {
                    if let Some(stream_id) = instr.args.get(1) {
                        Self::track_blocked(&mut self.blocked_client_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            // 仅允许上传时仍需通过 get 浏览虚拟磁盘目录索引，实际文件下载流由下行 body/file 拦截
            "get" => {
                let path_ok = instr
                    .args
                    .get(1)
                    .map(|p| is_safe_guac_path(p))
                    .unwrap_or(false);
                (self.caps.rdp_file_upload || self.caps.rdp_file_download) && path_ok
            }
            "pipe" => {
                if !self.caps.rdp_file_upload && !self.caps.rdp_file_download {
                    if let Some(stream_id) = instr.args.first() {
                        Self::track_blocked(&mut self.blocked_client_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            "blob" => {
                if let Some(stream_id) = instr.args.first()
                    && self.blocked_client_streams.contains(stream_id)
                {
                    return false;
                }
                true
            }
            "end" => {
                if let Some(stream_id) = instr.args.first()
                    && self.blocked_client_streams.remove(stream_id)
                {
                    return false;
                }
                true
            }
            _ => true,
        }
    }

    fn allow_server_to_client(&mut self, instr: &GuacInstruction) -> bool {
        match instr.opcode.as_str() {
            "clipboard" => {
                if !self.caps.rdp_clipboard_down {
                    if let Some(stream_id) = instr.args.first() {
                        Self::track_blocked(&mut self.blocked_server_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            "file" => {
                if !self.caps.rdp_file_download {
                    if let Some(stream_id) = instr.args.first() {
                        Self::track_blocked(&mut self.blocked_server_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            // Guacamole body 格式: body <object_idx> <stream_idx> <mimetype> <name>
            // 当仅放行上传而禁止下载时，放行目录索引流，阻断普通文件体下载流
            "body" => {
                let mimetype = instr.args.get(2).map(String::as_str).unwrap_or("");
                if !self.caps.rdp_file_download && mimetype != GUAC_STREAM_INDEX_MIMETYPE {
                    if let Some(stream_id) = instr.args.get(1) {
                        Self::track_blocked(&mut self.blocked_server_streams, stream_id.clone());
                    }
                    return false;
                }
                true
            }
            "blob" => {
                if let Some(stream_id) = instr.args.first()
                    && self.blocked_server_streams.contains(stream_id)
                {
                    return false;
                }
                true
            }
            "end" => {
                if let Some(stream_id) = instr.args.first()
                    && self.blocked_server_streams.remove(stream_id)
                {
                    return false;
                }
                true
            }
            _ => true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_clipboard_down_stream_and_readonly_input() {
        let mut filter = RdpInstructionFilter::new(EffectiveCapabilities {
            rdp_clipboard_up: true,
            rdp_clipboard_down: false,
            rdp_readonly_input: true,
            ..Default::default()
        });

        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("key", vec!["65".to_owned(), "1".to_owned()])
        ));
        assert!(filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("clipboard", vec!["1".to_owned(), "text/plain".to_owned()])
        ));
        assert!(!filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new("clipboard", vec!["9".to_owned(), "text/plain".to_owned()])
        ));
        assert!(!filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new("blob", vec!["9".to_owned(), "c2VjcmV0".to_owned()])
        ));
        assert!(!filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new("end", vec!["9".to_owned()])
        ));
    }

    #[test]
    fn upload_only_allows_dir_listing_but_blocks_file_body_download() {
        let mut filter = RdpInstructionFilter::new(EffectiveCapabilities {
            rdp_file_upload: true,
            rdp_file_download: false,
            ..Default::default()
        });

        // 允许 get 浏览虚拟磁盘目录
        assert!(filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("get", vec!["0".to_owned(), "/".to_owned()])
        ));
        // 放行目录索引 body
        assert!(filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new(
                "body",
                vec![
                    "0".to_owned(),
                    "3".to_owned(),
                    GUAC_STREAM_INDEX_MIMETYPE.to_owned(),
                    "/".to_owned(),
                ]
            )
        ));
        // 拦截真实文件下载 body 及其后续 blob/end
        assert!(!filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new(
                "body",
                vec![
                    "0".to_owned(),
                    "4".to_owned(),
                    "application/octet-stream".to_owned(),
                    "/secret.txt".to_owned(),
                ]
            )
        ));
        assert!(!filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new("blob", vec!["4".to_owned(), "YWJj".to_owned()])
        ));
        assert!(!filter.allow(
            FlowDirection::ServerToClient,
            &GuacInstruction::new("end", vec!["4".to_owned()])
        ));
    }

    #[test]
    fn download_only_blocks_put_stream_by_index_one() {
        let mut filter = RdpInstructionFilter::new(EffectiveCapabilities {
            rdp_file_upload: false,
            rdp_file_download: true,
            ..Default::default()
        });

        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new(
                "put",
                vec![
                    "0".to_owned(),
                    "7".to_owned(),
                    "application/octet-stream".to_owned(),
                    "/upload.bin".to_owned(),
                ]
            )
        ));
        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("blob", vec!["7".to_owned(), "YWJj".to_owned()])
        ));
        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("end", vec!["7".to_owned()])
        ));
    }

    #[test]
    fn rejects_path_traversal_and_control_chars_in_file_instructions() {
        let mut filter = RdpInstructionFilter::new(EffectiveCapabilities {
            rdp_file_upload: true,
            rdp_file_download: true,
            ..Default::default()
        });

        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("get", vec!["0".to_owned(), "/../../etc/passwd".to_owned()])
        ));
        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new(
                "put",
                vec![
                    "0".to_owned(),
                    "11".to_owned(),
                    "application/octet-stream".to_owned(),
                    "/a/../b".to_owned(),
                ]
            )
        ));
        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new(
                "file",
                vec![
                    "12".to_owned(),
                    "application/octet-stream".to_owned(),
                    "bad\0name".to_owned(),
                ]
            )
        ));
        assert!(!filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("get", vec!["0".to_owned(), "\\Windows\\System32".to_owned()])
        ));
        assert!(filter.allow(
            FlowDirection::ClientToServer,
            &GuacInstruction::new("get", vec!["0".to_owned(), "/Download/report.pdf".to_owned()])
        ));
    }
}
