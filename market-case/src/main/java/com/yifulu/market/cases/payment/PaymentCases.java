package com.yifulu.market.cases.payment;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.merchant.SupplierDispatchSettlement;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.BankVerifyRequestDTO;
import com.yifulu.market.api.dto.payment.CloseUnpaidRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import java.util.function.Function;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;

import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 真实微信渠道未核准时关闭；TEST 仅 local，BANK 确认必须财务核对真实银行事实。 */
@Service
public class PaymentCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final WechatPayPort wechat;
    private final Function<Repository, PaymentReservationRepository> reservations;

    public PaymentCases(CaseSupport caseSupport, WechatPayPort wechat,
            Function<Repository, PaymentReservationRepository> reservations) {
        this(caseSupport, caseSupport, caseSupport, caseSupport, wechat, reservations);
    }

    @Autowired
    public PaymentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            WechatPayPort wechat,
            Function<Repository, PaymentReservationRepository> reservations) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.wechat = wechat;
        this.reservations = reservations;
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "CreatePaymentOrder")
    public PaymentOrder create(Actor buyer, String key, PaymentCreateRequestDTO command) {
        return commandKernel.write(buyer, CommandId.PAYMENT_CREATE, key, command, PaymentOrder.class,
                tx -> authorization.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT, TradeErrorCode.ORDER_NOT_PAYABLE);
                    require(runtime.now().isBefore(order.expiresAt()), TradeErrorCode.ORDER_EXPIRED);
                    // 1. 解析并校验支付通道开关与银行对公自营约束
                    PaymentChannel channel = PaymentChannel.tryParse(command.channel())
                            .orElseThrow(() -> new BusinessException(PaymentErrorCode.PAYMENT_CHANNEL_NOT_ENABLED));
                    switch (channel) {
                        case TEST ->
                            require(!runtime.settings().liveMode() && runtime.settings().testPaymentEnabled(),
                                    CommonErrorCode.TEST_CHANNEL_DISABLED);
                        case BANK -> {
                            require(runtime.settings().bankTransferEnabled(), PaymentErrorCode.BANK_CHANNEL_DISABLED);
                            requireSelfOperatedForBank(tx, order);
                        }
                        case WECHAT -> {
                            require(wechat != null, PaymentErrorCode.PAYMENT_CHANNEL_NOT_ENABLED);
                            require(wechat.configured(order.merchantId(), order.payeeRef()),
                                    PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
                        }
                    }
                    // 2. 按订单唯一支付单号做幂等查询并锁定已选渠道
                    String id = "pay_" + order.id();
                    var old = tx.findForUpdate(PaymentOrder.class, id);
                    if (old.isPresent()) {
                        require(old.get().channelEnum() == channel, PaymentErrorCode.PAYMENT_CHANNEL_ALREADY_SELECTED);
                        return old.get();
                    }
                    // 3. 落库待付支付单，BANK 延展水单上传窗口，WECHAT 注册外部单号索引
                    Instant voucherDeadlineAt = null;
                    if (channel.isBank()) {
                        Instant candidate = order.createdAt().plus(runtime.settings().bankVoucherUploadTtl());
                        voucherDeadlineAt = candidate.isAfter(order.expiresAt()) ? candidate : order.expiresAt();
                    }
                    var paymentOrder = new PaymentOrder(id, 0, buyer.userId(), order.merchantId(), order.id(),
                            channel.name(),
                            order.payeeRef(), order.totalCents(), PaymentOrderState.PENDING.name(), null, null, 0,
                            voucherDeadlineAt, null, null);
                    tx.save(paymentOrder, -1);
                    if (voucherDeadlineAt != null)
                        extendBankReservation(tx, order, voucherDeadlineAt);
                    eventJournal.emit(tx, buyer, OutboxEventType.PAYMENT_ORDER_CREATED, paymentOrder);
                    return paymentOrder;
                });
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "SubmitPaymentVoucher")
    public PaymentVoucher voucher(Actor buyer, String key, VoucherSubmitRequestDTO command) {
        return commandKernel.write(buyer, CommandId.PAYMENT_VOUCHER, key, command, PaymentVoucher.class,
                tx -> authorization.owner(buyer, tx.get(PaymentOrder.class, command.paymentId())), tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    PaymentOrder paymentPeek = tx.get(PaymentOrder.class, command.paymentId());
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, paymentPeek.orderId());
                    PaymentOrder payment = tx.getForUpdate(PaymentOrder.class, command.paymentId());
                    // 1. 校验银行待付状态、自营主体与凭证用途归属
                    require(payment.isBank() && payment.isPending(), PaymentErrorCode.BANK_PAYMENT_NOT_PENDING);
                    requireSelfOperatedForBank(tx, order);
                    require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT, TradeErrorCode.ORDER_NOT_PAYABLE);
                    require(runtime.now().isBefore(order.expiresAt()), TradeErrorCode.ORDER_EXPIRED);
                    CommandValidation validation = runtime.validation();
                    validation.evidence(tx, buyer, command.evidenceIds());
                    for (String id : command.evidenceIds())
                        require(runtime.evidenceStore().getById(id).purposeEnum().isPayment(),
                                OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
                    // 2. 首次提交水单时锁定财务核验截止期并同步延展订单与库存预占
                    if (payment.verificationDeadlineAt() == null) {
                        if (payment.voucherDeadlineAt() != null)
                            require(runtime.now().isBefore(payment.voucherDeadlineAt()),
                                    TradeErrorCode.ORDER_EXPIRED);
                        if (hasVoucher(tx, payment, null)) {
                            var backfilled = payment.markVoucherSubmitted(order.expiresAt());
                            if (backfilled != payment) {
                                tx.save(backfilled, payment.version());
                                payment = backfilled;
                            }
                        } else {
                            Instant candidate = runtime.now().plus(runtime.settings().bankReservationTtl());
                            Instant verificationDeadlineAt = candidate.isAfter(order.expiresAt())
                                    ? candidate
                                    : order.expiresAt();
                            var marked = payment.markVoucherSubmitted(verificationDeadlineAt);
                            tx.save(marked, payment.version());
                            payment = marked;
                            extendBankReservation(tx, order, verificationDeadlineAt);
                        }
                    }
                    // 3. 落库 SUBMITTED 水单（图片上传绝不直接触发到账）
                    var voucher = new PaymentVoucher(runtime.id("voucher"), 0, buyer.userId(),
                            payment.merchantId(), payment.id(), command.evidenceIds(), command.payerNote(),
                            PaymentVoucherState.SUBMITTED.name(), null, null, runtime.now());
                    tx.save(voucher, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.VOUCHER_SUBMITTED, voucher);
                    return voucher;
                });
    }
    private void extendBankReservation(Repository tx, TradeOrder order, Instant target) {
        TradeOrder extendedOrder = order.extendDeadline(target);
        if (extendedOrder != order)
            tx.save(extendedOrder, order.version());
        StockReservation hold = tx.getForUpdate(StockReservation.class, order.id());
        if (hold.isReserved()) {
            StockReservation extendedHold = hold.extendDeadline(target);
            if (extendedHold != hold)
                tx.save(extendedHold, hold.version());
        }
    }
    public boolean hasVoucherSubmitted(ReadRepository tx, PaymentOrder payment) {
        return payment.verificationDeadlineAt() != null || hasVoucher(tx, payment, null);
    }
    public boolean hasSubmittedVoucher(ReadRepository tx, PaymentOrder payment) {
        return hasVoucher(tx, payment, PaymentVoucherState.SUBMITTED)
                || hasVoucher(tx, payment, PaymentVoucherState.PRE_VERIFIED);
    }
    private boolean isDualCheckRequired(long amountCents) {
        long threshold = runtime.settings().bankDualCheckThresholdCents();
        return threshold > 0L && amountCents >= threshold;
    }
    private void verifyBankReferenceUnclaimed(
            ReadRepository tx, PaymentOrder payment, String payeeRef, String bankRef) {
        String normalizedRef = Checks.text(bankRef, "EXTERNAL_TRANSACTION", 160);
        String claimExternal = payment.channelEnum().isCaseSensitiveTradeNo()
                ? normalizedRef
                : normalizedRef.toUpperCase(Locale.ROOT);
        String providerClaimKey = runtime.security().hash(payment.channel() + ":" + payeeRef + ":" + claimExternal);
        var existingOwner = tx.findPaymentOrderIdByProviderClaimKey(providerClaimKey);
        require(existingOwner.isEmpty() || existingOwner.get().equals(payment.id()),
                CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
    }
    /** Scans the owner's vouchers for one matching payment; a null state means any state. */
    private boolean hasVoucher(ReadRepository tx, PaymentOrder payment, PaymentVoucherState state) {
        String stateCode = state == null ? null : state.name();
        String cursor = null;
        do {
            var page = tx.query(PaymentVoucher.class,
                    new Repository.Query(payment.ownerId(), null, stateCode, cursor, 200));
            for (var voucher : page) {
                if (voucher.paymentId().equals(payment.id()))
                    return true;
            }
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return false;
    }
    private void requireSelfOperatedForBank(ReadRepository tx, TradeOrder order) {
        boolean selfOp = !order.sellerType().isBlank()
                ? SellerType.SELF_OPERATED.name().equals(order.sellerType())
                : tx.get(Merchant.class, order.merchantId()).selfOperated();
        require(selfOp, PaymentErrorCode.BANK_SELF_OPERATED_ONLY);
    }
    private void closeSiblingSubmittedVouchers(Repository tx, PaymentOrder payment, String operatorId, String reasonRef,
            String excludeVoucherId) {
        var ids = new ArrayList<String>();
        for (PaymentVoucherState openState : List.of(PaymentVoucherState.SUBMITTED, PaymentVoucherState.PRE_VERIFIED)) {
            String cursor = null;
            do {
                var page = tx.query(PaymentVoucher.class,
                        new Repository.Query(payment.ownerId(), null, openState.name(), cursor, 200));
                for (var voucher : page) {
                    if (voucher.paymentId().equals(payment.id()) && !voucher.id().equals(excludeVoucherId)) {
                        ids.add(voucher.id());
                    }
                }
                cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
            } while (cursor != null);
        }
        for (String id : ids) {
            var sibling = tx.getForUpdate(PaymentVoucher.class, id);
            if (sibling.isSubmitted() || sibling.isPreVerified()) {
                var closed = sibling.close(operatorId, reasonRef);
                tx.save(closed, sibling.version());
            }
        }
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "VerifyBankReceipt")
    public PaymentVoucher verifyBank(Actor voucherReviewer, String key, BankVerifyRequestDTO command) {
        return commandKernel.write(voucherReviewer, CommandId.PAYMENT_VERIFY_BANK, key, command, PaymentVoucher.class,
                tx -> authorization.platform(tx, voucherReviewer, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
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
                    // 1. 校验银行渠道与独立财务复核隔离约束
                    require(payment.isBank(), PaymentErrorCode.NOT_BANK_PAYMENT);
                    require(!payment.ownerId().equals(voucherReviewer.userId())
                            && !authorization.isMerchantMember(tx, voucherReviewer, payment.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    if (!command.approve()) {
                        require(!payment.isPaid(), PaymentErrorCode.PAYMENT_ALREADY_CONFIRMED);
                        PaymentVoucher rejectedVoucher = voucher.review(voucherReviewer.userId(), bankRef, false);
                        tx.save(rejectedVoucher, voucher.version());
                        if (normalizedNote != null) {
                            eventJournal.recordReview(tx, voucherReviewer, payment.merchantId(),
                                    Aggregate.typeCode(PaymentVoucher.class),
                                    rejectedVoucher.id(), voucher.version(),
                                    "VOUCHER_REJECTED",
                                    normalizedNote, voucher);
                        }
                        eventJournal.emit(tx, voucherReviewer, OutboxEventType.VOUCHER_REJECTED, rejectedVoucher);
                        return rejectedVoucher;
                    }
                    requireSelfOperatedForBank(tx, order);
                    require(command.receivedAt() != null
                            && !command.receivedAt().isAfter(runtime.now().plusSeconds(300))
                            && !command.receivedAt().isBefore(order.createdAt().minusSeconds(300)),
                            PaymentErrorCode.INVALID_BANK_RECEIVED_TIME);
                    // 2. 大额水单（>= 阈值）强制执行双人盲输复核：初核入 PRE_VERIFIED，须由另一财务员二次复核确认
                    if (isDualCheckRequired(payment.amountCents())) {
                        if (!voucher.isPreVerified()) {
                            require(command.amountCents() == payment.amountCents()
                                    && payment.payeeRef().equals(command.payeeRef()),
                                    PaymentErrorCode.PAYMENT_FACT_MISMATCH);
                            verifyBankReferenceUnclaimed(tx, payment, command.payeeRef(), bankRef);
                            PaymentVoucher preVerified = voucher.preVerify(
                                    voucherReviewer.userId(), bankRef, command.amountCents(), command.receivedAt());
                            tx.save(preVerified, voucher.version());
                            eventJournal.recordReview(tx, voucherReviewer, payment.merchantId(),
                                    Aggregate.typeCode(PaymentVoucher.class),
                                    preVerified.id(), voucher.version(),
                                    "VOUCHER_PRE_VERIFIED",
                                    normalizedNote != null ? normalizedNote : bankRef, voucher);
                            return preVerified;
                        }
                        PaymentVoucher confirmedVoucher = voucher.confirmPreVerified(
                                voucherReviewer.userId(), bankRef, command.amountCents());
                        applyFact(tx, voucherReviewer, payment, command.amountCents(), command.payeeRef(), bankRef,
                                command.receivedAt());
                        closeSiblingSubmittedVouchers(tx, payment, voucherReviewer.userId(), bankRef, voucher.id());
                        tx.save(confirmedVoucher, voucher.version());
                        eventJournal.recordReview(tx, voucherReviewer, payment.merchantId(),
                                Aggregate.typeCode(PaymentVoucher.class),
                                confirmedVoucher.id(), voucher.version(),
                                "VOUCHER_VERIFIED",
                                normalizedNote != null ? normalizedNote : bankRef, voucher);
                        eventJournal.emit(tx, voucherReviewer, OutboxEventType.VOUCHER_VERIFIED, confirmedVoucher);
                        return confirmedVoucher;
                    }
                    // 3. 常规金额单人财务核验通过
                    PaymentVoucher reviewedVoucher = voucher.review(voucherReviewer.userId(), bankRef, true);
                    applyFact(tx, voucherReviewer, payment, command.amountCents(), command.payeeRef(), bankRef,
                            command.receivedAt());
                    closeSiblingSubmittedVouchers(tx, payment, voucherReviewer.userId(), bankRef, voucher.id());
                    tx.save(reviewedVoucher, voucher.version());
                    if (normalizedNote != null) {
                        eventJournal.recordReview(tx, voucherReviewer, payment.merchantId(),
                                Aggregate.typeCode(PaymentVoucher.class),
                                reviewedVoucher.id(), voucher.version(),
                                "VOUCHER_VERIFIED",
                                normalizedNote, voucher);
                    }
                    eventJournal.emit(tx, voucherReviewer, OutboxEventType.VOUCHER_VERIFIED, reviewedVoucher);
                    return reviewedVoucher;
                }, (tx, committed) -> {
                    authorization.platform(tx, voucherReviewer, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    require(!committed.ownerId().equals(voucherReviewer.userId())
                            && !authorization.isMerchantMember(tx, voucherReviewer, committed.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                });
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "ClaimBankPayment")
    public PaymentOrder claimBank(Actor bankClaimOperator, String key, BankClaimRequestDTO command) {
        return commandKernel.write(bankClaimOperator, CommandId.PAYMENT_CLAIM_BANK, key, command, PaymentOrder.class,
                tx -> authorization.platform(tx, bankClaimOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    Checks.notNull(command, "BANK_CLAIM");
                    String bankReference = Checks.text(command.bankReference(), "BANK_REFERENCE", 160);
                    require(runtime.settings().bankTransferEnabled(), PaymentErrorCode.BANK_CHANNEL_DISABLED);
                    String orderId = Checks.text(command.orderId(), "ORDER_ID", 100);
                    String normalizedNote = null;
                    if (command.note() != null && !command.note().isBlank()) {
                        normalizedNote = Checks.text(command.note(), "NOTE", 500);
                    }
                    require(command.receivedAt() != null
                            && !command.receivedAt().isAfter(runtime.now().plusSeconds(300)),
                            PaymentErrorCode.INVALID_BANK_RECEIVED_TIME);
                    var orderPeek = tx.get(TradeOrder.class, orderId);
                    tx.getForUpdate(UserAccount.class, orderPeek.ownerId());
                    var order = tx.getForUpdate(TradeOrder.class, orderId);
                    requireSelfOperatedForBank(tx, order);
                    require(!order.ownerId().equals(bankClaimOperator.userId())
                            && !authorization.isMerchantMember(tx, bankClaimOperator, order.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    require(!command.receivedAt().isBefore(order.createdAt().minusSeconds(300)),
                            PaymentErrorCode.INVALID_BANK_RECEIVED_TIME);
                    // 1. 锁定已有支付单或按未付订单补建 BANK 支付单
                    var existing = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
                    boolean wasSucceeded = existing.isPresent() && existing.get().isPaid();
                    if (!wasSucceeded && isDualCheckRequired(order.totalCents())) {
                        PaymentOrder target = existing.isPresent()
                                ? prepareExistingBankOrderForClaim(tx, existing.get(), false)
                                : createBankOrderForClaim(tx, order);
                        if (target.claimMakerBy() == null) {
                            require(command.amountCents() == target.amountCents()
                                    && target.payeeRef().equals(command.payeeRef()),
                                    PaymentErrorCode.PAYMENT_FACT_MISMATCH);
                            verifyBankReferenceUnclaimed(tx, target, command.payeeRef(), bankReference);
                            PaymentOrder preClaimed = target.recordClaimMaker(
                                    bankClaimOperator.userId(), bankReference, command.receivedAt());
                            tx.save(preClaimed, target.version());
                            eventJournal.recordReview(tx, bankClaimOperator, preClaimed.merchantId(),
                                    Aggregate.typeCode(PaymentOrder.class),
                                    preClaimed.id(), preClaimed.version(), "BANK_CLAIM_PRE_VERIFIED",
                                    normalizedNote != null ? normalizedNote : bankReference, preClaimed);
                            return preClaimed;
                        }
                        require(!target.claimMakerBy().equals(bankClaimOperator.userId()),
                                CommonErrorCode.MAKER_CHECKER_REQUIRED);
                        require(target.claimMakerRef() != null
                                && target.claimMakerRef().equalsIgnoreCase(bankReference),
                                PaymentErrorCode.PAYMENT_FACT_MISMATCH);
                        PaymentOrder confirmed = applyFact(tx, bankClaimOperator, target, command.amountCents(),
                                command.payeeRef(), bankReference, command.receivedAt());
                        closeSiblingSubmittedVouchers(tx, confirmed, bankClaimOperator.userId(), bankReference, null);
                        eventJournal.recordReview(tx, bankClaimOperator, confirmed.merchantId(),
                                Aggregate.typeCode(PaymentOrder.class),
                                confirmed.id(), confirmed.version(), "BANK_CLAIMED",
                                normalizedNote != null ? normalizedNote : bankReference, confirmed);
                        return confirmed;
                    }
                    PaymentOrder confirmed = existing.isPresent()
                            ? confirmExistingBankClaim(tx, bankClaimOperator, existing.get(), wasSucceeded,
                                    bankReference, command)
                            : createAndConfirmBankClaim(tx, bankClaimOperator, order, bankReference, command);
                    if (!wasSucceeded) {
                        eventJournal.recordReview(tx, bankClaimOperator, confirmed.merchantId(),
                                Aggregate.typeCode(PaymentOrder.class),
                                confirmed.id(), confirmed.version(), "BANK_CLAIMED",
                                normalizedNote != null ? normalizedNote : bankReference, confirmed);
                    }
                    return confirmed;
                }, (tx, committed) -> {
                    authorization.platform(tx, bankClaimOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    require(!committed.ownerId().equals(bankClaimOperator.userId())
                            && !authorization.isMerchantMember(tx, bankClaimOperator, committed.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                });
    }

    private PaymentOrder prepareExistingBankOrderForClaim(
            Repository tx, PaymentOrder existing, boolean wasSucceeded) {
        var targetPayment = existing;
        if (!targetPayment.isBank()) {
            require(targetPayment.isClosed(), PaymentErrorCode.NOT_BANK_PAYMENT);
            targetPayment = targetPayment.switchClosedChannelToBank();
            tx.save(targetPayment, existing.version());
        } else if (!wasSucceeded) {
            require(!hasSubmittedVoucher(tx, targetPayment), PaymentErrorCode.VOUCHER_REVIEW_REQUIRED);
        }
        return targetPayment;
    }

    private PaymentOrder createBankOrderForClaim(Repository tx, TradeOrder order) {
        require((order.stateEnum().isPayableWindow() || order.stateEnum().isCancelled())
                && order.paymentStateEnum() == OrderPaymentState.UNPAID,
                TradeErrorCode.ORDER_NOT_PAYABLE);
        var initialState = order.stateEnum() == TradeOrderState.CANCELLED
                ? PaymentOrderState.CLOSED
                : PaymentOrderState.PENDING;
        var paymentOrder = new PaymentOrder("pay_" + order.id(), 0, order.ownerId(), order.merchantId(),
                order.id(), PaymentChannel.BANK.name(), order.payeeRef(), order.totalCents(),
                initialState.name(), null, null, 0, null, null, null);
        tx.save(paymentOrder, -1);
        return paymentOrder;
    }

    private PaymentOrder confirmExistingBankClaim(Repository tx, Actor bankClaimOperator, PaymentOrder existing,
            boolean wasSucceeded, String bankReference, BankClaimRequestDTO command) {
        var targetPayment = prepareExistingBankOrderForClaim(tx, existing, wasSucceeded);
        PaymentOrder confirmed = applyFact(tx, bankClaimOperator, targetPayment, command.amountCents(),
                command.payeeRef(), bankReference, command.receivedAt());
        closeSiblingSubmittedVouchers(tx, confirmed, bankClaimOperator.userId(), bankReference, null);
        return confirmed;
    }

    private PaymentOrder createAndConfirmBankClaim(Repository tx, Actor bankClaimOperator, TradeOrder order,
            String bankReference, BankClaimRequestDTO command) {
        var paymentOrder = createBankOrderForClaim(tx, order);
        return applyFact(tx, bankClaimOperator, paymentOrder, command.amountCents(),
                command.payeeRef(), bankReference, command.receivedAt());
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "ConfirmTestPayment")
    public PaymentOrder testConfirm(Actor financeOperator, String key, TestPaymentRequestDTO command) {
        return commandKernel.write(financeOperator, CommandId.PAYMENT_TEST_CONFIRM, key, command, PaymentOrder.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    require(!runtime.settings().liveMode() && runtime.settings().testPaymentEnabled(),
                            CommonErrorCode.TEST_CHANNEL_DISABLED);
                    String tradeNo = Checks.text(command.providerTradeNo(), "EXTERNAL_TRANSACTION", 160);
                    var pPeek = tx.get(PaymentOrder.class, command.paymentId());
                    tx.getForUpdate(UserAccount.class, pPeek.ownerId());
                    tx.getForUpdate(TradeOrder.class, pPeek.orderId());
                    var paymentOrder = tx.getForUpdate(PaymentOrder.class, command.paymentId());
                    require(!paymentOrder.ownerId().equals(financeOperator.userId())
                            && !authorization.isMerchantMember(tx, financeOperator, paymentOrder.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    require(paymentOrder.isTest(), CommonErrorCode.NOT_TEST_PAYMENT);
                    return applyFact(tx, financeOperator, paymentOrder, command.amountCents(), command.payeeRef(),
                            tradeNo, runtime.now());
                }, (tx, committed) -> {
                    authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    require(!runtime.settings().liveMode() && runtime.settings().testPaymentEnabled(),
                            CommonErrorCode.TEST_CHANNEL_DISABLED);
                    require(!committed.ownerId().equals(financeOperator.userId())
                            && !authorization.isMerchantMember(tx, financeOperator, committed.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                });
    }
    /** 仅接收已经由可信适配器验证的事实；不提供任意前端调用入口。 */
    public PaymentOrder applyFact(Repository tx, Actor recordingActor, PaymentOrder paymentOrder, long amount,
            String payee,
            String external,
            Instant paidAt) {
        external = Checks.text(external, "EXTERNAL_TRANSACTION", 160);
        require(amount == paymentOrder.amountCents() && paymentOrder.payeeRef().equals(payee),
                PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        var order = tx.getForUpdate(TradeOrder.class, paymentOrder.orderId());
        paymentOrder = tx.getForUpdate(PaymentOrder.class, paymentOrder.id());
        // 1. 按渠道唯一校验外部交易流水号（由 uk_payment_provider_claim 兜底），并拦截同单异号二次入账
        boolean caseSensitiveTradeNo = paymentOrder.channelEnum().isCaseSensitiveTradeNo();
        String claimExternal = caseSensitiveTradeNo ? external : external.toUpperCase(Locale.ROOT);
        String providerClaimKey = runtime.security().hash(paymentOrder.channel() + ":" + payee + ":" + claimExternal);
        var existingOwner = tx.findPaymentOrderIdByProviderClaimKey(providerClaimKey);
        require(existingOwner.isEmpty() || existingOwner.get().equals(paymentOrder.id()),
                CommonErrorCode.UNIQUE_CLAIM_CONFLICT);
        if (paymentOrder.isPaid()) {
            require(caseSensitiveTradeNo
                    ? external.equals(paymentOrder.providerTradeNo())
                    : external.equalsIgnoreCase(paymentOrder.providerTradeNo()),
                    PaymentErrorCode.SECOND_PAYMENT_NEEDS_RECONCILIATION);
            return paymentOrder;
        }
        // 2. 落库实收状态，并在库存预占仍有效时确认扣减，否则转入付款异常留痕
        PaymentOrder confirmed = paymentOrder.confirm(amount, payee, external, paidAt);
        tx.save(confirmed, paymentOrder.version());
        PaymentReservationRepository inventory = reservations.apply(tx);
        StockReservation hold = inventory.lock(order.id());
        if (hold.isReserved() && order.acceptsPaymentAt(paidAt)) {
            inventory.confirm(hold);
            TradeOrder paidOrder = order.paid();
            tx.save(paidOrder, order.version());
            SupplierDispatchSettlement.onPayment(runtime, eventJournal, tx, recordingActor, paidOrder);
            eventJournal.emit(tx, recordingActor, OutboxEventType.ORDER_PAID, paidOrder);
        } else {
            if (hold.isReserved()) {
                inventory.release(hold);
            }
            TradeOrder exceptionOrder = order.paymentException();
            tx.save(exceptionOrder, order.version());
            if (hold.isReserved()) {
                eventJournal.emit(tx, recordingActor, OutboxEventType.STOCK_RELEASED, exceptionOrder);
            }
            eventJournal.emit(tx, recordingActor, OutboxEventType.PAYMENT_EXCEPTION_DETECTED, exceptionOrder);
        }
        eventJournal.emit(tx, recordingActor, OutboxEventType.PAYMENT_CONFIRMED, confirmed);
        return confirmed;
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "CancelTradeOrder")
    public TradeOrder cancel(Actor buyer, String key, OrderIdRequestDTO command) {
        return commandKernel.write(buyer, CommandId.ORDER_CANCEL, key, command, TradeOrder.class,
                tx -> authorization.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    if (order.stateEnum() == TradeOrderState.CANCELLED || order.stateEnum() == TradeOrderState.CLOSING)
                        return order;
                    require(order.stateEnum() == TradeOrderState.PENDING_PAYMENT
                            || order.stateEnum() == TradeOrderState.AWAITING_FREIGHT_QUOTE
                            || order.stateEnum() == TradeOrderState.AWAITING_FREIGHT_CONFIRM,
                            TradeErrorCode.ORDER_NOT_CANCELLABLE);
                    var payment = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
                    if (payment.isPresent() && !payment.get().isClosed()) {
                        require(payment.get().isPending(), TradeErrorCode.ORDER_NOT_CANCELLABLE);
                        var closing = order.closing();
                        tx.save(closing, order.version());
                        eventJournal.emit(tx, buyer, OutboxEventType.ORDER_CLOSE_REQUESTED, closing);
                        return closing;
                    }
                    return cancelAndRelease(tx, buyer, order);
                });
    }
    @RetryOnDeadlock
    @IdempotentCommand(command = "ConfirmUnpaidAndClose")
    public TradeOrder confirmUnpaid(Actor financeOperator, String key, CloseUnpaidRequestDTO command) {
        return commandKernel.write(financeOperator, CommandId.PAYMENT_CLOSE_UNPAID, key, command, TradeOrder.class,
                tx -> authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY), tx -> {
                    String closeRef = Checks.text(command.bankCheckReference(), "CLOSE_EVIDENCE", 200);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, command.paymentId());
                    require(payment.orderId().equals(order.id()), PaymentErrorCode.PAYMENT_ORDER_MISMATCH);
                    require(!financeOperator.userId().equals(order.ownerId())
                            && !authorization.isMerchantMember(tx, financeOperator, order.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                    require(order.stateEnum() == TradeOrderState.CLOSING, TradeErrorCode.ORDER_NOT_CLOSING);
                    require(payment.channelEnum().supportsManualUnpaidClose(),
                            CommonErrorCode.CHANNEL_CLOSE_ADAPTER_REQUIRED);
                    var closed = payment.close();
                    tx.save(closed, payment.version());
                    closeSiblingSubmittedVouchers(tx, closed, financeOperator.userId(), closeRef, null);
                    return cancelAndRelease(tx, financeOperator, order);
                }, (tx, committed) -> {
                    authorization.platform(tx, financeOperator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                    require(!financeOperator.userId().equals(committed.ownerId())
                            && !authorization.isMerchantMember(tx, financeOperator, committed.merchantId()),
                            CommonErrorCode.MAKER_CHECKER_REQUIRED);
                });
    }
    public TradeOrder cancelAndRelease(Repository tx, Actor cancellingActor, TradeOrder order) {
        PaymentReservationRepository inventory = reservations.apply(tx);
        StockReservation hold = inventory.lock(order.id());
        require(hold.isReserved(), InventoryErrorCode.RESERVATION_NOT_ACTIVE);
        inventory.release(hold);
        TradeOrder cancelled = order.cancel();
        tx.save(cancelled, order.version());
        eventJournal.emit(tx, cancellingActor, OutboxEventType.STOCK_RELEASED, cancelled);
        eventJournal.emit(tx, cancellingActor, OutboxEventType.ORDER_CANCELLED, cancelled);
        return cancelled;
    }
}
