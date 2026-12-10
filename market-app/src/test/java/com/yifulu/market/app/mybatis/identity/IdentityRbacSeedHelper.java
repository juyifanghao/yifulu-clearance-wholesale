package com.yifulu.market.app.mybatis.identity;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Locale;
import javax.sql.DataSource;

/**
 * 身份与 RBAC 真实 MySQL 集成测试的规模化种子灌入工具。
 *
 * <p>复刻 W6 性能基线中触发 617 条 SQL 的数据规模：200 商家 + 60 供应商 + 300 无关用户 + 1,000+ 无关角色绑定，
 * 同时为目标用户构造“平台角色 + 2 家生效商家角色（含 1 个停用自定义角色防泄漏）+ 仅含停用角色的商家 + 直属店主商家
 * + 1 活跃供应商 + 1 停用供应商”全覆盖测试锚点。
 */
public final class IdentityRbacSeedHelper {
    public static final String TARGET_USER_ID = "u_target_me";
    public static final String TARGET_LOGIN = "target_ops@yifulu.cn";
    public static final String PURE_BUYER_USER_ID = "u_pure_buyer";
    public static final String MERCHANT_1_ID = "m_001";
    public static final String MERCHANT_2_ID = "m_002";
    public static final String MERCHANT_3_DISABLED_ONLY_ID = "m_003";
    public static final String MERCHANT_4_OWNED_ID = "m_004";
    public static final String SUPPLIER_ACTIVE_ID = "sup_001";
    public static final String SUPPLIER_DISABLED_ID = "sup_002";

    private static final String[] MERCHANT_ROLE_CODES = {"CATALOG", "FULFILLMENT", "AFTERSALES"};

    private IdentityRbacSeedHelper() {
    }

    /** 灌入 W6 规模种子数据并刷新 InnoDB 索引统计信息。 */
    public static SeedAnchors seedW6ScaleDataset(DataSource dataSource, FieldCryptoSupport crypto, Instant anchorNow)
            throws SQLException {
        LocalDateTime now = LocalDateTime.ofInstant(anchorNow, ZoneOffset.UTC);
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            seedUsers(conn, now);
            seedMerchants(conn, now);
            seedSuppliersAndMembers(conn, now);
            seedUserRoles(conn, now);
            seedBackgroundSessions(conn, now);
            conn.commit();
        }
        analyzeIdentityTables(dataSource);
        String sampleSessionId = String.format(Locale.ROOT, "%064x", 1);
        return new SeedAnchors(
                TARGET_USER_ID,
                TARGET_LOGIN,
                TARGET_LOGIN,
                "wx_open_bg_001",
                PURE_BUYER_USER_ID,
                MERCHANT_1_ID,
                MERCHANT_2_ID,
                MERCHANT_3_DISABLED_ONLY_ID,
                MERCHANT_4_OWNED_ID,
                SUPPLIER_ACTIVE_ID,
                SUPPLIER_DISABLED_ID,
                sampleSessionId,
                now);
    }

    private static void seedUsers(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO user_account (
                    id, version, login, password_hash,
                    open_id, enabled, created_at, updated_at
                ) VALUES (?, 0, ?, 'pbkdf2$hash', ?, ?, ?, ?)
                """)) {
            addUserBatch(ps, TARGET_USER_ID, TARGET_LOGIN, "wx_open_target", true, now);
            addUserBatch(ps, PURE_BUYER_USER_ID, "pure_buyer@yifulu.cn", null, true, now);
            for (int idx = 1; idx <= 300; idx++) {
                String uid = String.format(Locale.ROOT, "u_bg_%03d", idx);
                String login = String.format(Locale.ROOT, "bg_user_%03d@yifulu.cn", idx);
                String openId = idx <= 50 ? String.format(Locale.ROOT, "wx_open_bg_%03d", idx) : null;
                boolean enabled = idx <= 270;
                LocalDateTime userTime = now.minusMinutes(idx);
                addUserBatch(ps, uid, login, openId, enabled, userTime);
            }
            ps.executeBatch();
        }
    }

    private static void addUserBatch(
            PreparedStatement ps,
            String uid,
            String login,
            String openId,
            boolean enabled,
            LocalDateTime now) throws SQLException {
        ps.setString(1, uid);
        ps.setString(2, login);
        ps.setString(3, openId);
        ps.setBoolean(4, enabled);
        ps.setObject(5, now);
        ps.setObject(6, now);
        ps.addBatch();
    }

    private static void seedMerchants(Connection conn, LocalDateTime now)
            throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO merchant (
                    id, version, owner_id, legal_name, qualification_ref, categories_json, state,
                    payee_ref, seller_type, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, '["GENERAL"]', 'ACTIVE', ?, ?, ?, ?)
                """)) {
            for (int idx = 1; idx <= 200; idx++) {
                String mid = String.format(Locale.ROOT, "m_%03d", idx);
                String ownerId = mid.equals(MERCHANT_4_OWNED_ID)
                        ? TARGET_USER_ID
                        : String.format(Locale.ROOT, "u_bg_%03d", idx);
                String legalName = "易富路批发主体_" + String.format(Locale.ROOT, "%03d", idx);
                String sellerType = idx % 3 == 0 ? "FACTORY" : (idx % 2 == 0 ? "SELF_OPERATED" : "MERCHANT");
                ps.setString(1, mid);
                ps.setString(2, ownerId);
                ps.setString(3, legalName);
                ps.setString(4, "QUAL-" + mid);
                ps.setString(5, "PAYEE-" + mid);
                ps.setString(6, sellerType);
                ps.setObject(7, now);
                ps.setObject(8, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void seedSuppliersAndMembers(Connection conn, LocalDateTime now)
            throws SQLException {
        try (PreparedStatement supPs = conn.prepareStatement("""
                INSERT INTO supplier (
                    id, version, merchant_id, name, contact_name, contact_phone,
                    state, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)
                """);
                PreparedStatement memPs = conn.prepareStatement("""
                        INSERT INTO supplier_member (supplier_id, user_id, created_at) VALUES (?, ?, ?)
                        """)) {
            for (int idx = 1; idx <= 60; idx++) {
                String supId = String.format(Locale.ROOT, "sup_%03d", idx);
                String mid = String.format(Locale.ROOT, "m_%03d", idx);
                String state = (idx == 2 || idx % 10 == 0) ? "DISABLED" : "ACTIVE";
                supPs.setString(1, supId);
                supPs.setString(2, mid);
                supPs.setString(3, "慈溪源头工厂_" + String.format(Locale.ROOT, "%03d", idx));
                supPs.setString(4, "联系人_" + idx);
                supPs.setString(5, String.format(Locale.ROOT, "1390001%04d", idx));
                supPs.setString(6, state);
                supPs.setObject(7, now);
                supPs.setObject(8, now);
                supPs.addBatch();

                String bgMember = String.format(Locale.ROOT, "u_bg_%03d", ((idx - 1) % 300) + 1);
                memPs.setString(1, supId);
                memPs.setString(2, bgMember);
                memPs.setObject(3, now);
                memPs.addBatch();
            }
            // 目标用户绑定 1 个活跃供应商（sup_001）+ 1 个已停用供应商（sup_002，必须被过滤）
            memPs.setString(1, SUPPLIER_ACTIVE_ID);
            memPs.setString(2, TARGET_USER_ID);
            memPs.setObject(3, now);
            memPs.addBatch();
            memPs.setString(1, SUPPLIER_DISABLED_ID);
            memPs.setString(2, TARGET_USER_ID);
            memPs.setObject(3, now);
            memPs.addBatch();

            supPs.executeBatch();
            memPs.executeBatch();
        }
    }

    private static void seedUserRoles(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT IGNORE INTO user_role (
                    user_id, scope_type, scope_id, role_code, created_at
                ) VALUES (?, ?, ?, ?, ?)
                """)) {
            addUserRole(ps, TARGET_USER_ID, "PLATFORM", "", "FINANCE", now);
            addUserRole(ps, TARGET_USER_ID, "MERCHANT", MERCHANT_1_ID, "FULFILLMENT", now);
            addUserRole(ps, TARGET_USER_ID, "MERCHANT", MERCHANT_2_ID, "AFTERSALES", now);

            // 灌入 1,000 条无关角色绑定（250 背景用户 * 4 条绑定）
            for (int uIdx = 1; uIdx <= 250; uIdx++) {
                String uid = String.format(Locale.ROOT, "u_bg_%03d", uIdx);
                for (int slot = 0; slot < 4; slot++) {
                    int mNum = ((uIdx * 3 + slot * 7) % 50) + 1;
                    String mid = String.format(Locale.ROOT, "m_%03d", mNum);
                    String roleCode = MERCHANT_ROLE_CODES[(uIdx + slot) % MERCHANT_ROLE_CODES.length];
                    addUserRole(ps, uid, "MERCHANT", mid, roleCode, now);
                }
            }
            ps.executeBatch();
        }
    }

    private static void seedBackgroundSessions(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO user_session (id, version, user_id, expires_at, revoked, created_at, updated_at)
                VALUES (?, 0, ?, ?, ?, ?, ?)
                """)) {
            for (int idx = 1; idx <= 120; idx++) {
                String sid = String.format(Locale.ROOT, "%064x", idx);
                String uid = String.format(Locale.ROOT, "u_bg_%03d", idx);
                LocalDateTime expiresAt = idx <= 40 ? now.minusHours(24L + idx) : now.plusHours(8);
                boolean revoked = idx % 3 == 0;
                ps.setString(1, sid);
                ps.setString(2, uid);
                ps.setObject(3, expiresAt);
                ps.setBoolean(4, revoked);
                ps.setObject(5, now);
                ps.setObject(6, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void analyzeIdentityTables(DataSource dataSource) throws SQLException {
        String sql = "ANALYZE TABLE user_account, user_session, user_role, merchant, supplier, supplier_member";
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            stmt.execute(sql);
        }
    }

    private static void addUserRole(
            PreparedStatement ps,
            String userId,
            String scopeType,
            String scopeId,
            String roleCode,
            LocalDateTime now) throws SQLException {
        ps.setString(1, userId);
        ps.setString(2, scopeType);
        ps.setString(3, scopeId);
        ps.setString(4, roleCode);
        ps.setObject(5, now);
        ps.addBatch();
    }

    /** 种子锚点汇总，供功能校验与全量 EXPLAIN 样例参数复用。 */
    public record SeedAnchors(
            String targetUserId,
            String targetLogin,
            String targetLoginBidx,
            String bgOpenIdBidx,
            String pureBuyerUserId,
            String merchant1Id,
            String merchant2Id,
            String merchant3DisabledOnlyId,
            String merchant4OwnedId,
            String activeSupplierId,
            String disabledSupplierId,
            String sampleSessionId,
            LocalDateTime anchorTime) {}
}
