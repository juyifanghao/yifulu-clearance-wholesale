package com.yifulu.market.domain.invoice.adapter.repository;

import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * 买家发票抬头档案（{@link InvoiceProfile}）关系型仓储端口。
 *
 * <p>全部 7 个敏感文本列严格按 {@code ("invoice_profile", id, columnName)} AAD 加密，
 * 并通过 {@code ix_invoice_profile_tax_bidx} 与 {@code ix_invoice_profile_owner_state} 索引直查。
 */
public interface InvoiceProfileRelationalRepository {

    /** 按抬头主键查询完整聚合。 */
    Optional<InvoiceProfile> findById(String profileId);

    /** 按抬头主键与归属买家 ID 联合点查，跨买家访问显式返回空结果。 */
    Optional<InvoiceProfile> findByIdAndOwnerId(String profileId, String ownerId);

    /** 按归一化税号精确反查（命中 {@code ix_invoice_profile_tax_bidx} 并校验解密后税号一致）。 */
    List<InvoiceProfile> findByTaxId(String normalizedTaxId, int limit);

    /** 按买家视角游标分页查询全部有效（{@code ACTIVE}）抬头档案（命中 {@code ix_invoice_profile_owner_state}）。 */
    KeysetPage listActiveByOwnerKeyset(
            String ownerId,
            Instant cursorUpdatedAt,
            String cursorId,
            int limit);

    /** 写入新买家发票抬头档案。 */
    void insert(InvoiceProfile profile);

    /** 基于显式预期版本号与归属买家执行乐观锁更新。 */
    void updateWithOptimisticLock(InvoiceProfile profile, long expectedVersion);

    /** 基于 {@code (updatedAt DESC, id DESC)} 复合游标的稳定分页结果。 */
    record KeysetPage(
            List<InvoiceProfile> items,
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
