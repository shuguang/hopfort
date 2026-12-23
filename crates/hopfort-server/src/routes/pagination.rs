//! 通用服务端分页与 SQL 安全模糊查询辅助模块。

use hopfort_types::{DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// 标准服务端分页查询参数（支持关键词实时查库）。
#[derive(Debug, Default, Deserialize)]
pub struct PageSearchQuery {
    pub q: Option<String>,
    pub page: Option<u32>,
    pub page_size: Option<u32>,
}

/// 标准服务端分页响应信封。
#[derive(Debug, Serialize, ToSchema)]
pub struct PageResponse<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
}

/// 归一化分页参数，返回 `(page, page_size, sql_limit, sql_offset)`。
pub fn normalize_page(page: Option<u32>, page_size: Option<u32>) -> (u32, u32, i64, i64) {
    let p = page.unwrap_or(1).max(1);
    let ps = page_size.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, MAX_PAGE_SIZE);
    let offset = i64::from(p - 1).saturating_mul(i64::from(ps));
    (p, ps, i64::from(ps), offset)
}

/// 将用户搜索词转义并包装为 PostgreSQL `ILIKE $n ESCAPE '\'` 模式串。
/// 空串或纯空白返回 `None`（跳过过滤条件）。
pub fn build_like_pattern(q: Option<&str>) -> Option<String> {
    let trimmed = q?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let escaped = trimmed
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    Some(format!("%{escaped}%"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn like_pattern_escapes_wildcards_and_trims() {
        assert_eq!(build_like_pattern(None), None);
        assert_eq!(build_like_pattern(Some("   ")), None);
        assert_eq!(
            build_like_pattern(Some("  ops_user%1\\2  ")),
            Some(r"%ops\_user\%1\\2%".to_owned())
        );
    }

    #[test]
    fn normalize_page_clamps_bounds() {
        assert_eq!(normalize_page(None, None), (1, DEFAULT_PAGE_SIZE, i64::from(DEFAULT_PAGE_SIZE), 0));
        assert_eq!(normalize_page(Some(0), Some(0)), (1, 1, 1, 0));
        assert_eq!(
            normalize_page(Some(3), Some(10)),
            (3, 10, 10, 20)
        );
        assert_eq!(
            normalize_page(Some(2), Some(MAX_PAGE_SIZE + 500)),
            (2, MAX_PAGE_SIZE, i64::from(MAX_PAGE_SIZE), i64::from(MAX_PAGE_SIZE))
        );
    }
}

