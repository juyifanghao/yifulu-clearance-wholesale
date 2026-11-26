package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class OperationsCases {
    private final CaseSupport s;
    private final BlobPort blobs;
    public OperationsCases(CaseSupport s, BlobPort blobs) {
        this.s = s;
        this.blobs = blobs;
    }
    public Evidence upload(Actor a, String key, Commands.EvidenceUpload c) {
        Checks.text(c.base64(), "FILE", 3_000_000);
        require(Set.of("QUALIFICATION", "PRODUCT", "PAYMENT", "AFTERSALES", "INVOICE").contains(c.purpose()),
                "INVALID_EVIDENCE_PURPOSE");
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(c.base64());
        } catch (IllegalArgumentException e) {
            throw new BusinessException("INVALID_FILE_ENCODING");
        }
        require(bytes.length > 8 && bytes.length <= 2 * 1024 * 1024, "FILE_SIZE_LIMIT");
        boolean png = bytes[0] == (byte) 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71 && bytes[4] == 13
                && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10;
        boolean jpeg = bytes[0] == (byte) 255 && bytes[1] == (byte) 216 && bytes[2] == (byte) 255;
        boolean pdf = bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46 && bytes[4] == 0x2D;
        require((c.mediaType().equals("image/png") && png) || (c.mediaType().equals("image/jpeg") && jpeg)
                || (c.purpose().equals("INVOICE") && c.mediaType().equals("application/pdf") && pdf),
                "UNSUPPORTED_FILE_TYPE");
        String checksum = s.security.hashBytes(bytes);
        return s.write(a, "UploadEvidence", key,
                Map.of("hash", checksum, "purpose", c.purpose(), "mediaType", c.mediaType()), Evidence.class, tx -> {
                    if (c.purpose().equals("INVOICE")) {
                        s.platformAny(tx, a, Set.of("platform.payment.verify", "platform.reconciliation.read"));
                    }
                }, tx -> {
                    String id = s.id("file");
                    String storage = blobs.store(id, bytes);
                    var evidence = new Evidence(id, 0, a.userId(), c.mediaType(), checksum, bytes.length, storage,
                            c.purpose(), s.now());
                    tx.save(evidence, -1);
                    return evidence;
                });
    }
    public Evidence authorizedEvidence(Actor a, String id) {
        return s.uow.readOnly(tx -> {
            s.user(tx, a);
            var e = tx.get(Evidence.class, id);
            boolean allowed = e.ownerId().equals(a.userId())
                    || (e.purpose().equals("QUALIFICATION")
                            && s.hasPlatformPermission(tx, a, "platform.merchant.review"))
                    || (e.purpose().equals("PAYMENT") && s.hasPlatformPermission(tx, a, "platform.payment.verify"))
                    || (e.purpose().equals("AFTERSALES")
                            && s.hasPlatformPermission(tx, a, "platform.aftersales.decide"))
                    || (e.purpose().equals("INVOICE") && s.hasPlatformAny(tx, a,
                            Set.of("platform.payment.verify", "platform.reconciliation.read")));
            if (!allowed && e.purpose().equals("AFTERSALES")) {
                String cursor = null;
                while (true) {
                    var page = tx.query(com.yifulu.market.domain.aftersales.AfterSalesCase.class,
                            new Repository.Query(e.ownerId(), null, null, cursor, 100));
                    for (var after : page) {
                        if (after.evidenceIds().contains(id) && s.hasMerchantAny(tx, a, after.merchantId(),
                                Set.of("merchant.aftersales.read", "merchant.aftersales.review")))
                            allowed = true;
                    }
                    if (allowed || page.size() < 100)
                        break;
                    cursor = page.get(page.size() - 1).id();
                }
            }
            if (!allowed && e.purpose().equals("INVOICE")) {
                String cursor = null;
                while (true) {
                    var page = tx.query(com.yifulu.market.domain.invoice.InvoiceRequest.class,
                            new Repository.Query(a.userId(), null, null, cursor, 100));
                    for (var inv : page) {
                        if (id.equals(inv.evidenceId()) || id.equals(inv.redFlushEvidenceId()))
                            allowed = true;
                    }
                    if (allowed || page.size() < 100)
                        break;
                    cursor = page.get(page.size() - 1).id();
                }
                if (!allowed) {
                    for (var scope : s.accessContext(tx, a).merchants().values()) {
                        if (!scope.allows("merchant.order.read"))
                            continue;
                        String mCursor = null;
                        while (true) {
                            var page = tx.query(com.yifulu.market.domain.invoice.InvoiceRequest.class,
                                    new Repository.Query(null, scope.merchantId(), null, mCursor, 100));
                            for (var inv : page) {
                                if (id.equals(inv.evidenceId()) || id.equals(inv.redFlushEvidenceId()))
                                    allowed = true;
                            }
                            if (allowed || page.size() < 100)
                                break;
                            mCursor = page.get(page.size() - 1).id();
                        }
                        if (allowed)
                            break;
                    }
                }
            }
            require(allowed, "NOT_FOUND");
            return e;
        });
    }
    public Evidence publicProductEvidence(String listingId, String evidenceId) {
        return s.uow.readOnly(tx -> {
            var l = tx.get(com.yifulu.market.domain.catalog.Listing.class, listingId);
            l.purchasable();
            require(tx.get(Merchant.class, l.merchantId()).state().equals("ACTIVE"), "NOT_FOUND");
            List<String> ids;
            if (l.scene().equals("CLEARANCE")) {
                var lot = tx.get(com.yifulu.market.domain.catalog.ClearanceLot.class, l.targetId());
                require(s.now().isBefore(lot.expiresAt()), "NOT_FOUND");
                ids = lot.disclosure().images();
            } else
                ids = tx.get(com.yifulu.market.domain.wholesale.WholesaleOffer.class, l.targetId()).images();
            require(ids.contains(evidenceId), "NOT_FOUND");
            var e = tx.get(Evidence.class, evidenceId);
            require(e.purpose().equals("PRODUCT"), "NOT_FOUND");
            return e;
        });
    }
    /** 历史成交图按订单快照授权；商品下架/换图后，合同证据不能随当前目录消失。 */
    public Evidence orderProductEvidence(Actor a, String orderId, String evidenceId) {
        return s.uow.readOnly(tx -> {
            s.user(tx, a);
            var order = tx.get(TradeOrder.class, orderId);
            tx.get(Merchant.class, order.merchantId());
            require(order.ownerId().equals(a.userId())
                    || s.hasMerchantAny(tx, a, order.merchantId(),
                            Set.of("merchant.order.read", "merchant.order.ship", "merchant.pickup.verify",
                                    "merchant.aftersales.read", "merchant.aftersales.review"))
                    || s.hasPlatformAny(tx, a, Set.of("platform.order.read", "platform.aftersales.decide")),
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
        Object parsed = s.codec.parse(snapshot);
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
    public Reconciliation reconcile(Actor a, String key, Commands.Reconcile c) {
        return s.write(a, "ReconcilePaymentStatement", key, c, Reconciliation.class,
                tx -> s.platform(tx, a, "platform.reconciliation.read"), tx -> {
                    tx.get(Merchant.class, c.merchantId());
                    Checks.text(c.sourceReference(), "STATEMENT_SOURCE", 300);
                    require(c.rows() != null && c.rows().size() <= 500, "STATEMENT_ROW_LIMIT");
                    var external = new TreeMap<String, Commands.StatementRow>();
                    for (var row : c.rows()) {
                        Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                        Checks.amount(row.paidCents());
                        Checks.amount(row.refundedCents());
                        require(row.refundedCents() <= row.paidCents(), "STATEMENT_AMOUNT_INVALID");
                        require(external.put(row.providerTradeNo(), row) == null, "DUPLICATE_STATEMENT_ROW");
                    }
                    var problems = new ArrayList<String>();
                    String cursor = null;
                    int compared = 0;
                    do {
                        var page = tx.query(PaymentOrder.class,
                                new Repository.Query(null, c.merchantId(), "SUCCEEDED", cursor, 100));
                        for (var p : page) {
                            compared++;
                            var row = external.remove(p.providerTradeNo());
                            if (row == null)
                                problems.add("EXTERNAL_MISSING:" + p.id());
                            else if (row.paidCents() != p.amountCents() || row.refundedCents() != p.refundedCents())
                                problems.add("AMOUNT_MISMATCH:" + p.id());
                            var order = tx.get(TradeOrder.class, p.orderId());
                            if (order.state().equals("PAYMENT_EXCEPTION"))
                                problems.add("PAYMENT_EXCEPTION:" + order.id());
                        }
                        cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
                    } while (cursor != null);
                    external.keySet().forEach(ref -> problems.add("UNKNOWN_EXTERNAL:" + ref));
                    var result = new Reconciliation(s.id("recon"), 0, a.userId(), c.merchantId(), s.now(),
                            c.sourceReference(), problems, compared);
                    tx.save(result, -1);
                    s.emit(tx, a, problems.isEmpty() ? "ReconciliationPassed" : "ReconciliationMismatchDetected",
                            result);
                    return result;
                });
    }
}
