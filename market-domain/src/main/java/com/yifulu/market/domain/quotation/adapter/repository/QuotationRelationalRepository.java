package com.yifulu.market.domain.quotation.adapter.repository;

import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import java.util.List;
import java.util.Optional;

/** 清仓议价报价单纯领域关系型仓储端口（对应 quotation 表）。 */
public interface QuotationRelationalRepository {
    /** 按主键 ID 查询议价单。 */
    Optional<Quotation> findById(String quotationId);

    /** 按主键 ID 与商家 ID 联合查询，显式阻断跨商家越权访问。 */
    Optional<Quotation> findByIdAndMerchantId(String quotationId, String merchantId);

    /** 按主键 ID 与买家 ID 联合查询，显式阻断跨买家越权访问。 */
    Optional<Quotation> findByIdAndOwnerId(String quotationId, String ownerId);

    /** 写入议价单（含 message_enc 主键绑定 AAD 加密与 uk_quotation_order_id 唯一约束）。 */
    void insert(Quotation quotation);

    /** 基于显式乐观锁更新议价单；消费转单态同时校验 order_id IS NULL，版本冲突抛 VERSION_CONFLICT。 */
    void updateWithOptimisticLock(Quotation quotation, long expectedVersion);

    /** 按买家与可选状态倒序查询议价单列表（命中 ix_quotation_owner_state）。 */
    List<Quotation> listByOwnerAndState(String ownerId, QuotationState state, int limit);

    /** 按商家与可选状态倒序查询议价单列表（命中 ix_quotation_merchant_state）。 */
    List<Quotation> listByMerchantAndState(String merchantId, QuotationState state, int limit);

    /** 按清仓批次与可选状态查询议价单列表（命中 ix_quotation_lot_state）。 */
    List<Quotation> listByLotAndState(String lotId, QuotationState state, int limit);
}
