package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 买家发票抬头档案表（{@code invoice_profile}）持久化映射行对象。 */
public record InvoiceProfileRow(
        String id,
        long version,
        String ownerId,
        String invoiceType,
        String buyerKind,
        String titleEnc,
        String taxIdEnc,
        String taxIdBidx,
        String emailEnc,
        String bankNameEnc,
        String bankAccountEnc,
        String bankAccountBidx,
        String registerAddressEnc,
        String registerPhoneEnc,
        String state,
        LocalDateTime updatedAt) {}
