package com.yifulu.market.domain.aftersales.adapter.repository;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * 售后工单（{@link AfterSalesCase}）关系型仓储端口。
 *
 * <p>维护 {@code after_sales_case} 主表与 {@code after_sales_line}、{@code after_sales_evidence}、
 * {@code after_sales_timeline} 三张子表原子一致性；补齐 {@code GAP-AFTERSALES-01} 严格超时扫描能力，
 * 并彻底拒绝写入 {@code legacyRestockSource} 等历史兼容包袱字段。
 */
public interface AfterSalesCaseRelationalRepository {

    /** 按售后单主键查询完整聚合（单快照读取主表及全部三张子表）。 */
    Optional<AfterSalesCase> findById(String caseId);

    /** 按售后单主键执行悲观当前读锁定（主表与三张子表均带 {@code FOR UPDATE}）。 */
    Optional<AfterSalesCase> findByIdForUpdate(String caseId);

    /** 按售后单主键与所属商家联合点查，跨商家访问显式返回空结果。 */
    Optional<AfterSalesCase> findByIdAndMerchantId(String caseId, String merchantId);

    /** 按售后单主键与买方用户联合点查，跨买家访问显式返回空结果。 */
    Optional<AfterSalesCase> findByIdAndOwnerId(String caseId, String ownerId);

    /** 按订单 ID 查询全部关联售后工单（命中 {@code ix_after_sales_order}）。 */
    List<AfterSalesCase> listByOrderId(String orderId);

    /** 按商家视角游标分页查询售后工单（命中 {@code ix_after_sales_merchant_state_created}）。 */
    KeysetPage listByMerchantKeyset(
            String merchantId,
            AfterSalesState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 按买家视角游标分页查询售后工单（命中 {@code ix_after_sales_owner_state_created}）。 */
    KeysetPage listByOwnerKeyset(
            String ownerId,
            AfterSalesState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /**
     * 扫描指定状态下已严格超时的售后工单（命中 {@code ix_after_sales_state_deadline}）。
     *
     * <p>严格筛选 {@code review_deadline IS NOT NULL AND review_deadline < #{now}}（边界 {@code == now} 不返回），
     * 支持 {@code APPLIED}、{@code RETURN_REQUIRED}、{@code RETURN_IN_TRANSIT} 等环节超时捞单。
     */
    List<AfterSalesCase> listDueForTimeout(AfterSalesState state, Instant now, int limit);

    /** 写入新售后工单及其三张子表（拒绝 {@code legacyRestockSource} 等历史包袱字段）。 */
    void insert(AfterSalesCase afterSalesCase);

    /** 基于显式预期版本号执行乐观锁更新，并同事务同步三张子表（拒绝历史包袱字段）。 */
    void updateWithOptimisticLock(AfterSalesCase afterSalesCase, long expectedVersion);

    /** 基于 {@code (createdAt DESC, id DESC)} 复合游标的稳定分页结果。 */
    record KeysetPage(
            List<AfterSalesCase> items,
            Instant nextCursorTime,
            String nextCursorId,
            boolean hasMore) {
        public KeysetPage {
            Objects.requireNonNull(items, "items");
            items = List.copyOf(items);
            if (hasMore && (nextCursorTime == null || nextCursorId == null || nextCursorId.isBlank())) {
                throw new IllegalArgumentException("存在下一页时游标时间与游标主键均不能为空");
            }
            if (!hasMore) {
                nextCursorTime = null;
                nextCursorId = null;
            }
        }

        /** 构造空分页结果。 */
        public static KeysetPage empty() {
            return new KeysetPage(List.of(), null, null, false);
        }
    }
}
