package com.yifulu.market.infrastructure.mybatis.fulfillment;

/** 售后凭证附件表（{@code after_sales_evidence}）持久化映射行对象。 */
public record AfterSalesEvidenceRow(
        String caseId,
        int seqNo,
        String evidenceId) {}
