package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.commerce.AppointmentCases;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.cart.CartCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.commerce.CheckoutCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.catalog.BulkCatalogImportCases;
import com.yifulu.market.cases.catalog.InventoryCases;
import com.yifulu.market.cases.invoice.InvoiceCases;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.commerce.BuyerCheckoutContextService;
import com.yifulu.market.cases.commerce.BuyerPreferenceCases;
import com.yifulu.market.cases.commerce.FrequentPurchaseQueryService;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.merchant.MerchantOnboardingCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.commerce.QuotationCases;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.ConfigurableWechatSubscriptionNotifier;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * 独立的业务测试世界夹具，封装所有应用用例、预置角色账号、商家与辅助构造器。
 * 零依赖离线验证入口，并支持注入自定义 {@link CatalogUnitOfWork}、{@link Settings}、{@link Clock} 与 {@link WechatPayPort}。
 */
public final class MarketTestWorld implements AutoCloseable {
    public static final String PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";
    public static final String PDF = Base64.getEncoder().encodeToString(
            "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n".getBytes(StandardCharsets.UTF_8));
    public static final Actor SELLER = new Actor("seller");
    public static final Actor BUYER = new Actor("buyer");
    public static final Actor OTHER = new Actor("other");
    public static final Actor REVIEWER = new Actor("reviewer");
    public static final Actor FINANCE = new Actor("finance");
    public static final Actor FINANCE_CHECKER = new Actor("finance_checker");
    public static final Actor SUPPORT = new Actor("support");
    public static final Actor ADMIN = new Actor("admin");

    public static final class Time extends Clock {
        public Instant value;

        public Time() {
            this(Instant.parse("2026-11-15T00:00:00Z"));
        }

        public Time(Instant initial) {
            this.value = Objects.requireNonNull(initial, "initial");
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId z) {
            return this;
        }

        @Override
        public Instant instant() {
            return value;
        }

        public void add(long seconds) {
            value = value.plusSeconds(seconds);
        }
    }

    public final CatalogUnitOfWork db;
    public final StrictJacksonJsonCodec json = new StrictJacksonJsonCodec();
    public final Clock clock;
    public final Time time;
    public final CaseSupport s;
    public final IdentityCases identity;
    public final AuthorizationCases authorization;
    public final MerchantOnboardingCases merchantCases;
    public final ListingLifecycleCases listings;
    public final BulkCatalogImportCases bulkImport;
    public final InventoryCases inventory;
    public final CartCases cart;
    public final QuotationCases quotations;
    public final AppointmentCases appointments;
    public final CheckoutCases checkout;
    public final BuyerPreferenceCases buyerPreferences;
    public final BuyerCheckoutContextService buyerCheckoutContext;
    public final FrequentPurchaseQueryService frequentPurchases;
    public final PaymentCases pay;
    public final SupplierCases suppliers;
    public final FulfillmentCases fulfill;
    public final AfterSalesCases after;
    public final EvidenceCases evidenceCases;
    public final ReconciliationCases reconciliation;
    public final InvoiceCases invoices;
    public final WechatShippingSyncCases wechatShipping;
    public final ConfigurableWechatSubscriptionNotifier wechatSubscriptionNotifier;
    public final LogisticsQueryCases logistics;
    public final QueryFacade query;
    public final ReliabilityJobs jobs;
    public final Map<String, byte[]> files = new HashMap<>();
    public Merchant merchant;
    private int sequence;

    public MarketTestWorld() {
        this(new MemoryUnitOfWork(), Settings.local(), new Time(), null);
    }

    public MarketTestWorld(CatalogUnitOfWork db) {
        this(db, Settings.local(), new Time(), null);
    }

    public MarketTestWorld(CatalogUnitOfWork db, Settings settings) {
        this(db, settings, new Time(), null);
    }

    public MarketTestWorld(CatalogUnitOfWork db, Settings settings, Clock clock, WechatPayPort wechatPay) {
        this.db = Objects.requireNonNull(db, "db");
        Settings resolvedSettings = Objects.requireNonNull(settings, "settings");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.time = clock instanceof Time mutable ? mutable : new Time(clock.instant());
        s = new CaseSupport(db, json, new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                this.clock, resolvedSettings);
        authorization = new AuthorizationCases(s);
        identity = new IdentityCases(s, c -> {
            throw new BusinessException("WECHAT_DISABLED_IN_TEST");
        }, authorization);
        merchantCases = new MerchantOnboardingCases(s, authorization);
        listings = new ListingLifecycleCases(s);
        bulkImport = new BulkCatalogImportCases(s);
        inventory = new InventoryCases(s);
        cart = new CartCases(s);
        quotations = new QuotationCases(s);
        appointments = new AppointmentCases(s);
        checkout = new CheckoutCases(s, wechatPay, TransactionalCheckoutStockRepository::new);
        buyerPreferences = new BuyerPreferenceCases(s);
        buyerCheckoutContext = new BuyerCheckoutContextService(s);
        frequentPurchases = new FrequentPurchaseQueryService(s);
        pay = new PaymentCases(s, wechatPay, TransactionalPaymentReservationRepository::new);
        suppliers = new SupplierCases(s);
        fulfill = new FulfillmentCases(s, TransactionalShipmentRecordingRepository::new);
        after = new AfterSalesCases(s, TransactionalPaymentReservationRepository::new);
        reconciliation = new ReconciliationCases(s);
        evidenceCases = new EvidenceCases(s, new ObjectStorageAccessPort() {
            @Override
            public String putObject(StorageVisibility visibility, String logicalKey, byte[] b, String contentType) {
                String key = (visibility.isPublic() ? "public/media/" : "private/sensitive/") + logicalKey;
                files.put(key, b.clone());
                return key;
            }

            @Override
            public byte[] getObject(StorageVisibility visibility, String key) {
                return files.get(key).clone();
            }

            @Override
            public void deleteObjectIfExists(StorageVisibility visibility, String key) {
                files.remove(key);
            }

            @Override
            public PresignedDownloadUrl presignDownload(
                    StorageVisibility visibility, String objectKey, java.time.Duration ttl) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
                throw new UnsupportedOperationException();
            }

            @Override
            public boolean supportsExternalUrlDelivery() {
                return false;
            }

            @Override
            public boolean healthy() {
                return true;
            }
        });
        invoices = new InvoiceCases(s);
        wechatShipping = new WechatShippingSyncCases(s,
                new WechatShippingAdapter(false, "", "", json, this.clock, null));
        wechatSubscriptionNotifier = ConfigurableWechatSubscriptionNotifier.disabled(this.clock);
        s.attachWechatSubscriptionNotifier(wechatSubscriptionNotifier);
        logistics = new LogisticsQueryCases(s,
                LogisticsAdapterFactory.unconfiguredTracking(),
                LogisticsAdapterFactory.unconfiguredWaybill());
        query = new QueryFacade(s, db);
        jobs = new ReliabilityJobs(s, pay);
        jobs.attachWechatShipping(wechatShipping);
        db.transact(tx -> {
            for (var a : List.of(SELLER, BUYER, OTHER, REVIEWER, FINANCE, FINANCE_CHECKER, SUPPORT, ADMIN)) {
                Set<String> roles = a == REVIEWER
                        ? Set.of("REVIEWER")
                        : (a == FINANCE || a == FINANCE_CHECKER)
                                ? Set.of("FINANCE")
                                : a == SUPPORT ? Set.of("SUPPORT") : a == ADMIN ? Set.of("ADMIN") : Set.of();
                if (tx.find(UserAccount.class, a.userId()).isEmpty()) {
                    tx.save(new UserAccount(a.userId(), 0, a.userId(), "", "", roles, true), -1);
                    if (!roles.isEmpty())
                        authorization.replacePresetRoles(tx, a.userId(), "PLATFORM", "", roles);
                }
            }
            return null;
        });
        var existing = db.transact(tx -> tx.query(Merchant.class, CaseSupport.owned(SELLER.userId())));
        if (existing.isEmpty()) {
            var e = proof(SELLER, "QUALIFICATION");
            merchant = merchantCases.apply(SELLER, key(),
                    new MerchantApplyRequestDTO("测试清仓商家", e.id(),
                            Set.of("GENERAL", "EQUIPMENT", "PACKAGING")));
            merchant = merchantCases.reviewMerchant(REVIEWER, key(),
                    new Commands.MerchantReview(merchant.id(), true, "人工审核测试资料", "test-payee"));
        } else {
            merchant = existing.get(0);
        }
    }

    public String key() {
        return "k" + (++sequence) + "_" + UUID.randomUUID();
    }

    public Evidence proof(Actor a, String purpose) {
        return evidenceCases.upload(a, key(), new EvidenceUploadRequestDTO("image/png", PNG, purpose));
    }

    public Evidence invoicePdf(Actor a) {
        return evidenceCases.upload(a, key(), new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE"));
    }

    public void makeSelfOperated() {
        if (get(Merchant.class, merchant.id()).selfOperated())
            return;
        merchant = merchantCases.changeSellerType(REVIEWER, key(),
                new Commands.MerchantSellerTypeChange(merchant.id(), "SELF_OPERATED", "切换为自营测试"));
    }

    public ClearanceLot lot(String mode, int qty) {
        var img = proof(SELLER, "PRODUCT");
        var disclosure = new Disclosure("USED_EQUIPMENT", "外壳有划痕，功能待买家验收", 2020, "测试城市", List.of(img.id()),
                "自提装卸由双方确认", "依已发布售后规则处理", "test-policy-1");
        var assets = mode.equals("TAKE_ALL")
                ? List.of(new ClearanceLot.AssetLine(key(), "冷柜", qty, "台"),
                        new ClearanceLot.AssetLine(key(), "配件", 2, "箱"))
                : List.of(new ClearanceLot.AssetLine(key(), "椅子", qty, "件"));
        var lot = listings.clearance(SELLER, key(),
                new Commands.ClearanceCreate(merchant.id(), "测试清仓资产", "EQUIPMENT", mode, assets, 10000, true,
                        disclosure, Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 500,
                        clock.instant().plusSeconds(86400)));
        listings.reviewListing(REVIEWER, key(),
                new ListingReviewRequestDTO(lot.id(), lot.version(), true, "披露审核通过"));
        return get(ClearanceLot.class, lot.id());
    }

    public WholesaleOffer offer(int minimum, int step, int stock, String group, String unit) {
        var image = proof(SELLER, "PRODUCT");
        String suffix = sequence + "-" + UUID.randomUUID().toString().substring(0, 8);
        var o = listings.wholesale(SELLER, key(), new Commands.WholesaleCreate(merchant.id(), "spu-" + suffix,
                "sku-" + suffix, "测试批发商品", "GENERAL", unit, minimum, step,
                List.of(new WholesaleOffer.Tier(1, 1000), new WholesaleOffer.Tier(50, 950),
                        new WholesaleOffer.Tier(100, 900)),
                group, Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 300, "规格与价规说明", List.of(image.id()),
                stock));
        listings.reviewListing(REVIEWER, key(),
                new ListingReviewRequestDTO(o.id(), o.version(), true, "审核通过"));
        return get(WholesaleOffer.class, o.id());
    }

    public WholesaleOffer offer(int minimum, int step, int stock) {
        return offer(minimum, step, stock, "", "件");
    }

    public CheckoutQuote preview(Actor buyer, String id, int qty) {
        return checkout.preview(buyer, key(),
                new Commands.Preview(List.of(new Commands.Selection(id, qty, "")), delivery("SHIP")));
    }

    public CheckoutQuote previewPickup(String id, int qty) {
        return checkout.preview(BUYER, key(),
                new Commands.Preview(List.of(new Commands.Selection(id, qty, "")), delivery("PICKUP")));
    }

    public TradeOrder order(String id, int qty) {
        CheckoutQuote quote = preview(BUYER, id, qty);
        Commands.PlaceOrder base = Commands.PlaceOrder.fromQuote(quote);
        Commands.PlaceOrder cmd = quote.requiresDisclosureAck()
                ? new Commands.PlaceOrder(
                        base.selections(),
                        base.delivery(),
                        base.pickupPointId(),
                        base.fromCart(),
                        base.expectedTotalCents(),
                        base.expectedPreviewId(),
                        base.purchasePurpose(),
                        true,
                        true)
                : base.withConfirmDuplicate(true);
        return checkout.place(BUYER, key(), cmd);
    }

    public PaymentOrder paid(TradeOrder order) {
        Actor buyer = new Actor(order.ownerId());
        var p = pay.create(buyer, key(), new PaymentCreateRequestDTO(order.id(), "TEST"));
        return pay.testConfirm(FINANCE, key(),
                new TestPaymentRequestDTO(p.id(), p.amountCents(), p.payeeRef(), "test-txn-" + key()));
    }

    public Shipment ship(TradeOrder order, int qty) {
        return fulfill.ship(SELLER, key(),
                new ShipRequestDTO(order.id(), Map.of(order.lines().get(0).lineId(), qty),
                        "测试物流", key(), "测试提货点", clock.instant().plusSeconds(3600)));
    }

    public AfterSalesCase refund(TradeOrder o, int qty) {
        var e = proof(BUYER, "AFTERSALES");
        return after.open(BUYER, key(), new AfterSalesOpenRequestDTO(o.id(), "REFUND_ONLY",
                Map.of(o.lines().get(0).lineId(), qty), false, "测试少货退款", List.of(e.id())));
    }

    public record WechatSim(Path file, WechatPaySimulator port, PaymentCases pay, WechatPaymentCases wx) {}

    public WechatSim wechatSimulator(Path file) {
        var port = new WechatPaySimulator(file, json, clock);
        var simPay = new PaymentCases(s, port, TransactionalPaymentReservationRepository::new);
        return new WechatSim(file, port, simPay, new WechatPaymentCases(s, simPay, after, port));
    }

    public void bindBuyerWechatOpenId() {
        db.transact(tx -> {
            var u = tx.get(UserAccount.class, BUYER.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "openid-test",
                    Set.of(), true), u.version());
            return null;
        });
    }

    public WechatPayPort.PaymentFact wechatPaymentFact(PaymentOrder p) {
        return new WechatPayPort.PaymentFact(p.merchantId(), p.payeeRef(), s.security.hash(p.id()).substring(0, 32),
                "wx-tx-test", "openid-test", p.amountCents(), "CNY", "SUCCESS", clock.instant());
    }

    public <T> T get(Class<T> type, String id) {
        if (type == Evidence.class) {
            return type.cast(db.readOnly(tx -> s.evidenceStore().getById(id)));
        }
        if (type == AuditEntry.class) {
            return type.cast(db.readOnly(tx -> s.auditLogStore().findById(id).orElseThrow()));
        }
        if (type == InboxEntry.class) {
            return type.cast(db.readOnly(tx -> s.inboxStore().findById(id).orElseThrow()));
        }
        if (type == ReviewRecord.class) {
            return type.cast(db.readOnly(tx -> s.reviewRecordStore().findById(id).orElseThrow()));
        }
        if (type == Session.class) {
            return type.cast(db.readOnly(tx -> s.userSessionStore().findById(id).orElseThrow()));
        }
        return type.cast(db.transact(tx -> tx.get(type.asSubclass(Aggregate.class), id)));
    }

    public long count(Class<?> type) {
        if (db instanceof MemoryUnitOfWork mem) {
            if (type == AuditEntry.class) {
                return mem.allAuditEntries().size();
            }
            if (type == InboxEntry.class) {
                return mem.allInboxEntries().size();
            }
            if (type == Evidence.class) {
                return mem.allEvidences().size();
            }
            if (type == ReviewRecord.class) {
                return mem.allReviewRecords().size();
            }
            if (type == Session.class) {
                return mem.allSessions().size();
            }
        }
        return db.transact(tx -> tx.query(type.asSubclass(Aggregate.class), Repository.Query.all())).size();
    }

    @Override
    public void close() {
        db.close();
    }

    public static Delivery delivery(String method) {
        return new Delivery(method, "测试买家", "13800000000", "仅用于验收的测试地址");
    }

    public static void eq(Object a, Object b) {
        if (!Objects.equals(a, b))
            throw new AssertionError("Expected " + b + ", got " + a);
    }

    public static void yes(boolean c) {
        if (!c)
            throw new AssertionError("Expected true");
    }

    public static void reject(String code, Runnable run) {
        try {
            run.run();
            throw new AssertionError("Expected rejection " + code);
        } catch (BusinessException e) {
            eq(e.code(), code);
        }
    }
}
