package com.yifulu.market.infrastructure.cloud;

import com.yifulu.market.domain.shared.adapter.port.SmsNotificationPort;

/**
 * 阿里云短信发送受控脱敏异常。
 *
 * <p>保证异常消息仅包含 HTTP 状态码、渠道错误码、请求追踪号与掩码手机号，
 * 严禁携带明文手机号、{@code AccessKeyId} 或 {@code AccessKeySecret}。
 */
public final class AliyunSmsException extends RuntimeException {

    private final int httpStatus;
    private final String providerCode;
    private final String requestId;
    private final String maskedPhoneNumber;

    public AliyunSmsException(
            int httpStatus,
            String providerCode,
            String requestId,
            String maskedPhoneNumber,
            String sanitizedDetail) {
        super(formatMessage(httpStatus, providerCode, requestId, maskedPhoneNumber, sanitizedDetail));
        this.httpStatus = httpStatus;
        this.providerCode = safeToken(providerCode, "SMS_CHANNEL_ERROR");
        this.requestId = safeToken(requestId, "");
        this.maskedPhoneNumber = safeMaskedPhone(maskedPhoneNumber);
    }

    public int httpStatus() {
        return httpStatus;
    }

    public String providerCode() {
        return providerCode;
    }

    public String requestId() {
        return requestId;
    }

    public String maskedPhoneNumber() {
        return maskedPhoneNumber;
    }

    private static String formatMessage(
            int httpStatus,
            String providerCode,
            String requestId,
            String maskedPhoneNumber,
            String sanitizedDetail) {
        String safeCode = safeToken(providerCode, "SMS_CHANNEL_ERROR");
        String safeReqId = safeToken(requestId, "N/A");
        String safePhone = safeMaskedPhone(maskedPhoneNumber);
        String safeDetail = SmsNotificationPort.redactPhoneNumbers(sanitizedDetail);
        return "阿里云短信发送失败 [httpStatus=" + httpStatus
                + ", providerCode=" + safeCode
                + ", requestId=" + safeReqId
                + ", phone=" + safePhone
                + ", detail=" + safeDetail + "]";
    }

    private static String safeToken(String value, String fallback) {
        if (value == null || value.isBlank()) {
            return fallback;
        }
        return SmsNotificationPort.redactPhoneNumbers(value.strip());
    }

    private static String safeMaskedPhone(String maskedPhone) {
        if (maskedPhone == null || maskedPhone.isBlank()) {
            return "***";
        }
        return SmsNotificationPort.redactPhoneNumbers(maskedPhone.strip());
    }
}
