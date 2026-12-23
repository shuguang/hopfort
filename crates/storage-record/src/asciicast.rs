//! 标准 asciicast v2 录像写入器（Zstd 流式压缩）与回读器。

use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::Path;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::RecordError;

const ZSTD_COMPRESSION_LEVEL: i32 = 3;

#[derive(Serialize)]
struct AsciicastHeader<'a> {
    version: u8,
    width: u16,
    height: u16,
    timestamp: u64,
    title: &'a str,
}

pub struct AsciicastWriter {
    encoder: zstd::stream::write::Encoder<'static, BufWriter<File>>,
    started: Instant,
    last_flush: Instant,
}

const FLUSH_INTERVAL_SECS: u64 = 1;

impl AsciicastWriter {
    pub fn create(path: &Path, width: u16, height: u16, title: &str) -> Result<Self, RecordError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let file = File::create(path)?;
        let mut encoder =
            zstd::stream::write::Encoder::new(BufWriter::new(file), ZSTD_COMPRESSION_LEVEL)?;

        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let header = AsciicastHeader {
            version: 2,
            width,
            height,
            timestamp: ts,
            title,
        };
        serde_json::to_writer(&mut encoder, &header)?;
        encoder.write_all(b"\n")?;
        encoder.flush()?;
        encoder.get_mut().flush()?;

        let now = Instant::now();
        Ok(Self {
            encoder,
            started: now,
            last_flush: now,
        })
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    /// 写入一条终端输出帧 `[elapsed_secs, "o", text]`，并按秒定期刷盘以支持进行中会话回看与断电恢复。
    pub fn write_output(&mut self, data: &str) -> Result<u64, RecordError> {
        let elapsed = self.started.elapsed();
        let secs = elapsed.as_secs_f64();
        let line = serde_json::to_string(&(secs, "o", data))?;
        self.encoder.write_all(line.as_bytes())?;
        self.encoder.write_all(b"\n")?;
        if self.last_flush.elapsed().as_secs() >= FLUSH_INTERVAL_SECS {
            self.encoder.flush()?;
            self.encoder.get_mut().flush()?;
            self.last_flush = Instant::now();
        }
        Ok(elapsed.as_millis() as u64)
    }

    /// 写入结束时间戳帧（保留完整会话时长）并封口刷盘 Zstd 流。
    pub fn finish(mut self) -> Result<(), RecordError> {
        let secs = self.started.elapsed().as_secs_f64();
        let line = serde_json::to_string(&(secs, "o", ""))?;
        self.encoder.write_all(line.as_bytes())?;
        self.encoder.write_all(b"\n")?;
        let mut writer = self.encoder.finish()?;
        writer.flush()?;
        Ok(())
    }
}

/// 解压读取 `.cast.zst` / `.guac.zst` 录像全文。
/// 若会话仍在进行中或服务曾异常重启导致 Zstd 尚未写入结束帧（incomplete frame），
/// 自动容错返回已刷盘的全部有效内容，避免报错无法观看。
pub fn read_asciicast_zst(path: &Path) -> Result<String, RecordError> {
    let file = File::open(path)?;
    let mut decoder = zstd::stream::read::Decoder::new(file)?;
    let mut raw = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match decoder.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => raw.extend_from_slice(&chunk[..n]),
            Err(err) if !raw.is_empty() && is_incomplete_zstd_eof(&err) => break,
            Err(err) => return Err(RecordError::Io(err)),
        }
    }
    Ok(String::from_utf8_lossy(&raw).into_owned())
}

fn is_incomplete_zstd_eof(err: &std::io::Error) -> bool {
    err.kind() == std::io::ErrorKind::UnexpectedEof
        || err.to_string().to_lowercase().contains("incomplete frame")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asciicast_write_and_read_roundtrip() -> Result<(), RecordError> {
        let tmp_dir = std::env::temp_dir().join("hopfort-record-test");
        let path = tmp_dir.join("sample.cast.zst");
        let mut writer = AsciicastWriter::create(&path, 120, 36, "prod-web-01")?;
        writer.write_output("ls -la\r\n")?;
        writer.write_output("total 8\r\n")?;
        writer.finish()?;

        let text = read_asciicast_zst(&path)?;
        let lines: Vec<&str> = text.lines().collect();
        // 1 行 header + 2 行输出帧 + 1 行 finish 写入的结束时间戳帧
        assert_eq!(lines.len(), 4);
        assert!(lines[0].contains("\"version\":2"));
        assert!(lines[1].contains("ls -la"));
        assert!(lines[3].ends_with(",\"o\",\"\"]"));
        let _ = fs::remove_dir_all(&tmp_dir);
        Ok(())
    }

    #[test]
    fn reads_unclosed_flushed_zst_without_incomplete_frame_error() -> Result<(), RecordError> {
        let tmp_dir = std::env::temp_dir().join("hopfort-record-unclosed-test");
        let path = tmp_dir.join("in_progress.cast.zst");
        let mut writer = AsciicastWriter::create(&path, 120, 36, "live-host")?;
        writer.write_output("echo live\r\n")?;
        writer.encoder.flush()?;
        writer.encoder.get_mut().flush()?;

        // 模拟会话尚未结束（未调用 finish）时直接回看录像
        let text = read_asciicast_zst(&path)?;
        assert!(text.contains("echo live"));
        drop(writer);
        let _ = fs::remove_dir_all(&tmp_dir);
        Ok(())
    }
}
