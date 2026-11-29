package com.yifulu.market.api.dto;

import java.time.Instant;

/** JSON bodies for dedicated HTTP routes. */
public final class DedicatedRequests {
    private DedicatedRequests() {
    }

    public record PaymentReference(String paymentId) {}

    public record RefundReference(String refundId) {}

    public record AbnormalRefundResolution(
            String refundId, String offlineReference, long amountCents, Instant refundedAt) {}

    public record ReencryptPiiRequest(Integer batchLimit) {}

    public record SimulatedPayment(String paymentId, String outcome) {}

    public record Credentials(String login, String password) {}

    public record WechatCode(String code) {}
}
