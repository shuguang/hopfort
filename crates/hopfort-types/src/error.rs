//! 统一错误码与错误类型。

use serde::{Deserialize, Serialize};
use thiserror::Error;
use utoipa::ToSchema;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    Unauthorized,
    Forbidden,
    NotFound,
    Conflict,
    ValidationFailed,
    RateLimited,
    MfaRequired,
    InvalidMfaCode,
    MfaStepupRequired,
    PasswordExpired,
    AccountLocked,
    AccountDisabled,
    AccountExpired,
    PolicyDenied,
    InternalError,
}

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    Unauthorized(String),
    #[error("{0}")]
    Forbidden(String),
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Conflict(String),
    #[error("{0}")]
    Validation(String),
    #[error("{message}")]
    RateLimited {
        message: String,
        retry_after_secs: u64,
    },
    #[error("需要输入多因素认证动态码")]
    MfaRequired,
    #[error("动态验证码或应急恢复码不正确")]
    InvalidMfaCode,
    #[error("该敏感操作需要通过 MFA 二次身份验证")]
    MfaStepupRequired,
    #[error("当前密码已过期，请修改密码后再继续使用")]
    PasswordExpired,
    #[error("账号已被锁定，请稍后再试或联系管理员解锁")]
    AccountLocked,
    #[error("账号已被禁用，请联系管理员")]
    AccountDisabled,
    #[error("账号已过期，请联系管理员续期")]
    AccountExpired,
    #[error("{0}")]
    PolicyDenied(String),
    #[error("Internal error: {0}")]
    Internal(String),
}

impl AppError {
    pub const fn code(&self) -> ErrorCode {
        match self {
            Self::Unauthorized(_) => ErrorCode::Unauthorized,
            Self::Forbidden(_) => ErrorCode::Forbidden,
            Self::NotFound(_) => ErrorCode::NotFound,
            Self::Conflict(_) => ErrorCode::Conflict,
            Self::Validation(_) => ErrorCode::ValidationFailed,
            Self::RateLimited { .. } => ErrorCode::RateLimited,
            Self::MfaRequired => ErrorCode::MfaRequired,
            Self::InvalidMfaCode => ErrorCode::InvalidMfaCode,
            Self::MfaStepupRequired => ErrorCode::MfaStepupRequired,
            Self::PasswordExpired => ErrorCode::PasswordExpired,
            Self::AccountLocked => ErrorCode::AccountLocked,
            Self::AccountDisabled => ErrorCode::AccountDisabled,
            Self::AccountExpired => ErrorCode::AccountExpired,
            Self::PolicyDenied(_) => ErrorCode::PolicyDenied,
            Self::Internal(_) => ErrorCode::InternalError,
        }
    }
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct ApiErrorBody {
    pub code: ErrorCode,
    pub message: String,
    pub request_id: Option<String>,
}
