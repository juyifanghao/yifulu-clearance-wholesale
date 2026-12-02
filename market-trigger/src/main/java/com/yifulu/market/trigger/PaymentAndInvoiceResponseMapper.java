package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;

/** 支付、付款凭证、退款与发票命令响应映射。 */
final class PaymentAndInvoiceResponseMapper {
    private PaymentAndInvoiceResponseMapper() {
    }

    static CommandResponses.InvoiceProfile from(InvoiceProfile value) {
        if (value == null)
            return null;
        return new CommandResponses.InvoiceProfile(
                value.id(),
                value.version(),
                value.ownerId(),
                value.invoiceType(),
                value.buyerKind(),
                value.title(),
                value.taxId(),
                value.email(),
                value.bankName(),
                value.bankAccount(),
                value.registerAddress(),
                value.registerPhone(),
                value.state(),
                value.updatedAt());
    }

    static CommandResponses.InvoiceRequest from(InvoiceRequest value) {
        if (value == null)
            return null;
        return new CommandResponses.InvoiceRequest(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.amountCents(),
                value.invoiceType(),
                value.buyerKind(),
                value.title(),
                value.taxId(),
                value.email(),
                value.bankName(),
                value.bankAccount(),
                value.registerAddress(),
                value.registerPhone(),
                value.state(),
                value.invoiceNo(),
                value.evidenceId(),
                value.issuedBy(),
                value.issuedAt(),
                value.rejectReason(),
                value.redFlushReason(),
                value.redFlushInvoiceNo(),
                value.redFlushEvidenceId(),
                value.redFlushedBy(),
                value.redFlushedAt(),
                value.createdAt(),
                value.updatedAt());
    }

    static CommandResponses.PaymentOrder from(PaymentOrder value) {
        if (value == null)
            return null;
        return new CommandResponses.PaymentOrder(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.channel(),
                value.payeeRef(),
                value.amountCents(),
                value.state(),
                value.providerTradeNo(),
                value.paidAt(),
                value.refundedCents(),
                value.voucherDeadlineAt(),
                value.verificationDeadlineAt(),
                value.prepayRequestedAt());
    }

    static CommandResponses.PaymentVoucher from(PaymentVoucher value) {
        if (value == null)
            return null;
        return new CommandResponses.PaymentVoucher(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.paymentId(),
                value.evidenceIds(),
                value.payerNote(),
                value.state(),
                value.reviewedBy(),
                value.bankReference(),
                value.submittedAt());
    }

    static CommandResponses.RefundOrder from(RefundOrder value) {
        if (value == null)
            return null;
        return new CommandResponses.RefundOrder(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.paymentId(),
                value.afterSalesId(),
                value.amountCents(),
                value.state(),
                value.providerRefundNo(),
                value.confirmedAt(),
                value.requestedBy(),
                value.authorizedBy(),
                value.authorizedAt(),
                value.providerRefundedAt(),
                value.settlementChannel(),
                value.providerStatus());
    }
}
