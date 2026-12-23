//! 使用 rust-embed 将编译后的 web-ui/dist 直接内嵌进单二进制并提供 SPA Fallback。

use axum::http::{StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use rust_embed::Embed;

#[derive(Embed)]
#[folder = "../../web-ui/dist"]
struct WebDistAssets;

pub async fn serve_embedded_spa(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    // 默认禁止搜索引擎抓取与索引
    if raw_path == "robots.txt" {
        return (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "text/plain; charset=utf-8".to_owned()),
                (header::CACHE_CONTROL, "public, max-age=86400".to_owned()),
            ],
            "User-agent: *\nDisallow: /\n",
        )
            .into_response();
    }

    let path = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(content) = WebDistAssets::get(path) {
        let mime = mime_guess::from_path(path).first_or_octet_stream();
        // index.html 禁止浏览器缓存，确保发版更新后始终拉取最新入口与分包清单；
        // /assets/* 由 Vite 按内容哈希命名，可安全长期不可变缓存。
        let cache_control = if path == "index.html" {
            "no-cache, no-store, must-revalidate"
        } else if path.starts_with("assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, mime.as_ref().to_owned()),
                (header::CACHE_CONTROL, cache_control.to_owned()),
            ],
            content.data.into_owned(),
        )
            .into_response();
    }

    // API 路径或带扩展名的缺失静态资源文件返回真实 404，避免误返回 SPA HTML
    let is_missing_api = raw_path == "api" || raw_path.starts_with("api/");
    let last_segment = raw_path.rsplit('/').next().unwrap_or("");
    let looks_like_asset_file =
        raw_path.starts_with("assets/") || (last_segment.contains('.') && !last_segment.ends_with('.'));
    if is_missing_api || looks_like_asset_file {
        return (
            StatusCode::NOT_FOUND,
            [(header::CACHE_CONTROL, "no-store".to_owned())],
            "Not Found",
        )
            .into_response();
    }

    // SPA 路由回退至 index.html（严禁缓存，避免跨版本部署后指向旧 chunk 哈希）
    if let Some(index) = WebDistAssets::get("index.html") {
        return (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8".to_owned()),
                (
                    header::CACHE_CONTROL,
                    "no-cache, no-store, must-revalidate".to_owned(),
                ),
            ],
            index.data.into_owned(),
        )
            .into_response();
    }

    (StatusCode::NOT_FOUND, "Frontend assets not embedded").into_response()
}
