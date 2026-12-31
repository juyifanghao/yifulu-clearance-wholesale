package com.yifulu.market.cases.payment;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.service.StatementMatching;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.domain.operations.model.valobj.StatementEntryType;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import java.time.Duration;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class ReconciliationCases {
    private static final int STATEMENT_ROW_LIMIT = 5_000;
    private static final Duration MAX_RECONCILIATION_WINDOW = Duration.ofDays(35);
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public ReconciliationCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
    public ReconciliationCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public void requireReconciliationAccess(Actor actor) {
        runtime.uow().readOnly(tx -> {
            authorization.user(tx, actor);
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
            return null;
        });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReconcilePaymentStatement")
    public Reconciliation reconcile(Actor actor, String idempotencyKey, ReconcileRequestDTO command) {
        Checks.text(idempotencyKey, "IDEMPOTENCY_KEY", 100);
        require(command != null, OperationsErrorCode.INVALID_RECONCILE_REQUEST);
        String merchantId = normalizeMerchantScope(command.merchantId());
        String receiptId = runtime.security()
                .hash(actor.userId() + "\n" + CommandId.FINANCE_RECONCILE.receiptAction() + "\n" + idempotencyKey);
        ReconSnapshot readSnapshot = runtime.uow().readOnly(tx -> {
            authorization.user(tx, actor);
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ);
            if (tx.find(CommandReceipt.class, receiptId).isPresent())
                return null;
            return computeReconciliation(tx, command, merchantId);
        });
        return commandKernel.write(actor, CommandId.FINANCE_RECONCILE, idempotencyKey, command, Reconciliation.class,
                tx -> authorization.platform(tx, actor, PermissionCatalog.PLATFORM_RECONCILIATION_READ), tx -> {
                    ReconSnapshot snapshot = readSnapshot != null
                            ? readSnapshot
                            : computeReconciliation(tx, command, merchantId);
                    String status = ReconciliationStatus.fromMismatches(snapshot.problems()).name();
                    var result = new Reconciliation(
                            runtime.id("recon"),
                            0,
                            actor.userId(),
                            merchantId,
                            runtime.now(),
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
                    eventJournal.emit(tx, actor,
                            snapshot.problems().isEmpty()
                                    ? OutboxEventType.RECONCILIATION_PASSED
                                    : OutboxEventType.RECONCILIATION_MISMATCH_DETECTED,
                            result);
                    return result;
                });
    }

    private ReconSnapshot computeReconciliation(
            ReadRepository tx, ReconcileRequestDTO command, String merchantId) {
        if (!merchantId.isEmpty()) {
            tx.get(Merchant.class, merchantId);
        }
        String sourceRef = Checks.text(command.sourceReference(), "STATEMENT_SOURCE", 300);
        require(command.rows() != null && command.rows().size() <= STATEMENT_ROW_LIMIT,
                OperationsErrorCode.STATEMENT_ROW_LIMIT);
        Instant periodStart = command.periodStart();
        Instant periodEnd = command.periodEnd();
        require((periodStart == null) == (periodEnd == null), OperationsErrorCode.INVALID_RECONCILIATION_WINDOW);
        boolean windowed = periodStart != null;
        if (windowed) {
            require(
                    periodStart.isBefore(periodEnd)
                            && Duration.between(periodStart, periodEnd).compareTo(MAX_RECONCILIATION_WINDOW) <= 0,
                    OperationsErrorCode.INVALID_RECONCILIATION_WINDOW);
        }
        String filterChannel = normalizeReconcileChannel(command.channel());
        String filterPayee = normalizePayeeRef(command.payeeRef());
        boolean hasExplicitLedgerEntry = false;
        for (var row : command.rows()) {
            require(row != null, OperationsErrorCode.INVALID_STATEMENT_ROW);
            Checks.amount(row.paidCents());
            Checks.amount(row.refundedCents());
            StatementEntryType entryType = normalizeEntryType(row.entryType());
            if (!entryType.isSummary())
                hasExplicitLedgerEntry = true;
            String rowChannel = normalizeReconcileChannel(row.channel());
            String rowPayee = normalizePayeeRef(row.payeeRef());
            if (filterChannel != null && rowChannel != null)
                require(filterChannel.equals(rowChannel), OperationsErrorCode.STATEMENT_CHANNEL_MISMATCH);
            if (filterPayee != null && rowPayee != null)
                require(filterPayee.equals(rowPayee), OperationsErrorCode.STATEMENT_PAYEE_MISMATCH);
            if (windowed && row.occurredAt() != null) {
                require(inWindow(row.occurredAt(), periodStart, periodEnd),
                        OperationsErrorCode.STATEMENT_ROW_OUT_OF_WINDOW);
            }
        }
        boolean ledgerMode = windowed || hasExplicitLedgerEntry;
        if (!ledgerMode) {
            return computeLegacySummaryReconciliation(
                    tx, command, merchantId, sourceRef, filterChannel, filterPayee);
        }
        return computeLedgerReconciliation(
                tx, command, merchantId, sourceRef, periodStart, periodEnd, windowed, filterChannel, filterPayee);
    }

    private ReconSnapshot computeLegacySummaryReconciliation(
            ReadRepository tx,
            ReconcileRequestDTO command,
            String merchantId,
            String sourceRef,
            String filterChannel,
            String filterPayee) {
        var externalRows = new StatementMatching(command.rows().size());
        for (var row : command.rows()) {
            String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
            require(row.refundedCents() <= row.paidCents(), OperationsErrorCode.STATEMENT_AMOUNT_INVALID);
            String effectiveChannel = effectiveScope(normalizeReconcileChannel(row.channel()), filterChannel);
            String effectivePayee = effectiveScope(normalizePayeeRef(row.payeeRef()), filterPayee);
            externalRows.addSummary(effectiveChannel, effectivePayee, tradeNo, row.paidCents(), row.refundedCents());
        }

        String queryMerchantId = merchantId.isEmpty() ? null : merchantId;
        var inScopePayments = new ArrayList<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        String cursor = null;
        do {
            var page = tx.query(PaymentOrder.class,
                    new Repository.Query(null, queryMerchantId, PaymentOrderState.SUCCEEDED.name(), cursor, 100));
            for (var payment : page) {
                if (matchesScope(payment.channel(), payment.payeeRef(), filterChannel, filterPayee)) {
                    inScopePayments.add(payment);
                    orderIds.add(payment.orderId());
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);

        var problems = externalRows.comparePayments(inScopePayments, exceptionalOrderIds(tx, orderIds, false));
        return new ReconSnapshot(sourceRef, problems, inScopePayments.size(), null, null, filterChannel, filterPayee,
                inScopePayments.size(), 0);
    }

    private ReconSnapshot computeLedgerReconciliation(
            ReadRepository tx,
            ReconcileRequestDTO command,
            String merchantId,
            String sourceRef,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee) {
        ExternalLedger external = parseExternalLedger(command, filterChannel, filterPayee);
        PeriodPayments payments = loadPeriodPayments(
                tx, merchantId, periodStart, periodEnd, windowed, filterChannel, filterPayee);
        RefundReconciliationContext refunds = loadPeriodRefundsAndResolveExceptions(
                tx, merchantId, periodStart, periodEnd, windowed, filterChannel, filterPayee, payments);

        var problems = new ArrayList<>(
                external.payments().comparePayments(payments.inPeriod(), refunds.unresolvedExceptions()));
        problems.addAll(external.refunds().compareRefunds(refunds.periodRefunds(), payments.byId()));

        int comparedPayments = payments.inPeriod().size();
        int comparedRefunds = refunds.periodRefunds().size();
        return new ReconSnapshot(sourceRef, problems, comparedPayments + comparedRefunds, periodStart, periodEnd,
                filterChannel, filterPayee, comparedPayments, comparedRefunds);
    }

    private static ExternalLedger parseExternalLedger(
            ReconcileRequestDTO command, String filterChannel, String filterPayee) {
        var externalPayments = new StatementMatching(command.rows().size());
        var externalRefunds = new StatementMatching(Math.min(command.rows().size(), 256));
        for (var row : command.rows()) {
            StatementEntryType entryType = normalizeEntryType(row.entryType());
            String effectiveChannel = effectiveScope(normalizeReconcileChannel(row.channel()), filterChannel);
            String effectivePayee = effectiveScope(normalizePayeeRef(row.payeeRef()), filterPayee);
            switch (entryType) {
                case PAYMENT -> {
                    require(row.paidCents() > 0 && row.refundedCents() == 0,
                            OperationsErrorCode.STATEMENT_AMOUNT_INVALID);
                    String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
                    externalPayments.addLedgerEntry(effectiveChannel, effectivePayee, tradeNo, row.paidCents());
                }
                case REFUND -> {
                    require(row.refundedCents() > 0 && row.paidCents() == 0,
                            OperationsErrorCode.STATEMENT_AMOUNT_INVALID);
                    String refundNo = resolveRefundReference(row);
                    externalRefunds.addLedgerEntry(effectiveChannel, effectivePayee, refundNo, row.refundedCents());
                }
                case SUMMARY -> addSummaryLedgerRow(
                        row, effectiveChannel, effectivePayee, externalPayments, externalRefunds);
            }
        }
        return new ExternalLedger(externalPayments, externalRefunds);
    }

    private static void addSummaryLedgerRow(
            StatementRowRequestDTO row,
            String effectiveChannel,
            String effectivePayee,
            StatementMatching externalPayments,
            StatementMatching externalRefunds) {
        require(row.paidCents() > 0 || row.refundedCents() > 0, OperationsErrorCode.STATEMENT_AMOUNT_INVALID);
        if (row.refundedCents() == 0) {
            String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
            externalPayments.addLedgerEntry(effectiveChannel, effectivePayee, tradeNo, row.paidCents());
            return;
        }
        if (row.paidCents() == 0) {
            String rawTradeNo = nonBlank(row.providerTradeNo());
            if (rawTradeNo != null) {
                Checks.text(rawTradeNo, "TRADE_NO", 160);
            }
            String refundNo = Checks.text(nonBlank(row.providerRefundNo()), "REFUND_NO", 160);
            externalRefunds.addLedgerEntry(effectiveChannel, effectivePayee, refundNo, row.refundedCents());
            return;
        }
        String tradeNo = Checks.text(row.providerTradeNo(), "TRADE_NO", 160);
        String refundNo = Checks.text(nonBlank(row.providerRefundNo()), "REFUND_NO", 160);
        externalPayments.addLedgerEntry(effectiveChannel, effectivePayee, tradeNo, row.paidCents());
        externalRefunds.addLedgerEntry(effectiveChannel, effectivePayee, refundNo, row.refundedCents());
    }

    private static PeriodPayments loadPeriodPayments(
            ReadRepository tx,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee) {
        String queryMerchantId = merchantId.isEmpty() ? null : merchantId;
        if (windowed) {
            var candidateIds = tx.findSucceededPaymentIdsInWindow(queryMerchantId, periodStart, periodEnd);
            if (candidateIds.isPresent()) {
                var loadedPayments = candidateIds.get().isEmpty()
                        ? List.<PaymentOrder>of()
                        : tx.findAll(PaymentOrder.class, candidateIds.get()).values();
                return collectPeriodPayments(
                        loadedPayments, periodStart, periodEnd, true, filterChannel, filterPayee);
            }
        }
        return scanPeriodPayments(
                tx, queryMerchantId, periodStart, periodEnd, windowed, filterChannel, filterPayee);
    }

    private static PeriodPayments collectPeriodPayments(
            Collection<PaymentOrder> candidates,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee) {
        var allPayments = new LinkedHashMap<String, PaymentOrder>();
        var periodPayments = new ArrayList<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        appendMatchingPayments(
                candidates, periodStart, periodEnd, windowed, filterChannel, filterPayee,
                allPayments, periodPayments, orderIds);
        return new PeriodPayments(allPayments, periodPayments, orderIds);
    }

    private static PeriodPayments scanPeriodPayments(
            ReadRepository tx,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee) {
        var allPayments = new LinkedHashMap<String, PaymentOrder>();
        var periodPayments = new ArrayList<PaymentOrder>();
        var orderIds = new ArrayList<String>();
        String paymentCursor = null;
        do {
            var page = tx.query(PaymentOrder.class,
                    new Repository.Query(null, merchantId, PaymentOrderState.SUCCEEDED.name(), paymentCursor, 100));
            appendMatchingPayments(
                    page, periodStart, periodEnd, windowed, filterChannel, filterPayee,
                    allPayments, periodPayments, orderIds);
            paymentCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (paymentCursor != null);
        return new PeriodPayments(allPayments, periodPayments, orderIds);
    }

    private static void appendMatchingPayments(
            Collection<PaymentOrder> candidates,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee,
            Map<String, PaymentOrder> allPayments,
            List<PaymentOrder> periodPayments,
            List<String> orderIds) {
        for (var payment : candidates) {
            if (matchesScope(payment.channel(), payment.payeeRef(), filterChannel, filterPayee)
                    && (!windowed || inWindow(payment.paidAt(), periodStart, periodEnd))) {
                allPayments.put(payment.id(), payment);
                periodPayments.add(payment);
                orderIds.add(payment.orderId());
            }
        }
    }

    private static RefundReconciliationContext loadPeriodRefundsAndResolveExceptions(
            ReadRepository tx,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            String filterChannel,
            String filterPayee,
            PeriodPayments payments) {
        var candidateRefunds = new ArrayList<RefundOrder>();
        var missingPaymentIds = new LinkedHashSet<String>();
        var unresolvedExceptions = exceptionalOrderIds(tx, payments.orderIds(), windowed);
        String queryMerchantId = merchantId.isEmpty() ? null : merchantId;
        if (windowed) {
            var refundIds = tx.findSucceededRefundIdsForReconciliation(
                    queryMerchantId, periodStart, periodEnd, unresolvedExceptions);
            if (refundIds.isPresent()) {
                var loadedRefunds = refundIds.get().isEmpty()
                        ? List.<RefundOrder>of()
                        : tx.findAll(RefundOrder.class, refundIds.get()).values();
                accumulateRefundCandidates(
                        loadedRefunds, periodStart, periodEnd, true, payments, unresolvedExceptions,
                        candidateRefunds, missingPaymentIds);
                return buildRefundContext(
                        tx, filterChannel, filterPayee, payments, candidateRefunds,
                        missingPaymentIds, unresolvedExceptions);
            }
        }
        scanRefundCandidates(
                tx, queryMerchantId, periodStart, periodEnd, windowed, payments, unresolvedExceptions,
                candidateRefunds, missingPaymentIds);
        return buildRefundContext(
                tx, filterChannel, filterPayee, payments, candidateRefunds,
                missingPaymentIds, unresolvedExceptions);
    }

    private static void scanRefundCandidates(
            ReadRepository tx,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            PeriodPayments payments,
            Set<String> unresolvedExceptions,
            List<RefundOrder> candidateRefunds,
            Set<String> missingPaymentIds) {
        String refundCursor = null;
        do {
            var page = tx.query(RefundOrder.class,
                    new Repository.Query(null, merchantId, RefundOrderState.SUCCEEDED.name(), refundCursor, 100));
            accumulateRefundCandidates(
                    page, periodStart, periodEnd, windowed, payments, unresolvedExceptions,
                    candidateRefunds, missingPaymentIds);
            refundCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (refundCursor != null);
    }

    private static void accumulateRefundCandidates(
            Collection<RefundOrder> refunds,
            Instant periodStart,
            Instant periodEnd,
            boolean windowed,
            PeriodPayments payments,
            Set<String> unresolvedExceptions,
            List<RefundOrder> candidateRefunds,
            Set<String> missingPaymentIds) {
        for (var refund : refunds) {
            Instant occurredAt = refund.providerRefundedAt() != null
                    ? refund.providerRefundedAt()
                    : refund.confirmedAt();
            // A late-payment reversal can settle through a different channel from the receipt.
            // Its effective time, including the exclusive period end, decides the historical exception.
            if (windowed && refund.afterSalesId() == null && occurredAt != null && occurredAt.isBefore(periodEnd)) {
                resolveLatePaymentException(refund, payments, unresolvedExceptions);
            }
            if (!windowed || inWindow(occurredAt, periodStart, periodEnd)) {
                candidateRefunds.add(refund);
                if (!payments.byId().containsKey(refund.paymentId())) {
                    missingPaymentIds.add(refund.paymentId());
                }
            }
        }
    }

    private static void resolveLatePaymentException(
            RefundOrder refund,
            PeriodPayments payments,
            Set<String> unresolvedExceptions) {
        var payment = payments.byId().get(refund.paymentId());
        if (payment != null
                && payment.orderId().equals(refund.orderId())
                && payment.amountCents() == refund.amountCents()) {
            unresolvedExceptions.remove(refund.orderId());
        }
    }

    private static RefundReconciliationContext buildRefundContext(
            ReadRepository tx,
            String filterChannel,
            String filterPayee,
            PeriodPayments payments,
            List<RefundOrder> candidateRefunds,
            Set<String> missingPaymentIds,
            Set<String> unresolvedExceptions) {
        if (!missingPaymentIds.isEmpty()) {
            payments.byId().putAll(tx.findAll(PaymentOrder.class, missingPaymentIds));
        }
        var periodRefunds = new ArrayList<RefundOrder>();
        for (var refund : candidateRefunds) {
            PaymentOrder parent = payments.byId().get(refund.paymentId());
            if (parent != null && matchesScope(
                    refund.effectiveChannel(parent.channel()), parent.payeeRef(), filterChannel, filterPayee)) {
                periodRefunds.add(refund);
            }
        }
        return new RefundReconciliationContext(periodRefunds, unresolvedExceptions);
    }

    private static Set<String> exceptionalOrderIds(ReadRepository tx, List<String> orderIds, boolean historical) {
        var pushed = tx.findExceptionalOrderIds(orderIds, historical);
        if (pushed.isPresent()) {
            return new HashSet<>(pushed.get());
        }
        var exceptionalIds = new HashSet<String>();
        for (var order : tx.findAll(TradeOrder.class, orderIds).values()) {
            if (order.stateEnum() == TradeOrderState.PAYMENT_EXCEPTION
                    || (historical && order.paymentStateEnum() == OrderPaymentState.REFUNDED_EXCEPTION))
                exceptionalIds.add(order.id());
        }
        return exceptionalIds;
    }

    private static String normalizeReconcileChannel(String raw) {
        String trimmed = nonBlank(raw);
        if (trimmed == null)
            return null;
        return PaymentChannel.parse(trimmed.toUpperCase(Locale.ROOT)).name();
    }

    private static String normalizePayeeRef(String raw) {
        String trimmed = nonBlank(raw);
        return trimmed == null ? null : Checks.text(trimmed, "PAYEE_REF", 160);
    }

    private static StatementEntryType normalizeEntryType(String raw) {
        return StatementEntryType.parseOrDefaultSummary(raw);
    }

    private static String resolveRefundReference(StatementRowRequestDTO row) {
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

    private static String normalizeMerchantScope(String rawMerchantId) {
        return rawMerchantId == null ? "" : rawMerchantId.trim();
    }

    private static String nonBlank(String raw) {
        if (raw == null)
            return null;
        String stripped = raw.strip();
        return stripped.isEmpty() ? null : stripped;
    }

    private record ExternalLedger(StatementMatching payments, StatementMatching refunds) {}

    private record PeriodPayments(
            Map<String, PaymentOrder> byId,
            List<PaymentOrder> inPeriod,
            List<String> orderIds) {}

    private record RefundReconciliationContext(
            List<RefundOrder> periodRefunds,
            Set<String> unresolvedExceptions) {}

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
}
