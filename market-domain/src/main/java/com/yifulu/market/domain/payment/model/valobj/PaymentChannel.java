package com.yifulu.market.domain.payment.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;
import java.util.Optional;

/** 受控支付与退款结算渠道：微信支付、对公银行转账、本地测试演示通道。 */
public enum PaymentChannel implements CodedEnum {
    WECHAT, BANK, TEST;

    @Override
    public ErrorCode invalidError() {
        return PaymentErrorCode.INVALID_PAYMENT_CHANNEL;
    }

    public static Optional<PaymentChannel> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (PaymentChannel value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public static PaymentChannel parse(String raw) {
        return tryParse(raw).orElseThrow(() -> new BusinessException(PaymentErrorCode.INVALID_PAYMENT_CHANNEL));
    }

    public static PaymentChannel fromNullable(String raw) {
        return raw == null || raw.isBlank() ? null : parse(raw);
    }

    public boolean isWechat() {
        return this == WECHAT;
    }

    public boolean isBank() {
        return this == BANK;
    }

    public boolean isTest() {
        return this == TEST;
    }

    /** BANK 与 TEST 渠道允许财务人工核实未付后关单；WECHAT 必须经渠道关单适配器核对。 */
    public boolean supportsManualUnpaidClose() {
        return this == BANK || this == TEST;
    }

    /** 微信外部交易号区分大小写，银行回单号与测试流水号按不区分大小写归并去重。 */
    public boolean isCaseSensitiveTradeNo() {
        return this == WECHAT;
    }
}
