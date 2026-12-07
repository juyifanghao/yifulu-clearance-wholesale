package com.yifulu.market.infrastructure.mybatis.fulfillment;

import com.yifulu.market.domain.invoice.adapter.repository.ArchivedInvoiceDocument;
import com.yifulu.market.domain.invoice.adapter.repository.InvoiceRequestRelationalRepository;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 自营订单开票申请（{@link InvoiceRequest}）受控 MyBatis 关系型仓储适配器。
 *
 * <p>彻底终结 W6 万次旧发票全库扫描灾难：
 * <ul>
 *   <li>拒绝写入 {@code tracksDocumentsFromCreation == false} 历史旧快照，水合恒返回 {@code true}；</li>
 *   <li>通过 {@code uk_invoice_request_order} 与 {@code uk_invoice_doc_{no,evidence,sha256}}
 *       数据库级全局唯一索引实现 O(1) 发票与红冲防重，全部唯一冲突翻译为受控业务错误码；</li>
 *   <li>全部 7 个敏感抬头快照列严格按 {@code ("invoice_request", id, col)} AAD 加密；</li>
 *   <li>主表与 {@code invoice_document} 在单次 {@code REPEATABLE READ} 快照下组装，
 *       {@link #findByIdForUpdate(String)} 两表同时 {@code FOR UPDATE} 当前读。</li>
 * </ul>
 */
public final class MyBatisInvoiceRequestRelationalRepository implements InvoiceRequestRelationalRepository {
    static final String TABLE_NAME = "invoice_request";
    private static final String COL_TITLE = "title_enc";
    private static final String COL_TAX_ID = "tax_id_enc";
    private static final String COL_EMAIL = "email_enc";
    private static final String COL_BANK_NAME = "bank_name_enc";
    private static final String COL_BANK_ACCOUNT = "bank_account_enc";
    private static final String COL_REGISTER_ADDRESS = "register_address_enc";
    private static final String COL_REGISTER_PHONE = "register_phone_enc";
    private static final Map<String, ErrorCode> UNIQUE_ERRORS = Map.of(
            "uk_invoice_request_order", InvoiceErrorCode.INVOICE_ALREADY_EXISTS,
            "uk_invoice_request_blue_no", CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
            "uk_invoice_request_blue_ev", CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
            "uk_invoice_request_red_no", CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
            "uk_invoice_request_red_ev", CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
            "uk_invoice_doc_no", CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
            "uk_invoice_doc_evidence", CommonErrorCode.UNIQUE_CLAIM_CONFLICT,
            "uk_invoice_doc_sha256", CommonErrorCode.UNIQUE_CLAIM_CONFLICT);

    private final SqlSessionFactory sessionFactory;
    private final FieldCryptoSupport cryptoSupport;

    public MyBatisInvoiceRequestRelationalRepository(
            SqlSessionFactory sessionFactory, FieldCryptoSupport cryptoSupport) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
    }

    @Override
    public Optional<InvoiceRequest> findById(String requestId) {
        if (requestId == null || requestId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = requestId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            InvoiceRequestRow row = mapper.selectById(normalizedId);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectDocumentsByRequestId(row.id())));
        });
    }

    @Override
    public Optional<InvoiceRequest> findByIdForUpdate(String requestId) {
        if (requestId == null || requestId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = requestId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            InvoiceRequestRow row = mapper.selectByIdForUpdate(normalizedId);
            if (row == null) {
                return Optional.empty();
            }
            List<InvoiceDocumentRow> docs = mapper.selectDocumentsByRequestIdForUpdate(row.id());
            return Optional.of(toDomain(row, docs));
        });
    }

    @Override
    public Optional<InvoiceRequest> findByIdAndMerchantId(String requestId, String merchantId) {
        if (requestId == null || requestId.isBlank() || merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = requestId.strip();
        String normalizedMerchant = merchantId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            InvoiceRequestRow row = mapper.selectByIdAndMerchantId(normalizedId, normalizedMerchant);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectDocumentsByRequestId(row.id())));
        });
    }

    @Override
    public Optional<InvoiceRequest> findByIdAndOwnerId(String requestId, String ownerId) {
        if (requestId == null || requestId.isBlank() || ownerId == null || ownerId.isBlank()) {
            return Optional.empty();
        }
        String normalizedId = requestId.strip();
        String normalizedOwner = ownerId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            InvoiceRequestRow row = mapper.selectByIdAndOwnerId(normalizedId, normalizedOwner);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectDocumentsByRequestId(row.id())));
        });
    }

    @Override
    public Optional<InvoiceRequest> findByOrderId(String orderId) {
        if (orderId == null || orderId.isBlank()) {
            return Optional.empty();
        }
        String normalizedOrder = orderId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            InvoiceRequestRow row = mapper.selectByOrderId(normalizedOrder);
            return row == null
                    ? Optional.empty()
                    : Optional.of(toDomain(row, mapper.selectDocumentsByRequestId(row.id())));
        });
    }

    @Override
    public Optional<ArchivedInvoiceDocument> findDocumentByNo(String documentNo) {
        if (documentNo == null || documentNo.isBlank()) {
            return Optional.empty();
        }
        String normalizedNo = documentNo.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceDocumentRow row = session.getMapper(InvoiceRequestMapper.class).selectDocumentByNo(normalizedNo);
            return row == null ? Optional.empty() : Optional.of(toArchivedDocument(row));
        });
    }

    @Override
    public Optional<ArchivedInvoiceDocument> findDocumentByEvidenceId(String evidenceId) {
        if (evidenceId == null || evidenceId.isBlank()) {
            return Optional.empty();
        }
        String normalizedEv = evidenceId.strip();
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceDocumentRow row = session.getMapper(InvoiceRequestMapper.class)
                    .selectDocumentByEvidenceId(normalizedEv);
            return row == null ? Optional.empty() : Optional.of(toArchivedDocument(row));
        });
    }

    @Override
    public Optional<ArchivedInvoiceDocument> findDocumentBySha256(String fileSha256) {
        String normalizedSha = FulfillmentSqlErrors.normalizeNullableSha256(fileSha256);
        if (normalizedSha == null) {
            return Optional.empty();
        }
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceDocumentRow row = session.getMapper(InvoiceRequestMapper.class)
                    .selectDocumentBySha256(normalizedSha);
            return row == null ? Optional.empty() : Optional.of(toArchivedDocument(row));
        });
    }

    @Override
    public KeysetPage listByMerchantKeyset(
            String merchantId, InvoiceRequestState state, Instant cursorCreatedAt, String cursorId, int limit) {
        String normalizedMerchant = FulfillmentSqlErrors.requireNonBlank(merchantId, "merchantId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            List<InvoiceRequestRow> rows = queryMerchantPage(
                    mapper, normalizedMerchant, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize);
        });
    }

    @Override
    public KeysetPage listByOwnerKeyset(
            String ownerId, InvoiceRequestState state, Instant cursorCreatedAt, String cursorId, int limit) {
        String normalizedOwner = FulfillmentSqlErrors.requireNonBlank(ownerId, "ownerId");
        int pageSize = FulfillmentSqlErrors.requirePageLimit(limit);
        FulfillmentSqlErrors.validateKeysetCursor(cursorCreatedAt, cursorId);
        return FulfillmentSessionContext.readInSnapshot(sessionFactory, session -> {
            InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
            List<InvoiceRequestRow> rows = queryOwnerPage(
                    mapper, normalizedOwner, state, cursorCreatedAt, cursorId, pageSize + 1);
            return toKeysetPage(mapper, rows, pageSize);
        });
    }

    @Override
    public void insert(InvoiceRequest request, Map<String, String> fileSha256ByDocumentNo) {
        Objects.requireNonNull(request, "request");
        rejectLegacyUntrackedRequest(request);
        FulfillmentSqlErrors.requireInitialVersion(request.version());
        Map<String, String> shaMap = fileSha256ByDocumentNo == null ? Map.of() : fileSha256ByDocumentNo;
        EncryptedRequestFields enc = encryptFields(request);
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
                    mapper.insertRequest(
                            request.id(),
                            request.version(),
                            request.ownerId(),
                            request.merchantId(),
                            request.orderId(),
                            request.amountCents(),
                            request.invoiceType(),
                            request.buyerKind(),
                            enc.titleEnc(),
                            enc.taxIdEnc(),
                            enc.taxIdBidx(),
                            enc.emailEnc(),
                            enc.bankNameEnc(),
                            enc.bankAccountEnc(),
                            enc.registerAddressEnc(),
                            enc.registerPhoneEnc(),
                            request.state(),
                            FulfillmentSqlErrors.nullIfBlank(request.invoiceNo()),
                            FulfillmentSqlErrors.nullIfBlank(request.evidenceId()),
                            request.issuedBy(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(request.issuedAt()),
                            request.rejectReason(),
                            request.redFlushReason(),
                            FulfillmentSqlErrors.nullIfBlank(request.redFlushInvoiceNo()),
                            FulfillmentSqlErrors.nullIfBlank(request.redFlushEvidenceId()),
                            request.redFlushedBy(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(request.redFlushedAt()),
                            FulfillmentSqlErrors.toUtcDateTime(request.createdAt()),
                            FulfillmentSqlErrors.toUtcDateTime(request.updatedAt()));
                    insertNewDocuments(mapper, request.id(), request.history(), shaMap);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(ex, PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT, UNIQUE_ERRORS));
    }

    @Override
    public void updateWithOptimisticLock(
            InvoiceRequest request, long expectedVersion, Map<String, String> fileSha256ByDocumentNo) {
        Objects.requireNonNull(request, "request");
        rejectLegacyUntrackedRequest(request);
        FulfillmentSqlErrors.requireNextVersion(request.version(), expectedVersion);
        Map<String, String> shaMap = fileSha256ByDocumentNo == null ? Map.of() : fileSha256ByDocumentNo;
        EncryptedRequestFields enc = encryptFields(request);
        FulfillmentSessionContext.writeInTransaction(
                sessionFactory,
                session -> {
                    InvoiceRequestMapper mapper = session.getMapper(InvoiceRequestMapper.class);
                    int updated = mapper.updateRequestOptimistic(
                            request.id(),
                            request.merchantId(),
                            request.amountCents(),
                            request.invoiceType(),
                            request.buyerKind(),
                            enc.titleEnc(),
                            enc.taxIdEnc(),
                            enc.taxIdBidx(),
                            enc.emailEnc(),
                            enc.bankNameEnc(),
                            enc.bankAccountEnc(),
                            enc.registerAddressEnc(),
                            enc.registerPhoneEnc(),
                            request.state(),
                            FulfillmentSqlErrors.nullIfBlank(request.invoiceNo()),
                            FulfillmentSqlErrors.nullIfBlank(request.evidenceId()),
                            request.issuedBy(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(request.issuedAt()),
                            request.rejectReason(),
                            request.redFlushReason(),
                            FulfillmentSqlErrors.nullIfBlank(request.redFlushInvoiceNo()),
                            FulfillmentSqlErrors.nullIfBlank(request.redFlushEvidenceId()),
                            request.redFlushedBy(),
                            FulfillmentSqlErrors.toNullableUtcDateTime(request.redFlushedAt()),
                            FulfillmentSqlErrors.toUtcDateTime(request.updatedAt()),
                            expectedVersion);
                    BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
                    reconcileDocuments(mapper, request.id(), request.history(), shaMap);
                    return null;
                },
                ex -> FulfillmentSqlErrors.translate(
                        ex, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, UNIQUE_ERRORS));
    }

    private static void rejectLegacyUntrackedRequest(InvoiceRequest request) {
        if (!request.tracksDocumentsFromCreation()) {
            throw new IllegalArgumentException("关系型 V2 仓储拒绝写入未追踪文档的历史旧发票（tracksDocumentsFromCreation=false）");
        }
    }

    private static void insertNewDocuments(
            InvoiceRequestMapper mapper,
            String requestId,
            List<TaxInvoiceDocument> docs,
            Map<String, String> shaMap) {
        for (TaxInvoiceDocument doc : docs) {
            String sha = FulfillmentSqlErrors.normalizeNullableSha256(shaMap.get(doc.number()));
            mapper.insertDocument(
                    requestId,
                    doc.number(),
                    doc.blueInvoiceNo(),
                    FulfillmentSqlErrors.nullIfBlank(doc.evidenceId()),
                    sha,
                    doc.amountCents(),
                    doc.registeredBy(),
                    FulfillmentSqlErrors.toUtcDateTime(doc.registeredAt()),
                    doc.verifiedBy(),
                    FulfillmentSqlErrors.toNullableUtcDateTime(doc.verifiedAt()));
        }
    }

    private static void reconcileDocuments(
            InvoiceRequestMapper mapper,
            String requestId,
            List<TaxInvoiceDocument> docs,
            Map<String, String> shaMap) {
        if (docs.isEmpty()) {
            return;
        }
        // 快照读仅作快速索引定位（避免空范围 FOR UPDATE 在 ix_invoice_doc_request 上加间隙锁诱发跨订单死锁）；
        // 命中既有行时通过主键单行当前读校验已提交最新版本，未命中时直接写入并在 uk_invoice_doc_no 1062 上按票号单行当前读对账。
        List<InvoiceDocumentRow> snapshotRows = mapper.selectDocumentsByRequestId(requestId);
        Map<String, InvoiceDocumentRow> snapshotByNo = new LinkedHashMap<>();
        for (InvoiceDocumentRow row : snapshotRows) {
            snapshotByNo.put(row.documentNo(), row);
        }
        for (TaxInvoiceDocument doc : docs) {
            reconcileSingleDocument(mapper, requestId, snapshotByNo.get(doc.number()), doc, shaMap);
        }
    }

    private static void reconcileSingleDocument(
            InvoiceRequestMapper mapper,
            String requestId,
            InvoiceDocumentRow snapshotRow,
            TaxInvoiceDocument doc,
            Map<String, String> shaMap) {
        String incomingSha = FulfillmentSqlErrors.normalizeNullableSha256(shaMap.get(doc.number()));
        if (snapshotRow != null) {
            InvoiceDocumentRow current = mapper.selectDocumentByIdForUpdate(snapshotRow.id());
            if (current != null && requestId.equals(current.invoiceRequestId())) {
                updateExistingDocumentIfChanged(mapper, requestId, current, doc, incomingSha);
                return;
            }
        }
        insertOrReconcileOnDocumentNoConflict(mapper, requestId, doc, incomingSha);
    }

    private static void insertOrReconcileOnDocumentNoConflict(
            InvoiceRequestMapper mapper,
            String requestId,
            TaxInvoiceDocument doc,
            String incomingSha) {
        try {
            mapper.insertDocument(
                    requestId,
                    doc.number(),
                    doc.blueInvoiceNo(),
                    FulfillmentSqlErrors.nullIfBlank(doc.evidenceId()),
                    incomingSha,
                    doc.amountCents(),
                    doc.registeredBy(),
                    FulfillmentSqlErrors.toUtcDateTime(doc.registeredAt()),
                    doc.verifiedBy(),
                    FulfillmentSqlErrors.toNullableUtcDateTime(doc.verifiedAt()));
        } catch (RuntimeException ex) {
            if (!FulfillmentSqlErrors.isDuplicateKeyOnConstraint(ex, "uk_invoice_doc_no")) {
                throw ex;
            }
            InvoiceDocumentRow current = mapper.selectDocumentByNoForUpdate(doc.number());
            if (current == null || !requestId.equals(current.invoiceRequestId())) {
                throw ex;
            }
            updateExistingDocumentIfChanged(mapper, requestId, current, doc, incomingSha);
        }
    }

    private static void updateExistingDocumentIfChanged(
            InvoiceRequestMapper mapper,
            String requestId,
            InvoiceDocumentRow existing,
            TaxInvoiceDocument doc,
            String incomingSha) {
        String resolvedSha = incomingSha == null ? existing.fileSha256() : incomingSha;
        if (existing.fileSha256() != null && incomingSha != null && !existing.fileSha256().equals(incomingSha)) {
            throw new IllegalArgumentException("已归档发票文档的 PDF SHA-256 指纹不可篡改: " + doc.number());
        }
        String resolvedEvidence = FulfillmentSqlErrors.nullIfBlank(doc.evidenceId());
        Instant normalizedVerifiedAt = doc.verifiedAt() == null
                ? null
                : doc.verifiedAt().truncatedTo(ChronoUnit.MILLIS);
        boolean changed = !Objects.equals(existing.evidenceId(), resolvedEvidence)
                || !Objects.equals(existing.fileSha256(), resolvedSha)
                || !Objects.equals(existing.amountCents(), doc.amountCents())
                || !Objects.equals(existing.verifiedBy(), doc.verifiedBy())
                || !Objects.equals(
                        FulfillmentSqlErrors.fromNullableUtcDateTime(existing.verifiedAt()),
                        normalizedVerifiedAt);
        if (changed) {
            mapper.updateDocumentVerification(
                    existing.id(),
                    requestId,
                    resolvedEvidence,
                    resolvedSha,
                    doc.amountCents(),
                    doc.verifiedBy(),
                    FulfillmentSqlErrors.toNullableUtcDateTime(normalizedVerifiedAt));
        }
    }

    private static List<InvoiceRequestRow> queryMerchantPage(
            InvoiceRequestMapper mapper,
            String merchantId,
            InvoiceRequestState state,
            Instant cursorCreatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorCreatedAt == null
                    ? mapper.selectByMerchantAndStateFirstPage(merchantId, state.name(), fetchLimit)
                    : mapper.selectByMerchantAndStateAfterCursor(
                            merchantId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorCreatedAt == null
                ? mapper.selectByMerchantAllStatesFirstPage(merchantId, fetchLimit)
                : mapper.selectByMerchantAllStatesAfterCursor(
                        merchantId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private static List<InvoiceRequestRow> queryOwnerPage(
            InvoiceRequestMapper mapper,
            String ownerId,
            InvoiceRequestState state,
            Instant cursorCreatedAt,
            String cursorId,
            int fetchLimit) {
        if (state != null) {
            return cursorCreatedAt == null
                    ? mapper.selectByOwnerAndStateFirstPage(ownerId, state.name(), fetchLimit)
                    : mapper.selectByOwnerAndStateAfterCursor(
                            ownerId,
                            state.name(),
                            FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                            cursorId.strip(),
                            fetchLimit);
        }
        return cursorCreatedAt == null
                ? mapper.selectByOwnerAllStatesFirstPage(ownerId, fetchLimit)
                : mapper.selectByOwnerAllStatesAfterCursor(
                        ownerId,
                        FulfillmentSqlErrors.toUtcDateTime(cursorCreatedAt),
                        cursorId.strip(),
                        fetchLimit);
    }

    private KeysetPage toKeysetPage(
            InvoiceRequestMapper mapper, List<InvoiceRequestRow> fetched, int pageSize) {
        if (fetched.isEmpty()) {
            return KeysetPage.empty();
        }
        boolean hasMore = fetched.size() > pageSize;
        List<InvoiceRequestRow> pageRows = hasMore ? fetched.subList(0, pageSize) : fetched;
        List<InvoiceRequest> items = hydrateBatch(mapper, pageRows);
        if (!hasMore) {
            return new KeysetPage(items, null, null, false);
        }
        InvoiceRequestRow last = pageRows.get(pageRows.size() - 1);
        return new KeysetPage(items, FulfillmentSqlErrors.fromUtcDateTime(last.createdAt()), last.id(), true);
    }

    private List<InvoiceRequest> hydrateBatch(InvoiceRequestMapper mapper, List<InvoiceRequestRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<String> requestIds = rows.stream().map(InvoiceRequestRow::id).toList();
        List<InvoiceDocumentRow> allDocs = mapper.selectDocumentsByRequestIds(requestIds);
        Map<String, List<InvoiceDocumentRow>> docsByRequest = new LinkedHashMap<>();
        for (InvoiceDocumentRow doc : allDocs) {
            docsByRequest.computeIfAbsent(doc.invoiceRequestId(), ignored -> new ArrayList<>()).add(doc);
        }
        var result = new ArrayList<InvoiceRequest>(rows.size());
        for (InvoiceRequestRow row : rows) {
            result.add(toDomain(row, docsByRequest.getOrDefault(row.id(), List.of())));
        }
        return List.copyOf(result);
    }

    private EncryptedRequestFields encryptFields(InvoiceRequest request) {
        String id = request.id();
        return new EncryptedRequestFields(
                cryptoSupport.encryptField(TABLE_NAME, id, COL_TITLE, request.title()),
                encryptOptional(id, COL_TAX_ID, request.taxId()),
                cryptoSupport.blindIndexNullable(BlindIndexScope.TAX_ID, request.taxId()),
                encryptOptional(id, COL_EMAIL, request.email()),
                encryptOptional(id, COL_BANK_NAME, request.bankName()),
                encryptOptional(id, COL_BANK_ACCOUNT, request.bankAccount()),
                encryptOptional(id, COL_REGISTER_ADDRESS, request.registerAddress()),
                encryptOptional(id, COL_REGISTER_PHONE, request.registerPhone()));
    }

    private String encryptOptional(String requestId, String columnName, String plaintext) {
        if (plaintext == null || plaintext.isBlank()) {
            return null;
        }
        return cryptoSupport.encryptField(TABLE_NAME, requestId, columnName, plaintext);
    }

    private String decryptOptional(String requestId, String columnName, String ciphertext) {
        if (ciphertext == null) {
            return "";
        }
        return cryptoSupport.decryptField(TABLE_NAME, requestId, columnName, ciphertext);
    }

    private InvoiceRequest toDomain(InvoiceRequestRow row, List<InvoiceDocumentRow> docRows) {
        String id = row.id();
        List<TaxInvoiceDocument> history = docRows.stream().map(MyBatisInvoiceRequestRelationalRepository::toDocument)
                .toList();
        return new InvoiceRequest(
                id,
                row.version(),
                row.ownerId(),
                row.merchantId(),
                row.orderId(),
                row.amountCents(),
                row.invoiceType(),
                row.buyerKind(),
                cryptoSupport.decryptField(TABLE_NAME, id, COL_TITLE, row.titleEnc()),
                decryptOptional(id, COL_TAX_ID, row.taxIdEnc()),
                decryptOptional(id, COL_EMAIL, row.emailEnc()),
                decryptOptional(id, COL_BANK_NAME, row.bankNameEnc()),
                decryptOptional(id, COL_BANK_ACCOUNT, row.bankAccountEnc()),
                decryptOptional(id, COL_REGISTER_ADDRESS, row.registerAddressEnc()),
                decryptOptional(id, COL_REGISTER_PHONE, row.registerPhoneEnc()),
                row.state(),
                FulfillmentSqlErrors.emptyIfNull(row.invoiceNo()),
                FulfillmentSqlErrors.emptyIfNull(row.evidenceId()),
                row.issuedBy(),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.issuedAt()),
                row.rejectReason(),
                row.redFlushReason(),
                FulfillmentSqlErrors.emptyIfNull(row.redFlushInvoiceNo()),
                FulfillmentSqlErrors.emptyIfNull(row.redFlushEvidenceId()),
                row.redFlushedBy(),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.redFlushedAt()),
                FulfillmentSqlErrors.fromUtcDateTime(row.createdAt()),
                FulfillmentSqlErrors.fromUtcDateTime(row.updatedAt()),
                history,
                true);
    }

    private static TaxInvoiceDocument toDocument(InvoiceDocumentRow row) {
        return new TaxInvoiceDocument(
                row.documentNo(),
                row.blueInvoiceNo(),
                FulfillmentSqlErrors.emptyIfNull(row.evidenceId()),
                row.amountCents(),
                row.registeredBy(),
                FulfillmentSqlErrors.fromUtcDateTime(row.registeredAt()),
                row.verifiedBy(),
                FulfillmentSqlErrors.fromNullableUtcDateTime(row.verifiedAt()));
    }

    private static ArchivedInvoiceDocument toArchivedDocument(InvoiceDocumentRow row) {
        return new ArchivedInvoiceDocument(row.invoiceRequestId(), toDocument(row), row.fileSha256());
    }

    private record EncryptedRequestFields(
            String titleEnc,
            String taxIdEnc,
            String taxIdBidx,
            String emailEnc,
            String bankNameEnc,
            String bankAccountEnc,
            String registerAddressEnc,
            String registerPhoneEnc) {}
}
