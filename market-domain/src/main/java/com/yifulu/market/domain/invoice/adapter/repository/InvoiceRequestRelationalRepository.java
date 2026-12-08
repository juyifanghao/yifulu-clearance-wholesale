package com.yifulu.market.domain.invoice.adapter.repository;

import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/**
 * 自营订单开票申请（{@link InvoiceRequest}）关系型仓储端口。
 *
 * <p>维护 {@code invoice_request} 主表与 {@code invoice_document} 蓝/红票归档子表原子一致性，
 * 彻底剔除 {@code tracksDocumentsFromCreation} 历史扫描包袱，通过 {@code uk_invoice_request_order}
 * 与 {@code uk_invoice_doc_{no,evidence,sha256}} 数据库级全局唯一索引实现 O(1) 开票与红冲防重。
 */
public interface InvoiceRequestRelationalRepository {

    /** 按开票申请主键查询完整聚合（单快照读取主表与归档文档子表）。 */
    Optional<InvoiceRequest> findById(String requestId);

    /** 按开票申请主键执行悲观当前读锁定（主表与 {@code invoice_document} 同为 {@code FOR UPDATE}）。 */
    Optional<InvoiceRequest> findByIdForUpdate(String requestId);

    /** 按开票申请主键与所属自营商家联合点查，跨商家访问显式返回空结果。 */
    Optional<InvoiceRequest> findByIdAndMerchantId(String requestId, String merchantId);

    /** 按开票申请主键与申请买家联合点查，跨买家访问显式返回空结果。 */
    Optional<InvoiceRequest> findByIdAndOwnerId(String requestId, String ownerId);

    /** 按交易订单 ID 唯一反查开票申请（命中 {@code uk_invoice_request_order}）。 */
    Optional<InvoiceRequest> findByOrderId(String orderId);

    /** 按税务蓝/红票号 O(1) 全局反查归档文档（命中 {@code uk_invoice_doc_no}）。 */
    Optional<ArchivedInvoiceDocument> findDocumentByNo(String documentNo);

    /** 按电子发票 PDF 凭证 ID O(1) 全局反查归档文档（命中 {@code uk_invoice_doc_evidence}）。 */
    Optional<ArchivedInvoiceDocument> findDocumentByEvidenceId(String evidenceId);

    /** 按电子发票 PDF SHA-256 指纹 O(1) 全局反查归档文档（命中 {@code uk_invoice_doc_sha256}）。 */
    Optional<ArchivedInvoiceDocument> findDocumentBySha256(String fileSha256);

    /** 按商家视角游标分页查询开票申请（命中 {@code ix_invoice_request_merchant_state}）。 */
    KeysetPage listByMerchantKeyset(
            String merchantId,
            InvoiceRequestState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 按买家视角游标分页查询开票申请（命中 {@code ix_invoice_request_owner_state}）。 */
    KeysetPage listByOwnerKeyset(
            String ownerId,
            InvoiceRequestState state,
            Instant cursorCreatedAt,
            String cursorId,
            int limit);

    /** 写入新开票申请及其归档文档子表（不附加 PDF SHA-256 映射的便捷重载）。 */
    default void insert(InvoiceRequest request) {
        insert(request, Map.of());
    }

    /** 写入新开票申请及其归档文档子表，可选为指定票号绑定 PDF SHA-256 全局防重指纹。 */
    void insert(InvoiceRequest request, Map<String, String> fileSha256ByDocumentNo);

    /** 基于显式预期版本号执行乐观锁更新（不附加新 PDF SHA-256 映射的便捷重载）。 */
    default void updateWithOptimisticLock(InvoiceRequest request, long expectedVersion) {
        updateWithOptimisticLock(request, expectedVersion, Map.of());
    }

    /** 基于显式预期版本号执行乐观锁更新，并同事务增量登记或核验归档蓝/红票文档（保留已有 PDF SHA-256）。 */
    void updateWithOptimisticLock(
            InvoiceRequest request,
            long expectedVersion,
            Map<String, String> fileSha256ByDocumentNo);

    /** 基于 {@code (createdAt DESC, id DESC)} 复合游标的稳定分页结果。 */
    record KeysetPage(
            List<InvoiceRequest> items,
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
