package com.yifulu.market.domain.operations.model.valobj;

/** 非通用写命令内核直接写入 {@code AuditEntry} 的受控审计动作编码（保持历史持久化字符串不变）。 */
public enum AuditAction {
    REENCRYPT_SENSITIVE_AGGREGATES("ReencryptSensitiveAggregates"), ROTATE_SUPPLIER_API_KEY(
            "RotateSupplierApiKey"), WECHAT_PAYMENT_VERIFIED("WechatPaymentVerified"), WECHAT_ORDER_CLOSED(
                    "WechatOrderClosed"), WECHAT_REFUND_AUTHORIZED("WechatRefundAuthorized"), WECHAT_REFUND_VERIFIED(
                            "WechatRefundVerified"), WECHAT_REFUND_ABNORMAL("WechatRefundAbnormal");

    private final String code;

    AuditAction(String code) {
        this.code = code;
    }

    public String code() {
        return code;
    }
}
