package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.payment.RefundCancelRequestDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Finding-G1 回归测试：锁定买家自助注销对退款单生命周期终态的业务不变量。
 *
 * <p>业务不变量：
 * <ul>
 *   <li>当买家所有订单、售后与退款单均已进入终态（含 {@code CANCELLED} 与 {@code SUCCEEDED}）时，允许自助注销；</li>
 *   <li>当买家仍存在任一未终结的进行中退款单（{@code REQUESTED}、{@code EXECUTING}、{@code UNKNOWN}、{@code ABNORMAL}）时，
 *       必须以 {@code ACCOUNT_HAS_ACTIVE_OBLIGATIONS} 拒绝注销。</li>
 * </ul>
 */
class AccountDeletionRefundObligationTest {

    @Test
    void buyerWithCancelledRefundOrderCanDeleteAccountOnceAllObligationsAreTerminal() {
        try (var fixture = new MarketTestWorld()) {
            var listing = fixture.offer(1, 1, 10);
            var order = fixture.order(listing.id(), 2);
            fixture.paid(order);
            var shipment = fixture.ship(order, 2);
            fixture.fulfill.receive(BUYER, fixture.key(),
                    new ReceiveRequestDTO(shipment.id(), Map.of(order.lines().get(0).lineId(), 2)));

            var afterSales = fixture.refund(order, 1);
            fixture.after.review(SELLER, fixture.key(), new AfterSalesReviewRequestDTO(afterSales.id(), true, "同意售后"));
            var refund = fixture.after.requestRefund(SELLER, fixture.key(),
                    new AfterSalesIdRequestDTO(afterSales.id()));
            assertSame(RefundOrderState.REQUESTED, refund.stateEnum());

            // 退款单仍处于 REQUESTED（进行中）时，必须拒绝注销
            BusinessException blocked = assertThrows(BusinessException.class,
                    () -> fixture.identity.deleteAccount(BUYER, fixture.key(), new AccountDeleteRequestDTO("DELETE")));
            assertSame(IdentityErrorCode.ACCOUNT_HAS_ACTIVE_OBLIGATIONS, blocked.errorCode().orElseThrow());

            // 财务取消退款单：退款单进入终态 CANCELLED，售后单同步进入终态 CLOSED，订单为终态 COMPLETED
            var cancelledRefund = fixture.after.cancelRefund(FINANCE, fixture.key(),
                    new RefundCancelRequestDTO(refund.id(), "人工取消误发退款意图"));
            assertTrue(cancelledRefund.isCancelled());
            assertTrue(cancelledRefund.isTerminal());
            assertTrue(fixture.get(TradeOrder.class, order.id()).stateEnum().isTerminal());
            assertTrue(fixture.get(AfterSalesCase.class, afterSales.id()).isTerminal());

            // 所有业务义务均已终结，买家必须可以正常自助注销
            var deleted = fixture.identity.deleteAccount(BUYER, fixture.key(), new AccountDeleteRequestDTO("DELETE"));
            assertFalse(deleted.enabled());
            assertTrue(deleted.isAnonymizedDeleted());
        }
    }

    @Test
    void accountDeletionBlocksEveryActiveRefundStateAndAllowsEveryTerminalRefundState() {
        for (RefundOrderState state : RefundOrderState.values()) {
            try (var fixture = new MarketTestWorld()) {
                Instant now = fixture.time.instant();
                RefundOrder refund = buildRefundInState(state, BUYER.userId(), fixture.merchant.id(), now);
                fixture.db.transact(tx -> {
                    tx.save(refund, -1);
                    return null;
                });

                if (state.isActive()) {
                    BusinessException ex = assertThrows(BusinessException.class,
                            () -> fixture.identity.deleteAccount(BUYER, fixture.key(),
                                    new AccountDeleteRequestDTO("DELETE")),
                            "Active refund state " + state + " must block account deletion");
                    assertEquals(IdentityErrorCode.ACCOUNT_HAS_ACTIVE_OBLIGATIONS.code(), ex.code(),
                            "Expected ACCOUNT_HAS_ACTIVE_OBLIGATIONS for state " + state);
                } else {
                    assertTrue(state.isTerminal(), "Non-active RefundOrderState must be terminal: " + state);
                    var deleted = fixture.identity.deleteAccount(BUYER, fixture.key(),
                            new AccountDeleteRequestDTO("DELETE"));
                    assertFalse(deleted.enabled(), "Terminal refund state " + state + " must allow deletion");
                    assertTrue(deleted.isAnonymizedDeleted(),
                            "Terminal refund state " + state + " must anonymize account");
                }
            }
        }
    }

    private static RefundOrder buildRefundInState(
            RefundOrderState state, String buyerId, String merchantId, Instant now) {
        String approver = state == RefundOrderState.REQUESTED ? null : FINANCE.userId();
        Instant authorizedAt = approver == null ? null : now;
        String ref = state == RefundOrderState.SUCCEEDED ? "ref-succeeded-1" : null;
        Instant confirmedAt = state == RefundOrderState.SUCCEEDED ? now : null;
        String providerStatus = switch (state) {
            case SUCCEEDED -> "SUCCESS";
            case ABNORMAL -> "ABNORMAL";
            case UNKNOWN -> "UNKNOWN";
            case CANCELLED -> "CLOSED";
            case REQUESTED, EXECUTING -> "";
        };
        return new RefundOrder(
                "rfd_" + state.name().toLowerCase(),
                0,
                buyerId,
                merchantId,
                "ord_terminal_1",
                "pay_terminal_1",
                "afs_terminal_1",
                1000L,
                state.name(),
                ref,
                confirmedAt,
                SELLER.userId(),
                approver,
                authorizedAt,
                confirmedAt,
                "TEST",
                providerStatus);
    }
}
