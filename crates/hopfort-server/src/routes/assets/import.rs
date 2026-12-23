//! 资产连通性测试与 CSV 批量导入导出。

use std::time::Duration;

use axum::Json;
use axum::extract::{Path, State};
use chrono::{DateTime, Utc};
use hopfort_types::{
    AppError, AssetEndpoint, DEFAULT_CONNECT_TIMEOUT_SECS, DEFAULT_RDP_PORT, DEFAULT_SSH_PORT,
    OsType, PERM_ASSET_HOST_IMPORT, PERM_ASSET_HOST_READ, PERM_ASSET_HOST_UPDATE, ProtocolType,
};
use serde::{Deserialize, Serialize};
use tokio::net::TcpStream;
use tokio::time::timeout;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit::record_change_log;
use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

#[derive(Debug, Deserialize, ToSchema)]
pub struct ImportCsvRequest {
    pub group_id: Uuid,
    pub csv_text: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ImportCsvResponse {
    pub imported: usize,
    pub errors: Vec<String>,
}


#[derive(Debug, Serialize, ToSchema)]
pub struct ConnectivityTestResult {
    pub asset_id: Uuid,
    pub health_status: String,
    pub detail: String,
    pub checked_at: DateTime<Utc>,
}

#[utoipa::path(post, path = "/api/v1/assets/{id}/test", responses((status = 200, body = ConnectivityTestResult)))]
pub async fn test_asset_connectivity(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ConnectivityTestResult>> {
    user.require_any_perm(&[PERM_ASSET_HOST_IMPORT, PERM_ASSET_HOST_UPDATE])?;
    let row: Option<(String, String, serde_json::Value)> =
        sqlx::query_as("SELECT os_type, address, endpoints FROM tb_assets WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;

    let Some((os_type, address, endpoints_json)) = row else {
        return Err(ApiError(AppError::NotFound("主机资产不存在".to_owned())));
    };

    let endpoints: Vec<AssetEndpoint> = serde_json::from_value(endpoints_json).unwrap_or_default();
    let target_port = endpoints
        .first()
        .map(|e| e.port)
        .unwrap_or(if os_type == "WINDOWS" {
            DEFAULT_RDP_PORT
        } else {
            DEFAULT_SSH_PORT
        });

    let target_addr = format!("{address}:{target_port}");
    let checked_at = Utc::now();
    let (health_status, detail) = match timeout(
        Duration::from_secs(DEFAULT_CONNECT_TIMEOUT_SECS),
        TcpStream::connect(&target_addr),
    )
    .await
    {
        Ok(Ok(_)) => ("ONLINE".to_owned(), format!("TCP {target_addr} 连通正常")),
        Ok(Err(e)) => (
            "OFFLINE".to_owned(),
            format!("TCP {target_addr} 连接失败: {e}"),
        ),
        Err(_) => (
            "OFFLINE".to_owned(),
            format!("TCP {target_addr} 连接超时（{DEFAULT_CONNECT_TIMEOUT_SECS}s）"),
        ),
    };

    sqlx::query(
        "UPDATE tb_assets SET health_status = $1, last_checked_at = $2, updated_at = NOW() WHERE id = $3",
    )
    .bind(&health_status)
    .bind(checked_at)
    .bind(id)
    .execute(&state.pool)
    .await?;

    Ok(Json(ConnectivityTestResult {
        asset_id: id,
        health_status,
        detail,
        checked_at,
    }))
}

#[utoipa::path(get, path = "/api/v1/assets/export-csv", responses((status = 200, body = String)))]
pub async fn export_assets_csv(State(state): State<AppState>, user: AuthUser) -> ApiResult<String> {
    user.require_any_perm(&[PERM_ASSET_HOST_READ, PERM_ASSET_HOST_IMPORT])?;
    let rows: Vec<(String, String, String, serde_json::Value)> = sqlx::query_as(
        "SELECT asset_name, os_type, address, endpoints FROM tb_assets ORDER BY asset_name ASC",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut csv = String::from("asset_name,os_type,address,port\n");
    for (name, os_type, address, endpoints_json) in rows {
        let eps: Vec<AssetEndpoint> = serde_json::from_value(endpoints_json).unwrap_or_default();
        let port = eps
            .first()
            .map(|e| e.port)
            .unwrap_or(if os_type == "WINDOWS" {
                DEFAULT_RDP_PORT
            } else {
                DEFAULT_SSH_PORT
            });
        csv.push_str(&format!(
            "{},{},{},{port}\n",
            escape_csv_cell(&name),
            escape_csv_cell(&os_type),
            escape_csv_cell(&address),
        ));
    }
    Ok(csv)
}

#[utoipa::path(
    post,
    path = "/api/v1/assets/import-csv",
    request_body = ImportCsvRequest,
    responses((status = 200, body = ImportCsvResponse))
)]
pub async fn import_assets_csv(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ImportCsvRequest>,
) -> ApiResult<Json<ImportCsvResponse>> {
    user.require_perm(PERM_ASSET_HOST_IMPORT)?;

    let mut tx = state.pool.begin().await?;
    let group_exists: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM tb_asset_groups WHERE id = $1 FOR SHARE")
            .bind(req.group_id)
            .fetch_optional(&mut *tx)
            .await?;
    if group_exists.is_none() {
        return Err(ApiError(AppError::NotFound(
            "目标资产分组不存在或已被删除".to_owned(),
        )));
    }

    let mut imported = 0usize;
    let mut errors = Vec::new();
    for (idx, line) in req.csv_text.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || (idx == 0 && trimmed.starts_with("asset_name")) {
            continue;
        }
        let cols = parse_csv_row(trimmed);
        if cols.len() < 3 {
            errors.push(format!("第 {} 行格式不足 3 列", idx + 1));
            continue;
        }
        let asset_name = cols[0].trim();
        let os_upper = cols[1].trim().to_uppercase();
        let address = cols[2].trim();
        if asset_name.is_empty() || address.is_empty() {
            errors.push(format!("第 {} 行资产名称或地址不能为空", idx + 1));
            continue;
        }
        let os_type = match os_upper.as_str() {
            "LINUX" => OsType::Linux,
            "WINDOWS" => OsType::Windows,
            _ => {
                errors.push(format!("第 {} 行无效操作系统类型: {}", idx + 1, cols[1]));
                continue;
            }
        };
        let default_port = if os_type == OsType::Windows {
            DEFAULT_RDP_PORT
        } else {
            DEFAULT_SSH_PORT
        };
        let port: u16 = match cols.get(3).map(|s| s.trim()).filter(|s| !s.is_empty()) {
            None => default_port,
            Some(raw_port) => match raw_port.parse::<u16>() {
                Ok(p) if p > 0 => p,
                _ => {
                    errors.push(format!("第 {} 行无效端口号: {raw_port}", idx + 1));
                    continue;
                }
            },
        };
        let endpoints = if os_type == OsType::Windows {
            vec![AssetEndpoint {
                protocol: ProtocolType::Rdp,
                port,
                rdp_options: None,
                vnc_options: None,
                telnet_options: None,
            }]
        } else {
            vec![
                AssetEndpoint {
                    protocol: ProtocolType::Ssh,
                    port,
                    rdp_options: None,
                    vnc_options: None,
                    telnet_options: None,
                },
                AssetEndpoint {
                    protocol: ProtocolType::Sftp,
                    port,
                    rdp_options: None,
                    vnc_options: None,
                    telnet_options: None,
                },
            ]
        };

        let id = Uuid::now_v7();
        sqlx::query(
            r#"
            INSERT INTO tb_assets (id, group_id, os_type, asset_name, address, endpoints)
            VALUES ($1, $2, $3, $4, $5, $6)
            "#,
        )
        .bind(id)
        .bind(req.group_id)
        .bind(os_upper)
        .bind(asset_name)
        .bind(address)
        .bind(serde_json::to_value(&endpoints).unwrap_or_default())
        .execute(&mut *tx)
        .await?;
        imported += 1;
    }
    tx.commit().await?;

    record_change_log(
        &state.pool,
        &user,
        "ASSET_IMPORT_CSV",
        "ASSET",
        None,
        None,
        Some(serde_json::json!({ "imported": imported, "error_count": errors.len() })),
    )
    .await;

    Ok(Json(ImportCsvResponse { imported, errors }))
}

/// 简单 RFC 4180 单行 CSV 解析器（支持双引号包裹逗号及 `""` 转义）。
fn parse_csv_row(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '"' if in_quotes => {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    cur.push('"');
                } else {
                    in_quotes = false;
                }
            }
            '"' if cur.trim().is_empty() => {
                cur.clear();
                in_quotes = true;
            }
            ',' if !in_quotes => {
                fields.push(cur.trim().to_owned());
                cur.clear();
            }
            other => cur.push(other),
        }
    }
    fields.push(cur.trim().to_owned());
    fields
}

/// 对 CSV 单元格进行 RFC 4180 转义，并防御电子表格公式注入（Excel / LibreOffice DDE）。
fn escape_csv_cell(raw: &str) -> String {
    let formula_risk = raw.starts_with(['=', '+', '-', '@', '\t', '\r'])
        || raw.trim_start().starts_with(['=', '+', '-', '@']);
    let safe = if formula_risk {
        format!("'{raw}")
    } else {
        raw.to_owned()
    };
    if safe.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", safe.replace('"', "\"\""))
    } else {
        safe
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escape_csv_cell_neutralizes_formula_injection_and_quotes_rfc4180() {
        assert_eq!(escape_csv_cell("prod-web-01"), "prod-web-01");
        assert_eq!(
            escape_csv_cell("=CMD|' /C calc'!A0"),
            "'=CMD|' /C calc'!A0"
        );
        assert_eq!(escape_csv_cell("+1+1"), "'+1+1");
        assert_eq!(escape_csv_cell("-2+3"), "'-2+3");
        assert_eq!(escape_csv_cell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
        assert_eq!(escape_csv_cell("  =HYPERLINK(\"http://evil\")"), "\"'  =HYPERLINK(\"\"http://evil\"\")\"");
        assert_eq!(escape_csv_cell("web,db"), "\"web,db\"");
    }
}
