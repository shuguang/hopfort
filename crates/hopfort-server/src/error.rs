//! 统一 HTTP API 错误响应转换。

use axum::Json;
use axum::http::header::{HeaderValue, RETRY_AFTER};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use hopfort_types::{ApiErrorBody, AppError};
use tracing::error;

#[derive(Debug)]
pub struct ApiError(pub AppError);

pub type ApiResult<T> = Result<T, ApiError>;

impl From<AppError> for ApiError {
    fn from(err: AppError) -> Self {
        Self(err)
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        if let sqlx::Error::Database(db_err) = &err
            && db_err.code().as_deref() == Some("23505")
        {
            return Self(AppError::Conflict(
                "记录已存在，存在唯一约束冲突".to_owned(),
            ));
        }
        error!(error = %err, "database query failed");
        Self(AppError::Internal("数据库操作失败".to_owned()))
    }
}

impl From<vault_crypto::CryptoError> for ApiError {
    fn from(err: vault_crypto::CryptoError) -> Self {
        error!(error = %err, "crypto operation failed");
        Self(AppError::Internal("加密模块处理失败".to_owned()))
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            AppError::Unauthorized(_) | AppError::InvalidMfaCode => StatusCode::UNAUTHORIZED,
            AppError::Forbidden(_)
            | AppError::AccountLocked
            | AppError::AccountDisabled
            | AppError::AccountExpired
            | AppError::PolicyDenied(_) => StatusCode::FORBIDDEN,
            AppError::NotFound(_) => StatusCode::NOT_FOUND,
            AppError::Conflict(_) => StatusCode::CONFLICT,
            AppError::Validation(_) => StatusCode::BAD_REQUEST,
            AppError::RateLimited { .. } => StatusCode::TOO_MANY_REQUESTS,
            AppError::MfaRequired
            | AppError::MfaStepupRequired
            | AppError::PasswordExpired => StatusCode::PRECONDITION_REQUIRED,
            AppError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };

        let retry_after = match &self.0 {
            AppError::RateLimited {
                retry_after_secs, ..
            } => Some((*retry_after_secs).max(1)),
            _ => None,
        };

        let request_id = uuid::Uuid::now_v7().to_string();
        let message = match &self.0 {
            AppError::Internal(detail) => {
                error!(request_id = %request_id, error = %detail, "internal server error");
                format!("服务器内部错误（请求 ID: {request_id}），请查看服务端日志或联系管理员")
            }
            other => other.to_string(),
        };

        let body = ApiErrorBody {
            code: self.0.code(),
            message,
            request_id: Some(request_id),
        };
        let mut resp = (status, Json(body)).into_response();
        if let Some(secs) = retry_after
            && let Ok(val) = HeaderValue::from_str(&secs.to_string())
        {
            resp.headers_mut().insert(RETRY_AFTER, val);
        }
        resp
    }
}
