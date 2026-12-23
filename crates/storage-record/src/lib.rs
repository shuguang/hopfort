//! asciicast v2 与 .guac 录像压缩写入、ANSI 剥离检索分片与过期清理。

pub mod ansi;
pub mod asciicast;
pub mod guac_rec;
pub mod retention;

use thiserror::Error;

pub use ansi::{TextChunkAccumulator, strip_ansi};
pub use asciicast::{AsciicastWriter, read_asciicast_zst};
pub use guac_rec::{GuacRecordWriter, read_guac_zst};
pub use retention::cleanup_expired_recordings;

#[derive(Debug, Error)]
pub enum RecordError {
    #[error("Recording IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Recording serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}
