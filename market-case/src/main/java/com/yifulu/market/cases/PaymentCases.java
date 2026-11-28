package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.UserAccount;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.catalog.ClearanceLot;
import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.wholesale.WholesaleOffer;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 真实微信渠道未核准时关闭；TEST 仅 local，BANK 确认必须财务核对真实银行事实。 */
public final class PaymentCases {
    private final CaseSupport caseSupport;
    private final WechatPayPort wechat;
    public PaymentCases(CaseSupport caseSupport) {
        this(caseSupport, null);
    }
    public PaymentCases(CaseSupport caseSupport, WechatPayPort wechat) {
        this.caseSupport = caseSupport;
        this.wechat = wechat;
    }
    public PaymentOrder create(Actor buyer, String key, Commands.PaymentCreate command) {
        return caseSupport.write(buyer, "CreatePaymentOrder", key, command, PaymentOrder.class,
                tx -> caseSupport.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    require(order.state().equals("PENDING_PAYMENT") && caseSupport.now().isBefore(order.expiresAt()),
                            "ORDER_NOT_PAYABLE");
                    if (command.channel().equals("TEST"))
                        require(!caseSupport.settings.liveMode() && caseSupport.settings.testPaymentEnabled(),
                                "TEST_CHANNEL_DISABLED");
                    else if (command.channel().equals("BANK"))
                        require(caseSupport.settings.bankTransferEnabled(), "BANK_CHANNEL_DISABLED");
                    else if (command.channel().equals("WECHAT")) {
                        require(wechat != null, "PAYMENT_CHANNEL_NOT_ENABLED");
                        require(wechat.configured(order.merchantId(), order.payeeRef()), "WECHAT_PAY_NOT_CONFIGURED");
                    } else
                        throw new BusinessException("PAYMENT_CHANNEL_NOT_ENABLED");
                    String id = "pay_" + order.id();
                    var old = tx.findForUpdate(PaymentOrder.class, id);
                    if (old.isPresent()) {
                        require(old.get().channel().equals(command.channel()), "PAYMENT_CHANNEL_ALREADY_SELECTED");
                        return old.get();
                    }
                    Instant voucherDeadlineAt = null;
                    if (command.channel().equals("BANK")) {
                        Instant candidate = order.createdAt().plus(caseSupport.settings.bankVoucherUploadTtl());
                        voucherDeadlineAt = candidate.isAfter(order.expiresAt()) ? candidate : order.expiresAt();
                    }
                    var paymentOrder = new PaymentOrder(id, 0, buyer.userId(), order.merchantId(), order.id(),
                            command.channel(),
                            order.payeeRef(), order.totalCents(), "PENDING", null, null, 0, voucherDeadlineAt, null,
                            null);
                    tx.save(paymentOrder, -1);
                    if (voucherDeadlineAt != null)
                        extendBankReservation(tx, order, voucherDeadlineAt);
                    if (command.channel().equals("WECHAT"))
                        tx.claim("wxPayment", caseSupport.security.hash(paymentOrder.id()).substring(0, 32),
                                paymentOrder.id());
                    caseSupport.emit(tx, buyer, "PaymentOrderCreated", paymentOrder);
                    return paymentOrder;
                });
    }
    public PaymentVoucher voucher(Actor buyer, String key, Commands.VoucherSubmit command) {
        return caseSupport.write(buyer, "SubmitPaymentVoucher", key, command, PaymentVoucher.class,
                tx -> caseSupport.owner(buyer, tx.get(PaymentOrder.class, command.paymentId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var paymentPeek = tx.get(PaymentOrder.class, command.paymentId());
                    var order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, command.paymentId());
                    require(payment.channel().equals("BANK") && payment.state().equals("PENDING"),
                            "BANK_PAYMENT_NOT_PENDING");
                    require(order.state().equals("PENDING_PAYMENT") && caseSupport.now().isBefore(order.expiresAt()),
                            "ORDER_NOT_PAYABLE");
                    caseSupport.evidence(tx, buyer, command.evidenceIds());
                    for (String id : command.evidenceIds())
                        require(tx.get(Evidence.class, id).purpose().equals("PAYMENT"), "WRONG_EVIDENCE_PURPOSE");
                    if (payment.verificationDeadlineAt() == null) {
                        if (payment.voucherDeadlineAt() != null)
                            require(caseSupport.now().isBefore(payment.voucherDeadlineAt()), "ORDER_NOT_PAYABLE");
                        if (hasVoucherRecord(tx, payment)) {
                            var backfilled = payment.markVoucherSubmitted(order.expiresAt());
                            if (backfilled != payment) {
                                tx.save(backfilled, payment.version());
                                payment = backfilled;
                            }
                        } else {
                            Instant candidate = caseSupport.now().plus(caseSupport.settings.bankReservationTtl());
                            Instant verificationDeadlineAt = candidate.isAfter(order.expiresAt())
                                    ? candidate
                                    : order.expiresAt();
                            var marked = payment.markVoucherSubmitted(verificationDeadlineAt);
                            tx.save(marked, payment.version());
                            payment = marked;
                            extendBankReservation(tx, order, verificationDeadlineAt);
                        }
                    }
                    var v = new PaymentVoucher(caseSupport.id("voucher"), 0, buyer.userId(), payment.merchantId(),
                            payment.id(),
                            command.evidenceIds(), command.payerNote(), "SUBMITTED", null, null, caseSupport.now());
                    tx.save(v, -1);
                    caseSupport.emit(tx, buyer, "VoucherSubmitted", v);
                    return v;
                });
    }
    private void extendBankReservation(Repository tx, TradeOrder order, Instant target) {
        var extendedOrder = order.extendDeadline(target);
        if (extendedOrder != order)
            tx.save(extendedOrder, order.version());
        var hold = tx.getForUpdate(StockReservation.class, order.id());
        if (hold.state().equals("RESERVED")) {
            var extendedHold = hold.extendDeadline(target);
            if (extendedHold != hold)
                tx.save(extendedHold, hold.version());
        }
    }
    boolean hasVoucherSubmitted(ReadRepository tx, PaymentOrder payment) {
        return payment.verificationDeadlineAt() != null || hasVoucherRecord(tx, payment);
    }
    private boolean hasVoucherRecord(ReadRepository tx, PaymentOrder payment) {
        String cursor = null;
        do {
            var page = tx.query(PaymentVoucher.class,
                    new Repository.Query(payment.ownerId(), null, null, cursor, 200));
            for (var v : page) {
                if (v.paymentId().equals(payment.id()))
                    return true;
            }
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return false;
    }
    private boolean hasSubmittedVoucher(ReadRepository tx, PaymentOrder payment) {
        String cursor = null;
        do {
            var page = tx.query(PaymentVoucher.class,
                    new Repository.Query(payment.ownerId(), null, "SUBMITTED", cursor, 200));
            for (var v : page) {
                if (v.paymentId().equals(payment.id()))
                    return true;
            }
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return false;
    }
    public PaymentVoucher verifyBank(Actor voucherReviewer, String key, Commands.BankVerify command) {
        return caseSupport.write(voucherReviewer, "VerifyBankReceipt", key, command, PaymentVoucher.class,
                tx -> caseSupport.platform(tx, voucherReviewer, "platform.payment.verify"), tx -> {
                    Checks.notNull(command, "BANK_VERIFY");
                    String bankRef = Checks.text(command.bankReference(), "BANK_REFERENCE", 160);
                    String normalizedNote = null;
                    if (command.note() != null && !command.note().isBlank()) {
                        normalizedNote = Checks.text(command.note(), "NOTE", 500);
                    }
                    var voucherPeek = tx.get(PaymentVoucher.class, command.voucherId());
                    var paymentPeek = tx.get(PaymentOrder.class, voucherPeek.paymentId());
                    tx.getForUpdate(UserAccount.class, paymentPeek.ownerId());
                    var order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, voucherPeek.paymentId());
                    var voucher = tx.getForUpdate(PaymentVoucher.class, command.voucherId());
                    require(payment.channel().equals("BANK"), "NOT_BANK_PAYMENT");
                    require(!payment.ownerId().equals(voucherReviewer.userId())
                            && !caseSupport.isMerchantMember(tx, voucherReviewer, payment.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    var next = voucher.review(voucherReviewer.userId(), bankRef, command.approve());
                    if (command.approve()) {
                        require(command.receivedAt() != null
                                && !command.receivedAt().isAfter(caseSupport.now().plusSeconds(300))
                                && !command.receivedAt().isBefore(order.createdAt().minusSeconds(300)),
                                "INVALID_BANK_RECEIVED_TIME");
                        applyFact(tx, voucherReviewer, payment, command.amountCents(), command.payeeRef(), bankRef,
                                command.receivedAt());
                    } else {
                        require(!payment.state().equals("SUCCEEDED"), "PAYMENT_ALREADY_CONFIRMED");
                    }
                    tx.save(next, voucher.version());
                    if (normalizedNote != null) {
                        caseSupport.recordReview(tx, voucherReviewer, payment.merchantId(),
                                Aggregate.typeCode(PaymentVoucher.class),
                                next.id(), voucher.version(),
                                command.approve() ? "VOUCHER_VERIFIED" : "VOUCHER_REJECTED",
                                normalizedNote, voucher);
                    }
                    caseSupport.emit(tx, voucherReviewer, command.approve() ? "VoucherVerified" : "VoucherRejected",
                            next);
                    return next;
                });
    }
    public PaymentOrder claimBank(Actor bankClaimOperator, String key, Commands.BankClaim command) {
        return caseSupport.write(bankClaimOperator, "ClaimBankPayment", key, command, PaymentOrder.class,
                tx -> caseSupport.platform(tx, bankClaimOperator, "platform.payment.verify"), tx -> {
                    Checks.notNull(command, "BANK_CLAIM");
                    String bankReference = Checks.text(command.bankReference(), "BANK_REFERENCE", 160);
                    require(caseSupport.settings.bankTransferEnabled(), "BANK_CHANNEL_DISABLED");
                    String orderId = Checks.text(command.orderId(), "ORDER_ID", 100);
                    String normalizedNote = null;
                    if (command.note() != null && !command.note().isBlank()) {
                        normalizedNote = Checks.text(command.note(), "NOTE", 500);
                    }
                    require(command.receivedAt() != null
                            && !command.receivedAt().isAfter(caseSupport.now().plusSeconds(300)),
                            "INVALID_BANK_RECEIVED_TIME");
                    var orderPeek = tx.get(TradeOrder.class, orderId);
                    tx.getForUpdate(UserAccount.class, orderPeek.ownerId());
                    var order = tx.getForUpdate(TradeOrder.class, orderId);
                    require(!order.ownerId().equals(bankClaimOperator.userId())
                            && !caseSupport.isMerchantMember(tx, bankClaimOperator, order.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    require(!command.receivedAt().isBefore(order.createdAt().minusSeconds(300)),
                            "INVALID_BANK_RECEIVED_TIME");
                    var existing = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
                    boolean wasSucceeded = existing.isPresent() && existing.get().state().equals("SUCCEEDED");
                    PaymentOrder confirmed;
                    if (existing.isPresent()) {
                        var targetPayment = existing.get();
                        if (!targetPayment.channel().equals("BANK")) {
                            require(targetPayment.state().equals("CLOSED"), "NOT_BANK_PAYMENT");
                            targetPayment = targetPayment.switchClosedChannelToBank();
                            tx.save(targetPayment, existing.get().version());
                        } else if (!wasSucceeded) {
                            require(!hasSubmittedVoucher(tx, targetPayment), "VOUCHER_REVIEW_REQUIRED");
                        }
                        confirmed = applyFact(tx, bankClaimOperator, targetPayment, command.amountCents(),
                                command.payeeRef(), bankReference,
                                command.receivedAt());
                    } else {
                        require(Set.of("PENDING_PAYMENT", "CLOSING", "CANCELLED").contains(order.state())
                                && order.paymentState().equals("UNPAID"), "ORDER_NOT_PAYABLE");
                        var paymentOrder = new PaymentOrder("pay_" + order.id(), 0, order.ownerId(), order.merchantId(),
                                order.id(), "BANK", order.payeeRef(), order.totalCents(),
                                order.state().equals("CANCELLED") ? "CLOSED" : "PENDING", null, null, 0, null, null,
                                null);
                        tx.save(paymentOrder, -1);
                        confirmed = applyFact(tx, bankClaimOperator, paymentOrder, command.amountCents(),
                                command.payeeRef(), bankReference, command.receivedAt());
                    }
                    if (!wasSucceeded) {
                        caseSupport.recordReview(tx, bankClaimOperator, confirmed.merchantId(),
                                Aggregate.typeCode(PaymentOrder.class),
                                confirmed.id(), confirmed.version(), "BANK_CLAIMED",
                                normalizedNote != null ? normalizedNote : bankReference, confirmed);
                    }
                    return confirmed;
                });
    }
    public PaymentOrder testConfirm(Actor financeOperator, String key, Commands.TestPayment command) {
        return caseSupport.write(financeOperator, "ConfirmTestPayment", key, command, PaymentOrder.class,
                tx -> caseSupport.platform(tx, financeOperator, "platform.payment.verify"), tx -> {
                    require(!caseSupport.settings.liveMode() && caseSupport.settings.testPaymentEnabled(),
                            "TEST_CHANNEL_DISABLED");
                    String tradeNo = Checks.text(command.providerTradeNo(), "EXTERNAL_TRANSACTION", 160);
                    var pPeek = tx.get(PaymentOrder.class, command.paymentId());
                    tx.getForUpdate(UserAccount.class, pPeek.ownerId());
                    tx.getForUpdate(TradeOrder.class, pPeek.orderId());
                    var paymentOrder = tx.getForUpdate(PaymentOrder.class, command.paymentId());
                    require(paymentOrder.channel().equals("TEST"), "NOT_TEST_PAYMENT");
                    return applyFact(tx, financeOperator, paymentOrder, command.amountCents(), command.payeeRef(),
                            tradeNo, caseSupport.now());
                });
    }
    /** 仅接收已经由可信适配器验证的事实；不提供任意前端调用入口。 */
    PaymentOrder applyFact(Repository tx, Actor recordingActor, PaymentOrder paymentOrder, long amount, String payee,
            String external,
            Instant paidAt) {
        external = Checks.text(external, "EXTERNAL_TRANSACTION", 160);
        require(amount == paymentOrder.amountCents() && paymentOrder.payeeRef().equals(payee), "PAYMENT_FACT_MISMATCH");
        var order = tx.getForUpdate(TradeOrder.class, paymentOrder.orderId());
        paymentOrder = tx.getForUpdate(PaymentOrder.class, paymentOrder.id());
        tx.claim("paymentProvider", caseSupport.security.hash(paymentOrder.channel() + ":" + payee + ":" + external),
                paymentOrder.id());
        if (paymentOrder.state().equals("SUCCEEDED")) {
            require(external.equals(paymentOrder.providerTradeNo()), "SECOND_PAYMENT_NEEDS_RECONCILIATION");
            return paymentOrder;
        }
        var confirmed = paymentOrder.confirm(amount, payee, external, paidAt);
        tx.save(confirmed, paymentOrder.version());
        var hold = tx.getForUpdate(StockReservation.class, order.id());
        if ((order.state().equals("PENDING_PAYMENT") || order.state().equals("CLOSING"))
                && hold.state().equals("RESERVED") && !paidAt.isAfter(order.expiresAt())) {
            for (var e : new TreeMap<>(hold.quantities()).entrySet()) {
                var item = tx.getForUpdate(InventoryItem.class, e.getKey());
                tx.save(item.confirm(e.getValue()), item.version());
            }
            tx.save(hold.confirm(), hold.version());
            var paid = order.paid();
            tx.save(paid, order.version());
            createSupplierDispatches(tx, recordingActor, paid);
            caseSupport.emit(tx, recordingActor, "OrderPaid", paid);
        } else {
            var conflict = order.paymentException();
            tx.save(conflict, order.version());
            caseSupport.emit(tx, recordingActor, "PaymentExceptionDetected", conflict);
        }
        caseSupport.emit(tx, recordingActor, "PaymentConfirmed", confirmed);
        return confirmed;
    }
    public TradeOrder cancel(Actor buyer, String key, Commands.OrderId command) {
        return caseSupport.write(buyer, "CancelTradeOrder", key, command, TradeOrder.class,
                tx -> caseSupport.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    if (order.state().equals("CANCELLED") || order.state().equals("CLOSING"))
                        return order;
                    require(order.state().equals("PENDING_PAYMENT"), "ORDER_NOT_CANCELLABLE");
                    var payment = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
                    if (payment.isPresent() && !payment.get().state().equals("CLOSED")) {
                        require(payment.get().state().equals("PENDING"), "ORDER_NOT_CANCELLABLE");
                        var closing = order.closing();
                        tx.save(closing, order.version());
                        caseSupport.emit(tx, buyer, "OrderCloseRequested", closing);
                        return closing;
                    }
                    return cancelAndRelease(tx, buyer, order);
                });
    }
    public TradeOrder confirmUnpaid(Actor financeOperator, String key, Commands.CloseUnpaid command) {
        return caseSupport.write(financeOperator, "ConfirmUnpaidAndClose", key, command, TradeOrder.class,
                tx -> caseSupport.platform(tx, financeOperator, "platform.payment.verify"), tx -> {
                    Checks.text(command.bankCheckReference(), "CLOSE_EVIDENCE", 200);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, command.paymentId());
                    require(payment.orderId().equals(order.id()), "PAYMENT_ORDER_MISMATCH");
                    require(!financeOperator.userId().equals(order.ownerId())
                            && !caseSupport.isMerchantMember(tx, financeOperator, order.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    require(order.state().equals("CLOSING"), "ORDER_NOT_CLOSING");
                    require(Set.of("BANK", "TEST").contains(payment.channel()), "CHANNEL_CLOSE_ADAPTER_REQUIRED");
                    var closed = payment.close();
                    tx.save(closed, payment.version());
                    return cancelAndRelease(tx, financeOperator, order);
                });
    }
    private void createSupplierDispatches(Repository tx, Actor recordingActor, TradeOrder order) {
        var grouped = new TreeMap<String, List<OrderLine>>();
        for (var line : order.lines()) {
            if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !line.supplierId().isBlank()) {
                grouped.computeIfAbsent(line.supplierId(), k -> new ArrayList<>()).add(line);
            }
        }
        if (grouped.isEmpty())
            return;
        for (var entry : grouped.entrySet()) {
            String supplierId = entry.getKey();
            String claimKey = order.id() + ":" + supplierId;
            if (tx.claimOwner("orderSupplierDispatch", claimKey).isPresent())
                continue;
            String dispatchId = caseSupport.id("disp");
            tx.claim("orderSupplierDispatch", claimKey, dispatchId);
            var dispatchLines = new ArrayList<FulfillmentDispatch.DispatchLine>();
            for (var line : entry.getValue()) {
                Long cost = line.supplierCostCents() != null
                        ? line.supplierCostCents()
                        : (order.scene().equals("CLEARANCE")
                                ? tx.find(ClearanceLot.class, line.stockId()).map(ClearanceLot::supplierCostCents)
                                        .orElse(null)
                                : tx.find(WholesaleOffer.class, line.stockId()).map(WholesaleOffer::supplierCostCents)
                                        .orElse(null));
                dispatchLines.add(new FulfillmentDispatch.DispatchLine(
                        line.lineId(), line.listingId(), line.title(), line.supplierSkuCode(), line.quantity(), cost));
            }
            var dispatch = new FulfillmentDispatch(dispatchId, 0, order.merchantId(), order.id(), supplierId,
                    order.scene(),
                    dispatchLines, order.delivery().receiver(), order.delivery().phone(), order.delivery().address(),
                    Map.of(), "PENDING", caseSupport.now());
            tx.save(dispatch, -1);
            caseSupport.emit(tx, recordingActor, "FulfillmentDispatchCreated", dispatch);
        }
    }
    TradeOrder cancelAndRelease(Repository tx, Actor cancellingActor, TradeOrder order) {
        var hold = tx.getForUpdate(StockReservation.class, order.id());
        require(hold.state().equals("RESERVED"), "RESERVATION_NOT_ACTIVE");
        for (var e : new TreeMap<>(hold.quantities()).entrySet()) {
            var item = tx.getForUpdate(InventoryItem.class, e.getKey());
            tx.save(item.release(e.getValue()), item.version());
        }
        tx.save(hold.release(), hold.version());
        var cancelled = order.cancel();
        tx.save(cancelled, order.version());
        caseSupport.emit(tx, cancellingActor, "StockReleased", cancelled);
        caseSupport.emit(tx, cancellingActor, "OrderCancelled", cancelled);
        return cancelled;
    }
}
