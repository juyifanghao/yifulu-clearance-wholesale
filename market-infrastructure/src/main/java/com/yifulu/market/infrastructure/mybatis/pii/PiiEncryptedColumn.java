package com.yifulu.market.infrastructure.mybatis.pii;

/**
 * 关系表中全部受 AES-256-GCM AAD 保护的加密列清单（供 PII 状态审计、恢复校验与批量密钥轮换使用）。
 *
 * <p>当前 {@code db/migration-v2}（V1–V10）将应用层字段级加密精准收敛至 3 类强敏感秘密（7 张表的 7 列密文）：
 * <ul>
 *   <li>用户与收货手机号：{@code user_account.phone_enc}（V10）、{@code trade_order.phone_enc}、{@code fulfillment_dispatch.phone_enc}、{@code buyer_address.phone_enc}（V8）；</li>
 *   <li>买家/开票银行账号：{@code invoice_profile.bank_account_enc}、{@code invoice_request.bank_account_enc}；</li>
 *   <li>P0-4 自提取件码：{@code shipment.pickup_code_enc}。</li>
 * </ul>
 *
 * <p>表名、主键列名与密文列名均为受控编译期常量，严禁由外部输入拼接；{@code preserveUpdatedAt} 标记
 * 定义了 {@code ON UPDATE CURRENT_TIMESTAMP(3)} 的业务表，确保在线密钥轮换不篡改历史 {@code updated_at}。
 */
public enum PiiEncryptedColumn {
    USER_ACCOUNT_PHONE("user_account", "id", "phone_enc", true), ORDER_PHONE("trade_order", "id", "phone_enc",
            true), DISPATCH_PHONE("fulfillment_dispatch", "id", "phone_enc", true), SHIPMENT_PICKUP_CODE("shipment",
                    "id", "pickup_code_enc", true), INVOICE_PROFILE_BANK_ACCOUNT("invoice_profile", "id",
                            "bank_account_enc", false), INVOICE_REQ_BANK_ACCOUNT("invoice_request", "id",
                                    "bank_account_enc", false), BUYER_ADDRESS_PHONE("buyer_address", "id", "phone_enc",
                                            true);

    private final String tableName;
    private final String pkColumn;
    private final String encColumn;
    private final boolean preserveUpdatedAt;

    PiiEncryptedColumn(String tableName, String pkColumn, String encColumn, boolean preserveUpdatedAt) {
        this.tableName = tableName;
        this.pkColumn = pkColumn;
        this.encColumn = encColumn;
        this.preserveUpdatedAt = preserveUpdatedAt;
    }

    public String tableName() {
        return tableName;
    }

    public String pkColumn() {
        return pkColumn;
    }

    public String encColumn() {
        return encColumn;
    }

    public boolean preserveUpdatedAt() {
        return preserveUpdatedAt;
    }
}
