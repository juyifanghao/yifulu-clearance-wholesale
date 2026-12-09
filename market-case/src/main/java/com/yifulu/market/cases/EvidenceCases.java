package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

public final class EvidenceCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final CaseRuntime runtime;
    private final BlobPort blobs;
    private final EvidenceStore evidenceStore;

    public EvidenceCases(CaseSupport caseSupport, BlobPort blobs) {
        this(caseSupport, caseSupport, caseSupport, blobs,
                Objects.requireNonNull(caseSupport, "caseSupport").evidenceStore());
    }

    public EvidenceCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            BlobPort blobs) {
        this(commandKernel, authorization, runtime, blobs, Objects.requireNonNull(runtime, "runtime").evidenceStore());
    }

    public EvidenceCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            BlobPort blobs,
            EvidenceStore evidenceStore) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.blobs = Objects.requireNonNull(blobs, "blobs");
        this.evidenceStore = Objects.requireNonNull(evidenceStore, "evidenceStore");
    }

    public Evidence upload(Actor actor, String key, ScalarRequests.EvidenceUpload command) {
        ValidatedUpload validated = decodeAndValidateUpload(command);
        EvidencePurpose purpose = validated.purpose();
        var receipt = commandKernel.receiptIdentity(actor, CommandId.EVIDENCE_UPLOAD, key,
                Map.of("hash", validated.checksum(), "purpose", purpose.name(), "mediaType", command.mediaType()));
        var prior = runtime.uow().transact(tx -> {
            authorizeUpload(tx, actor, purpose);
            return commandKernel.priorResult(tx, receipt, Evidence.class);
        });
        if (prior.isPresent()) {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(true));
            return prior.get();
        }
        require(!purpose.requiresPdf() || (validated.isPdf() && command.mediaType().equals("application/pdf")),
                OperationsErrorCode.UNSUPPORTED_FILE_TYPE);

        String evidenceId = runtime.id("file");
        String storageKey = blobs.store(evidenceId, validated.bytes());
        Evidence result;
        try {
            result = runtime.uow().transact(tx -> {
                authorizeUpload(tx, actor, purpose);
                return commandKernel.executeWithReceipt(tx, actor, CommandId.EVIDENCE_UPLOAD, key, receipt,
                        Evidence.class,
                        Evidence::id,
                        ignored -> "",
                        repository -> {
                            var evidence = new Evidence(evidenceId, 0, actor.userId(), command.mediaType(),
                                    validated.checksum(), validated.bytes().length, storageKey, purpose.name(),
                                    runtime.now());
                            evidenceStore.append(evidence);
                            return evidence;
                        });
            });
        } catch (RuntimeException failure) {
            handleUploadPublicationFailure(actor, evidenceId, storageKey, failure);
            throw failure;
        }
        // Another upload with the same command key committed during file publication.
        boolean replayed = !result.id().equals(evidenceId);
        if (replayed)
            discardUnreferencedFile(evidenceId, storageKey);
        commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(replayed));
        return result;
    }

    private record ValidatedUpload(EvidencePurpose purpose, byte[] bytes, boolean isPdf, String checksum) {}

    private ValidatedUpload decodeAndValidateUpload(ScalarRequests.EvidenceUpload command) {
        Checks.text(command.base64(), "FILE", 3_000_000);
        EvidencePurpose purpose = EvidencePurpose.parse(command.purpose());
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(command.base64());
        } catch (IllegalArgumentException invalidBase64) {
            throw new BusinessException(OperationsErrorCode.INVALID_FILE_ENCODING);
        }
        require(bytes.length > 8 && bytes.length <= 2 * 1024 * 1024, OperationsErrorCode.FILE_SIZE_LIMIT);
        boolean png = bytes[0] == (byte) 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71 && bytes[4] == 13
                && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10;
        boolean jpeg = bytes[0] == (byte) 255 && bytes[1] == (byte) 216 && bytes[2] == (byte) 255;
        boolean pdf = bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46 && bytes[4] == 0x2D;
        require(("image/png".equals(command.mediaType()) && png)
                || ("image/jpeg".equals(command.mediaType()) && jpeg)
                || (purpose.allowsPdf()
                        && "application/pdf".equals(command.mediaType()) && pdf),
                OperationsErrorCode.UNSUPPORTED_FILE_TYPE);
        return new ValidatedUpload(purpose, bytes, pdf, runtime.security().hashBytes(bytes));
    }

    private void handleUploadPublicationFailure(Actor actor, String evidenceId, String storageKey,
            RuntimeException failure) {
        var outcome = publicationOutcome(actor, evidenceId, failure);
        if (outcome == PublicationOutcome.ROLLED_BACK) {
            try {
                discardUnreferencedFile(evidenceId, storageKey);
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

    private void authorizeUpload(Repository tx, Actor actor, EvidencePurpose purpose) {
        authorization.lockActiveUser(tx, actor);
        if (purpose.isWarehouseReceipt())
            authorization.requirePlatformAnyForPublication(tx, actor,
                    Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        if (purpose.isInvoice())
            authorization.requirePlatformAnyForPublication(tx, actor,
                    Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY, PermissionCatalog.PLATFORM_RECONCILIATION_READ));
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

    private void discardUnreferencedFile(String evidenceId, String storageKey) {
        try {
            blobs.deleteIfExists(storageKey);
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
                            && authorization.hasPlatformPermission(tx, actor,
                                    PermissionCatalog.PLATFORM_AFTERSALES_DECIDE))
                    || (purpose.isInvoice() && authorization.hasPlatformAny(tx, actor,
                            Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY,
                                    PermissionCatalog.PLATFORM_RECONCILIATION_READ)));
            if (!allowed && purpose.isAfterSales()) {
                String cursor = null;
                while (true) {
                    var page = tx.query(com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.class,
                            new Repository.Query(evidence.ownerId(), null, null, cursor, 100));
                    for (var after : page) {
                        if (after.evidenceIds().contains(id)
                                && authorization.hasMerchantAny(tx, actor, after.merchantId(),
                                        Set.of(PermissionCatalog.MERCHANT_AFTERSALES_READ,
                                                PermissionCatalog.MERCHANT_AFTERSALES_REVIEW)))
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
                                actor, invoice.merchantId(), Set.of(PermissionCatalog.MERCHANT_ORDER_READ)))
                        .isPresent();
            }
            require(allowed, CommonErrorCode.NOT_FOUND);
            return evidence;
        });
    }

    public Evidence publicProductEvidence(String listingId, String evidenceId) {
        return runtime.uow().readOnly(tx -> {
            var listing = tx.get(com.yifulu.market.domain.catalog.model.aggregate.Listing.class, listingId);
            listing.purchasable();
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
            require(runtime.settings().isSceneEnabled(listing.scene())
                    && runtime.settings().isSellerTypeAllowed(merchant.sellerType()),
                    CommonErrorCode.NOT_FOUND);
            List<String> imageIds;
            if (listing.sceneEnum() == MarketScene.CLEARANCE) {
                var lot = tx.get(com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.class,
                        listing.targetId());
                require(runtime.now().isBefore(lot.expiresAt()), CommonErrorCode.NOT_FOUND);
                require(merchant.categories().contains(lot.category())
                        && runtime.validation().categoryAllowed(tx, lot.category(), "CLEARANCE"),
                        CommonErrorCode.NOT_FOUND);
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var supplier = tx.find(Supplier.class, lot.supplierId())
                            .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                    require(supplier.merchantId().equals(listing.merchantId()) && supplier.active(),
                            CommonErrorCode.NOT_FOUND);
                }
                imageIds = lot.disclosure().images();
            } else {
                var offer = tx.get(com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.class,
                        listing.targetId());
                require(merchant.categories().contains(offer.category())
                        && runtime.validation().categoryAllowed(tx, offer.category(), "WHOLESALE"),
                        CommonErrorCode.NOT_FOUND);
                if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var supplier = tx.find(Supplier.class, offer.supplierId())
                            .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
                    require(supplier.merchantId().equals(listing.merchantId()) && supplier.active(),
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
                                    PermissionCatalog.MERCHANT_AFTERSALES_REVIEW))
                    || authorization.hasPlatformAny(tx, actor,
                            Set.of(PermissionCatalog.PLATFORM_ORDER_READ,
                                    PermissionCatalog.PLATFORM_AFTERSALES_DECIDE)),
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

    public byte[] readBlob(Evidence evidence) {
        return blobs.read(evidence.storageKey());
    }
}
