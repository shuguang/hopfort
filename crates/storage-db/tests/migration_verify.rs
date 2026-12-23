//! 数据库迁移与规范合规性集成测试（设置 DATABASE_URL 时执行）。

use storage_db::{SeedConfig, connect_pool, run_migrations, seed_defaults};

#[tokio::test]
async fn migration_and_seed_verify_schema_rules() -> Result<(), Box<dyn std::error::Error>> {
    let Ok(database_url) = std::env::var("DATABASE_URL") else {
        if std::env::var("CI").is_ok() || std::env::var("HOPFORT_REQUIRE_DB_TEST").is_ok() {
            panic!("DATABASE_URL is required in CI / HOPFORT_REQUIRE_DB_TEST mode");
        }
        return Ok(());
    };

    let pool = connect_pool(&database_url, 5).await?;
    run_migrations(&pool).await?;

    // 1. 验证全部 27 张 tb_ 表均已创建
    let (table_count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'tb_%'",
    )
    .fetch_one(&pool)
    .await?;
    assert_eq!(table_count, 27, "expected exactly 27 tb_* tables");

    // 2. 验证 0 个物理外键
    let (fk_count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema = 'public' AND constraint_type = 'FOREIGN KEY'",
    )
    .fetch_one(&pool)
    .await?;
    assert_eq!(fk_count, 0, "physical foreign keys are forbidden");

    // 3. 验证种子数据幂等性
    let cfg = SeedConfig {
        admin_username: "admin",
        admin_password_hash: "$argon2id$v=19$m=19456,t=2,p=1$test$test",
    };
    let first = seed_defaults(&pool, &cfg).await?;
    let second = seed_defaults(&pool, &cfg).await?;
    assert_eq!(first.root_dept_id, second.root_dept_id);
    assert_eq!(first.root_asset_group_id, second.root_asset_group_id);
    assert!(!second.admin_created);

    Ok(())
}
