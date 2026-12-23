CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE TABLE IF NOT EXISTS tb_asset_accounts (
    id uuid NOT NULL,
    asset_id uuid NOT NULL,
    account_name character varying(128) NOT NULL,
    account_mode character varying(16) NOT NULL,
    credential_id uuid,
    CONSTRAINT tb_asset_accounts_account_mode_check CHECK (((account_mode)::text = ANY ((ARRAY['MANAGED'::character varying, 'MANUAL'::character varying])::text[])))
);

CREATE TABLE IF NOT EXISTS tb_asset_groups (
    id uuid NOT NULL,
    parent_id uuid,
    path_ids uuid[] NOT NULL,
    group_name character varying(128) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_assets (
    id uuid NOT NULL,
    group_id uuid NOT NULL,
    os_type character varying(16) NOT NULL,
    asset_name character varying(128) NOT NULL,
    address character varying(255) NOT NULL,
    endpoints jsonb NOT NULL,
    tags jsonb DEFAULT '{}'::jsonb NOT NULL,
    health_status character varying(16) DEFAULT 'UNKNOWN'::character varying NOT NULL,
    last_checked_at timestamp with time zone,
    is_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT tb_assets_os_type_check CHECK (((os_type)::text = ANY ((ARRAY['LINUX'::character varying, 'WINDOWS'::character varying])::text[])))
);

CREATE TABLE IF NOT EXISTS tb_aud_change_logs (
    id uuid NOT NULL,
    operator_id uuid NOT NULL,
    operator_name character varying(64) NOT NULL,
    op_action character varying(64) NOT NULL,
    resource_type character varying(64) NOT NULL,
    resource_id character varying(128),
    before_json jsonb,
    after_json jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_aud_commands (
    id uuid NOT NULL,
    session_id uuid NOT NULL,
    command_text text NOT NULL,
    cmd_action character varying(16) NOT NULL,
    matched_rule_id uuid,
    offset_ms integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_aud_file_transfers (
    id uuid NOT NULL,
    session_id uuid NOT NULL,
    transfer_dir character varying(16) NOT NULL,
    file_path text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    sha256_hex character varying(64),
    allowed boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_aud_login_logs (
    id uuid NOT NULL,
    user_id uuid,
    username character varying(64) NOT NULL,
    client_ip inet NOT NULL,
    event_type character varying(24) NOT NULL,
    user_agent text,
    detail text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_aud_recording_text_chunks (
    id uuid NOT NULL,
    session_id uuid NOT NULL,
    offset_ms integer NOT NULL,
    clean_text text NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_aud_sessions (
    id uuid NOT NULL,
    session_code character varying(24) NOT NULL,
    user_id uuid NOT NULL,
    username character varying(64) NOT NULL,
    client_ip inet NOT NULL,
    entry_channel character varying(24) NOT NULL,
    protocol character varying(16) NOT NULL,
    asset_id uuid NOT NULL,
    asset_name character varying(128) NOT NULL,
    asset_address character varying(255) NOT NULL,
    account_name character varying(128) NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    bytes_tx bigint DEFAULT 0 NOT NULL,
    bytes_rx bigint DEFAULT 0 NOT NULL,
    recording_path text,
    close_reason character varying(32)
);

CREATE TABLE IF NOT EXISTS tb_iam_depts (
    id uuid NOT NULL,
    parent_id uuid,
    path_ids uuid[] NOT NULL,
    dept_name character varying(128) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_iam_groups (
    id uuid NOT NULL,
    group_name character varying(128) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_iam_login_sessions (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    client_ip inet NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_active_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS tb_iam_passkeys (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    credential_id text NOT NULL,
    passkey_name character varying(120) NOT NULL,
    passkey_json jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS tb_iam_roles (
    id uuid NOT NULL,
    role_code character varying(64) NOT NULL,
    role_name character varying(128) NOT NULL,
    description text,
    is_builtin boolean DEFAULT false NOT NULL,
    permissions jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_iam_user_groups (
    user_id uuid NOT NULL,
    group_id uuid NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_iam_user_roles (
    user_id uuid NOT NULL,
    role_code character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_iam_users (
    id uuid NOT NULL,
    username character varying(64) NOT NULL,
    display_name character varying(128) NOT NULL,
    email character varying(128),
    dept_id uuid NOT NULL,
    role_code character varying(64) NOT NULL,
    password_hash text NOT NULL,
    totp_secret_enc bytea,
    totp_enabled boolean DEFAULT false NOT NULL,
    ssh_public_keys jsonb DEFAULT '[]'::jsonb NOT NULL,
    user_status character varying(16) DEFAULT 'ACTIVE'::character varying NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    valid_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    token_version bigint DEFAULT 1 NOT NULL,
    totp_recovery_hashes jsonb DEFAULT '[]'::jsonb NOT NULL,
    password_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    must_change_password boolean DEFAULT false NOT NULL,
    CONSTRAINT tb_iam_users_user_status_check CHECK (((user_status)::text = ANY ((ARRAY['ACTIVE'::character varying, 'LOCKED'::character varying, 'DISABLED'::character varying])::text[])))
);

CREATE TABLE IF NOT EXISTS tb_ops_cmd_snippets (
    id uuid NOT NULL,
    snippet_title character varying(128) NOT NULL,
    category_label character varying(64) DEFAULT '默认分组'::character varying NOT NULL,
    command_body text NOT NULL,
    scope_type character varying(16) DEFAULT 'PRIVATE'::character varying NOT NULL,
    owner_user_id uuid NOT NULL,
    owner_username character varying(64) NOT NULL,
    usage_count integer DEFAULT 0 NOT NULL,
    last_used_at timestamp with time zone,
    remark text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_pol_access_policies (
    id uuid NOT NULL,
    policy_name character varying(128) NOT NULL,
    subject_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    subject_group_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    subject_dept_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    target_asset_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    target_asset_group_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    allowed_account_names text[] DEFAULT '{}'::text[] NOT NULL,
    capabilities jsonb NOT NULL,
    cmd_rule_group_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_until timestamp with time zone,
    is_enabled boolean DEFAULT true NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_pol_cmd_acls (
    id uuid NOT NULL,
    acl_name character varying(128) NOT NULL,
    priority integer DEFAULT 50 NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    subject_mode character varying(16) DEFAULT 'ALL'::character varying NOT NULL,
    subject_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    subject_group_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    subject_dept_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    target_mode character varying(16) DEFAULT 'ALL'::character varying NOT NULL,
    target_asset_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    target_asset_group_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    account_mode character varying(16) DEFAULT 'ALL'::character varying NOT NULL,
    allowed_account_names text[] DEFAULT '{}'::text[] NOT NULL,
    cmd_rule_group_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    override_action character varying(24) DEFAULT 'INHERIT'::character varying NOT NULL,
    remark text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_pol_cmd_rule_groups (
    id uuid NOT NULL,
    rule_group_name character varying(128) NOT NULL,
    description text,
    scope_mode character varying(16) DEFAULT 'POLICY'::character varying NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    CONSTRAINT tb_pol_cmd_rule_groups_scope_mode_check CHECK (((scope_mode)::text = ANY ((ARRAY['GLOBAL'::character varying, 'POLICY'::character varying])::text[])))
);

CREATE TABLE IF NOT EXISTS tb_pol_cmd_rules (
    id uuid NOT NULL,
    group_id uuid NOT NULL,
    match_mode character varying(16) NOT NULL,
    pattern text NOT NULL,
    cmd_action character varying(16) NOT NULL,
    hint_message character varying(255) DEFAULT '该命令已被安全策略拦截'::character varying NOT NULL,
    ignore_case boolean DEFAULT true NOT NULL,
    remark character varying(255),
    CONSTRAINT tb_pol_cmd_rules_cmd_action_check CHECK (((cmd_action)::text = ANY ((ARRAY['ALLOW'::character varying, 'ALERT'::character varying, 'CONFIRM'::character varying, 'REJECT'::character varying, 'TERMINATE'::character varying])::text[]))),
    CONSTRAINT tb_pol_cmd_rules_match_mode_check CHECK (((match_mode)::text = ANY ((ARRAY['REGEX'::character varying, 'PREFIX'::character varying, 'EXACT'::character varying])::text[])))
);

CREATE TABLE IF NOT EXISTS tb_sys_ip_rules (
    id uuid NOT NULL,
    rule_type character varying(8) NOT NULL,
    ip_cidr cidr,
    remark character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ip_pattern character varying(128) DEFAULT ''::character varying NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    hit_count bigint DEFAULT 0 NOT NULL,
    last_hit_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tb_sys_ip_rules_rule_type_check CHECK (((rule_type)::text = ANY ((ARRAY['ALLOW'::character varying, 'DENY'::character varying])::text[])))
);

CREATE TABLE IF NOT EXISTS tb_sys_notify_templates (
    id uuid NOT NULL,
    template_code character varying(64) NOT NULL,
    locale character varying(16) DEFAULT 'zh-CN'::character varying NOT NULL,
    template_name character varying(120) NOT NULL,
    category character varying(32) DEFAULT 'SECURITY'::character varying NOT NULL,
    channel_type character varying(32) DEFAULT 'EMAIL'::character varying NOT NULL,
    subject_tpl character varying(255) NOT NULL,
    body_tpl text NOT NULL,
    content_format character varying(16) DEFAULT 'HTML'::character varying NOT NULL,
    available_vars jsonb DEFAULT '[]'::jsonb NOT NULL,
    extra_recipients text DEFAULT ''::text NOT NULL,
    recipient_mode character varying(16) DEFAULT 'APPEND'::character varying NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    is_builtin boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_sys_settings (
    setting_key character varying(64) NOT NULL,
    value_json jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_user_favorites (
    user_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS tb_vault_credentials (
    id uuid NOT NULL,
    cred_name character varying(128) NOT NULL,
    cred_type character varying(16) NOT NULL,
    encrypted_dek bytea NOT NULL,
    dek_nonce bytea NOT NULL,
    ciphertext bytea NOT NULL,
    payload_nonce bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    login_username character varying(128) DEFAULT ''::character varying NOT NULL,
    public_key text,
    is_shared boolean DEFAULT true NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    remark text DEFAULT ''::text NOT NULL,
    CONSTRAINT tb_vault_credentials_cred_type_check CHECK (((cred_type)::text = ANY ((ARRAY['PASSWORD'::character varying, 'SSH_KEY'::character varying])::text[])))
);

ALTER TABLE ONLY tb_asset_accounts
    ADD CONSTRAINT tb_asset_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_asset_groups
    ADD CONSTRAINT tb_asset_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_assets
    ADD CONSTRAINT tb_assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_aud_change_logs
    ADD CONSTRAINT tb_aud_change_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_aud_commands
    ADD CONSTRAINT tb_aud_commands_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_aud_file_transfers
    ADD CONSTRAINT tb_aud_file_transfers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_aud_login_logs
    ADD CONSTRAINT tb_aud_login_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_aud_recording_text_chunks
    ADD CONSTRAINT tb_aud_recording_text_chunks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_aud_sessions
    ADD CONSTRAINT tb_aud_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_iam_depts
    ADD CONSTRAINT tb_iam_depts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_iam_groups
    ADD CONSTRAINT tb_iam_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_iam_login_sessions
    ADD CONSTRAINT tb_iam_login_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_iam_passkeys
    ADD CONSTRAINT tb_iam_passkeys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_iam_roles
    ADD CONSTRAINT tb_iam_roles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_iam_user_groups
    ADD CONSTRAINT tb_iam_user_groups_pkey PRIMARY KEY (user_id, group_id);

ALTER TABLE ONLY tb_iam_user_roles
    ADD CONSTRAINT tb_iam_user_roles_pkey PRIMARY KEY (user_id, role_code);

ALTER TABLE ONLY tb_iam_users
    ADD CONSTRAINT tb_iam_users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_ops_cmd_snippets
    ADD CONSTRAINT tb_ops_cmd_snippets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_pol_access_policies
    ADD CONSTRAINT tb_pol_access_policies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_pol_cmd_acls
    ADD CONSTRAINT tb_pol_cmd_acls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_pol_cmd_rule_groups
    ADD CONSTRAINT tb_pol_cmd_rule_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_pol_cmd_rules
    ADD CONSTRAINT tb_pol_cmd_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_sys_ip_rules
    ADD CONSTRAINT tb_sys_ip_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_sys_notify_templates
    ADD CONSTRAINT tb_sys_notify_templates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_sys_settings
    ADD CONSTRAINT tb_sys_settings_pkey PRIMARY KEY (setting_key);

ALTER TABLE ONLY tb_user_favorites
    ADD CONSTRAINT tb_user_favorites_pkey PRIMARY KEY (user_id, asset_id);

ALTER TABLE ONLY tb_vault_credentials
    ADD CONSTRAINT tb_vault_credentials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY tb_asset_accounts
    ADD CONSTRAINT uk_asset_accounts_asset_name UNIQUE (asset_id, account_name);

ALTER TABLE ONLY tb_aud_sessions
    ADD CONSTRAINT uk_aud_sessions_code UNIQUE (session_code);

ALTER TABLE ONLY tb_iam_groups
    ADD CONSTRAINT uk_iam_groups_name UNIQUE (group_name);

ALTER TABLE ONLY tb_iam_roles
    ADD CONSTRAINT uk_iam_roles_code UNIQUE (role_code);

ALTER TABLE ONLY tb_iam_users
    ADD CONSTRAINT uk_iam_users_username UNIQUE (username);

ALTER TABLE ONLY tb_pol_cmd_rule_groups
    ADD CONSTRAINT uk_pol_cmd_rule_groups_name UNIQUE (rule_group_name);

CREATE INDEX IF NOT EXISTS idx_asset_accounts_credential_id ON tb_asset_accounts USING btree (credential_id);

CREATE INDEX IF NOT EXISTS idx_asset_groups_path ON tb_asset_groups USING gin (path_ids);

CREATE INDEX IF NOT EXISTS idx_assets_group_id ON tb_assets USING btree (group_id);

CREATE INDEX IF NOT EXISTS idx_assets_tags ON tb_assets USING gin (tags);

CREATE INDEX IF NOT EXISTS idx_aud_change_logs_created_at ON tb_aud_change_logs USING btree (created_at);

CREATE INDEX IF NOT EXISTS idx_aud_commands_session_id ON tb_aud_commands USING btree (session_id);

CREATE INDEX IF NOT EXISTS idx_aud_file_transfers_session_id ON tb_aud_file_transfers USING btree (session_id);

CREATE INDEX IF NOT EXISTS idx_aud_login_logs_created_at ON tb_aud_login_logs USING btree (created_at);

CREATE INDEX IF NOT EXISTS idx_aud_rec_chunks_session_id ON tb_aud_recording_text_chunks USING btree (session_id);

CREATE INDEX IF NOT EXISTS idx_aud_rec_chunks_trgm ON tb_aud_recording_text_chunks USING gin (clean_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_aud_sessions_asset_id ON tb_aud_sessions USING btree (asset_id);

CREATE INDEX IF NOT EXISTS idx_aud_sessions_started_at ON tb_aud_sessions USING btree (started_at);

CREATE INDEX IF NOT EXISTS idx_aud_sessions_user_id ON tb_aud_sessions USING btree (user_id);

CREATE INDEX IF NOT EXISTS idx_iam_depts_path ON tb_iam_depts USING gin (path_ids);

CREATE INDEX IF NOT EXISTS idx_iam_login_sessions_expires_at ON tb_iam_login_sessions USING btree (expires_at);

CREATE INDEX IF NOT EXISTS idx_iam_login_sessions_user_active ON tb_iam_login_sessions USING btree (user_id, created_at DESC) WHERE (revoked_at IS NULL);

CREATE INDEX IF NOT EXISTS idx_iam_passkeys_user_id ON tb_iam_passkeys USING btree (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_iam_user_groups_group_id ON tb_iam_user_groups USING btree (group_id);

CREATE INDEX IF NOT EXISTS idx_iam_user_roles_role ON tb_iam_user_roles USING btree (role_code);

CREATE INDEX IF NOT EXISTS idx_iam_users_dept_id ON tb_iam_users USING btree (dept_id);

CREATE INDEX IF NOT EXISTS idx_ops_cmd_snippets_owner ON tb_ops_cmd_snippets USING btree (owner_user_id, usage_count DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ops_cmd_snippets_scope ON tb_ops_cmd_snippets USING btree (scope_type, usage_count DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_pol_cmd_acls_priority ON tb_pol_cmd_acls USING btree (is_enabled, priority, created_at);

CREATE INDEX IF NOT EXISTS idx_pol_cmd_rules_group_id ON tb_pol_cmd_rules USING btree (group_id);

CREATE INDEX IF NOT EXISTS idx_sys_ip_rules_enabled_exp ON tb_sys_ip_rules USING btree (is_enabled, expires_at);

CREATE INDEX IF NOT EXISTS idx_tb_assets_sort_order ON tb_assets USING btree (sort_order, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uk_iam_passkeys_cred_id ON tb_iam_passkeys USING btree (credential_id);

CREATE UNIQUE INDEX IF NOT EXISTS uk_sys_notify_templates_code_locale ON tb_sys_notify_templates USING btree (template_code, locale);

INSERT INTO tb_iam_roles (id, role_code, role_name, description, is_builtin, permissions)
VALUES
(
    '01950000-0000-7000-8000-000000000001',
    'ADMIN',
    '系统管理员',
    '拥有平台全部资产、凭据、用户、权限策略、在线管控、审计与系统设置权限',
    TRUE,
    '[
      "workbench:access",
      "dashboard:read",
      "asset:host:read","asset:host:create","asset:host:update","asset:host:delete","asset:host:import",
      "asset:group:create","asset:group:update","asset:group:delete",
      "vault:cred:read","vault:cred:create","vault:cred:update","vault:cred:delete",
      "ops:snippet:shared_create","ops:snippet:shared_update","ops:snippet:shared_delete",
      "iam:user:read","iam:user:create","iam:user:update","iam:user:delete",
      "iam:dept:create","iam:dept:update","iam:dept:delete",
      "iam:group:read","iam:group:create","iam:group:update","iam:group:delete",
      "iam:role:read","iam:role:create","iam:role:update","iam:role:delete",
      "iam:ip_rule:read","iam:ip_rule:create","iam:ip_rule:update","iam:ip_rule:delete",
      "policy:access:read","policy:access:create","policy:access:update","policy:access:delete",
      "policy:cmd_filter:read","policy:cmd_filter:create","policy:cmd_filter:update","policy:cmd_filter:delete",
      "policy:inspect:read",
      "session:live:read","session:live:watch","session:live:kill",
      "audit:log:read","audit:recording:replay",
      "setting:system:read","setting:system:update"
    ]'::jsonb
),
(
    '01950000-0000-7000-8000-000000000002',
    'AUDITOR',
    '安全审计员',
    '拥有全局只读查看、在线会话监看、审计台账检索导出与录像回放权限',
    TRUE,
    '[
      "workbench:access",
      "dashboard:read",
      "asset:host:read",
      "vault:cred:read",
      "iam:user:read",
      "iam:group:read",
      "iam:role:read",
      "iam:ip_rule:read",
      "policy:access:read",
      "policy:cmd_filter:read",
      "policy:inspect:read",
      "session:live:read","session:live:watch",
      "audit:log:read","audit:recording:replay",
      "setting:system:read"
    ]'::jsonb
),
(
    '01950000-0000-7000-8000-000000000003',
    'OPERATOR',
    '普通运维人员',
    '仅拥有个人工作台访问已授权资产与个人常用命令集权限',
    TRUE,
    '["workbench:access"]'::jsonb
)
ON CONFLICT (role_code) DO NOTHING;

INSERT INTO tb_ops_cmd_snippets (
    id, snippet_title, category_label, command_body, scope_type,
    owner_user_id, owner_username, usage_count, remark
) VALUES
(
    '01950000-0000-7000-8000-000000000101',
    '系统负载与内存概览',
    '日常巡检',
    'uptime && free -h && df -hT',
    'SHARED',
    '00000000-0000-0000-0000-000000000000',
    'system',
    0,
    '一键查看运行时长、负载、内存与磁盘挂载使用率'
),
(
    '01950000-0000-7000-8000-000000000102',
    'CPU 占用 Top 10 进程',
    '日常巡检',
    'ps aux --sort=-%cpu | head -n 11',
    'SHARED',
    '00000000-0000-0000-0000-000000000000',
    'system',
    0,
    '快速定位高 CPU 消耗进程'
),
(
    '01950000-0000-7000-8000-000000000103',
    '查看监听端口与进程',
    '网络诊断',
    'ss -tulpn',
    'SHARED',
    '00000000-0000-0000-0000-000000000000',
    'system',
    0,
    '列出本机全部 TCP/UDP 监听端口及对应进程'
),
(
    '01950000-0000-7000-8000-000000000104',
    '查看指定目录大文件 Top 10',
    '磁盘排查',
    'du -ah {{path:/var/log}} 2>/dev/null | sort -rh | head -n {{limit:10}}',
    'SHARED',
    '00000000-0000-0000-0000-000000000000',
    'system',
    0,
    '支持动态指定目录路径与条数，排查磁盘爆满元凶'
),
(
    '01950000-0000-7000-8000-000000000105',
    '查看 Systemd 服务最近日志',
    '日志排查',
    'journalctl -u {{service:nginx}} -n {{lines:100}} --no-pager',
    'SHARED',
    '00000000-0000-0000-0000-000000000000',
    'system',
    0,
    '支持动态替换服务名与查看行数'
),
(
    '01950000-0000-7000-8000-000000000106',
    '容器运行状态与资源占用',
    '容器运维',
    '(command -v podman >/dev/null && podman ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}") || docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"',
    'SHARED',
    '00000000-0000-0000-0000-000000000000',
    'system',
    0,
    '自动兼容 Podman 与 Docker 查看当前运行容器'
)
ON CONFLICT (id) DO NOTHING;
