package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.types.*;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class OperationsCases {
    private static final int STATEMENT_ROW_LIMIT = 5_000;
    private static final Duration MAX_RECONCILIATION_WINDOW = Duration.ofDays(35);
    private static final Set<String> RECONCILE_CHANNELS = Set.of("WECHAT", "BANK", "TEST");
    private static final Set<String> STATEMENT_ENTRY_TYPES = Set.of("SUMMARY", "PAYMENT", "REFUND");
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
            var merchant = tx.get(Merchant.class, l.merchantId());
            require(merchant.state().equals("ACTIVE"), "NOT_FOUND");
            require(s.settings.isSceneEnabled(l.scene()) && s.settings.isSellerTypeAllowed(merchant.sellerType()),
                    "NOT_FOUND");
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
        Checks.text(key, "IDEMPOTENCY_KEY", 100);
        require(c != null, "INVALID_RECONCILE_REQUEST");
        String receiptId = s.security.hash(a.userId() + "\nReconcilePaymentStatement\n" + key);
        ReconSnapshot computed = s.uow.readOnly(tx -> {
            s.user(tx, a);
            s.platform(tx, a, "platform.reconciliation.read");
            if (tx.find(CommandReceipt.class, receiptId).isPresent())
                return null;
            return computeReconciliation(tx, c);
        });
        return s.write(a, "ReconcilePaymentStatement", key, c, Reconciliation.class,
                tx -> s.platform(tx, a, "platform.reconciliation.read"), tx -> {
                    ReconSnapshot snap = computed != null ? computed : computeReconciliation(tx, c);
                    String status = snap.problems().isEmpty() ? "MATCHED" : "MISMATCH_DETECTED";
                    var result = new Reconciliation(
                            s.id("recon"),
                            0,
                            a.userId(),
                            c.merchantId(),
                            s.now(),
                            snap.sourceReference(),
                            snap.problems(),
                            snap.comparedRows(),
                            snap.periodStart(),
                            snap.periodEnd(),
                            snap.channel(),
                            snap.payeeRef(),
                            snap.comparedPayments(),
                            snap.comparedRefunds(),
                            status);
                    tx.save(result, -1);
                    s.emit(tx, a, snap.problems().isEmpty() ? "ReconciliationPassed" : "ReconciliationMismatchDetected",
                            result);
                    return result;
                });
    }

    private ReconSnapshot computeReconciliation(ReadRepository tx, Commands.Reconcile c) {
        tx.get(Merchant.class, c.merchantId());
        String sourceRef = Checks.text(c.sourceReference(), "STATEMENT_SOURCE", 300);
        require(c.rows() != null && c.rows().size() <= STATEMENT_ROW_LIMIT, "STATEMENT_ROW_LIMIT");
        Instant periodStart = c.periodStart();
        Instant periodEnd = c.periodEnd();
        require((periodStart == null) == (periodEnd == null), "INVALID_RECONCILIATION_WINDOW");
        boolean windowed = periodStart != null;
        if (windowed) {
            require(
                    periodStart.isBefore(periodEnd)
                            && Duration.between(periodStart, periodEnd).compareTo(MAX_RECONCILIATION_WINDOW) <= 0,
                    "INVALID_RECONCILIATION_WINDOW");
        }
        String filterChannel = normalizeReconcileChannel(c.channel());
        String filterPayee = normalizePayeeRef(c.payeeRef());
        boolean hasExplicitLedgerEntry = false;
        for (var row : c.rows()) {
            require(row != null, "INVALID_STATEMENT_ROW");
            Checks.amount(row.paidCents());
            Checks.amount(row.refundedCents());
            String entryType = normalizeEntryType(row.entryType());
            if (!entryType.equals("SUMMARY"))
                hasExplicitLedgerEntry = true;
            String rowChannel = normalizeReconcileChannel(row.channel());
            String rowPayee = normalizePayeeRef(row.payeeRef());
            if (filterChannel != null && rowChannel != null)
                require(filterChannel.equals(rowChannel), "STATEMENT_CHANNEL_MISMATCH");
            if (filterPayee != null && rowPayee != null)
                require(filterPayee.equals(rowPayee), "STATEMENT_PAYEE_MISMATCH");
            if (windowed && row.occurredAt() != null) {
                require(inWindow(row.occurredAt(), periodStart, periodEnd), "STATEMENT_ROW_OUT_OF_WINDOW");
            }
        }
        boolean ledgerMode = windowed || hasExplicitLedgerEntry;
        if (!ledgerMode) {
            return computeLegacySummaryReconciliation(tx, c, sourceRef, filterChannel, filterPayee);
        }
        return computeLedgerReconciliation(tx, c, sourceRef, periodStart, periodEnd, windowed, filterChannel,
                filterPayee);
    }

    private ReconSnapshot computeLegacySummaryReconciliation(
            ReadRepository tx,
            Commands.Reconcile c,
            String sourceRef,
            String filterChannel,
            String filterPayee) {
        var externalRows = new ArrayList<ScopedSummaryRow>(c.rows().size());
        for (var row : c.rows()) {
            String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
            require(row.refundedCents() <= row.paidCents(), "STATEMENT_AMOUNT_INVALID");
            String effChannel = effectiveScope(normalizeReconcileChannel(row.channel()), filterChannel);
            String effPayee = effectiveScope(normalizePayeeRef(row.payeeRef()), filterPayee);
            var candidate = new ScopedSummaryRow(effChannel, effPayee, tradeNo, row.paidCents(), row.refundedCents());
            for (var existing : externalRows)
                require(!existing.overlaps(candidate), "DUPLICATE_STATEMENT_ROW");
            externalRows.add(candidate);
        }

        var inScopePayments = new ArrayList<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        String cursor = null;
        do {
            var page = tx.query(PaymentOrder.class,
                    new Repository.Query(null, c.merchantId(), "SUCCEEDED", cursor, 100));
            for (var p : page) {
                if (matchesScope(p.channel(), p.payeeRef(), filterChannel, filterPayee)) {
                    inScopePayments.add(p);
                    orderIds.add(p.orderId());
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);

        Map<String, TradeOrder> orders = tx.findAll(TradeOrder.class, orderIds);
        var problems = new ArrayList<String>();
        var ambiguousPaymentIds = new HashSet<String>();
        for (var ext : externalRows) {
            var matches = new ArrayList<PaymentOrder>();
            for (var p : inScopePayments) {
                if (ext.matches(p.channel(), p.payeeRef(), p.providerTradeNo()))
                    matches.add(p);
            }
            if (matches.size() > 1) {
                ext.consumed = true;
                for (var p : matches)
                    ambiguousPaymentIds.add(p.id());
                problems.add("AMBIGUOUS_TRADE_NO:" + ext.externalNo);
            }
        }
        for (var p : inScopePayments) {
            if (!ambiguousPaymentIds.contains(p.id())) {
                ScopedSummaryRow matched = null;
                for (var ext : externalRows) {
                    if (!ext.consumed && ext.matches(p.channel(), p.payeeRef(), p.providerTradeNo())) {
                        ext.consumed = true;
                        matched = ext;
                        break;
                    }
                }
                if (matched == null)
                    problems.add("EXTERNAL_MISSING:" + p.id());
                else if (matched.paidCents != p.amountCents() || matched.refundedCents != p.refundedCents())
                    problems.add("AMOUNT_MISMATCH:" + p.id());
            }
            var order = orders.get(p.orderId());
            if (order != null && order.state().equals("PAYMENT_EXCEPTION"))
                problems.add("PAYMENT_EXCEPTION:" + order.id());
        }
        externalRows.stream()
                .filter(ext -> !ext.consumed)
                .sorted(Comparator.comparing((ScopedSummaryRow r) -> r.externalNo)
                        .thenComparing(r -> Objects.toString(r.channel, ""))
                        .thenComparing(r -> Objects.toString(r.payeeRef, "")))
                .forEach(ext -> problems.add("UNKNOWN_EXTERNAL:" + ext.externalNo));

        return new ReconSnapshot(sourceRef, problems, inScopePayments.size(), null, null, filterChannel, filterPayee,
                inScopePayments.size(), 0);
    }

    private ReconSnapshot computeLedgerReconciliation(
            ReadRepository tx,
            Commands.Reconcile c,
            String sourceRef,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee) {
        var externalPayments = new ArrayList<ScopedLedgerRow>();
        var externalRefunds = new ArrayList<ScopedLedgerRow>();
        for (var row : c.rows()) {
            String entryType = normalizeEntryType(row.entryType());
            String effChannel = effectiveScope(normalizeReconcileChannel(row.channel()), filterChannel);
            String effPayee = effectiveScope(normalizePayeeRef(row.payeeRef()), filterPayee);
            switch (entryType) {
                case "PAYMENT" -> {
                    require(row.paidCents() > 0 && row.refundedCents() == 0, "STATEMENT_AMOUNT_INVALID");
                    String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                    addLedgerRow(externalPayments, new ScopedLedgerRow(effChannel, effPayee, tradeNo, row.paidCents()));
                }
                case "REFUND" -> {
                    require(row.refundedCents() > 0 && row.paidCents() == 0, "STATEMENT_AMOUNT_INVALID");
                    String refundNo = resolveRefundReference(row);
                    addLedgerRow(externalRefunds,
                            new ScopedLedgerRow(effChannel, effPayee, refundNo, row.refundedCents()));
                }
                default -> {
                    require(row.paidCents() > 0 || row.refundedCents() > 0, "STATEMENT_AMOUNT_INVALID");
                    if (row.refundedCents() == 0) {
                        String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                        addLedgerRow(externalPayments,
                                new ScopedLedgerRow(effChannel, effPayee, tradeNo, row.paidCents()));
                    } else if (row.paidCents() == 0) {
                        String rawTradeNo = nonBlank(row.providerTradeNo());
                        if (rawTradeNo != null)
                            Checks.text(rawTradeNo, "TRADE_NO", 160);
                        String refundNo = Checks.text(nonBlank(row.providerRefundNo()), "REFUND_NO", 160);
                        addLedgerRow(externalRefunds,
                                new ScopedLedgerRow(effChannel, effPayee, refundNo, row.refundedCents()));
                    } else {
                        String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                        String refundNo = Checks.text(nonBlank(row.providerRefundNo()), "REFUND_NO", 160);
                        addLedgerRow(externalPayments,
                                new ScopedLedgerRow(effChannel, effPayee, tradeNo, row.paidCents()));
                        addLedgerRow(externalRefunds,
                                new ScopedLedgerRow(effChannel, effPayee, refundNo, row.refundedCents()));
                    }
                }
            }
        }

        var allPayments = new LinkedHashMap<String, PaymentOrder>();
        var periodPayments = new ArrayList<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        String pCursor = null;
        do {
            var page = tx.query(PaymentOrder.class,
                    new Repository.Query(null, c.merchantId(), "SUCCEEDED", pCursor, 100));
            for (var p : page) {
                allPayments.put(p.id(), p);
                if (matchesScope(p.channel(), p.payeeRef(), filterChannel, filterPayee)
                        && (!windowed || inWindow(p.paidAt(), periodStart, periodEnd))) {
                    periodPayments.add(p);
                    orderIds.add(p.orderId());
                }
            }
            pCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (pCursor != null);

        var candidateRefunds = new ArrayList<RefundOrder>();
        var missingPaymentIds = new LinkedHashSet<String>();
        String rCursor = null;
        do {
            var page = tx.query(RefundOrder.class,
                    new Repository.Query(null, c.merchantId(), "SUCCEEDED", rCursor, 100));
            for (var r : page) {
                if (!windowed || inWindow(r.confirmedAt(), periodStart, periodEnd)) {
                    candidateRefunds.add(r);
                    if (!allPayments.containsKey(r.paymentId()))
                        missingPaymentIds.add(r.paymentId());
                }
            }
            rCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (rCursor != null);
        if (!missingPaymentIds.isEmpty())
            allPayments.putAll(tx.findAll(PaymentOrder.class, missingPaymentIds));

        var periodRefunds = new ArrayList<RefundOrder>();
        for (var r : candidateRefunds) {
            PaymentOrder parent = allPayments.get(r.paymentId());
            if (parent != null && matchesScope(parent.channel(), parent.payeeRef(), filterChannel, filterPayee))
                periodRefunds.add(r);
        }

        Map<String, TradeOrder> orders = tx.findAll(TradeOrder.class, orderIds);
        var problems = new ArrayList<String>();

        var ambiguousPaymentIds = new HashSet<String>();
        for (var ext : externalPayments) {
            var matches = new ArrayList<PaymentOrder>();
            for (var p : periodPayments) {
                if (ext.matches(p.channel(), p.payeeRef(), p.providerTradeNo()))
                    matches.add(p);
            }
            if (matches.size() > 1) {
                ext.consumed = true;
                for (var p : matches)
                    ambiguousPaymentIds.add(p.id());
                problems.add("AMBIGUOUS_TRADE_NO:" + ext.externalNo);
            }
        }
        for (var p : periodPayments) {
            if (!ambiguousPaymentIds.contains(p.id())) {
                ScopedLedgerRow matched = consumeLedgerRow(externalPayments, p.channel(), p.payeeRef(),
                        p.providerTradeNo());
                if (matched == null)
                    problems.add("EXTERNAL_MISSING:" + p.id());
                else if (matched.amountCents != p.amountCents())
                    problems.add("AMOUNT_MISMATCH:" + p.id());
            }
            var order = orders.get(p.orderId());
            if (order != null && order.state().equals("PAYMENT_EXCEPTION"))
                problems.add("PAYMENT_EXCEPTION:" + order.id());
        }
        externalPayments.stream()
                .filter(ext -> !ext.consumed)
                .sorted(Comparator.comparing((ScopedLedgerRow r) -> r.externalNo)
                        .thenComparing(r -> Objects.toString(r.channel, ""))
                        .thenComparing(r -> Objects.toString(r.payeeRef, "")))
                .forEach(ext -> problems.add("UNKNOWN_EXTERNAL:" + ext.externalNo));

        var ambiguousRefundIds = new HashSet<String>();
        for (var ext : externalRefunds) {
            var matches = new ArrayList<RefundOrder>();
            for (var r : periodRefunds) {
                var parent = allPayments.get(r.paymentId());
                if (parent != null && ext.matches(parent.channel(), parent.payeeRef(), r.providerRefundNo()))
                    matches.add(r);
            }
            if (matches.size() > 1) {
                ext.consumed = true;
                for (var r : matches)
                    ambiguousRefundIds.add(r.id());
                problems.add("AMBIGUOUS_REFUND_NO:" + ext.externalNo);
            }
        }
        for (var r : periodRefunds) {
            if (!ambiguousRefundIds.contains(r.id())) {
                var parent = allPayments.get(r.paymentId());
                ScopedLedgerRow matched = parent == null
                        ? null
                        : consumeLedgerRow(externalRefunds, parent.channel(), parent.payeeRef(), r.providerRefundNo());
                if (matched == null)
                    problems.add("EXTERNAL_REFUND_MISSING:" + r.id());
                else if (matched.amountCents != r.amountCents())
                    problems.add("REFUND_AMOUNT_MISMATCH:" + r.id());
            }
        }
        externalRefunds.stream()
                .filter(ext -> !ext.consumed)
                .sorted(Comparator.comparing((ScopedLedgerRow r) -> r.externalNo)
                        .thenComparing(r -> Objects.toString(r.channel, ""))
                        .thenComparing(r -> Objects.toString(r.payeeRef, "")))
                .forEach(ext -> problems.add("UNKNOWN_EXTERNAL_REFUND:" + ext.externalNo));

        int comparedPayments = periodPayments.size();
        int comparedRefunds = periodRefunds.size();
        return new ReconSnapshot(sourceRef, problems, comparedPayments + comparedRefunds, periodStart, periodEnd,
                filterChannel, filterPayee, comparedPayments, comparedRefunds);
    }

    private static String normalizeReconcileChannel(String raw) {
        String trimmed = nonBlank(raw);
        if (trimmed == null)
            return null;
        String upper = trimmed.toUpperCase(Locale.ROOT);
        require(RECONCILE_CHANNELS.contains(upper), "INVALID_PAYMENT_CHANNEL");
        return upper;
    }

    private static String normalizePayeeRef(String raw) {
        String trimmed = nonBlank(raw);
        return trimmed == null ? null : Checks.text(trimmed, "PAYEE_REF", 160);
    }

    private static String normalizeEntryType(String raw) {
        String trimmed = nonBlank(raw);
        if (trimmed == null)
            return "SUMMARY";
        String upper = trimmed.toUpperCase(Locale.ROOT);
        require(STATEMENT_ENTRY_TYPES.contains(upper), "INVALID_STATEMENT_ENTRY_TYPE");
        return upper;
    }

    private static String resolveRefundReference(Commands.StatementRow row) {
        String rawRefundNo = nonBlank(row.providerRefundNo());
        if (rawRefundNo != null) {
            String rawTradeNo = nonBlank(row.providerTradeNo());
            if (rawTradeNo != null)
                Checks.text(rawTradeNo, "TRADE_NO", 160);
            return Checks.text(rawRefundNo, "REFUND_NO", 160);
        }
        return Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
    }

    private static void addLedgerRow(List<ScopedLedgerRow> list, ScopedLedgerRow candidate) {
        for (var existing : list)
            require(!existing.overlaps(candidate), "DUPLICATE_STATEMENT_ROW");
        list.add(candidate);
    }

    private static ScopedLedgerRow consumeLedgerRow(
            List<ScopedLedgerRow> list,
            String channel,
            String payeeRef,
            String externalNo) {
        for (var ext : list) {
            if (!ext.consumed && ext.matches(channel, payeeRef, externalNo)) {
                ext.consumed = true;
                return ext;
            }
        }
        return null;
    }

    private static boolean inWindow(Instant time, Instant periodStart, Instant periodEnd) {
        return time != null && !time.isBefore(periodStart) && time.isBefore(periodEnd);
    }

    private static boolean matchesScope(String channel, String payeeRef, String filterChannel, String filterPayee) {
        return (filterChannel == null || filterChannel.equals(channel))
                && (filterPayee == null || filterPayee.equals(payeeRef));
    }

    private static String effectiveScope(String rowValue, String cmdValue) {
        return rowValue != null ? rowValue : cmdValue;
    }

    private static boolean scopesOverlap(String a, String b) {
        return a == null || b == null || a.equals(b);
    }

    private static String nonBlank(String raw) {
        if (raw == null)
            return null;
        String stripped = raw.strip();
        return stripped.isEmpty() ? null : stripped;
    }

    private record ReconSnapshot(
            String sourceReference,
            List<String> problems,
            int comparedRows,
            Instant periodStart,
            Instant periodEnd,
            String channel,
            String payeeRef,
            int comparedPayments,
            int comparedRefunds) {}

    private static final class ScopedSummaryRow {
        final String channel;
        final String payeeRef;
        final String externalNo;
        final long paidCents;
        final long refundedCents;
        boolean consumed;

        ScopedSummaryRow(String channel, String payeeRef, String externalNo, long paidCents, long refundedCents) {
            this.channel = channel;
            this.payeeRef = payeeRef;
            this.externalNo = externalNo;
            this.paidCents = paidCents;
            this.refundedCents = refundedCents;
        }

        boolean overlaps(ScopedSummaryRow other) {
            return externalNo.equals(other.externalNo)
                    && scopesOverlap(channel, other.channel)
                    && scopesOverlap(payeeRef, other.payeeRef);
        }

        boolean matches(String targetChannel, String targetPayee, String targetNo) {
            return externalNo.equals(targetNo)
                    && (channel == null || channel.equals(targetChannel))
                    && (payeeRef == null || payeeRef.equals(targetPayee));
        }
    }

    private static final class ScopedLedgerRow {
        final String channel;
        final String payeeRef;
        final String externalNo;
        final long amountCents;
        boolean consumed;

        ScopedLedgerRow(String channel, String payeeRef, String externalNo, long amountCents) {
            this.channel = channel;
            this.payeeRef = payeeRef;
            this.externalNo = externalNo;
            this.amountCents = amountCents;
        }

        boolean overlaps(ScopedLedgerRow other) {
            return externalNo.equals(other.externalNo)
                    && scopesOverlap(channel, other.channel)
                    && scopesOverlap(payeeRef, other.payeeRef);
        }

        boolean matches(String targetChannel, String targetPayee, String targetNo) {
            return externalNo.equals(targetNo)
                    && (channel == null || channel.equals(targetChannel))
                    && (payeeRef == null || payeeRef.equals(targetPayee));
        }
    }
}
