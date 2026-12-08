package com.yifulu.market.infrastructure.gateway;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 微信支付 APIv3 协议验签与外部网关适配错误码（与内部领域错误码隔离）。 */
public enum GatewayErrorCode implements ErrorCode {
    DUPLICATE_ACCOUNT_MAPPING, DUPLICATE_WECHAT_RECEIVER, FUNDS_APPROVAL_REQUIRED, HTTPS_NOTIFY_URL_REQUIRED, INVALID_ACCOUNT_KEY, INVALID_MCHID, INVALID_PROVIDER_ORDER_NO, INVALID_SUBMCHID, LOGISTICS_PROVIDER_UNAVAILABLE, LOGISTICS_TRACKING_UNAVAILABLE, PASSWORD_TOO_SHORT, PASSWORD_TOO_WEAK, UNSUPPORTED_WECHAT_MODE, WAYBILL_PROVIDER_UNAVAILABLE, WECHAT_ACCOUNT_MISMATCH, WECHAT_ALGORITHM_UNSUPPORTED, WECHAT_APPID_MISMATCH, WECHAT_CODE_REJECTED, WECHAT_DECRYPTION_FAILED, WECHAT_EVENT_UNSUPPORTED, WECHAT_HTTP_404, WECHAT_IDENTITY_UNAVAILABLE, WECHAT_NOTIFY_PATH_MISMATCH, WECHAT_ORDER_CLOSED, WECHAT_OUT_TRADE_NO_USED, WECHAT_REFUND_AMOUNT_EXCEEDED, WECHAT_REFUND_PARAM_MISMATCH, WECHAT_RESPONSE_INVALID, WECHAT_RESPONSE_TOO_LARGE, WECHAT_SHIPPING_UNAVAILABLE, WECHAT_SIGNATURE_INVALID, WECHAT_SIMULATOR_NOTIFICATION_REJECTED, WECHAT_SIMULATOR_PREPAY_REQUIRED, WECHAT_SIMULATOR_TRADE_CLOSED, WECHAT_TIMESTAMP_INVALID, WECHAT_TOKEN_UNAVAILABLE, WECHAT_TRADE_NOT_PAID;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    GatewayErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    GatewayErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    GatewayErrorCode(ErrorCategory category, boolean definiteRejection) {
        this.category = category;
        this.definiteRejection = definiteRejection;
    }

    @Override
    public String code() {
        return name();
    }

    @Override
    public ErrorCategory category() {
        return category;
    }

    @Override
    public boolean definiteRejection() {
        return definiteRejection;
    }
}
