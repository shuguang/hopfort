//! 统一 API 路由装配与 OpenAPI 3.1 契约导出。

pub mod assets;
pub mod audit;
pub mod auth;
pub mod backup;
pub mod dashboard;
pub mod iam;
pub mod ip_rules;
pub mod notify;
pub mod pagination;
pub mod passkey;
pub mod policies;
pub mod rdp;
pub mod roles;
pub mod sessions;
pub mod settings;
pub mod snippets;
pub mod system_monitor;
pub mod tools;
pub mod vault;

use axum::routing::get;
use axum::{Json, Router};
use hopfort_types::{
    AccountMode, ApiErrorBody, AssetEndpoint, CmdAction, CredType, EffectiveCapabilities,
    ErrorCode, IpRuleType, MatchMode, OsType, ProtocolType, RoleCode, UserStatus,
};
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};

use crate::policy_eval::{AssetUserGrant, UserAssetGrant};
use crate::state::{ActiveSessionSummary, AppState};

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    pub status: &'static str,
    pub service: &'static str,
    pub version: &'static str,
}

#[utoipa::path(get, path = "/api/v1/health", responses((status = 200, body = HealthResponse)))]
pub async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "OK",
        service: "hopfort-server",
        version: env!("CARGO_PKG_VERSION"),
    })
}

async fn openapi_json() -> Json<utoipa::openapi::OpenApi> {
    Json(ApiDoc::openapi())
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "HopFort API",
        version = "0.1.0",
        description = "HopFort 开源跳板机 v1 REST API"
    ),
    paths(
        health,
        auth::login,
        auth::logout,
        auth::me,
        auth::change_password,
        auth::password_expired_reset,
        auth::update_ssh_keys,
        auth::mfa_stepup,
        auth::list_my_login_sessions,
        auth::revoke_my_login_session,
        auth::revoke_other_login_sessions,
        auth::totp_setup,
        auth::totp_confirm,
        auth::totp_disable,
        auth::totp_regenerate_recovery_codes,
        auth::totp_enroll_complete,
        passkey::list_my_passkeys,
        passkey::delete_my_passkey,
        backup::list_backup_files,
        backup::create_manual_backup,
        backup::download_backup_file,
        backup::restore_backup_file,
        backup::upload_and_restore_backup,
        backup::remove_backup_file,
        notify::get_smtp_config,
        notify::update_smtp_config,
        notify::test_smtp_config,
        notify::list_notify_templates,
        notify::update_notify_template,
        notify::toggle_notify_template_status,
        notify::reset_notify_template,
        iam::list_depts,
        iam::reorder_depts,
        iam::create_dept,
        iam::update_dept,
        iam::delete_dept,
        roles::list_roles,
        roles::create_role,
        roles::update_role,
        roles::delete_role,
        iam::list_users,
        iam::create_user,
        iam::update_user,
        iam::delete_user,
        iam::reset_user_mfa,
        iam::list_groups,
        iam::create_group,
        iam::update_group,
        iam::delete_group,
        iam::set_group_members,
        assets::list_asset_groups,
        assets::reorder_asset_groups,
        assets::create_asset_group,
        assets::update_asset_group,
        assets::delete_asset_group,
        assets::list_assets,
        assets::reorder_assets,
        assets::create_asset,
        assets::update_asset,
        assets::toggle_asset_status,
        assets::delete_asset,
        assets::test_asset_connectivity,
        assets::export_assets_csv,
        assets::import_assets_csv,
        assets::batch_change_group,
        assets::batch_update_tags,
        assets::list_asset_accounts,
        assets::create_asset_account,
        assets::delete_asset_account,
        vault::list_credentials,
        vault::create_credential,
        vault::update_credential,
        vault::toggle_credential_status,
        vault::delete_credential,
        vault::list_credential_refs,
        policies::my_authorized_assets,
        policies::list_cmd_groups,
        policies::create_cmd_group,
        policies::delete_cmd_group,
        policies::list_cmd_rules,
        policies::create_cmd_rule,
        policies::delete_cmd_rule,
        policies::list_access_policies,
        policies::create_access_policy,
        policies::update_access_policy,
        policies::delete_access_policy,
        policies::inspect_user_grants,
        policies::inspect_asset_grants,
        settings::dashboard_stats,
        settings::list_settings,
        settings::update_setting,
        ip_rules::list_ip_rules,
        ip_rules::create_ip_rule,
        ip_rules::delete_ip_rule,
        settings::list_favorites,
        settings::add_favorite,
        settings::remove_favorite,
        sessions::list_active_sessions,
        sessions::kill_session,
        sessions::issue_ws_ticket,
        audit::list_login_logs,
        audit::list_change_logs,
        audit::list_session_logs,
        audit::list_command_logs,
        audit::list_file_transfer_logs,
        audit::get_session_recording,
        audit::search_recordings,
    ),
    components(schemas(
        HealthResponse,
        ApiErrorBody,
        ErrorCode,
        RoleCode,
        UserStatus,
        OsType,
        ProtocolType,
        CredType,
        AccountMode,
        MatchMode,
        CmdAction,
        IpRuleType,
        AssetEndpoint,
        EffectiveCapabilities,
        UserAssetGrant,
        AssetUserGrant,
        auth::LoginRequest,
        auth::LoginResponse,
        auth::UserProfile,
        auth::ChangePasswordRequest,
        auth::ExpiredPasswordResetRequest,
        auth::MfaStepupResponse,
        auth::LoginSessionItem,
        auth::UpdateSshKeysRequest,
        passkey::PasskeyItem,
        backup::CreateBackupRequest,
        crate::backup::BackupFileInfo,
        crate::backup::RestoreResult,
        notify::SmtpConfigView,
        notify::UpdateSmtpConfigRequest,
        notify::TestSmtpRequest,
        notify::NotifyTemplateItem,
        notify::UpdateNotifyTemplateRequest,
        notify::ToggleTemplateStatusRequest,
        auth::TotpSetupResponse,
        auth::TotpCodeRequest,
        auth::TotpEnrollCompleteRequest,
        auth::TotpEnrollCompleteResponse,
        iam::DeptItem,
        iam::CreateDeptRequest,
        iam::UpdateDeptRequest,
        iam::ReorderDeptsRequest,
        iam::UserItem,
        iam::CreateUserRequest,
        iam::UpdateUserRequest,
        iam::GroupItem,
        iam::UpsertGroupRequest,
        iam::SetGroupMembersRequest,
        roles::RoleItem,
        roles::CreateRoleRequest,
        roles::UpdateRoleRequest,
        assets::AssetGroupItem,
        assets::CreateAssetGroupRequest,
        assets::UpdateAssetGroupRequest,
        assets::ReorderAssetGroupsRequest,
        assets::AssetItem,
        assets::UpsertAssetRequest,
        assets::ToggleAssetStatusRequest,
        assets::AssetAccountItem,
        assets::CreateAssetAccountRequest,
        assets::ImportCsvRequest,
        assets::ImportCsvResponse,
        assets::BatchGroupRequest,
        assets::BatchTagsRequest,
        assets::ReorderAssetsRequest,
        assets::ConnectivityTestResult,
        vault::CredentialItem,
        vault::CreateCredentialRequest,
        vault::UpdateCredentialRequest,
        vault::ToggleCredentialStatusRequest,
        vault::CredentialRefItem,
        policies::CmdRuleGroupItem,
        policies::CreateCmdRuleGroupRequest,
        policies::CmdRuleItem,
        policies::CreateCmdRuleRequest,
        policies::AccessPolicyItem,
        policies::UpsertAccessPolicyRequest,
        settings::DashboardStats,
        settings::UpdateSettingRequest,
        ip_rules::IpRuleItem,
        ip_rules::CreateIpRuleRequest,
        ActiveSessionSummary,
        sessions::IssueWsTicketRequest,
        sessions::IssueWsTicketResponse,
        sessions::SftpMkdirRequest,
        sessions::SftpRenameRequest,
        sessions::SftpEntryItem,
        audit::LoginLogItem,
        audit::ChangeLogItem,
        audit::SessionLogItem,
        audit::CommandLogItem,
        audit::CommandLogPageResponse,
        audit::FileTransferLogItem,
        audit::RecordingSearchHit,
    ))
)]
pub struct ApiDoc;

pub fn api_router() -> Router<AppState> {
    Router::new()
        .route("/health", get(health))
        .route("/openapi.json", get(openapi_json))
        .merge(auth::router())
        .merge(passkey::router())
        .merge(backup::router())
        .merge(notify::router())
        .merge(dashboard::router())
        .merge(iam::router())
        .merge(ip_rules::router())
        .merge(roles::router())
        .merge(assets::router())
        .merge(vault::router())
        .merge(policies::router())
        .merge(rdp::router())
        .merge(sessions::router())
        .merge(audit::router())
        .merge(settings::router())
        .merge(snippets::router())
        .merge(system_monitor::router())
        .merge(tools::router())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openapi_spec_contains_core_paths() -> Result<(), serde_json::Error> {
        let json = serde_json::to_string(&ApiDoc::openapi())?;
        assert!(json.contains("/api/v1/health"));
        assert!(json.contains("/api/v1/auth/login"));
        assert!(json.contains("/api/v1/assets"));
        assert!(json.contains("/api/v1/vault/credentials"));
        assert!(json.contains("/api/v1/policies/access"));
        Ok(())
    }
}
