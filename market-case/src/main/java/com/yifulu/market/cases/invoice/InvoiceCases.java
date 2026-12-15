package com.yifulu.market.cases.invoice;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceMarkRedFlushedRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileDeleteRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceIssuerMode;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceProfileState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.LinkedHashMap;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 多销售主体订单开票用例（Mode-A 自营 {@code PLATFORM_SELF_OPERATED} + Mode-C 商家直收 {@code MERCHANT_DIRECT}）：
 * 严守“销售主体 = 收款主体 = 开票义务主体”，实现买家抬头维护、开票申请、自营财务/归属商家严格隔离的开具/驳回与退款后红冲核销闭环。
 */
@Service
public class InvoiceCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public InvoiceCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
    public InvoiceCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public static String invoiceIdForOrder(String orderId) {
        return "inv_" + orderId;
    }

    /**
     * 计算订单当前净可开票金额（分）：
     * 当生效税票策略 {@code freightInvoicable=true} 时按实付减已退净额计；
     * 当 {@code freightInvoicable=false} 时额外扣减未退运费，保障开票金额与已退运费/货款严格守恒。
     */
    public static long computeInvoiceableCents(TradeOrder order, MerchantTaxPolicy policy) {
        long totalNet = Math.max(0L, Math.subtractExact(order.totalCents(), order.refundBudget().refunded()));
        if (policy == null || policy.freightInvoicable()) {
            return totalNet;
        }
        long unrefundedFreight = Math.max(
                0L, Math.subtractExact(order.freightCents(), order.refundBudget().freightPaid()));
        return Math.max(0L, Math.subtractExact(totalNet, unrefundedFreight));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "SaveInvoiceProfile")
    public InvoiceProfile saveProfile(Actor profileOwner, String key, InvoiceProfileSaveRequestDTO command) {
        return commandKernel.write(profileOwner, CommandId.INVOICE_PROFILE_SAVE, key, command, InvoiceProfile.class,
                tx -> {
                }, tx -> {
                    authorization.lockActiveUser(tx, profileOwner);
                    if (command.profileId() == null || command.profileId().isBlank()) {
                        var created = new InvoiceProfile(
                                runtime.id("invp"), 0, profileOwner.userId(),
                                command.invoiceType(), command.buyerKind(), command.title(), command.taxId(),
                                command.email(),
                                command.bankName(), command.bankAccount(), command.registerAddress(),
                                command.registerPhone(),
                                InvoiceProfileState.ACTIVE.name(), runtime.now());
                        tx.save(created, -1);
                        return created;
                    }
                    var current = tx.getForUpdate(InvoiceProfile.class, command.profileId().strip());
                    authorization.owner(profileOwner, current);
                    var updated = current.update(
                            command.invoiceType(), command.buyerKind(), command.title(), command.taxId(),
                            command.email(),
                            command.bankName(), command.bankAccount(), command.registerAddress(),
                            command.registerPhone(),
                            runtime.now());
                    tx.save(updated, current.version());
                    return updated;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "DeleteInvoiceProfile")
    public InvoiceProfile deleteProfile(Actor profileOwner, String key, InvoiceProfileDeleteRequestDTO command) {
        return commandKernel.write(profileOwner, CommandId.INVOICE_PROFILE_DELETE, key, command, InvoiceProfile.class,
                tx -> {
                }, tx -> {
                    authorization.lockActiveUser(tx, profileOwner);
                    var current = tx.getForUpdate(InvoiceProfile.class,
                            Checks.text(command.profileId(), "INVOICE_PROFILE", 80));
                    authorization.owner(profileOwner, current);
                    var deleted = current.delete(runtime.now());
                    tx.save(deleted, current.version());
                    return deleted;
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RequestInvoice")
    public InvoiceRequest request(Actor buyer, String key, InvoiceRequestCreateRequestDTO command) {
        return commandKernel.write(buyer, CommandId.INVOICE_REQUEST, key, command, InvoiceRequest.class, tx -> {
        }, tx -> {
            // 1. 锁定买家与订单，校验主体一致性（自营 Mode-A 或已开通税票政策的直收商家 Mode-C）、已付款、无冻结退款及净可开票金额
            authorization.lockActiveUser(tx, buyer);
            var order = tx.getForUpdate(TradeOrder.class, Checks.text(command.orderId(), "ORDER", 80));
            authorization.owner(buyer, order);
            var merchant = tx.get(Merchant.class, order.merchantId());
            boolean isSelfOperatedOrder = !order.sellerType().isBlank()
                    ? SellerType.SELF_OPERATED.name().equals(order.sellerType())
                    : merchant.selfOperated();
            MerchantTaxPolicy effectiveTaxPolicy = order.effectiveTaxPolicy(merchant);
            InvoiceIssuerMode resolvedIssuerMode;
            if (isSelfOperatedOrder) {
                resolvedIssuerMode = InvoiceIssuerMode.PLATFORM_SELF_OPERATED;
            } else {
                if (merchant.selfOperated()
                        || !effectiveTaxPolicy.supportsOnlineInvoicing()
                        || order.payeeRef() == null
                        || order.payeeRef().isBlank()) {
                    throw new BusinessException(InvoiceErrorCode.INVOICE_SELF_OPERATED_ONLY);
                }
                resolvedIssuerMode = InvoiceIssuerMode.MERCHANT_DIRECT;
            }
            require(order.paymentStateEnum() == OrderPaymentState.PAID, TradeErrorCode.ORDER_NOT_PAID);
            require(order.stateEnum() != TradeOrderState.CANCELLED
                    && order.stateEnum() != TradeOrderState.PAYMENT_EXCEPTION,
                    TradeErrorCode.ORDER_NOT_INVOICABLE);
            require(order.refundBudget().held() == 0, PaymentErrorCode.REFUND_IN_PROGRESS_BLOCKS_INVOICE);
            long invoicableCents = computeInvoiceableCents(order, effectiveTaxPolicy);
            require(invoicableCents > 0, InvoiceErrorCode.INVOICE_AMOUNT_INVALID);

            // 2. 固化抬头快照（引用本人有效抬头档案或本次直填字段），并校验卖家下单时生效税票政策支持所申请票种
            InvoiceHeaderSnapshot header = resolveHeaderSnapshot(tx, buyer, command);
            InvoiceType requestedType = InvoiceType.parse(header.invoiceType());
            require(effectiveTaxPolicy.supportsInvoiceType(requestedType.name()),
                    InvoiceErrorCode.INVOICE_TYPE_NOT_SUPPORTED_BY_SELLER);

            // 3. 首次创建开票申请或在驳回/全额核验红冲后发起新一轮重提
            String invoiceId = invoiceIdForOrder(order.id());
            var existing = tx.findForUpdate(InvoiceRequest.class, invoiceId);
            InvoiceRequest saved;
            if (existing.isEmpty()) {
                saved = InvoiceRequest.create(
                        invoiceId, buyer.userId(), order.merchantId(), order.id(), invoicableCents,
                        header.invoiceType(), header.buyerKind(), header.title(), header.taxId(), header.email(),
                        header.bankName(), header.bankAccount(), header.registerAddress(), header.registerPhone(),
                        resolvedIssuerMode.name(), runtime.now());
                tx.save(saved, -1);
            } else {
                var current = existing.get();
                saved = current.resubmit(
                        invoicableCents,
                        header.invoiceType(), header.buyerKind(), header.title(), header.taxId(), header.email(),
                        header.bankName(), header.bankAccount(), header.registerAddress(), header.registerPhone(),
                        resolvedIssuerMode.name(), runtime.now());
                tx.save(saved, current.version());
            }
            eventJournal.emit(tx, buyer, OutboxEventType.INVOICE_REQUESTED, saved);
            return saved;
        }, (tx, committed) -> authorization.owner(buyer, committed));
    }

    private record InvoiceHeaderSnapshot(
            String invoiceType,
            String buyerKind,
            String title,
            String taxId,
            String email,
            String bankName,
            String bankAccount,
            String registerAddress,
            String registerPhone) {}

    private InvoiceHeaderSnapshot resolveHeaderSnapshot(
            ReadRepository tx, Actor buyer, InvoiceRequestCreateRequestDTO command) {
        if (command.profileId() != null && !command.profileId().isBlank()) {
            var profile = tx.get(InvoiceProfile.class, command.profileId().strip());
            authorization.owner(buyer, profile);
            require(profile.isActive(), InvoiceErrorCode.INVOICE_PROFILE_DELETED);
            return new InvoiceHeaderSnapshot(
                    profile.invoiceType(), profile.buyerKind(), profile.title(), profile.taxId(),
                    profile.email(), profile.bankName(), profile.bankAccount(),
                    profile.registerAddress(), profile.registerPhone());
        }
        return new InvoiceHeaderSnapshot(
                command.invoiceType(), command.buyerKind(), command.title(), command.taxId(),
                command.email(), command.bankName(), command.bankAccount(),
                command.registerAddress(), command.registerPhone());
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "IssueInvoice")
    public InvoiceRequest issue(Actor invoiceIssuer, String key, InvoiceIssueRequestDTO command) {
        return commandKernel.write(
                invoiceIssuer,
                CommandId.INVOICE_ISSUE,
                key,
                command,
                InvoiceRequest.class,
                tx -> authorizeInvoicePreCheck(tx, invoiceIssuer, command.invoiceId()),
                tx -> {
                    // 1. 按 TradeOrder -> InvoiceRequest 顺序加锁，校验多主体隔离权限、双人复核、待开票状态及净额一致
                    var peek = tx.get(InvoiceRequest.class, Checks.text(command.invoiceId(), "INVOICE", 80));
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var current = tx.getForUpdate(InvoiceRequest.class, peek.id());
                    authorizeInvoiceOperatorForTarget(tx, invoiceIssuer, current);
                    require(current.stateEnum().isRequested(), InvoiceErrorCode.INVOICE_NOT_REQUESTED);
                    require(order.paymentStateEnum() == OrderPaymentState.PAID, TradeErrorCode.ORDER_NOT_PAID);
                    require(order.refundBudget().held() == 0, PaymentErrorCode.REFUND_IN_PROGRESS_BLOCKS_INVOICE);
                    var merchant = tx.get(Merchant.class, order.merchantId());
                    long currentNet = computeInvoiceableCents(order, order.effectiveTaxPolicy(merchant));
                    require(currentNet == current.amountCents(), InvoiceErrorCode.INVOICE_AMOUNT_STALE);

                    // 2. 校验电子发票 PDF 凭证归属与票号唯一性，落库由 invoice_document 原生 UNIQUE KEY 兜底
                    String invoiceNo = Checks.text(command.invoiceNo(), "INVOICE_NO", 80);
                    var file = runtime.evidenceStore()
                            .getById(Checks.text(command.evidenceId(), "INVOICE_EVIDENCE", 80));
                    authorization.owner(invoiceIssuer, file.ownerId());
                    InvoiceDocumentBindings.validateDocument(file);
                    InvoiceDocumentBindings.ensureNumberAvailable(tx, invoiceNo);
                    var issued = current.issue(invoiceNo, file.id(), file.sha256(), invoiceIssuer.userId(),
                            runtime.now());
                    tx.save(issued, current.version());
                    eventJournal.emit(tx, invoiceIssuer, OutboxEventType.INVOICE_ISSUED, issued);
                    return issued;
                },
                (tx, committed) -> authorizeInvoiceOperatorForTarget(tx, invoiceIssuer, committed));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RejectInvoice")
    public InvoiceRequest reject(Actor invoiceReviewer, String key, InvoiceRejectRequestDTO command) {
        return commandKernel.write(
                invoiceReviewer,
                CommandId.INVOICE_REJECT,
                key,
                command,
                InvoiceRequest.class,
                tx -> authorizeInvoicePreCheck(tx, invoiceReviewer, command.invoiceId()),
                tx -> {
                    var current = tx.getForUpdate(InvoiceRequest.class,
                            Checks.text(command.invoiceId(), "INVOICE", 80));
                    authorizeInvoiceOperatorForTarget(tx, invoiceReviewer, current);
                    var rejected = current.reject(command.reason(), runtime.now());
                    tx.save(rejected, current.version());
                    eventJournal.emit(tx, invoiceReviewer, OutboxEventType.INVOICE_REJECTED, rejected);
                    return rejected;
                },
                (tx, committed) -> authorizeInvoiceOperatorForTarget(tx, invoiceReviewer, committed));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "MarkInvoiceRedFlushed")
    public InvoiceRequest markRedFlushed(
            Actor invoiceOperator, String key, InvoiceMarkRedFlushedRequestDTO command) {
        return commandKernel.write(
                invoiceOperator,
                CommandId.INVOICE_MARK_RED_FLUSHED,
                key,
                redFlushFingerprint(command),
                InvoiceRequest.class,
                tx -> authorizeInvoicePreCheck(tx, invoiceOperator, command.invoiceId()),
                tx -> {
                    var current = tx.getForUpdate(InvoiceRequest.class,
                            Checks.text(command.invoiceId(), "INVOICE", 80));
                    authorizeInvoiceOperatorForTarget(tx, invoiceOperator, current);
                    // 1. 校验红票附件用途及归属（首次登记或更换附件时要求操作人本人上传）
                    String redNo = Checks.text(command.redFlushInvoiceNo(), "RED_FLUSH_INVOICE_NO", 80);
                    String redEvidenceId = "";
                    Evidence document = null;
                    if (command.redFlushEvidenceId() != null && !command.redFlushEvidenceId().isBlank()) {
                        var file = runtime.evidenceStore().getById(command.redFlushEvidenceId().strip());
                        if (current.stateEnum().isRedFlushRequired()
                                || !file.id().equals(current.redFlushEvidenceId())) {
                            authorization.owner(invoiceOperator, file.ownerId());
                        }
                        require(file.purposeEnum() == EvidencePurpose.INVOICE,
                                OperationsErrorCode.WRONG_EVIDENCE_PURPOSE);
                        redEvidenceId = file.id();
                        document = file;
                    }
                    // 2. 先校验领域状态机与红蓝票号不可相同等规则，再校红票号与 PDF 附件唯一性
                    var flushed = current.markRedFlushed(
                            redNo,
                            redEvidenceId,
                            document == null ? null : document.sha256(),
                            command.actualRedAmountCents(),
                            invoiceOperator.userId(),
                            runtime.now());
                    if (current.stateEnum().isRedFlushRequired()) {
                        InvoiceDocumentBindings.ensureNumberAvailable(tx, redNo);
                        if (document != null) {
                            InvoiceDocumentBindings.validateDocument(document);
                        }
                    }
                    tx.save(flushed, current.version());
                    eventJournal.emit(tx, invoiceOperator,
                            flushed.stateEnum().isRedFlushed()
                                    ? OutboxEventType.INVOICE_RED_FLUSHED
                                    : OutboxEventType.INVOICE_RED_FLUSH_REGISTERED,
                            flushed);
                    return flushed;
                },
                (tx, committed) -> authorizeInvoiceOperatorForTarget(tx, invoiceOperator, committed));
    }

    private void authorizeInvoicePreCheck(ReadRepository tx, Actor operator, String rawInvoiceId) {
        if (rawInvoiceId != null && !rawInvoiceId.isBlank()) {
            var existing = tx.find(InvoiceRequest.class, rawInvoiceId.strip());
            if (existing.isPresent()) {
                var target = existing.get();
                if (target.isMerchantDirect()) {
                    authorization.merchantAny(
                            tx, operator, target.merchantId(), ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS);
                } else {
                    authorization.platform(tx, operator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
                }
                return;
            }
        }
        boolean allowed = authorization.hasPlatformPermission(tx, operator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY)
                || hasAnyInvoicingMerchantPermission(tx, operator);
        require(allowed, CommonErrorCode.FORBIDDEN);
    }

    private void authorizeInvoiceOperatorForTarget(ReadRepository tx, Actor operator, InvoiceRequest target) {
        if (target.isMerchantDirect()) {
            // 严禁平台财务越权代第三方商家开具/驳回/红冲发票，严禁跨店铺访问，且禁止买家自买自开
            authorization.merchantAny(
                    tx, operator, target.merchantId(), ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS);
            require(!target.ownerId().equals(operator.userId()), CommonErrorCode.MAKER_CHECKER_REQUIRED);
            return;
        }
        authorization.platform(tx, operator, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        require(!target.ownerId().equals(operator.userId())
                && !authorization.isMerchantMember(tx, operator, target.merchantId()),
                CommonErrorCode.MAKER_CHECKER_REQUIRED);
    }

    private boolean hasAnyInvoicingMerchantPermission(ReadRepository tx, Actor operator) {
        var ctx = authorization.accessContext(tx, operator);
        for (var entry : ctx.merchants().entrySet()) {
            String merchantId = entry.getKey();
            boolean hasPerm = entry.getValue().owner()
                    || ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS.stream()
                            .anyMatch(entry.getValue().permissions()::contains);
            if (!hasPerm) {
                continue;
            }
            var merchant = tx.find(Merchant.class, merchantId).orElse(null);
            if (merchant != null && !merchant.selfOperated() && merchant.taxPolicy().supportsOnlineInvoicing()) {
                return true;
            }
        }
        return false;
    }

    private static Object redFlushFingerprint(InvoiceMarkRedFlushedRequestDTO command) {
        if (command.actualRedAmountCents() != null) {
            return command;
        }
        var legacy = new LinkedHashMap<String, Object>();
        legacy.put("invoiceId", command.invoiceId());
        legacy.put("redFlushInvoiceNo", command.redFlushInvoiceNo());
        legacy.put("redFlushEvidenceId", command.redFlushEvidenceId());
        return legacy;
    }
}
