//! Guacamole 长度前缀指令流编解码器（例如 `4.size,4.1920,4.1080;`）。

use crate::RdpGatewayError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuacInstruction {
    pub opcode: String,
    pub args: Vec<String>,
}

impl GuacInstruction {
    pub fn new(opcode: impl Into<String>, args: Vec<String>) -> Self {
        Self {
            opcode: opcode.into(),
            args,
        }
    }

    pub fn encode(&self) -> String {
        let mut parts = Vec::with_capacity(self.args.len() + 1);
        parts.push(self.opcode.as_str());
        for a in &self.args {
            parts.push(a.as_str());
        }
        encode_instruction(&parts)
    }
}

/// 将指令元素编码为标准 Guacamole 文本帧（长度按 Unicode 字符数计算）。
pub fn encode_instruction(elements: &[&str]) -> String {
    let mut out = String::new();
    for (idx, elem) in elements.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        let char_len = elem.chars().count();
        out.push_str(&char_len.to_string());
        out.push('.');
        out.push_str(elem);
    }
    out.push(';');
    out
}

/// 增量流式解析器，可处理粘包、半包及跨 TCP/UDS 读边界的多字节 UTF-8 字符（内置 4 MiB 缓冲上限防止恶意半包撑爆内存）。
const MAX_GUAC_PARSER_BUFFER_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Default)]
pub struct GuacParser {
    /// 尚未拼接为完整 UTF-8 的尾部残余字节（最多 3 字节）
    pending_utf8: Vec<u8>,
    buf: String,
}

impl GuacParser {
    pub fn push_str(&mut self, chunk: &str) {
        self.buf.push_str(chunk);
    }

    /// 推入原始网络字节流，自动处理跨读边界的多字节 UTF-8 字符（如中文剪贴板、文件名），避免 `from_utf8_lossy` 破坏指令长度前缀。
    pub fn push_bytes(&mut self, chunk: &[u8]) {
        if chunk.is_empty() {
            return;
        }
        let mut combined;
        let data: &[u8] = if self.pending_utf8.is_empty() {
            chunk
        } else {
            combined = Vec::with_capacity(self.pending_utf8.len() + chunk.len());
            combined.extend_from_slice(&self.pending_utf8);
            combined.extend_from_slice(chunk);
            self.pending_utf8.clear();
            &combined
        };

        let mut offset = 0usize;
        while offset < data.len() {
            match std::str::from_utf8(&data[offset..]) {
                Ok(valid) => {
                    self.buf.push_str(valid);
                    break;
                }
                Err(err) => {
                    let valid_len = err.valid_up_to();
                    if valid_len > 0 {
                        // Safety: validated by std::str::from_utf8 up to valid_len
                        if let Ok(valid) = std::str::from_utf8(&data[offset..offset + valid_len]) {
                            self.buf.push_str(valid);
                        }
                        offset += valid_len;
                    }
                    match err.error_len() {
                        Some(invalid_len) => {
                            self.buf.push('\u{FFFD}');
                            offset += invalid_len;
                        }
                        None => {
                            // 尾部为不完整的多字节 UTF-8 序列，暂存等待下一包补齐
                            self.pending_utf8.extend_from_slice(&data[offset..]);
                            break;
                        }
                    }
                }
            }
        }
    }

    /// 尽可能多地解析出完整指令。
    pub fn drain_instructions(&mut self) -> Result<Vec<GuacInstruction>, RdpGatewayError> {
        if self.buf.len() > MAX_GUAC_PARSER_BUFFER_BYTES {
            self.buf.clear();
            self.pending_utf8.clear();
            return Err(RdpGatewayError::Protocol(
                "Guacamole instruction buffer exceeded 4 MiB limit".to_owned(),
            ));
        }
        let mut out = Vec::new();
        while let Some(instr) = self.next_instruction()? {
            out.push(instr);
        }
        Ok(out)
    }

    fn next_instruction(&mut self) -> Result<Option<GuacInstruction>, RdpGatewayError> {
        let mut pos = 0usize;
        let bytes = self.buf.as_bytes();
        let mut elements = Vec::new();

        loop {
            if pos >= bytes.len() {
                return Ok(None);
            }
            // 读取长度前缀直到 '.'
            let Some(dot_rel) = self.buf[pos..].find('.') else {
                return Ok(None);
            };
            let len_str = &self.buf[pos..pos + dot_rel];
            let char_len: usize = len_str.parse().map_err(|_| {
                RdpGatewayError::Protocol(format!("invalid element length prefix: {len_str}"))
            })?;
            pos += dot_rel + 1;

            // 按 Unicode 字符数截取内容
            let mut end_byte = pos;
            let mut count = 0usize;
            for (byte_offset, ch) in self.buf[pos..].char_indices() {
                if count == char_len {
                    end_byte = pos + byte_offset;
                    break;
                }
                count += 1;
                end_byte = pos + byte_offset + ch.len_utf8();
            }
            if count < char_len {
                // 半包，等待后续字节
                return Ok(None);
            }

            let elem = self.buf[pos..end_byte].to_owned();
            elements.push(elem);
            pos = end_byte;

            if pos >= bytes.len() {
                return Ok(None);
            }

            match bytes[pos] {
                b',' => {
                    pos += 1;
                }
                b';' => {
                    pos += 1;
                    self.buf.drain(..pos);
                    if elements.is_empty() {
                        return Err(RdpGatewayError::Protocol("empty instruction".to_owned()));
                    }
                    let opcode = elements.remove(0);
                    return Ok(Some(GuacInstruction {
                        opcode,
                        args: elements,
                    }));
                }
                other => {
                    return Err(RdpGatewayError::Protocol(format!(
                        "unexpected delimiter byte: {other}"
                    )));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_and_incremental_parse_roundtrip() -> Result<(), RdpGatewayError> {
        let raw = format!(
            "{}{}",
            encode_instruction(&["size", "1920", "1080"]),
            encode_instruction(&["clipboard", "1", "text/plain", "中文测试"])
        );
        let mut parser = GuacParser::default();
        parser.push_str(&raw[..10]);
        assert!(parser.drain_instructions()?.is_empty());

        parser.push_str(&raw[10..]);
        let list = parser.drain_instructions()?;
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].opcode, "size");
        assert_eq!(list[0].args, vec!["1920", "1080"]);
        assert_eq!(list[1].opcode, "clipboard");
        assert_eq!(list[1].args, vec!["1", "text/plain", "中文测试"]);
        Ok(())
    }

    #[test]
    fn push_bytes_preserves_multibyte_utf8_across_read_boundaries() -> Result<(), RdpGatewayError> {
        let raw = encode_instruction(&["clipboard", "1", "text/plain", "中文路径与剪贴板内容"]);
        let bytes = raw.as_bytes();
        // 故意在每个中文字符的中间字节切分
        let mut parser = GuacParser::default();
        for chunk in bytes.chunks(2) {
            parser.push_bytes(chunk);
        }
        let list = parser.drain_instructions()?;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].opcode, "clipboard");
        assert_eq!(list[0].args, vec!["1", "text/plain", "中文路径与剪贴板内容"]);
        Ok(())
    }
}
