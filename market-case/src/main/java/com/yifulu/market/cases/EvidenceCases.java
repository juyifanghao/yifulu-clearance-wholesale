package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class EvidenceCases {
    private final CaseSupport caseSupport;
    private final BlobPort blobs;
    public EvidenceCases(CaseSupport caseSupport, BlobPort blobs) {
        this.caseSupport = caseSupport;
        this.blobs = blobs;
    }
    public Evidence upload(Actor actor, String key, ScalarRequests.EvidenceUpload command) {
        Checks.text(command.base64(), "FILE", 3_000_000);
        require(Set.of("QUALIFICATION", "PRODUCT", "PAYMENT", "AFTERSALES", "INVOICE", "WAREHOUSE_RECEIPT")
                .contains(command.purpose()),
                "INVALID_EVIDENCE_PURPOSE");
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(command.base64());
        } catch (IllegalArgumentException e) {
            throw new BusinessException("INVALID_FILE_ENCODING");
        }
        require(bytes.length > 8 && bytes.length <= 2 * 1024 * 1024, "FILE_SIZE_LIMIT");
        boolean png = bytes[0] == (byte) 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71 && bytes[4] == 13
                && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10;
        boolean jpeg = bytes[0] == (byte) 255 && bytes[1] == (byte) 216 && bytes[2] == (byte) 255;
        boolean pdf = bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46 && bytes[4] == 0x2D;
        require((command.mediaType().equals("image/png") && png) || (command.mediaType().equals("image/jpeg") && jpeg)
                || (Set.of("INVOICE", "WAREHOUSE_RECEIPT").contains(command.purpose())
                        && command.mediaType().equals("application/pdf") && pdf),
                "UNSUPPORTED_FILE_TYPE");
        String checksum = caseSupport.security.hashBytes(bytes);
        var receipt = caseSupport.receiptIdentity(actor, "UploadEvidence", key,
                Map.of("hash", checksum, "purpose", command.purpose(), "mediaType", command.mediaType()));
        var prior = caseSupport.uow.transact(tx -> {
            authorizeUpload(tx, actor, command.purpose());
            return caseSupport.priorResult(tx, receipt, Evidence.class);
        });
        if (prior.isPresent())
            return prior.get();

        String evidenceId = caseSupport.id("file");
        String storageKey = blobs.store(evidenceId, bytes);
        Evidence result;
        try {
            result = caseSupport.uow.transact(tx -> {
                authorizeUpload(tx, actor, command.purpose());
                return caseSupport.executeWithReceipt(tx, actor, "UploadEvidence", key, receipt, Evidence.class,
                        repository -> {
                            var evidence = new Evidence(evidenceId, 0, actor.userId(), command.mediaType(), checksum,
                                    bytes.length, storageKey, command.purpose(), caseSupport.now());
                            repository.save(evidence, -1);
                            return evidence;
                        });
            });
        } catch (RuntimeException failure) {
            var outcome = publicationOutcome(actor, evidenceId, failure);
            if (outcome == PublicationOutcome.ROLLED_BACK) {
                try {
                    discardUnreferencedFile(evidenceId, storageKey);
                } catch (RuntimeException cleanupFailure) {
                    if (cleanupFailure != failure)
                        failure.addSuppressed(cleanupFailure);
                }
            }
            throw failure;
        }
        // Another upload with the same command key committed during file publication.
        if (!result.id().equals(evidenceId))
            discardUnreferencedFile(evidenceId, storageKey);
        return result;
    }

    private void authorizeUpload(Repository tx, Actor actor, String purpose) {
        caseSupport.lockActiveUser(tx, actor);
        if (purpose.equals("WAREHOUSE_RECEIPT"))
            caseSupport.access.requirePlatformAnyForPublication(tx, actor, Set.of("platform.aftersales.decide"));
        if (purpose.equals("INVOICE"))
            caseSupport.access.requirePlatformAnyForPublication(tx, actor,
                    Set.of("platform.payment.verify", "platform.reconciliation.read"));
    }

    private enum PublicationOutcome {
        COMMITTED, ROLLED_BACK, UNKNOWN
    }

    private PublicationOutcome publicationOutcome(Actor actor, String evidenceId, RuntimeException originalFailure) {
        try {
            return caseSupport.uow.transact(tx -> {
                // Wait for the publishing transaction to release this account row before classifying absence.
                tx.getForUpdate(UserAccount.class, actor.userId());
                return tx.find(Evidence.class, evidenceId).isPresent()
                        ? PublicationOutcome.COMMITTED
                        : PublicationOutcome.ROLLED_BACK;
            });
        } catch (RuntimeException verificationFailure) {
            if (verificationFailure != originalFailure)
                originalFailure.addSuppressed(verificationFailure);
            caseSupport.log.warn("evidence.publication_unknown", Map.of("evidenceId", evidenceId));
            return PublicationOutcome.UNKNOWN;
        }
    }

    private void discardUnreferencedFile(String evidenceId, String storageKey) {
        try {
            blobs.deleteIfExists(storageKey);
        } catch (RuntimeException cleanupFailure) {
            caseSupport.log.error("evidence.file_cleanup_failed", Map.of("evidenceId", evidenceId), cleanupFailure);
            throw cleanupFailure;
        }
    }

    public Evidence authorizedEvidence(Actor actor, String id) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            var evidence = tx.get(Evidence.class, id);
            boolean allowed = (!Set.of("INVOICE", "WAREHOUSE_RECEIPT").contains(evidence.purpose())
                    && evidence.ownerId().equals(actor.userId()))
                    || (evidence.purpose().equals("WAREHOUSE_RECEIPT") && caseSupport.hasPlatformAny(tx, actor,
                            Set.of("platform.aftersales.decide", "platform.clearance.review")))
                    || (evidence.purpose().equals("QUALIFICATION")
                            && caseSupport.hasPlatformPermission(tx, actor, "platform.merchant.review"))
                    || (evidence.purpose().equals("PAYMENT")
                            && caseSupport.hasPlatformPermission(tx, actor, "platform.payment.verify"))
                    || (evidence.purpose().equals("AFTERSALES")
                            && caseSupport.hasPlatformPermission(tx, actor, "platform.aftersales.decide"))
                    || (evidence.purpose().equals("INVOICE") && caseSupport.hasPlatformAny(tx, actor,
                            Set.of("platform.payment.verify", "platform.reconciliation.read")));
            if (!allowed && evidence.purpose().equals("AFTERSALES")) {
                String cursor = null;
                while (true) {
                    var page = tx.query(com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.class,
                            new Repository.Query(evidence.ownerId(), null, null, cursor, 100));
                    for (var after : page) {
                        if (after.evidenceIds().contains(id)
                                && caseSupport.hasMerchantAny(tx, actor, after.merchantId(),
                                        Set.of("merchant.aftersales.read", "merchant.aftersales.review")))
                            allowed = true;
                    }
                    if (allowed || page.size() < 100)
                        break;
                    cursor = page.get(page.size() - 1).id();
                }
            }
            if (!allowed && evidence.purpose().equals("INVOICE")) {
                String cursor = null;
                while (true) {
                    var page = tx.query(com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest.class,
                            new Repository.Query(actor.userId(), null, null, cursor, 100));
                    for (var invoice : page) {
                        if (id.equals(invoice.evidenceId()) || id.equals(invoice.redFlushEvidenceId()))
                            allowed = true;
                    }
                    if (allowed || page.size() < 100)
                        break;
                    cursor = page.get(page.size() - 1).id();
                }
                if (!allowed) {
                    for (var scope : caseSupport.accessContext(tx, actor).merchants().values()) {
                        if (!scope.allows("merchant.order.read"))
                            continue;
                        String merchantInvoiceCursor = null;
                        while (true) {
                            var page = tx.query(com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest.class,
                                    new Repository.Query(null, scope.merchantId(), null, merchantInvoiceCursor, 100));
                            for (var invoice : page) {
                                if (id.equals(invoice.evidenceId()) || id.equals(invoice.redFlushEvidenceId()))
                                    allowed = true;
                            }
                            if (allowed || page.size() < 100)
                                break;
                            merchantInvoiceCursor = page.get(page.size() - 1).id();
                        }
                        if (allowed)
                            break;
                    }
                }
            }
            require(allowed, "NOT_FOUND");
            return evidence;
        });
    }
    public Evidence publicProductEvidence(String listingId, String evidenceId) {
        return caseSupport.uow.readOnly(tx -> {
            var listing = tx.get(com.yifulu.market.domain.catalog.model.aggregate.Listing.class, listingId);
            listing.purchasable();
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.state().equals("ACTIVE"), "NOT_FOUND");
            require(caseSupport.settings.isSceneEnabled(listing.scene())
                    && caseSupport.settings.isSellerTypeAllowed(merchant.sellerType()),
                    "NOT_FOUND");
            List<String> imageIds;
            if (listing.scene().equals("CLEARANCE")) {
                var lot = tx.get(com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.class,
                        listing.targetId());
                require(caseSupport.now().isBefore(lot.expiresAt()), "NOT_FOUND");
                require(merchant.categories().contains(lot.category())
                        && caseSupport.categoryAllowed(tx, lot.category(), "CLEARANCE"), "NOT_FOUND");
                if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var sup = tx.find(Supplier.class, lot.supplierId())
                            .orElseThrow(() -> new BusinessException("NOT_FOUND"));
                    require(sup.merchantId().equals(listing.merchantId()) && sup.active(), "NOT_FOUND");
                }
                imageIds = lot.disclosure().images();
            } else {
                var offer = tx.get(com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.class,
                        listing.targetId());
                require(merchant.categories().contains(offer.category())
                        && caseSupport.categoryAllowed(tx, offer.category(), "WHOLESALE"), "NOT_FOUND");
                if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
                    var sup = tx.find(Supplier.class, offer.supplierId())
                            .orElseThrow(() -> new BusinessException("NOT_FOUND"));
                    require(sup.merchantId().equals(listing.merchantId()) && sup.active(), "NOT_FOUND");
                }
                imageIds = offer.images();
            }
            require(imageIds.contains(evidenceId), "NOT_FOUND");
            var evidence = tx.get(Evidence.class, evidenceId);
            require(evidence.purpose().equals("PRODUCT"), "NOT_FOUND");
            return evidence;
        });
    }
    /** 历史成交图按订单快照授权；商品下架/换图后，合同证据不能随当前目录消失。 */
    public Evidence orderProductEvidence(Actor actor, String orderId, String evidenceId) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            var order = tx.get(TradeOrder.class, orderId);
            tx.get(Merchant.class, order.merchantId());
            require(order.ownerId().equals(actor.userId())
                    || caseSupport.hasMerchantAny(tx, actor, order.merchantId(),
                            Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify",
                                    "merchant.aftersales.read", "merchant.aftersales.review"))
                    || caseSupport.hasPlatformAny(tx, actor,
                            Set.of("platform.order.read", "platform.aftersales.decide")),
                    "NOT_FOUND");
            boolean linked = false;
            for (var line : order.lines()) {
                if (snapshotImages(order.scene(), line.disclosureSnapshot()).contains(evidenceId))
                    linked = true;
            }
            require(linked, "NOT_FOUND");
            var evidence = tx.get(Evidence.class, evidenceId);
            require(evidence.purpose().equals("PRODUCT"), "NOT_FOUND");
            return evidence;
        });
    }
    private List<String> snapshotImages(String scene, String snapshot) {
        Object parsed = caseSupport.codec.parse(snapshot);
        if (!(parsed instanceof Map<?, ?> map))
            return List.of();
        Object rawImages = scene.equals("CLEARANCE") && map.get("disclosure") instanceof Map<?, ?> disc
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
    public byte[] readBlob(Evidence e) {
        return blobs.read(e.storageKey());
    }
}
