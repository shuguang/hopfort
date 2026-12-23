//! 按保留天数清理本地过期录像文件。

use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use crate::RecordError;

/// 递归扫描录像目录，删除最后修改时间超过 `retention_days` 的录像文件，返回删除数量。
pub fn cleanup_expired_recordings(root: &Path, retention_days: u32) -> Result<usize, RecordError> {
    if !root.exists() || retention_days == 0 {
        return Ok(0);
    }
    let max_age = Duration::from_secs(u64::from(retention_days) * 86_400);
    let now = SystemTime::now();
    cleanup_dir_recursive(root, now, max_age)
}

/// 判断是否为受管录像文件（仅清理 `.cast.zst` / `.guac.zst`，防止误删目录内其他文件）。
fn is_managed_recording_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    name.ends_with(".cast.zst") || name.ends_with(".guac.zst")
}

fn cleanup_dir_recursive(
    dir: &Path,
    now: SystemTime,
    max_age: Duration,
) -> Result<usize, RecordError> {
    let mut removed = 0usize;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            removed += cleanup_dir_recursive(&path, now, max_age)?;
        } else if ft.is_file()
            && is_managed_recording_file(&path)
            && let Ok(meta) = entry.metadata()
            && let Ok(modified) = meta.modified()
            && let Ok(age) = now.duration_since(modified)
            && age > max_age
            && fs::remove_file(&path).is_ok()
        {
            removed += 1;
        }
    }
    Ok(removed)
}
