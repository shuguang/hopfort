//! Guacamole (.guac) 矢量指令流 Zstd 压缩录像写入与回读（供 Phase 4 RDP 复用）。

use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::Path;
use std::time::Instant;

use crate::RecordError;

const ZSTD_COMPRESSION_LEVEL: i32 = 3;
const FLUSH_INTERVAL_SECS: u64 = 1;

pub struct GuacRecordWriter {
    encoder: zstd::stream::write::Encoder<'static, BufWriter<File>>,
    last_flush: Instant,
}

impl GuacRecordWriter {
    pub fn create(path: &Path) -> Result<Self, RecordError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let file = File::create(path)?;
        let encoder =
            zstd::stream::write::Encoder::new(BufWriter::new(file), ZSTD_COMPRESSION_LEVEL)?;
        Ok(Self {
            encoder,
            last_flush: Instant::now(),
        })
    }

    pub fn write_instruction(&mut self, raw_instruction: &[u8]) -> Result<(), RecordError> {
        self.encoder.write_all(raw_instruction)?;
        if self.last_flush.elapsed().as_secs() >= FLUSH_INTERVAL_SECS {
            self.encoder.flush()?;
            self.encoder.get_mut().flush()?;
            self.last_flush = Instant::now();
        }
        Ok(())
    }

    pub fn finish(self) -> Result<(), RecordError> {
        let mut writer = self.encoder.finish()?;
        writer.flush()?;
        Ok(())
    }
}

pub fn read_guac_zst(path: &Path) -> Result<Vec<u8>, RecordError> {
    let file = File::open(path)?;
    let mut decoder = zstd::stream::read::Decoder::new(file)?;
    let mut out = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match decoder.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => out.extend_from_slice(&chunk[..n]),
            Err(err)
                if !out.is_empty()
                    && (err.kind() == std::io::ErrorKind::UnexpectedEof
                        || err.to_string().to_lowercase().contains("incomplete frame")) =>
            {
                break;
            }
            Err(err) => return Err(RecordError::Io(err)),
        }
    }
    Ok(out)
}
