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
public final class ReconciliationCases {
    private static final int STATEMENT_ROW_LIMIT = 5_000;
    private static final Duration MAX_RECONCILIATION_WINDOW = Duration.ofDays(35);
    private static final Set<String> RECONCILE_CHANNELS = Set.of("WECHAT", "BANK", "TEST");
    private static final Set<String> STATEMENT_ENTRY_TYPES = Set.of("SUMMARY", "PAYMENT", "REFUND");
    private final CaseSupport caseSupport;
    public ReconciliationCases(CaseSupport support) {
        this.caseSupport = support;
    }
    public Reconciliation reconcile(Actor actor, String idempotencyKey, Commands.Reconcile command) {
        Checks.text(idempotencyKey, "IDEMPOTENCY_KEY", 100);
        require(command != null, "INVALID_RECONCILE_REQUEST");
        String receiptId = caseSupport.security.hash(actor.userId() + "\nReconcilePaymentStatement\n" + idempotencyKey);
        ReconSnapshot readSnapshot = caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            caseSupport.platform(tx, actor, "platform.reconciliation.read");
            if (tx.find(CommandReceipt.class, receiptId).isPresent())
                return null;
            return computeReconciliation(tx, command);
        });
        return caseSupport.write(actor, "ReconcilePaymentStatement", idempotencyKey, command, Reconciliation.class,
                tx -> caseSupport.platform(tx, actor, "platform.reconciliation.read"), tx -> {
                    ReconSnapshot snapshot = readSnapshot != null ? readSnapshot : computeReconciliation(tx, command);
                    String status = snapshot.problems().isEmpty() ? "MATCHED" : "MISMATCH_DETECTED";
                    var result = new Reconciliation(
                            caseSupport.id("recon"),
                            0,
                            actor.userId(),
                            command.merchantId(),
                            caseSupport.now(),
                            snapshot.sourceReference(),
                            snapshot.problems(),
                            snapshot.comparedRows(),
                            snapshot.periodStart(),
                            snapshot.periodEnd(),
                            snapshot.channel(),
                            snapshot.payeeRef(),
                            snapshot.comparedPayments(),
                            snapshot.comparedRefunds(),
                            status);
                    tx.save(result, -1);
                    caseSupport.emit(tx, actor,
                            snapshot.problems().isEmpty() ? "ReconciliationPassed" : "ReconciliationMismatchDetected",
                            result);
                    return result;
                });
    }

    private ReconSnapshot computeReconciliation(ReadRepository tx, Commands.Reconcile command) {
        tx.get(Merchant.class, command.merchantId());
        String sourceRef = Checks.text(command.sourceReference(), "STATEMENT_SOURCE", 300);
        require(command.rows() != null && command.rows().size() <= STATEMENT_ROW_LIMIT, "STATEMENT_ROW_LIMIT");
        Instant periodStart = command.periodStart();
        Instant periodEnd = command.periodEnd();
        require((periodStart == null) == (periodEnd == null), "INVALID_RECONCILIATION_WINDOW");
        boolean windowed = periodStart != null;
        if (windowed) {
            require(
                    periodStart.isBefore(periodEnd)
                            && Duration.between(periodStart, periodEnd).compareTo(MAX_RECONCILIATION_WINDOW) <= 0,
                    "INVALID_RECONCILIATION_WINDOW");
        }
        String filterChannel = normalizeReconcileChannel(command.channel());
        String filterPayee = normalizePayeeRef(command.payeeRef());
        boolean hasExplicitLedgerEntry = false;
        for (var row : command.rows()) {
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
            return computeLegacySummaryReconciliation(tx, command, sourceRef, filterChannel, filterPayee);
        }
        return computeLedgerReconciliation(tx, command, sourceRef, periodStart, periodEnd, windowed, filterChannel,
                filterPayee);
    }

    private ReconSnapshot computeLegacySummaryReconciliation(
            ReadRepository tx,
            Commands.Reconcile command,
            String sourceRef,
            String filterChannel,
            String filterPayee) {
        var externalRows = new ExternalRowIndex<ScopedSummaryRow>(command.rows().size());
        for (var row : command.rows()) {
            String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
            require(row.refundedCents() <= row.paidCents(), "STATEMENT_AMOUNT_INVALID");
            String effChannel = effectiveScope(normalizeReconcileChannel(row.channel()), filterChannel);
            String effPayee = effectiveScope(normalizePayeeRef(row.payeeRef()), filterPayee);
            externalRows.add(new ScopedSummaryRow(effChannel, effPayee, tradeNo, row.paidCents(), row.refundedCents()));
        }

        var inScopePayments = new ArrayList<PaymentOrder>();
        var paymentIndex = new InternalScopeIndex<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        String cursor = null;
        do {
            var page = tx.query(PaymentOrder.class,
                    new Repository.Query(null, command.merchantId(), "SUCCEEDED", cursor, 100));
            for (var paymentOrder : page) {
                if (matchesScope(paymentOrder.channel(), paymentOrder.payeeRef(), filterChannel, filterPayee)) {
                    inScopePayments.add(paymentOrder);
                    paymentIndex.add(paymentOrder.providerTradeNo(), paymentOrder.channel(), paymentOrder.payeeRef(),
                            paymentOrder);
                    orderIds.add(paymentOrder.orderId());
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);

        Map<String, TradeOrder> orders = tx.findAll(TradeOrder.class, orderIds);
        var problems = new ArrayList<String>();
        var ambiguousPaymentIds = new HashSet<String>();
        for (var ext : externalRows.ordered) {
            List<PaymentOrder> matches = paymentIndex.matching(ext.externalNo, ext.channel, ext.payeeRef);
            if (matches.size() > 1) {
                ext.consumed = true;
                for (var paymentOrder : matches)
                    ambiguousPaymentIds.add(paymentOrder.id());
                problems.add("AMBIGUOUS_TRADE_NO:" + ext.externalNo);
            }
        }
        for (var paymentOrder : inScopePayments) {
            if (!ambiguousPaymentIds.contains(paymentOrder.id())) {
                ScopedSummaryRow matched = externalRows.consume(paymentOrder.channel(), paymentOrder.payeeRef(),
                        paymentOrder.providerTradeNo());
                if (matched == null)
                    problems.add("EXTERNAL_MISSING:" + paymentOrder.id());
                else if (matched.paidCents != paymentOrder.amountCents()
                        || matched.refundedCents != paymentOrder.refundedCents())
                    problems.add("AMOUNT_MISMATCH:" + paymentOrder.id());
            }
            var order = orders.get(paymentOrder.orderId());
            if (order != null && order.state().equals("PAYMENT_EXCEPTION"))
                problems.add("PAYMENT_EXCEPTION:" + order.id());
        }
        externalRows.ordered.stream()
                .filter(ext -> !ext.consumed)
                .sorted(Comparator.comparing((ScopedSummaryRow summaryRow) -> summaryRow.externalNo)
                        .thenComparing(summaryRow -> Objects.toString(summaryRow.channel, ""))
                        .thenComparing(summaryRow -> Objects.toString(summaryRow.payeeRef, "")))
                .forEach(ext -> problems.add("UNKNOWN_EXTERNAL:" + ext.externalNo));

        return new ReconSnapshot(sourceRef, problems, inScopePayments.size(), null, null, filterChannel, filterPayee,
                inScopePayments.size(), 0);
    }

    private ReconSnapshot computeLedgerReconciliation(
            ReadRepository tx,
            Commands.Reconcile command,
            String sourceRef,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee) {
        var externalPayments = new ExternalRowIndex<ScopedLedgerRow>(command.rows().size());
        var externalRefunds = new ExternalRowIndex<ScopedLedgerRow>(Math.min(command.rows().size(), 256));
        for (var row : command.rows()) {
            String entryType = normalizeEntryType(row.entryType());
            String effChannel = effectiveScope(normalizeReconcileChannel(row.channel()), filterChannel);
            String effPayee = effectiveScope(normalizePayeeRef(row.payeeRef()), filterPayee);
            switch (entryType) {
                case "PAYMENT" -> {
                    require(row.paidCents() > 0 && row.refundedCents() == 0, "STATEMENT_AMOUNT_INVALID");
                    String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                    externalPayments.add(new ScopedLedgerRow(effChannel, effPayee, tradeNo, row.paidCents()));
                }
                case "REFUND" -> {
                    require(row.refundedCents() > 0 && row.paidCents() == 0, "STATEMENT_AMOUNT_INVALID");
                    String refundNo = resolveRefundReference(row);
                    externalRefunds.add(new ScopedLedgerRow(effChannel, effPayee, refundNo, row.refundedCents()));
                }
                default -> {
                    require(row.paidCents() > 0 || row.refundedCents() > 0, "STATEMENT_AMOUNT_INVALID");
                    if (row.refundedCents() == 0) {
                        String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                        externalPayments.add(new ScopedLedgerRow(effChannel, effPayee, tradeNo, row.paidCents()));
                    } else if (row.paidCents() == 0) {
                        String rawTradeNo = nonBlank(row.providerTradeNo());
                        if (rawTradeNo != null)
                            Checks.text(rawTradeNo, "TRADE_NO", 160);
                        String refundNo = Checks.text(nonBlank(row.providerRefundNo()), "REFUND_NO", 160);
                        externalRefunds.add(new ScopedLedgerRow(effChannel, effPayee, refundNo, row.refundedCents()));
                    } else {
                        String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                        String refundNo = Checks.text(nonBlank(row.providerRefundNo()), "REFUND_NO", 160);
                        externalPayments.add(new ScopedLedgerRow(effChannel, effPayee, tradeNo, row.paidCents()));
                        externalRefunds.add(new ScopedLedgerRow(effChannel, effPayee, refundNo, row.refundedCents()));
                    }
                }
            }
        }

        var allPayments = new LinkedHashMap<String, PaymentOrder>();
        var periodPayments = new ArrayList<PaymentOrder>();
        var paymentIndex = new InternalScopeIndex<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        String pCursor = null;
        do {
            var page = tx.query(PaymentOrder.class,
                    new Repository.Query(null, command.merchantId(), "SUCCEEDED", pCursor, 100));
            for (var paymentOrder : page) {
                if (matchesScope(paymentOrder.channel(), paymentOrder.payeeRef(), filterChannel, filterPayee)
                        && (!windowed || inWindow(paymentOrder.paidAt(), periodStart, periodEnd))) {
                    allPayments.put(paymentOrder.id(), paymentOrder);
                    periodPayments.add(paymentOrder);
                    paymentIndex.add(paymentOrder.providerTradeNo(), paymentOrder.channel(), paymentOrder.payeeRef(),
                            paymentOrder);
                    orderIds.add(paymentOrder.orderId());
                }
            }
            pCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (pCursor != null);

        var candidateRefunds = new ArrayList<RefundOrder>();
        var missingPaymentIds = new LinkedHashSet<String>();
        String rCursor = null;
        do {
            var page = tx.query(RefundOrder.class,
                    new Repository.Query(null, command.merchantId(), "SUCCEEDED", rCursor, 100));
            for (var refundOrder : page) {
                Instant occurredAt = refundOrder.providerRefundedAt() != null
                        ? refundOrder.providerRefundedAt()
                        : refundOrder.confirmedAt();
                if (!windowed || inWindow(occurredAt, periodStart, periodEnd)) {
                    candidateRefunds.add(refundOrder);
                    if (!allPayments.containsKey(refundOrder.paymentId()))
                        missingPaymentIds.add(refundOrder.paymentId());
                }
            }
            rCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (rCursor != null);
        if (!missingPaymentIds.isEmpty())
            allPayments.putAll(tx.findAll(PaymentOrder.class, missingPaymentIds));

        var periodRefunds = new ArrayList<RefundOrder>();
        var refundIndex = new InternalScopeIndex<RefundOrder>();
        for (var refundOrder : candidateRefunds) {
            PaymentOrder parent = allPayments.get(refundOrder.paymentId());
            if (parent != null && matchesScope(parent.channel(), parent.payeeRef(), filterChannel, filterPayee)) {
                periodRefunds.add(refundOrder);
                refundIndex.add(refundOrder.providerRefundNo(), parent.channel(), parent.payeeRef(), refundOrder);
            }
        }

        Map<String, TradeOrder> orders = tx.findAll(TradeOrder.class, orderIds);
        var problems = new ArrayList<String>();

        var ambiguousPaymentIds = new HashSet<String>();
        for (var ext : externalPayments.ordered) {
            List<PaymentOrder> matches = paymentIndex.matching(ext.externalNo, ext.channel, ext.payeeRef);
            if (matches.size() > 1) {
                ext.consumed = true;
                for (var paymentOrder : matches)
                    ambiguousPaymentIds.add(paymentOrder.id());
                problems.add("AMBIGUOUS_TRADE_NO:" + ext.externalNo);
            }
        }
        for (var paymentOrder : periodPayments) {
            if (!ambiguousPaymentIds.contains(paymentOrder.id())) {
                ScopedLedgerRow matched = externalPayments.consume(paymentOrder.channel(), paymentOrder.payeeRef(),
                        paymentOrder.providerTradeNo());
                if (matched == null)
                    problems.add("EXTERNAL_MISSING:" + paymentOrder.id());
                else if (matched.amountCents != paymentOrder.amountCents())
                    problems.add("AMOUNT_MISMATCH:" + paymentOrder.id());
            }
            var order = orders.get(paymentOrder.orderId());
            if (order != null && order.state().equals("PAYMENT_EXCEPTION"))
                problems.add("PAYMENT_EXCEPTION:" + order.id());
        }
        externalPayments.ordered.stream()
                .filter(ext -> !ext.consumed)
                .sorted(Comparator.comparing((ScopedLedgerRow ledgerRow) -> ledgerRow.externalNo)
                        .thenComparing(ledgerRow -> Objects.toString(ledgerRow.channel, ""))
                        .thenComparing(ledgerRow -> Objects.toString(ledgerRow.payeeRef, "")))
                .forEach(ext -> problems.add("UNKNOWN_EXTERNAL:" + ext.externalNo));

        var ambiguousRefundIds = new HashSet<String>();
        for (var ext : externalRefunds.ordered) {
            List<RefundOrder> matches = refundIndex.matching(ext.externalNo, ext.channel, ext.payeeRef);
            if (matches.size() > 1) {
                ext.consumed = true;
                for (var refundOrder : matches)
                    ambiguousRefundIds.add(refundOrder.id());
                problems.add("AMBIGUOUS_REFUND_NO:" + ext.externalNo);
            }
        }
        for (var refundOrder : periodRefunds) {
            if (!ambiguousRefundIds.contains(refundOrder.id())) {
                var parent = allPayments.get(refundOrder.paymentId());
                ScopedLedgerRow matched = parent == null
                        ? null
                        : externalRefunds.consume(parent.channel(), parent.payeeRef(), refundOrder.providerRefundNo());
                if (matched == null)
                    problems.add("EXTERNAL_REFUND_MISSING:" + refundOrder.id());
                else if (matched.amountCents != refundOrder.amountCents())
                    problems.add("REFUND_AMOUNT_MISMATCH:" + refundOrder.id());
            }
        }
        externalRefunds.ordered.stream()
                .filter(ext -> !ext.consumed)
                .sorted(Comparator.comparing((ScopedLedgerRow ledgerRow) -> ledgerRow.externalNo)
                        .thenComparing(ledgerRow -> Objects.toString(ledgerRow.channel, ""))
                        .thenComparing(ledgerRow -> Objects.toString(ledgerRow.payeeRef, "")))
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

    private static String nonBlank(String raw) {
        if (raw == null)
            return null;
        String stripped = raw.strip();
        return stripped.isEmpty() ? null : stripped;
    }

    private record ScopePair(String channel, String payeeRef) {}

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

    private abstract static sealed class ScopedRow permits ScopedSummaryRow, ScopedLedgerRow {
        final String channel;
        final String payeeRef;
        final String externalNo;
        boolean consumed;

        ScopedRow(String channel, String payeeRef, String externalNo) {
            this.channel = channel;
            this.payeeRef = payeeRef;
            this.externalNo = externalNo;
        }
    }

    private static final class ExternalBucket<R extends ScopedRow> {
        boolean hasAnyRow;
        R globalWildcard;
        Map<String, R> channelWildcards;
        Map<String, R> payeeWildcards;
        Map<ScopePair, R> exactRows;
        Set<String> seenChannels;
        Set<String> seenPayees;

        void add(R row) {
            String channel = row.channel;
            String payeeRef = row.payeeRef;
            require(globalWildcard == null, "DUPLICATE_STATEMENT_ROW");
            if (channel == null && payeeRef == null) {
                require(!hasAnyRow, "DUPLICATE_STATEMENT_ROW");
                globalWildcard = row;
            } else if (channel != null && payeeRef == null) {
                require((payeeWildcards == null || payeeWildcards.isEmpty())
                        && (seenChannels == null || !seenChannels.contains(channel)), "DUPLICATE_STATEMENT_ROW");
                if (channelWildcards == null)
                    channelWildcards = new HashMap<>(4);
                if (seenChannels == null)
                    seenChannels = new HashSet<>(4);
                channelWildcards.put(channel, row);
                seenChannels.add(channel);
            } else if (channel == null) {
                require((channelWildcards == null || channelWildcards.isEmpty())
                        && (seenPayees == null || !seenPayees.contains(payeeRef)), "DUPLICATE_STATEMENT_ROW");
                if (payeeWildcards == null)
                    payeeWildcards = new HashMap<>(4);
                if (seenPayees == null)
                    seenPayees = new HashSet<>(4);
                payeeWildcards.put(payeeRef, row);
                seenPayees.add(payeeRef);
            } else {
                var pair = new ScopePair(channel, payeeRef);
                require((channelWildcards == null || !channelWildcards.containsKey(channel))
                        && (payeeWildcards == null || !payeeWildcards.containsKey(payeeRef))
                        && (exactRows == null || !exactRows.containsKey(pair)), "DUPLICATE_STATEMENT_ROW");
                if (exactRows == null)
                    exactRows = new HashMap<>(4);
                if (seenChannels == null)
                    seenChannels = new HashSet<>(4);
                if (seenPayees == null)
                    seenPayees = new HashSet<>(4);
                exactRows.put(pair, row);
                seenChannels.add(channel);
                seenPayees.add(payeeRef);
            }
            hasAnyRow = true;
        }

        R consume(String targetChannel, String targetPayee) {
            R candidate = globalWildcard;
            if (candidate == null && targetChannel != null && channelWildcards != null) {
                candidate = channelWildcards.get(targetChannel);
            }
            if (candidate == null && targetPayee != null && payeeWildcards != null) {
                candidate = payeeWildcards.get(targetPayee);
            }
            if (candidate == null && targetChannel != null && targetPayee != null && exactRows != null) {
                candidate = exactRows.get(new ScopePair(targetChannel, targetPayee));
            }
            if (candidate != null && !candidate.consumed) {
                candidate.consumed = true;
                return candidate;
            }
            return null;
        }
    }

    private static final class ExternalRowIndex<R extends ScopedRow> {
        final List<R> ordered;
        final Map<String, ExternalBucket<R>> byExternalNo;

        ExternalRowIndex(int expectedSize) {
            this.ordered = new ArrayList<>(Math.max(16, expectedSize));
            this.byExternalNo = new HashMap<>(Math.max(16, (int) (expectedSize / 0.75f) + 1));
        }

        void add(R row) {
            byExternalNo.computeIfAbsent(row.externalNo, ignored -> new ExternalBucket<>()).add(row);
            ordered.add(row);
        }

        R consume(String targetChannel, String targetPayee, String externalNo) {
            if (externalNo == null)
                return null;
            var bucket = byExternalNo.get(externalNo);
            return bucket == null ? null : bucket.consume(targetChannel, targetPayee);
        }
    }

    private static final class PeriodBucket<T> {
        final List<T> all = new ArrayList<>(2);
        Map<String, List<T>> byChannel;
        Map<String, List<T>> byPayee;
        Map<ScopePair, List<T>> byExact;

        void add(String channel, String payeeRef, T item) {
            all.add(item);
            if (channel != null) {
                if (byChannel == null)
                    byChannel = new HashMap<>(4);
                byChannel.computeIfAbsent(channel, ignored -> new ArrayList<>(2)).add(item);
            }
            if (payeeRef != null) {
                if (byPayee == null)
                    byPayee = new HashMap<>(4);
                byPayee.computeIfAbsent(payeeRef, ignored -> new ArrayList<>(2)).add(item);
            }
            if (channel != null && payeeRef != null) {
                if (byExact == null)
                    byExact = new HashMap<>(4);
                byExact.computeIfAbsent(new ScopePair(channel, payeeRef), ignored -> new ArrayList<>(2)).add(item);
            }
        }

        List<T> matching(String channel, String payeeRef) {
            if (channel == null && payeeRef == null)
                return all;
            if (channel != null && payeeRef == null)
                return byChannel == null ? List.of() : byChannel.getOrDefault(channel, List.of());
            if (channel == null)
                return byPayee == null ? List.of() : byPayee.getOrDefault(payeeRef, List.of());
            return byExact == null ? List.of() : byExact.getOrDefault(new ScopePair(channel, payeeRef), List.of());
        }
    }

    private static final class InternalScopeIndex<T> {
        final Map<String, PeriodBucket<T>> byExternalNo = new HashMap<>();

        void add(String externalNo, String channel, String payeeRef, T item) {
            if (externalNo == null)
                return;
            byExternalNo.computeIfAbsent(externalNo, ignored -> new PeriodBucket<>()).add(channel, payeeRef, item);
        }

        List<T> matching(String externalNo, String channel, String payeeRef) {
            var bucket = byExternalNo.get(externalNo);
            return bucket == null ? List.of() : bucket.matching(channel, payeeRef);
        }
    }

    private static final class ScopedSummaryRow extends ScopedRow {
        final long paidCents;
        final long refundedCents;

        ScopedSummaryRow(String channel, String payeeRef, String externalNo, long paidCents, long refundedCents) {
            super(channel, payeeRef, externalNo);
            this.paidCents = paidCents;
            this.refundedCents = refundedCents;
        }
    }

    private static final class ScopedLedgerRow extends ScopedRow {
        final long amountCents;

        ScopedLedgerRow(String channel, String payeeRef, String externalNo, long amountCents) {
            super(channel, payeeRef, externalNo);
            this.amountCents = amountCents;
        }
    }
}
