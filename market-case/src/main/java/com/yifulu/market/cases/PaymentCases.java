package com.yifulu.market.cases;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.operations.model.aggregate.Records.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 真实微信渠道未核准时关闭；TEST 仅 local，BANK 确认必须财务核对真实银行事实。 */
public final class PaymentCases {
    private final CaseSupport s;
    private final WechatPayPort wechat;
    public PaymentCases(CaseSupport s) {
        this(s, null);
    }
    public PaymentCases(CaseSupport s, WechatPayPort wechat) {
        this.s = s;
        this.wechat = wechat;
    }
    public PaymentOrder create(Actor a, String key, Commands.PaymentCreate c) {
        return s.write(a, "CreatePaymentOrder", key, c, PaymentOrder.class,
                tx -> s.owner(a, tx.get(TradeOrder.class, c.orderId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var order = tx.getForUpdate(TradeOrder.class, c.orderId());
                    require(order.state().equals("PENDING_PAYMENT") && s.now().isBefore(order.expiresAt()),
                            "ORDER_NOT_PAYABLE");
                    if (c.channel().equals("TEST"))
                        require(!s.settings.liveMode() && s.settings.testPaymentEnabled(), "TEST_CHANNEL_DISABLED");
                    else if (c.channel().equals("BANK"))
                        require(s.settings.bankTransferEnabled(), "BANK_CHANNEL_DISABLED");
                    else if (c.channel().equals("WECHAT")) {
                        require(wechat != null, "PAYMENT_CHANNEL_NOT_ENABLED");
                        require(wechat.configured(order.merchantId(), order.payeeRef()), "WECHAT_PAY_NOT_CONFIGURED");
                    } else
                        throw new BusinessException("PAYMENT_CHANNEL_NOT_ENABLED");
                    String id = "pay_" + order.id();
                    var old = tx.findForUpdate(PaymentOrder.class, id);
                    if (old.isPresent()) {
                        require(old.get().channel().equals(c.channel()), "PAYMENT_CHANNEL_ALREADY_SELECTED");
                        return old.get();
                    }
                    Instant voucherDeadlineAt = null;
                    if (c.channel().equals("BANK")) {
                        Instant candidate = order.createdAt().plus(s.settings.bankVoucherUploadTtl());
                        voucherDeadlineAt = candidate.isAfter(order.expiresAt()) ? candidate : order.expiresAt();
                    }
                    var p = new PaymentOrder(id, 0, a.userId(), order.merchantId(), order.id(), c.channel(),
                            order.payeeRef(), order.totalCents(), "PENDING", null, null, 0, voucherDeadlineAt, null,
                            null);
                    tx.save(p, -1);
                    if (voucherDeadlineAt != null)
                        extendBankReservation(tx, order, voucherDeadlineAt);
                    if (c.channel().equals("WECHAT"))
                        tx.claim("wxPayment", s.security.hash(p.id()).substring(0, 32), p.id());
                    s.emit(tx, a, "PaymentOrderCreated", p);
                    return p;
                });
    }
    public PaymentVoucher voucher(Actor a, String key, Commands.VoucherSubmit c) {
        return s.write(a, "SubmitPaymentVoucher", key, c, PaymentVoucher.class,
                tx -> s.owner(a, tx.get(PaymentOrder.class, c.paymentId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var paymentPeek = tx.get(PaymentOrder.class, c.paymentId());
                    var order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, c.paymentId());
                    require(payment.channel().equals("BANK") && payment.state().equals("PENDING"),
                            "BANK_PAYMENT_NOT_PENDING");
                    require(order.state().equals("PENDING_PAYMENT") && s.now().isBefore(order.expiresAt()),
                            "ORDER_NOT_PAYABLE");
                    s.evidence(tx, a, c.evidenceIds());
                    for (String id : c.evidenceIds())
                        require(tx.get(Evidence.class, id).purpose().equals("PAYMENT"), "WRONG_EVIDENCE_PURPOSE");
                    if (payment.verificationDeadlineAt() == null) {
                        if (payment.voucherDeadlineAt() != null)
                            require(s.now().isBefore(payment.voucherDeadlineAt()), "ORDER_NOT_PAYABLE");
                        if (hasVoucherRecord(tx, payment)) {
                            var backfilled = payment.markVoucherSubmitted(order.expiresAt());
                            if (backfilled != payment) {
                                tx.save(backfilled, payment.version());
                                payment = backfilled;
                            }
                        } else {
                            Instant candidate = s.now().plus(s.settings.bankReservationTtl());
                            Instant verificationDeadlineAt = candidate.isAfter(order.expiresAt())
                                    ? candidate
                                    : order.expiresAt();
                            var marked = payment.markVoucherSubmitted(verificationDeadlineAt);
                            tx.save(marked, payment.version());
                            payment = marked;
                            extendBankReservation(tx, order, verificationDeadlineAt);
                        }
                    }
                    var v = new PaymentVoucher(s.id("voucher"), 0, a.userId(), payment.merchantId(), payment.id(),
                            c.evidenceIds(), c.payerNote(), "SUBMITTED", null, null, s.now());
                    tx.save(v, -1);
                    s.emit(tx, a, "VoucherSubmitted", v);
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
    public PaymentVoucher verifyBank(Actor a, String key, Commands.BankVerify c) {
        return s.write(a, "VerifyBankReceipt", key, c, PaymentVoucher.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    Checks.notNull(c, "BANK_VERIFY");
                    String bankRef = Checks.text(c.bankReference(), "BANK_REFERENCE", 160);
                    String normalizedNote = null;
                    if (c.note() != null && !c.note().isBlank()) {
                        normalizedNote = Checks.text(c.note(), "NOTE", 500);
                    }
                    var voucherPeek = tx.get(PaymentVoucher.class, c.voucherId());
                    var paymentPeek = tx.get(PaymentOrder.class, voucherPeek.paymentId());
                    tx.getForUpdate(UserAccount.class, paymentPeek.ownerId());
                    var order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, voucherPeek.paymentId());
                    var voucher = tx.getForUpdate(PaymentVoucher.class, c.voucherId());
                    require(payment.channel().equals("BANK"), "NOT_BANK_PAYMENT");
                    require(!payment.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, payment.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    var next = voucher.review(a.userId(), bankRef, c.approve());
                    if (c.approve()) {
                        require(c.receivedAt() != null
                                && !c.receivedAt().isAfter(s.now().plusSeconds(300))
                                && !c.receivedAt().isBefore(order.createdAt().minusSeconds(300)),
                                "INVALID_BANK_RECEIVED_TIME");
                        applyFact(tx, a, payment, c.amountCents(), c.payeeRef(), bankRef, c.receivedAt());
                    } else {
                        require(!payment.state().equals("SUCCEEDED"), "PAYMENT_ALREADY_CONFIRMED");
                    }
                    tx.save(next, voucher.version());
                    if (normalizedNote != null) {
                        s.recordReview(tx, a, payment.merchantId(), Aggregate.typeCode(PaymentVoucher.class),
                                next.id(), voucher.version(),
                                c.approve() ? "VOUCHER_VERIFIED" : "VOUCHER_REJECTED",
                                normalizedNote, voucher);
                    }
                    s.emit(tx, a, c.approve() ? "VoucherVerified" : "VoucherRejected", next);
                    return next;
                });
    }
    public PaymentOrder claimBank(Actor a, String key, Commands.BankClaim c) {
        return s.write(a, "ClaimBankPayment", key, c, PaymentOrder.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    Checks.notNull(c, "BANK_CLAIM");
                    String bankReference = Checks.text(c.bankReference(), "BANK_REFERENCE", 160);
                    require(s.settings.bankTransferEnabled(), "BANK_CHANNEL_DISABLED");
                    String orderId = Checks.text(c.orderId(), "ORDER_ID", 100);
                    String normalizedNote = null;
                    if (c.note() != null && !c.note().isBlank()) {
                        normalizedNote = Checks.text(c.note(), "NOTE", 500);
                    }
                    require(c.receivedAt() != null && !c.receivedAt().isAfter(s.now().plusSeconds(300)),
                            "INVALID_BANK_RECEIVED_TIME");
                    var orderPeek = tx.get(TradeOrder.class, orderId);
                    tx.getForUpdate(UserAccount.class, orderPeek.ownerId());
                    var order = tx.getForUpdate(TradeOrder.class, orderId);
                    require(!order.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, order.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    require(!c.receivedAt().isBefore(order.createdAt().minusSeconds(300)),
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
                        confirmed = applyFact(tx, a, targetPayment, c.amountCents(), c.payeeRef(), bankReference,
                                c.receivedAt());
                    } else {
                        require(Set.of("PENDING_PAYMENT", "CLOSING", "CANCELLED").contains(order.state())
                                && order.paymentState().equals("UNPAID"), "ORDER_NOT_PAYABLE");
                        var p = new PaymentOrder("pay_" + order.id(), 0, order.ownerId(), order.merchantId(),
                                order.id(), "BANK", order.payeeRef(), order.totalCents(),
                                order.state().equals("CANCELLED") ? "CLOSED" : "PENDING", null, null, 0, null, null,
                                null);
                        tx.save(p, -1);
                        confirmed = applyFact(tx, a, p, c.amountCents(), c.payeeRef(), bankReference, c.receivedAt());
                    }
                    if (!wasSucceeded) {
                        s.recordReview(tx, a, confirmed.merchantId(), Aggregate.typeCode(PaymentOrder.class),
                                confirmed.id(), confirmed.version(), "BANK_CLAIMED",
                                normalizedNote != null ? normalizedNote : bankReference, confirmed);
                    }
                    return confirmed;
                });
    }
    public PaymentOrder testConfirm(Actor a, String key, Commands.TestPayment c) {
        return s.write(a, "ConfirmTestPayment", key, c, PaymentOrder.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    require(!s.settings.liveMode() && s.settings.testPaymentEnabled(), "TEST_CHANNEL_DISABLED");
                    String tradeNo = Checks.text(c.providerTradeNo(), "EXTERNAL_TRANSACTION", 160);
                    var pPeek = tx.get(PaymentOrder.class, c.paymentId());
                    tx.getForUpdate(UserAccount.class, pPeek.ownerId());
                    tx.getForUpdate(TradeOrder.class, pPeek.orderId());
                    var p = tx.getForUpdate(PaymentOrder.class, c.paymentId());
                    require(p.channel().equals("TEST"), "NOT_TEST_PAYMENT");
                    return applyFact(tx, a, p, c.amountCents(), c.payeeRef(), tradeNo, s.now());
                });
    }
    /** 仅接收已经由可信适配器验证的事实；不提供任意前端调用入口。 */
    PaymentOrder applyFact(Repository tx, Actor a, PaymentOrder p, long amount, String payee, String external,
            Instant paidAt) {
        external = Checks.text(external, "EXTERNAL_TRANSACTION", 160);
        require(amount == p.amountCents() && p.payeeRef().equals(payee), "PAYMENT_FACT_MISMATCH");
        var order = tx.getForUpdate(TradeOrder.class, p.orderId());
        p = tx.getForUpdate(PaymentOrder.class, p.id());
        tx.claim("paymentProvider", s.security.hash(p.channel() + ":" + payee + ":" + external), p.id());
        if (p.state().equals("SUCCEEDED")) {
            require(external.equals(p.providerTradeNo()), "SECOND_PAYMENT_NEEDS_RECONCILIATION");
            return p;
        }
        var confirmed = p.confirm(amount, payee, external, paidAt);
        tx.save(confirmed, p.version());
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
            createSupplierDispatches(tx, a, paid);
            s.emit(tx, a, "OrderPaid", paid);
        } else {
            var conflict = order.paymentException();
            tx.save(conflict, order.version());
            s.emit(tx, a, "PaymentExceptionDetected", conflict);
        }
        s.emit(tx, a, "PaymentConfirmed", confirmed);
        return confirmed;
    }
    public TradeOrder cancel(Actor a, String key, Commands.OrderId c) {
        return s.write(a, "CancelTradeOrder", key, c, TradeOrder.class,
                tx -> s.owner(a, tx.get(TradeOrder.class, c.orderId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var order = tx.getForUpdate(TradeOrder.class, c.orderId());
                    if (order.state().equals("CANCELLED") || order.state().equals("CLOSING"))
                        return order;
                    require(order.state().equals("PENDING_PAYMENT"), "ORDER_NOT_CANCELLABLE");
                    var payment = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
                    if (payment.isPresent() && !payment.get().state().equals("CLOSED")) {
                        require(payment.get().state().equals("PENDING"), "ORDER_NOT_CANCELLABLE");
                        var closing = order.closing();
                        tx.save(closing, order.version());
                        s.emit(tx, a, "OrderCloseRequested", closing);
                        return closing;
                    }
                    return cancelAndRelease(tx, a, order);
                });
    }
    public TradeOrder confirmUnpaid(Actor a, String key, Commands.CloseUnpaid c) {
        return s.write(a, "ConfirmUnpaidAndClose", key, c, TradeOrder.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    Checks.text(c.bankCheckReference(), "CLOSE_EVIDENCE", 200);
                    var order = tx.getForUpdate(TradeOrder.class, c.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, c.paymentId());
                    require(payment.orderId().equals(order.id()), "PAYMENT_ORDER_MISMATCH");
                    require(!a.userId().equals(order.ownerId()) && !s.isMerchantMember(tx, a, order.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    require(order.state().equals("CLOSING"), "ORDER_NOT_CLOSING");
                    require(Set.of("BANK", "TEST").contains(payment.channel()), "CHANNEL_CLOSE_ADAPTER_REQUIRED");
                    var closed = payment.close();
                    tx.save(closed, payment.version());
                    return cancelAndRelease(tx, a, order);
                });
    }
    private void createSupplierDispatches(Repository tx, Actor a, TradeOrder order) {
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
            String dispatchId = s.id("disp");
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
                    Map.of(), "PENDING", s.now());
            tx.save(dispatch, -1);
            s.emit(tx, a, "FulfillmentDispatchCreated", dispatch);
        }
    }
    TradeOrder cancelAndRelease(Repository tx, Actor a, TradeOrder order) {
        var hold = tx.getForUpdate(StockReservation.class, order.id());
        require(hold.state().equals("RESERVED"), "RESERVATION_NOT_ACTIVE");
        for (var e : new TreeMap<>(hold.quantities()).entrySet()) {
            var item = tx.getForUpdate(InventoryItem.class, e.getKey());
            tx.save(item.release(e.getValue()), item.version());
        }
        tx.save(hold.release(), hold.version());
        var cancelled = order.cancel();
        tx.save(cancelled, order.version());
        s.emit(tx, a, "StockReleased", cancelled);
        s.emit(tx, a, "OrderCancelled", cancelled);
        return cancelled;
    }
}
