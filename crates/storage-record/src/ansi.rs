//! ANSI 转义序列剥离与 10 秒窗口纯文本分片聚合器（供 PostgreSQL pg_trgm 检索）。

use hopfort_types::DEFAULT_RECORDING_CHUNK_WINDOW_MS;

/// 剥离 CSI/OSC/单字节 ANSI 控制转义序列，保留可读文本与换行。
pub fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();

    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek().copied() {
                // CSI: ESC [ ... final_byte (0x40..=0x7E)
                Some('[') => {
                    chars.next();
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                // OSC: ESC ] ... BEL or ST (ESC \)
                Some(']') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                // 2-byte ESC sequence
                Some(_) => {
                    chars.next();
                }
                None => break,
            }
        } else if ch == '\r' {
            // 统一规范化换行
            continue;
        } else if ch.is_control() && ch != '\n' && ch != '\t' {
            continue;
        } else {
            out.push(ch);
        }
    }

    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextChunk {
    pub offset_ms: i32,
    pub clean_text: String,
}

/// 按固定时间窗口（默认 10s）聚合终端纯文本输出。
#[derive(Debug)]
pub struct TextChunkAccumulator {
    window_ms: u64,
    current_start_ms: Option<u64>,
    buf: String,
}

impl Default for TextChunkAccumulator {
    fn default() -> Self {
        Self::new(DEFAULT_RECORDING_CHUNK_WINDOW_MS)
    }
}

impl TextChunkAccumulator {
    pub fn new(window_ms: u64) -> Self {
        Self {
            window_ms: window_ms.max(1_000),
            current_start_ms: None,
            buf: String::new(),
        }
    }

    /// 推入一段终端原始输出，若跨越窗口边界则返回已封口分片。
    pub fn push(&mut self, offset_ms: u64, raw_output: &str) -> Option<TextChunk> {
        let cleaned = strip_ansi(raw_output);
        if cleaned.trim().is_empty() {
            return None;
        }

        const MAX_CHUNK_BYTES: usize = 64 * 1024;
        let emitted = match self.current_start_ms {
            Some(start)
                if offset_ms.saturating_sub(start) >= self.window_ms
                    || self.buf.len() + cleaned.len() > MAX_CHUNK_BYTES =>
            {
                self.flush()
            }
            _ => None,
        };

        if self.current_start_ms.is_none() {
            self.current_start_ms = Some(offset_ms);
        }
        self.buf.push_str(&cleaned);
        emitted
    }

    /// 强制刷出当前缓冲分片（会话结束时调用）。
    pub fn flush(&mut self) -> Option<TextChunk> {
        let start = self.current_start_ms.take()?;
        let text = std::mem::take(&mut self.buf);
        if text.trim().is_empty() {
            return None;
        }
        Some(TextChunk {
            offset_ms: start.min(i32::MAX as u64) as i32,
            clean_text: text,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_ansi_removes_csi_and_osc_codes() {
        let raw = "\x1b]0;root@prod\x07\x1b[32mhello\x1b[0m world\r\n";
        assert_eq!(strip_ansi(raw), "hello world\n");
    }

    #[test]
    fn accumulator_emits_on_window_boundary_and_flush() {
        let mut acc = TextChunkAccumulator::new(10_000);
        assert!(acc.push(500, "\x1b[31mOutOfMemoryError\x1b[0m").is_none());
        let first = acc.push(11_000, "second window");
        assert_eq!(
            first,
            Some(TextChunk {
                offset_ms: 500,
                clean_text: "OutOfMemoryError".to_owned(),
            })
        );
        let last = acc.flush();
        assert_eq!(
            last,
            Some(TextChunk {
                offset_ms: 11_000,
                clean_text: "second window".to_owned(),
            })
        );
    }
}
