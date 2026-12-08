package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import java.time.Instant;
import java.util.Optional;

/**
 * 资金流水窗口对账报告（{@link Reconciliation}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层负责：
 * <ul>
 *   <li>主表 {@code reconciliation} 与差异明细子表 {@code reconciliation_mismatch} 原子写入与单快照一致读取；</li>
 *   <li>{@code payee_ref_enc} 绑定 {@code ("reconciliation", id, "payee_ref_enc")} AAD 并生成 {@code payee_ref_bidx}；</li>
 *   <li>每条差异明细 {@code detail_enc} 绑定 {@code ("reconciliation_mismatch", reconciliationId + ":" + seqNo, "detail_enc")} 精确行级 AAD。</li>
 * </ul>
 */
public interface ReconciliationRelationalRepository {

    /** 按对账报告主键查询完整聚合（含按序号还原的差异明细，命中 PRIMARY）。 */
    Optional<Reconciliation> findById(String reconciliationId);

    /** 按对账报告主键与商家 ID 隔离查询，防止跨商家读取越权（命中 PRIMARY）。 */
    Optional<Reconciliation> findByIdAndMerchantId(String reconciliationId, String merchantId);

    /** 按对账状态执行复合游标分页查询（命中 {@code ix_reconciliation_status_created}）。 */
    OperationsKeysetPage<Reconciliation> listByStatusKeyset(
            ReconciliationStatus status, Instant cursorCreatedAt, String cursorId, int limit);

    /** 按状态字符串执行复合游标分页查询（委托强类型 {@link ReconciliationStatus} 校验）。 */
    default OperationsKeysetPage<Reconciliation> listByStatusKeyset(
            String status, Instant cursorCreatedAt, String cursorId, int limit) {
        return listByStatusKeyset(
                ReconciliationStatus.parse(status), cursorCreatedAt, cursorId, limit);
    }

    /** 按商家 ID 执行复合游标分页查询（命中 {@code ix_reconciliation_merchant_created}）。 */
    OperationsKeysetPage<Reconciliation> listByMerchantKeyset(
            String merchantId, Instant cursorCreatedAt, String cursorId, int limit);

    /** 原子写入不可变对账报告主表与全部差异明细子表记录。 */
    void insert(Reconciliation reconciliation);
}
