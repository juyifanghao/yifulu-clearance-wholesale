package com.yifulu.market.cases;

import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPaySimulatorPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * Issue #410: 区分 ORDER_EXPIRED（支付/水单截止超时）与 ORDER_NOT_PAYABLE（非待支付状态）。
 */
class PaymentExpiryErrorCodeTest {
    private static final Actor BUYER = new Actor("u_buyer_1");
    private static final Instant CREATED_AT = Instant.parse("2026-12-01T08:00:00Z");
    private static final Instant EXPIRES_AT = Instant.parse("2026-12-01T08:30:00Z");

    private static TradeOrder sampleOrder(String id, String state, Instant expiresAt) {
        var line = new OrderLine("line_1", "lst_1", "stk_1", 1L, "示例商品", 2, 20000L, "TIER_1", "{}", "");
        var delivery = new Delivery(DeliveryMethod.SHIP, "张三", "13800138000", "杭州市滨江区测试路1号");
        return new TradeOrder(id, 0L, BUYER.userId(), "m_self_1", "WHOLESALE", List.of(line),
                20000L, 0L, 20000L, delivery, "PAYEE_SELF", state, "UNPAID",
                Map.of(), Map.of(), RefundBudget.empty(), CREATED_AT, expiresAt, SellerType.SELF_OPERATED.name());
    }

    private static Merchant selfMerchant() {
        return new Merchant("m_self_1", 0L, "u_seller", "易富路自营", "LIC_1",
                Set.of("GENERAL"), Map.of(), "ACTIVE", null, "PAYEE_SELF", true, SellerType.SELF_OPERATED);
    }

    private static UserAccount buyerAccount() {
        return new UserAccount(BUYER.userId(), 0L, "buyer1", "hash", "wx_openid_1", Set.of(), true);
    }

    private static Evidence paymentEvidence(String id) {
        return new Evidence(id, 0L, BUYER.userId(), "image/png", "sha256hex", 1024L, "k1", "PAYMENT", CREATED_AT);
    }

    private static final class MiniHarness {
        final Map<String, Aggregate> store = new HashMap<>();
        final Map<String, Evidence> evidences = new HashMap<>();
        final AtomicReference<Instant> now = new AtomicReference<>(CREATED_AT.plusSeconds(60));

        void put(Aggregate agg) {
            store.put(agg.getClass().getName() + ":" + agg.id(), agg);
        }

        void put(Evidence evidence) {
            evidences.put(evidence.id(), evidence);
        }

        EvidenceStore evidenceStore() {
            return new EvidenceStore() {
                @Override
                public void append(Evidence evidence) {
                    evidences.put(evidence.id(), evidence);
                }

                @Override
                public Optional<Evidence> findById(String evidenceId) {
                    return Optional.ofNullable(evidences.get(evidenceId));
                }

                @Override
                public Optional<Evidence> findByStorageKey(String storageKey) {
                    return evidences.values().stream()
                            .filter(e -> e.storageKey().equals(storageKey))
                            .findFirst();
                }
            };
        }

        Repository repo() {
            return (Repository) Proxy.newProxyInstance(
                    Repository.class.getClassLoader(),
                    new Class<?>[]{Repository.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "get", "getForUpdate" -> {
                            Class<?> cls = (Class<?>) args[0];
                            String id = (String) args[1];
                            Aggregate v = store.get(cls.getName() + ":" + id);
                            if (v == null) {
                                throw new BusinessException("NOT_FOUND");
                            }
                            yield v;
                        }
                        case "find", "findForUpdate" -> {
                            Class<?> cls = (Class<?>) args[0];
                            String id = (String) args[1];
                            yield Optional.ofNullable(store.get(cls.getName() + ":" + id));
                        }
                        case "save" -> {
                            put((Aggregate) args[0]);
                            yield null;
                        }
                        default -> null;
                    });
        }

        UnitOfWork uow() {
            Repository r = repo();
            return new UnitOfWork() {
                @Override
                public <T> T transact(Function<Repository, T> work) {
                    return work.apply(r);
                }

                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    return work.apply(r);
                }
            };
        }

        CommandKernel kernel() {
            Repository r = repo();
            return (CommandKernel) Proxy.newProxyInstance(
                    CommandKernel.class.getClassLoader(),
                    new Class<?>[]{CommandKernel.class},
                    (proxy, method, args) -> {
                        if ("write".equals(method.getName())) {
                            @SuppressWarnings("unchecked")
                            Consumer<ReadRepository> guard = (Consumer<ReadRepository>) args[5];
                            @SuppressWarnings("unchecked")
                            Function<Repository, Aggregate> action = (Function<Repository, Aggregate>) args[6];
                            if (guard != null) {
                                guard.accept(r);
                            }
                            return action.apply(r);
                        }
                        throw new UnsupportedOperationException(method.getName());
                    });
        }

        ActorAuthorization auth() {
            UserAccount buyer = buyerAccount();
            return (ActorAuthorization) Proxy.newProxyInstance(
                    ActorAuthorization.class.getClassLoader(),
                    new Class<?>[]{ActorAuthorization.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "user", "lockActiveUser" -> buyer;
                        case "owner" -> null;
                        case "hasPlatformPermission" -> false;
                        default -> null;
                    });
        }

        EventJournal events() {
            return (EventJournal) Proxy.newProxyInstance(
                    EventJournal.class.getClassLoader(),
                    new Class<?>[]{EventJournal.class},
                    (proxy, method, args) -> null);
        }

        CaseRuntime runtime() {
            UnitOfWork u = uow();
            Settings settings = Settings.local();
            EvidenceStore evStore = evidenceStore();
            var auditStore = (com.yifulu.market.domain.operations.adapter.repository.AuditLogStore) Proxy
                    .newProxyInstance(
                            com.yifulu.market.domain.operations.adapter.repository.AuditLogStore.class.getClassLoader(),
                            new Class<?>[]{
                                    com.yifulu.market.domain.operations.adapter.repository.AuditLogStore.class},
                            (proxy, method, args) -> null);
            var userRoleStore = (com.yifulu.market.domain.identity.adapter.repository.UserRoleStore) Proxy
                    .newProxyInstance(
                            com.yifulu.market.domain.identity.adapter.repository.UserRoleStore.class.getClassLoader(),
                            new Class<?>[]{
                                    com.yifulu.market.domain.identity.adapter.repository.UserRoleStore.class},
                            (proxy, method, args) -> switch (method.getName()) {
                                case "findByUser", "findByUserAndScope", "findByScope", "findUserIdsByRole",
                                        "findUserIdsByRoleForUpdate" ->
                                    List.of();
                                case "loadAccessContext" -> Optional.empty();
                                case "grant", "revoke" -> false;
                                case "revokeAllByUser" -> 0;
                                default -> null;
                            });
            CommandValidation validation = new CommandValidation(
                    new AccessPolicy(Clock.systemUTC(), userRoleStore), settings, evStore);
            return (CaseRuntime) Proxy.newProxyInstance(
                    CaseRuntime.class.getClassLoader(),
                    new Class<?>[]{CaseRuntime.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "now" -> now.get();
                        case "uow" -> u;
                        case "settings" -> settings;
                        case "validation" -> validation;
                        case "evidenceStore" -> evStore;
                        case "auditLogStore" -> auditStore;
                        case "id" -> args[0] + "_gen";
                        default -> null;
                    });
        }

        WechatPayPort wechatPort(boolean simulator) {
            Class<?> iface = simulator ? WechatPaySimulatorPort.class : WechatPayPort.class;
            return (WechatPayPort) Proxy.newProxyInstance(
                    iface.getClassLoader(),
                    new Class<?>[]{iface},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "configured" -> true;
                        default -> null;
                    });
        }
    }

    @Test
    void paymentCreateSeparatesOrderExpiredFromOrderNotPayable() {
        var h = new MiniHarness();
        h.put(selfMerchant());
        var expiredOrder = sampleOrder("ord_exp_1", "PENDING_PAYMENT", EXPIRES_AT);
        var cancelledOrder = sampleOrder("ord_can_1", "CANCELLED", EXPIRES_AT.plusSeconds(3600));
        h.put(expiredOrder);
        h.put(cancelledOrder);
        h.now.set(EXPIRES_AT.plusSeconds(1));

        var cases = new PaymentCases(h.kernel(), h.auth(), h.events(), h.runtime(), h.wechatPort(true), r -> null);

        BusinessException expiredErr = assertThrows(BusinessException.class,
                () -> cases.create(BUYER, "k1", new PaymentCreateRequestDTO(expiredOrder.id(), "BANK")));
        assertEquals(TradeErrorCode.ORDER_EXPIRED.code(), expiredErr.code());

        BusinessException stateErr = assertThrows(BusinessException.class,
                () -> cases.create(BUYER, "k2", new PaymentCreateRequestDTO(cancelledOrder.id(), "BANK")));
        assertEquals(TradeErrorCode.ORDER_NOT_PAYABLE.code(), stateErr.code());
    }

    @Test
    void paymentVoucherSeparatesOrderExpiredAndVoucherDeadlineFromOrderNotPayable() {
        var h = new MiniHarness();
        h.put(selfMerchant());
        h.put(paymentEvidence("evi_1"));

        var expiredOrder = sampleOrder("ord_v_exp", "PENDING_PAYMENT", EXPIRES_AT);
        var payOnExpiredOrder = new PaymentOrder("pay_ord_v_exp", 0L, BUYER.userId(), "m_self_1",
                expiredOrder.id(), "BANK", "PAYEE_SELF", 20000L, "PENDING", null, null, 0L,
                EXPIRES_AT.plusSeconds(3600), null, null);
        h.put(expiredOrder);
        h.put(payOnExpiredOrder);

        var activeOrderShortVoucher = sampleOrder("ord_v_dl", "PENDING_PAYMENT", EXPIRES_AT.plusSeconds(7200));
        var payWithExpiredVoucherDeadline = new PaymentOrder("pay_ord_v_dl", 0L, BUYER.userId(), "m_self_1",
                activeOrderShortVoucher.id(), "BANK", "PAYEE_SELF", 20000L, "PENDING", null, null, 0L,
                EXPIRES_AT, null, null);
        h.put(activeOrderShortVoucher);
        h.put(payWithExpiredVoucherDeadline);

        var closingOrder = sampleOrder("ord_v_cls", "CLOSING", EXPIRES_AT.plusSeconds(7200));
        var payOnClosingOrder = new PaymentOrder("pay_ord_v_cls", 0L, BUYER.userId(), "m_self_1",
                closingOrder.id(), "BANK", "PAYEE_SELF", 20000L, "PENDING", null, null, 0L,
                EXPIRES_AT.plusSeconds(7200), null, null);
        h.put(closingOrder);
        h.put(payOnClosingOrder);

        h.now.set(EXPIRES_AT.plusSeconds(5));
        var cases = new PaymentCases(h.kernel(), h.auth(), h.events(), h.runtime(), h.wechatPort(true), r -> null);

        BusinessException err1 = assertThrows(BusinessException.class,
                () -> cases.voucher(BUYER, "k1", new VoucherSubmitRequestDTO(
                        payOnExpiredOrder.id(), List.of("evi_1"), "备注")));
        assertEquals(TradeErrorCode.ORDER_EXPIRED.code(), err1.code());

        BusinessException err2 = assertThrows(BusinessException.class,
                () -> cases.voucher(BUYER, "k2", new VoucherSubmitRequestDTO(
                        payWithExpiredVoucherDeadline.id(), List.of("evi_1"), "备注")));
        assertEquals(TradeErrorCode.ORDER_EXPIRED.code(), err2.code());

        BusinessException err3 = assertThrows(BusinessException.class,
                () -> cases.voucher(BUYER, "k3", new VoucherSubmitRequestDTO(
                        payOnClosingOrder.id(), List.of("evi_1"), "备注")));
        assertEquals(TradeErrorCode.ORDER_NOT_PAYABLE.code(), err3.code());
    }

    @Test
    void wechatPrepareAndSimulateSeparateOrderExpiredFromOrderNotPayable() {
        var h = new MiniHarness();
        h.put(selfMerchant());
        var expiredOrder = sampleOrder("ord_wx_exp", "PENDING_PAYMENT", EXPIRES_AT);
        var payExpired = new PaymentOrder("pay_ord_wx_exp", 0L, BUYER.userId(), "m_self_1",
                expiredOrder.id(), "WECHAT", "PAYEE_SELF", 20000L, "PENDING", null, null, 0L, null, null, null);
        var cancelledOrder = sampleOrder("ord_wx_can", "CANCELLED", EXPIRES_AT.plusSeconds(3600));
        var payCancelled = new PaymentOrder("pay_ord_wx_can", 0L, BUYER.userId(), "m_self_1",
                cancelledOrder.id(), "WECHAT", "PAYEE_SELF", 20000L, "PENDING", null, null, 0L, null, null, null);
        var nearExpiryOrder = sampleOrder("ord_wx_near", "PENDING_PAYMENT", EXPIRES_AT);
        var payNearExpiry = new PaymentOrder("pay_ord_wx_near", 0L, BUYER.userId(), "m_self_1",
                nearExpiryOrder.id(), "WECHAT", "PAYEE_SELF", 20000L, "PENDING", null, null, 0L, null, null, null);
        h.put(expiredOrder);
        h.put(payExpired);
        h.put(cancelledOrder);
        h.put(payCancelled);
        h.put(nearExpiryOrder);
        h.put(payNearExpiry);

        var simPort = h.wechatPort(true);
        var simPayments = new PaymentCases(h.kernel(), h.auth(), h.events(), h.runtime(), simPort, r -> null);
        var simWx = new WechatPaymentCases(h.kernel(), h.auth(), h.events(), h.runtime(), simPayments, null, simPort);

        h.now.set(EXPIRES_AT.plusSeconds(10));
        BusinessException simPrepExpired = assertThrows(BusinessException.class,
                () -> simWx.prepare(BUYER, payExpired.id()));
        assertEquals(TradeErrorCode.ORDER_EXPIRED.code(), simPrepExpired.code());

        BusinessException simPrepCancelled = assertThrows(BusinessException.class,
                () -> simWx.prepare(BUYER, payCancelled.id()));
        assertEquals(TradeErrorCode.ORDER_NOT_PAYABLE.code(), simPrepCancelled.code());

        BusinessException simPayExpired = assertThrows(BusinessException.class,
                () -> simWx.simulate(BUYER, payExpired.id(), "SUCCESS"));
        assertEquals(TradeErrorCode.ORDER_EXPIRED.code(), simPayExpired.code());

        BusinessException simPayCancelled = assertThrows(BusinessException.class,
                () -> simWx.simulate(BUYER, payCancelled.id(), "SUCCESS"));
        assertEquals(TradeErrorCode.ORDER_NOT_PAYABLE.code(), simPayCancelled.code());

        // Live WeChat mode rejects <60s left before expiry as ORDER_EXPIRED
        var livePort = h.wechatPort(false);
        var livePayments = new PaymentCases(h.kernel(), h.auth(), h.events(), h.runtime(), livePort, r -> null);
        var liveWx = new WechatPaymentCases(h.kernel(), h.auth(), h.events(), h.runtime(), livePayments, null,
                livePort);
        h.now.set(EXPIRES_AT.minusSeconds(30));
        BusinessException liveNearExpired = assertThrows(BusinessException.class,
                () -> liveWx.prepare(BUYER, payNearExpiry.id()));
        assertEquals(TradeErrorCode.ORDER_EXPIRED.code(), liveNearExpired.code());
    }
}
