package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.invoice.InvoiceDocumentBindings;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.shared.KernelOutcomeScope;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageObjectPurpose;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class EvidenceCases {
    public static final int MAX_FILE_BYTES = 2 * 1024 * 1024;
    /** B2B 电子发票、对公水单与营业执照 PDF 无法由浏览器前端画布压缩，独立放宽至 5 MiB（与 Spring 6MB/8MB 上限对齐）。 */
    public static final int MAX_PDF_FILE_BYTES = 5 * 1024 * 1024;

    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final CaseRuntime runtime;
    private final ObjectStorageAccessPort objectStorage;
    private final EvidenceStore evidenceStore;

    /** 凭证访问解析结果：外部对象存储模式直接返回公有 CDN URL 或 ≤60s 私有预签名 URL（零 JVM 堆字节读取）；本地模式回退受控二进制流。 */
    public sealed interface EvidenceAccess {
        record PublicRedirect(String url, String mediaType) implements EvidenceAccess {}

        record PresignedRedirect(
                String url,
                Instant expiresAt,
                String mediaType,
                boolean attachment,
                String filename) implements EvidenceAccess {}

        record LocalBinary(Evidence evidence, byte[] bytes) implements EvidenceAccess {}

        record LocalStream(
                Evidence evidence,
                java.util.function.Supplier<ObjectStorageAccessPort.ObjectByteStream> streamSupplier,
                long contentLength)
                implements
                    EvidenceAccess {}
    }

    public EvidenceCases(CaseSupport caseSupport, ObjectStorageAccessPort objectStorage) {
        this(caseSupport, caseSupport, caseSupport, objectStorage,
                Objects.requireNonNull(caseSupport, "caseSupport").evidenceStore());
    }

    public EvidenceCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            ObjectStorageAccessPort objectStorage) {
        this(commandKernel, authorization, runtime, objectStorage,
                Objects.requireNonNull(runtime, "runtime").evidenceStore());
    }

    @Autowired
    public EvidenceCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            ObjectStorageAccessPort objectStorage,
            EvidenceStore evidenceStore) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.objectStorage = Objects.requireNonNull(objectStorage, "objectStorage");
        this.evidenceStore = Objects.requireNonNull(evidenceStore, "evidenceStore");
    }

    public Evidence upload(Actor actor, String key, EvidenceUploadRequestDTO command) {
        ValidatedUpload validated = decodeAndValidateBase64Upload(command);
        return publishValidatedUpload(actor, key, validated);
    }

    /** 标准二进制直传入口（供 {@code POST /api/evidence/upload} {@code MultipartFile} 端点调用，零 Base64 堆放大）。 */
    public Evidence uploadBinary(
            Actor actor, String key, String rawPurpose, String declaredMediaType, byte[] bytes) {
        ValidatedUpload validated = validateBinaryUpload(rawPurpose, declaredMediaType, bytes, false);
        return publishValidatedUpload(actor, key, validated);
    }

    private Evidence publishValidatedUpload(Actor actor, String key, ValidatedUpload validated) {
        EvidencePurpose purpose = validated.purpose();
        String mediaType = validated.mediaType();
        var receipt = commandKernel.receiptIdentity(actor, CommandId.EVIDENCE_UPLOAD, key,
                Map.of("hash", validated.checksum(), "purpose", purpose.name(), "mediaType", mediaType));
        KernelOutcomeScope.markTransactionEntered();
        var prior = runtime.uow().readOnly(tx -> {
            authorizeUploadReadOnly(tx, actor, purpose);
            return commandKernel.priorResult(tx, receipt, Evidence.class);
        });
        if (prior.isPresent()) {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(true));
            return prior.get();
        }
        if (purpose.requiresPdf() && (!validated.isPdf() || !"application/pdf".equals(mediaType))) {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.REJECTED_OUTCOME);
            throw new BusinessException(OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        }

        StorageObjectPurpose storagePurpose = StorageObjectPurpose.parse(purpose.name());
        StorageVisibility visibility = StorageVisibility.forPurpose(storagePurpose);
        String evidenceId = runtime.id("file");
        String logicalKey = evidenceId + extensionForMediaType(mediaType);
        String storageKey = objectStorage.putObject(visibility, storagePurpose, logicalKey, validated.bytes(),
                mediaType);
        Evidence result;
        try {
            result = runtime.uow().transact(tx -> {
                authorizeUpload(tx, actor, purpose);
                return commandKernel.executeWithReceipt(tx, actor, CommandId.EVIDENCE_UPLOAD, key, receipt,
                        Evidence.class,
                        Evidence::id,
                        ignored -> "",
                        repository -> {
                            var evidence = new Evidence(evidenceId, 0, actor.userId(), mediaType,
                                    validated.checksum(), validated.bytes().length, storageKey, purpose.name(),
                                    runtime.now());
                            evidenceStore.append(evidence);
                            return evidence;
                        });
            });
        } catch (RuntimeException failure) {
            handleUploadPublicationFailure(actor, evidenceId, visibility, storageKey, failure);
            throw failure;
        }
        // Another upload with the same command key committed during file publication.
        boolean replayed = !result.id().equals(evidenceId);
        if (replayed)
            discardUnreferencedFile(evidenceId, visibility, storageKey);
        commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(replayed));
        return result;
    }

    private record ValidatedUpload(
            EvidencePurpose purpose, String mediaType, byte[] bytes, boolean isPdf, String checksum) {}

    private ValidatedUpload decodeAndValidateBase64Upload(EvidenceUploadRequestDTO command) {
        Checks.text(command.base64(), "FILE", 7_000_000);
        EvidencePurpose.parse(command.purpose());
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(command.base64());
        } catch (IllegalArgumentException invalidBase64) {
            throw new BusinessException(OperationsErrorCode.INVALID_FILE_ENCODING);
        }
        return validateBinaryUpload(command.purpose(), command.mediaType(), bytes, true);
    }

    private ValidatedUpload validateBinaryUpload(
            String rawPurpose, String declaredMediaType, byte[] bytes, boolean requireExplicitMediaType) {
        EvidencePurpose purpose = EvidencePurpose.parse(rawPurpose);
        require(bytes != null && bytes.length > 8, OperationsErrorCode.FILE_SIZE_LIMIT);
        boolean png = bytes[0] == (byte) 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71 && bytes[4] == 13
                && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10;
        boolean jpeg = bytes[0] == (byte) 255 && bytes[1] == (byte) 216 && bytes[2] == (byte) 255;
        boolean webp = isWebp(bytes);
        boolean pdf = bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46 && bytes[4] == 0x2D;
        int effectiveMaxBytes = pdf ? MAX_PDF_FILE_BYTES : MAX_FILE_BYTES;
        require(bytes.length <= effectiveMaxBytes, OperationsErrorCode.FILE_SIZE_LIMIT);
        String detectedMediaType = png
                ? "image/png"
                : jpeg
                        ? "image/jpeg"
                        : webp
                                ? "image/webp"
                                : pdf
                                        ? "application/pdf"
                                        : null;
        require(detectedMediaType != null, OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        require(!pdf || purpose.allowsPdf(), OperationsErrorCode.UNSUPPORTED_FILE_TYPE);

        String normalizedDeclared = normalizeMediaType(declaredMediaType);
        if (requireExplicitMediaType) {
            require(detectedMediaType.equals(normalizedDeclared), OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        } else if (normalizedDeclared != null && !"application/octet-stream".equals(normalizedDeclared)) {
            require(detectedMediaType.equals(normalizedDeclared), OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        }
        return new ValidatedUpload(purpose, detectedMediaType, bytes, pdf, runtime.security().hashBytes(bytes));
    }

    private static String normalizeMediaType(String rawMediaType) {
        if (rawMediaType == null || rawMediaType.isBlank()) {
            return null;
        }
        String trimmed = rawMediaType.strip();
        int semi = trimmed.indexOf(';');
        if (semi >= 0) {
            trimmed = trimmed.substring(0, semi).strip();
        }
        return trimmed.toLowerCase(Locale.ROOT);
    }

    private static boolean isWebp(byte[] bytes) {
        if (bytes.length < 16) {
            return false;
        }
        boolean riff = bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46;
        boolean webp = bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50;
        if (!riff || !webp) {
            return false;
        }
        boolean vp8Prefix = bytes[12] == 0x56 && bytes[13] == 0x50 && bytes[14] == 0x38;
        if (!vp8Prefix) {
            return false;
        }
        byte chunkType = bytes[15];
        return chunkType == 0x20 || chunkType == 0x4C || chunkType == 0x58;
    }

    private static String extensionForMediaType(String mediaType) {
        return switch (mediaType) {
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            case "application/pdf" -> ".pdf";
            default -> ".bin";
        };
    }

    private void handleUploadPublicationFailure(
            Actor actor,
            String evidenceId,
            StorageVisibility visibility,
            String storageKey,
            RuntimeException failure) {
        var outcome = publicationOutcome(actor, evidenceId, failure);
        if (outcome == PublicationOutcome.ROLLED_BACK) {
            try {
                discardUnreferencedFile(evidenceId, visibility, storageKey);
            } catch (RuntimeException cleanupFailure) {
                if (cleanupFailure != failure)
                    failure.addSuppressed(cleanupFailure);
            }
            if (failure instanceof BusinessException bex && DefaultCommandKernel.isDefiniteActionRejection(bex)) {
                commandKernel.recordCommandOutcome(CommandExecutionOutcome.REJECTED_OUTCOME);
            } else {
                commandKernel.recordCommandOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            }
        } else {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
        }
    }

    private void authorizeUploadReadOnly(ReadRepository tx, Actor actor, EvidencePurpose purpose) {
        authorization.user(tx, actor);
        if (purpose.isWarehouseReceipt())
            authorization.platformAny(tx, actor, Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        if (purpose.isInvoice()
                && !authorization.hasPlatformAny(tx, actor, Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY))
                && !hasInvoicingEnabledMerchantAuthority(tx, actor)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
    }

    private void authorizeUpload(Repository tx, Actor actor, EvidencePurpose purpose) {
        authorization.lockActiveUser(tx, actor);
        if (purpose.isWarehouseReceipt())
            authorization.requirePlatformAnyForPublication(tx, actor,
                    Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        if (purpose.isInvoice()
                && !authorization.hasPlatformAny(tx, actor, Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY))
                && !hasInvoicingEnabledMerchantAuthority(tx, actor)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
    }

    private boolean hasInvoicingEnabledMerchantAuthority(com.yifulu.market.domain.shared.ReadRepository tx,
            Actor actor) {
        var ctx = authorization.accessContext(tx, actor);
        for (var entry : ctx.merchants().entrySet()) {
            String merchantId = entry.getKey();
            boolean hasPerm = entry.getValue().owner()
                    || authorization.hasMerchantAny(
                            tx, actor, merchantId, ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS);
            if (!hasPerm) {
                continue;
            }
            var merchant = tx.find(Merchant.class, merchantId).orElse(null);
            if (merchant == null || !merchant.isActive() || merchant.selfOperated()) {
                continue;
            }
            if (merchant.taxPolicy().supportsOnlineInvoicing()
                    || hasExistingMerchantDirectInvoice(tx, merchantId)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasExistingMerchantDirectInvoice(
            com.yifulu.market.domain.shared.ReadRepository tx, String merchantId) {
        String cursor = null;
        for (int page = 0; page < 10; page++) {
            List<InvoiceRequest> invoices = tx.query(
                    InvoiceRequest.class, new Repository.Query(null, merchantId, null, cursor, 50));
            for (InvoiceRequest invoice : invoices) {
                if (invoice.isMerchantDirect()) {
                    return true;
                }
            }
            if (invoices.size() < 50) {
                return false;
            }
            cursor = invoices.get(invoices.size() - 1).id();
        }
        return false;
    }

    private enum PublicationOutcome {
        COMMITTED, ROLLED_BACK, UNKNOWN
    }

    private PublicationOutcome publicationOutcome(Actor actor, String evidenceId, RuntimeException originalFailure) {
        try {
            return runtime.uow().transact(tx -> {
                // Wait for the publishing transaction to release this account row before classifying absence.
                tx.getForUpdate(UserAccount.class, actor.userId());
                return evidenceStore.findById(evidenceId).isPresent()
                        ? PublicationOutcome.COMMITTED
                        : PublicationOutcome.ROLLED_BACK;
            });
        } catch (RuntimeException verificationFailure) {
            if (verificationFailure != originalFailure)
                originalFailure.addSuppressed(verificationFailure);
            runtime.log().warn(
                    "evidence.publication_unknown",
                    Map.of(
                            "evidenceId", evidenceId,
                            "failureType", verificationFailure.getClass().getSimpleName()),
                    verificationFailure);
            return PublicationOutcome.UNKNOWN;
        }
    }

    private void discardUnreferencedFile(String evidenceId, StorageVisibility visibility, String storageKey) {
        try {
            objectStorage.deleteObjectIfExists(visibility, storageKey);
        } catch (RuntimeException cleanupFailure) {
            runtime.log().error("evidence.file_cleanup_failed", Map.of("evidenceId", evidenceId), cleanupFailure);
            throw cleanupFailure;
        }
    }

    public Evidence authorizedEvidence(Actor actor, String id) {
        return runtime.uow().readOnly(tx -> {
            authorization.user(tx, actor);
            var evidence = evidenceStore.getById(id);
            var purpose = evidence.purposeEnum();
            boolean allowed = (purpose.isOwnerReadable() && evidence.ownerId().equals(actor.userId()))
                    || (purpose.isWarehouseReceipt() && authorization.hasPlatformAny(tx, actor,
                            Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
                                    PermissionCatalog.PLATFORM_CLEARANCE_REVIEW)))
                    || (purpose.isQualification()
                            && authorization.hasPlatformPermission(tx, actor,
                                    PermissionCatalog.PLATFORM_MERCHANT_REVIEW))
                    || (purpose.isPayment()
                            && authorization.hasPlatformPermission(tx, actor,
                                    PermissionCatalog.PLATFORM_PAYMENT_VERIFY))
                    || (purpose.isAfterSales()
                            && authorization.hasPlatformAny(tx, actor,
                                    ReadAccessPolicy.PLATFORM_AFTERSALES_READ_PERMISSIONS))
                    || (purpose.isInvoice() && (authorization.hasPlatformAny(tx, actor,
                            Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY,
                                    PermissionCatalog.PLATFORM_RECONCILIATION_READ))
                            || (evidence.ownerId().equals(actor.userId())
                                    && hasInvoicingEnabledMerchantAuthority(tx, actor))));
            if (!allowed && purpose.isProduct()) {
                if (authorization.hasPlatformAny(tx, actor, Set.of(
                        PermissionCatalog.PLATFORM_WHOLESALE_REVIEW,
                        PermissionCatalog.PLATFORM_CLEARANCE_REVIEW,
                        PermissionCatalog.PLATFORM_CATALOG_MANAGE))) {
                    allowed = true;
                }
            }
            if (!allowed && purpose.isProduct()) {
                var ctx = authorization.accessContext(tx, actor);
                for (var entry : ctx.merchants().entrySet()) {
                    String merchantId = entry.getKey();
                    boolean hasProductAccess = entry.getValue().owner()
                            || authorization.hasMerchantAny(tx, actor, merchantId,
                                    ReadAccessPolicy.MERCHANT_PRODUCT_EVIDENCE_READ_PERMISSIONS);
                    if (!hasProductAccess) {
                        continue;
                    }
                    if (authorization.isMerchantMemberUser(tx, evidence.ownerId(), merchantId)
                            || CommandValidation.isProductEvidenceBoundToMerchant(tx, merchantId, id)) {
                        allowed = true;
                        break;
                    }
                }
            }
            if (!allowed && purpose.isAfterSales()) {
                String cursor = null;
                while (true) {
                    var page = tx.query(com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.class,
                            new Repository.Query(evidence.ownerId(), null, null, cursor, 100));
                    for (var after : page) {
                        if (after.evidenceIds().contains(id)
                                && authorization.hasMerchantAny(tx, actor, after.merchantId(),
                                        ReadAccessPolicy.MERCHANT_AFTERSALES_READ_PERMISSIONS))
                            allowed = true;
                    }
                    if (allowed || page.size() < 100)
                        break;
                    cursor = page.get(page.size() - 1).id();
                }
            }
            if (!allowed && purpose.isInvoice()) {
                allowed = InvoiceDocumentBindings.deliveredInvoice(tx, evidence)
                        .filter(invoice -> invoice.ownerId().equals(actor.userId()) || authorization.hasMerchantAny(tx,
                                actor, invoice.merchantId(), ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS))
                        .isPresent();
            }
            require(allowed, CommonErrorCode.NOT_FOUND);
            return evidence;
        });
    }

    public Evidence publicProductEvidence(String listingId, String evidenceId) {
        return runtime.uow().readOnly(tx -> {
            var target = ListingLifecycleCases.resolveListingTarget(tx, listingId);
            String scene;
            List<String> imageIds;
            if (target instanceof com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot lot) {
                lot.purchasable();
                scene = MarketScene.CLEARANCE.name();
                var merchant = tx.get(Merchant.class, lot.merchantId());
                require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
                require(runtime.settings().isSceneEnabled(scene)
                        && runtime.settings().isSellerTypeAllowed(merchant.sellerType()),
                        CommonErrorCode.NOT_FOUND);
                require(runtime.now().isBefore(lot.expiresAt()), CommonErrorCode.NOT_FOUND);
                require(merchant.categories().contains(lot.category())
                        && runtime.validation().categoryAllowed(tx, lot.category(), "CLEARANCE"),
                        CommonErrorCode.NOT_FOUND);
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var supplier = tx.find(Supplier.class, lot.supplierId())
                            .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                    require(supplier.merchantId().equals(lot.merchantId()) && supplier.active(),
                            CommonErrorCode.NOT_FOUND);
                }
                imageIds = lot.disclosure().images();
            } else {
                var offer = (com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer) target;
                offer.purchasable();
                scene = MarketScene.WHOLESALE.name();
                var merchant = tx.get(Merchant.class, offer.merchantId());
                require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
                require(runtime.settings().isSceneEnabled(scene)
                        && runtime.settings().isSellerTypeAllowed(merchant.sellerType()),
                        CommonErrorCode.NOT_FOUND);
                require(merchant.categories().contains(offer.category())
                        && runtime.validation().categoryAllowed(tx, offer.category(), "WHOLESALE"),
                        CommonErrorCode.NOT_FOUND);
                if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var supplier = tx.find(Supplier.class, offer.supplierId())
                            .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                    require(supplier.merchantId().equals(offer.merchantId()) && supplier.active(),
                            CommonErrorCode.NOT_FOUND);
                }
                imageIds = offer.images();
            }
            require(imageIds.contains(evidenceId), CommonErrorCode.NOT_FOUND);
            var evidence = evidenceStore.getById(evidenceId);
            require(evidence.purposeEnum().isProduct(), CommonErrorCode.NOT_FOUND);
            return evidence;
        });
    }

    public Evidence publicShopLogoEvidence(String merchantId) {
        return runtime.uow().readOnly(tx -> {
            var merchant = tx.get(Merchant.class, merchantId);
            require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
            require(runtime.settings().isSellerTypeAllowed(merchant.sellerType()), CommonErrorCode.NOT_FOUND);
            var storefront = tx.find(Storefront.class, merchantId)
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            require(!storefront.logoRef().isBlank(), CommonErrorCode.NOT_FOUND);
            var evidence = evidenceStore.findById(storefront.logoRef())
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
            require(evidence.purposeEnum().isProduct(), CommonErrorCode.NOT_FOUND);
            return evidence;
        });
    }

    /** 历史成交图按订单快照授权；商品下架/换图后，合同证据不能随当前目录消失。 */
    public Evidence orderProductEvidence(Actor actor, String orderId, String evidenceId) {
        return runtime.uow().readOnly(tx -> {
            authorization.user(tx, actor);
            var order = tx.get(TradeOrder.class, orderId);
            tx.get(Merchant.class, order.merchantId());
            require(order.ownerId().equals(actor.userId())
                    || authorization.hasMerchantAny(tx, actor, order.merchantId(),
                            Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP,
                                    PermissionCatalog.MERCHANT_PICKUP_VERIFY,
                                    PermissionCatalog.MERCHANT_AFTERSALES_READ,
                                    PermissionCatalog.MERCHANT_AFTERSALES_REVIEW,
                                    PermissionCatalog.MERCHANT_REFUND_REQUEST))
                    || authorization.hasPlatformAny(tx, actor,
                            Set.of(PermissionCatalog.PLATFORM_ORDER_READ,
                                    PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
                                    PermissionCatalog.PLATFORM_PAYMENT_VERIFY)),
                    CommonErrorCode.NOT_FOUND);
            boolean linked = false;
            for (var line : order.lines()) {
                if (snapshotImages(order.scene(), line.disclosureSnapshot()).contains(evidenceId))
                    linked = true;
            }
            require(linked, CommonErrorCode.NOT_FOUND);
            var evidence = evidenceStore.getById(evidenceId);
            require(evidence.purposeEnum().isProduct(), CommonErrorCode.NOT_FOUND);
            return evidence;
        });
    }

    private List<String> snapshotImages(String scene, String snapshot) {
        Object parsed = runtime.codec().parse(snapshot);
        if (!(parsed instanceof Map<?, ?> map))
            return List.of();
        Object rawImages = MarketScene.CLEARANCE.name().equals(scene)
                && map.get("disclosure") instanceof Map<?, ?> disc
                        ? disc.get("images")
                        : map.get("images");
        if (!(rawImages instanceof List<?> list))
            return List.of();
        var ids = new ArrayList<String>(list.size());
        for (Object item : list)
            if (item instanceof String str)
                ids.add(str);
        return ids;
    }

    /**
     * 解析已鉴权凭证的交付策略：
     * <ul>
     *   <li>外部对象存储模式 + {@code PRODUCT}（公有桶）：直返公有 CDN URL（零字节读入堆）；</li>
     *   <li>外部对象存储模式 + 敏感凭证（私有桶）：签发不超过 60 秒的预签名下载 URL（零字节读入堆）；</li>
     *   <li>本地单机/测试模式：回退读取本地文件字节流。</li>
     * </ul>
     */
    public EvidenceAccess resolveAccess(Evidence evidence, boolean preferWebp) {
        Objects.requireNonNull(evidence, "evidence");
        StorageObjectPurpose storagePurpose = StorageObjectPurpose.parse(evidence.purpose());
        StorageVisibility visibility = StorageVisibility.forPurpose(storagePurpose);
        if (objectStorage.supportsExternalUrlDelivery()) {
            if (visibility.isPublic()) {
                var publicUrl = objectStorage.buildPublicMediaUrl(
                        StorageVisibility.PUBLIC_MEDIA, evidence.storageKey(), preferWebp);
                return new EvidenceAccess.PublicRedirect(publicUrl.url(), evidence.mediaType());
            }
            var presigned = objectStorage.presignDownload(
                    StorageVisibility.PRIVATE_SENSITIVE,
                    storagePurpose,
                    evidence.storageKey(),
                    ObjectStorageAccessPort.MAX_PRESIGN_TTL);
            boolean attachment = "application/pdf".equals(evidence.mediaType());
            return new EvidenceAccess.PresignedRedirect(
                    presigned.url(),
                    presigned.expiresAt(),
                    evidence.mediaType(),
                    attachment,
                    attachment ? evidence.id() + ".pdf" : null);
        }
        long maxBytes = Math.max(evidence.sizeBytes(), MAX_PDF_FILE_BYTES);
        return new EvidenceAccess.LocalStream(
                evidence,
                () -> objectStorage.openObjectStream(visibility, evidence.storageKey(), maxBytes),
                evidence.sizeBytes());
    }

    public boolean supportsExternalUrlDelivery() {
        return objectStorage.supportsExternalUrlDelivery();
    }

    /** 仅对公开商品图且已启用外部对象存储时返回公有 CDN URL；敏感凭证或本地模式恒返回空。 */
    public Optional<String> resolvePublicMediaUrl(Evidence evidence, boolean preferWebp) {
        if (evidence == null || !evidence.purposeEnum().isProduct() || !objectStorage.supportsExternalUrlDelivery()) {
            return Optional.empty();
        }
        return Optional.of(objectStorage
                .buildPublicMediaUrl(StorageVisibility.PUBLIC_MEDIA, evidence.storageKey(), preferWebp)
                .url());
    }

    public byte[] readBlob(Evidence evidence) {
        StorageVisibility visibility = StorageVisibility.forPurposeCode(evidence.purpose());
        return objectStorage.getObject(visibility, evidence.storageKey());
    }
}
