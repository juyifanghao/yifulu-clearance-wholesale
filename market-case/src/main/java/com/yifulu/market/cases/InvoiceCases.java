package com.yifulu.market.cases;

import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** 自营订单开票用例：买家抬头维护、开票申请、财务开具/驳回、退款后红冲核销闭环。 */
public final class InvoiceCases {
    private final CaseSupport s;

    public InvoiceCases(CaseSupport support) {
        this.s = support;
    }

    public static String invoiceIdForOrder(String orderId) {
        return "inv_" + orderId;
    }

    public InvoiceProfile saveProfile(Actor a, String key, Commands.InvoiceProfileSave c) {
        return s.write(a, "SaveInvoiceProfile", key, c, InvoiceProfile.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, a);
            if (c.profileId() == null || c.profileId().isBlank()) {
                var created = new InvoiceProfile(
                        s.id("invp"), 0, a.userId(),
                        c.invoiceType(), c.buyerKind(), c.title(), c.taxId(), c.email(),
                        c.bankName(), c.bankAccount(), c.registerAddress(), c.registerPhone(),
                        "ACTIVE", s.now());
                tx.save(created, -1);
                return created;
            }
            var current = tx.getForUpdate(InvoiceProfile.class, c.profileId().strip());
            s.owner(a, current);
            var updated = current.update(
                    c.invoiceType(), c.buyerKind(), c.title(), c.taxId(), c.email(),
                    c.bankName(), c.bankAccount(), c.registerAddress(), c.registerPhone(), s.now());
            tx.save(updated, current.version());
            return updated;
        });
    }

    public InvoiceProfile deleteProfile(Actor a, String key, Commands.InvoiceProfileDelete c) {
        return s.write(a, "DeleteInvoiceProfile", key, c, InvoiceProfile.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, a);
            var current = tx.getForUpdate(InvoiceProfile.class, Checks.text(c.profileId(), "INVOICE_PROFILE", 80));
            s.owner(a, current);
            var deleted = current.delete(s.now());
            tx.save(deleted, current.version());
            return deleted;
        });
    }

    public InvoiceRequest request(Actor a, String key, Commands.InvoiceRequestCreate c) {
        return s.write(a, "RequestInvoice", key, c, InvoiceRequest.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, a);
            var order = tx.getForUpdate(TradeOrder.class, Checks.text(c.orderId(), "ORDER", 80));
            s.owner(a, order);
            var merchant = tx.get(Merchant.class, order.merchantId());
            require(merchant.selfOperated(), "INVOICE_SELF_OPERATED_ONLY");
            require(order.paymentState().equals("PAID"), "ORDER_NOT_PAID");
            require(!order.state().equals("CANCELLED") && !order.state().equals("PAYMENT_EXCEPTION"),
                    "ORDER_NOT_INVOICABLE");
            require(order.refundBudget().held() == 0, "REFUND_IN_PROGRESS_BLOCKS_INVOICE");
            long invoicableCents = Math.subtractExact(order.totalCents(), order.refundBudget().refunded());
            require(invoicableCents > 0, "INVOICE_AMOUNT_INVALID");

            String invoiceType;
            String buyerKind;
            String title;
            String taxId;
            String email;
            String bankName;
            String bankAccount;
            String registerAddress;
            String registerPhone;
            if (c.profileId() != null && !c.profileId().isBlank()) {
                var profile = tx.get(InvoiceProfile.class, c.profileId().strip());
                s.owner(a, profile);
                require(profile.state().equals("ACTIVE"), "INVOICE_PROFILE_DELETED");
                invoiceType = profile.invoiceType();
                buyerKind = profile.buyerKind();
                title = profile.title();
                taxId = profile.taxId();
                email = profile.email();
                bankName = profile.bankName();
                bankAccount = profile.bankAccount();
                registerAddress = profile.registerAddress();
                registerPhone = profile.registerPhone();
            } else {
                invoiceType = c.invoiceType();
                buyerKind = c.buyerKind();
                title = c.title();
                taxId = c.taxId();
                email = c.email();
                bankName = c.bankName();
                bankAccount = c.bankAccount();
                registerAddress = c.registerAddress();
                registerPhone = c.registerPhone();
            }

            String invoiceId = invoiceIdForOrder(order.id());
            var existing = tx.findForUpdate(InvoiceRequest.class, invoiceId);
            InvoiceRequest saved;
            if (existing.isEmpty()) {
                saved = InvoiceRequest.create(
                        invoiceId, a.userId(), order.merchantId(), order.id(), invoicableCents,
                        invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress,
                        registerPhone,
                        s.now());
                tx.save(saved, -1);
            } else {
                var current = existing.get();
                saved = current.resubmit(
                        invoicableCents,
                        invoiceType, buyerKind, title, taxId, email, bankName, bankAccount, registerAddress,
                        registerPhone,
                        s.now());
                tx.save(saved, current.version());
            }
            s.emit(tx, a, "InvoiceRequested", saved);
            return saved;
        });
    }

    public InvoiceRequest issue(Actor a, String key, Commands.InvoiceIssue c) {
        return s.write(a, "IssueInvoice", key, c, InvoiceRequest.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    var peek = tx.get(InvoiceRequest.class, Checks.text(c.invoiceId(), "INVOICE", 80));
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var current = tx.getForUpdate(InvoiceRequest.class, peek.id());
                    require(!current.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, current.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    require(current.state().equals("REQUESTED"), "INVOICE_NOT_REQUESTED");
                    require(order.paymentState().equals("PAID"), "ORDER_NOT_PAID");
                    require(order.refundBudget().held() == 0, "REFUND_IN_PROGRESS_BLOCKS_INVOICE");
                    long currentNet = Math.subtractExact(order.totalCents(), order.refundBudget().refunded());
                    require(currentNet == current.amountCents(), "INVOICE_AMOUNT_STALE");

                    String invoiceNo = Checks.text(c.invoiceNo(), "INVOICE_NO", 80);
                    var file = tx.get(Evidence.class, Checks.text(c.evidenceId(), "INVOICE_EVIDENCE", 80));
                    s.owner(a, file);
                    require(file.purpose().equals("INVOICE"), "WRONG_EVIDENCE_PURPOSE");
                    tx.claim("invoiceNo", invoiceNo, current.id());

                    var issued = current.issue(invoiceNo, file.id(), a.userId(), s.now());
                    tx.save(issued, current.version());
                    s.emit(tx, a, "InvoiceIssued", issued);
                    return issued;
                });
    }

    public InvoiceRequest reject(Actor a, String key, Commands.InvoiceReject c) {
        return s.write(a, "RejectInvoice", key, c, InvoiceRequest.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    var current = tx.getForUpdate(InvoiceRequest.class, Checks.text(c.invoiceId(), "INVOICE", 80));
                    require(!current.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, current.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    var rejected = current.reject(c.reason(), s.now());
                    tx.save(rejected, current.version());
                    s.emit(tx, a, "InvoiceRejected", rejected);
                    return rejected;
                });
    }

    public InvoiceRequest markRedFlushed(Actor a, String key, Commands.InvoiceMarkRedFlushed c) {
        return s.write(a, "MarkInvoiceRedFlushed", key, c, InvoiceRequest.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    var current = tx.getForUpdate(InvoiceRequest.class, Checks.text(c.invoiceId(), "INVOICE", 80));
                    require(!current.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, current.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    String redNo = Checks.text(c.redFlushInvoiceNo(), "RED_FLUSH_INVOICE_NO", 80);
                    String redEvidenceId = "";
                    if (c.redFlushEvidenceId() != null && !c.redFlushEvidenceId().isBlank()) {
                        var file = tx.get(Evidence.class, c.redFlushEvidenceId().strip());
                        s.owner(a, file);
                        require(file.purpose().equals("INVOICE"), "WRONG_EVIDENCE_PURPOSE");
                        redEvidenceId = file.id();
                    }
                    tx.claim("redFlushInvoiceNo", redNo, current.id());
                    var flushed = current.markRedFlushed(redNo, redEvidenceId, a.userId(), s.now());
                    tx.save(flushed, current.version());
                    s.emit(tx, a, "InvoiceRedFlushed", flushed);
                    return flushed;
                });
    }
}
