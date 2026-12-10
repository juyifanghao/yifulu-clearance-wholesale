package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 买家发票抬头档案表（{@code invoice_profile}）持久化映射行对象（仅 bank_account_enc + bank_account_bidx 加密）。 */
public record InvoiceProfileRow(
        String id,
        long version,
        String ownerId,
        String invoiceType,
        String buyerKind,
        String title,
        String taxId,
        String email,
        String bankName,
        String bankAccountEnc,
        String bankAccountBidx,
        String registerAddress,
        String registerPhone,
        String state,
        LocalDateTime updatedAt) {}
