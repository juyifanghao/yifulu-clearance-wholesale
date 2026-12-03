package com.yifulu.market.domain.payment.service;

import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;

/** Matches an external statement by provider reference, channel and payee. Input order determines discrepancy order. */
public final class StatementMatching {
    private record ScopePair(String channel, String payeeRef) {}
    private record Entry(String channel, String payeeRef, String externalNo, long amountCents, Long refundedCents) {}
    private final List<Entry> rows;
    private final Map<String, ExternalBucket> byReference = new HashMap<>();

    public StatementMatching(int expectedRows) {
        rows = new ArrayList<>(expectedRows);
    }

    public void addSummary(String channel, String payeeRef, String tradeNo, long paidCents, long refundedCents) {
        add(new Entry(channel, payeeRef, tradeNo, paidCents, refundedCents));
    }

    public void addLedgerEntry(String channel, String payeeRef, String providerReference, long amountCents) {
        add(new Entry(channel, payeeRef, providerReference, amountCents, null));
    }

    private void add(Entry row) {
        byReference.computeIfAbsent(row.externalNo, ignored -> new ExternalBucket()).add(row);
        rows.add(row);
    }

    public List<String> comparePayments(List<PaymentOrder> payments, Set<String> exceptionalOrderIds) {
        var internal = new InternalScopeIndex<PaymentOrder>();
        for (var payment : payments)
            internal.add(payment.providerTradeNo(), payment.channel(), payment.payeeRef(), payment);
        var discrepancies = new ArrayList<String>();
        var consumed = new HashSet<Entry>();
        var ambiguous = findAmbiguous(internal, PaymentOrder::id, "AMBIGUOUS_TRADE_NO:", consumed, discrepancies);
        for (var payment : payments) {
            if (!ambiguous.contains(payment.id())) {
                Entry row = consume(payment.providerTradeNo(), payment.channel(), payment.payeeRef(), consumed);
                if (row == null)
                    discrepancies.add("EXTERNAL_MISSING:" + payment.id());
                else if (row.amountCents != payment.amountCents()
                        || row.refundedCents != null && row.refundedCents != payment.refundedCents())
                    discrepancies.add("AMOUNT_MISMATCH:" + payment.id());
            }
            if (exceptionalOrderIds.contains(payment.orderId()))
                discrepancies.add("PAYMENT_EXCEPTION:" + payment.orderId());
        }
        appendUnknown("UNKNOWN_EXTERNAL:", consumed, discrepancies);
        return discrepancies;
    }

    public List<String> compareRefunds(List<RefundOrder> refunds, Map<String, PaymentOrder> parentPayments) {
        var internal = new InternalScopeIndex<RefundOrder>();
        for (var refund : refunds) {
            var parent = parentPayments.get(refund.paymentId());
            if (parent != null)
                internal.add(refund.providerRefundNo(), refund.effectiveChannel(parent.channel()), parent.payeeRef(),
                        refund);
        }
        var discrepancies = new ArrayList<String>();
        var consumed = new HashSet<Entry>();
        var ambiguous = findAmbiguous(internal, RefundOrder::id, "AMBIGUOUS_REFUND_NO:", consumed, discrepancies);
        for (var refund : refunds) {
            if (ambiguous.contains(refund.id()))
                continue;
            var parent = parentPayments.get(refund.paymentId());
            Entry row = parent == null
                    ? null
                    : consume(refund.providerRefundNo(), refund.effectiveChannel(parent.channel()), parent.payeeRef(),
                            consumed);
            if (row == null)
                discrepancies.add("EXTERNAL_REFUND_MISSING:" + refund.id());
            else if (row.amountCents != refund.amountCents())
                discrepancies.add("REFUND_AMOUNT_MISMATCH:" + refund.id());
        }
        appendUnknown("UNKNOWN_EXTERNAL_REFUND:", consumed, discrepancies);
        return discrepancies;
    }

    private <T> Set<String> findAmbiguous(InternalScopeIndex<T> internal, Function<T, String> id,
            String prefix, Set<Entry> consumed, List<String> discrepancies) {
        var ambiguous = new HashSet<String>();
        for (var row : rows) {
            List<T> matches = internal.matching(row.externalNo, row.channel, row.payeeRef);
            if (matches.size() > 1) {
                consumed.add(row);
                for (T match : matches)
                    ambiguous.add(id.apply(match));
                discrepancies.add(prefix + row.externalNo);
            }
        }
        return ambiguous;
    }

    private Entry consume(String reference, String channel, String payeeRef, Set<Entry> consumed) {
        var bucket = byReference.get(reference);
        Entry row = bucket == null ? null : bucket.match(channel, payeeRef);
        return row != null && consumed.add(row) ? row : null;
    }

    private void appendUnknown(String prefix, Set<Entry> consumed, List<String> discrepancies) {
        rows.stream().filter(row -> !consumed.contains(row))
                .sorted(Comparator.comparing(Entry::externalNo)
                        .thenComparing(row -> Objects.toString(row.channel, ""))
                        .thenComparing(row -> Objects.toString(row.payeeRef, "")))
                .forEach(row -> discrepancies.add(prefix + row.externalNo));
    }

    private static final class ExternalBucket {
        boolean hasAnyRow;
        Entry globalWildcard;
        Map<String, Entry> channelWildcards;
        Map<String, Entry> payeeWildcards;
        Map<ScopePair, Entry> exactRows;
        Set<String> seenChannels;
        Set<String> seenPayees;

        void add(Entry row) {
            String channel = row.channel;
            String payeeRef = row.payeeRef;
            require(globalWildcard == null, PaymentErrorCode.DUPLICATE_STATEMENT_ROW);
            if (channel == null && payeeRef == null) {
                require(!hasAnyRow, PaymentErrorCode.DUPLICATE_STATEMENT_ROW);
                globalWildcard = row;
            } else if (channel != null && payeeRef == null) {
                require((payeeWildcards == null || payeeWildcards.isEmpty())
                        && (seenChannels == null || !seenChannels.contains(channel)),
                        PaymentErrorCode.DUPLICATE_STATEMENT_ROW);
                if (channelWildcards == null)
                    channelWildcards = new HashMap<>(4);
                if (seenChannels == null)
                    seenChannels = new HashSet<>(4);
                channelWildcards.put(channel, row);
                seenChannels.add(channel);
            } else if (channel == null) {
                require((channelWildcards == null || channelWildcards.isEmpty())
                        && (seenPayees == null || !seenPayees.contains(payeeRef)),
                        PaymentErrorCode.DUPLICATE_STATEMENT_ROW);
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
                        && (exactRows == null || !exactRows.containsKey(pair)),
                        PaymentErrorCode.DUPLICATE_STATEMENT_ROW);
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

        Entry match(String targetChannel, String targetPayee) {
            Entry candidate = globalWildcard;
            if (candidate == null && targetChannel != null && channelWildcards != null) {
                candidate = channelWildcards.get(targetChannel);
            }
            if (candidate == null && targetPayee != null && payeeWildcards != null) {
                candidate = payeeWildcards.get(targetPayee);
            }
            if (candidate == null && targetChannel != null && targetPayee != null && exactRows != null) {
                candidate = exactRows.get(new ScopePair(targetChannel, targetPayee));
            }
            return candidate;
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

}
