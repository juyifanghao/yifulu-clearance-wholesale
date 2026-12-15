package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.payment.InvoiceProfileResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentOrderResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentVoucherResponseDTO;
import com.yifulu.market.api.dto.payment.RefundOrderResponseDTO;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;

/** 支付、付款凭证、退款与发票命令响应映射。 */
final class PaymentAndInvoiceResponseMapper {
    private PaymentAndInvoiceResponseMapper() {
    }

    static InvoiceProfileResponseDTO from(InvoiceProfile value) {
        if (value == null)
            return null;
        return new InvoiceProfileResponseDTO(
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

    static InvoiceRequestResponseDTO from(InvoiceRequest value) {
        if (value == null)
            return null;
        return new InvoiceRequestResponseDTO(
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
                value.updatedAt(),
                value.issuerMode());
    }

    static PaymentOrderResponseDTO from(PaymentOrder value) {
        if (value == null)
            return null;
        return new PaymentOrderResponseDTO(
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
                value.prepayRequestedAt(),
                value.claimMakerBy(),
                value.claimMakerRef(),
                value.claimMakerReceivedAt());
    }

    static PaymentVoucherResponseDTO from(PaymentVoucher value) {
        if (value == null)
            return null;
        return new PaymentVoucherResponseDTO(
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
                value.submittedAt(),
                value.preVerifiedBy(),
                value.preVerifiedAmountCents(),
                value.preVerifiedReceivedAt());
    }

    static RefundOrderResponseDTO from(RefundOrder value) {
        if (value == null)
            return null;
        return new RefundOrderResponseDTO(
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
