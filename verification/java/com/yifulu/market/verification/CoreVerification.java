package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalCheckoutStockRepository;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.Money;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.WorkspaceType;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.infrastructure.json.*;
import com.yifulu.market.infrastructure.persistence.*;
import com.yifulu.market.infrastructure.security.*;
import com.yifulu.market.types.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.*;

/** 普通 Java 自包含行为验证器，不伪装 JUnit。进程退出码非零即失败。 */
public final class CoreVerification {
    public enum PlainSampleEnum {
        ALPHA, BETA
    }
    public record EvolvedSampleRecord(String id, String currentName, boolean archived, int retryCount,
            long surchargeCents) {}
    static int passed, failed;
    static final List<String> failures = new ArrayList<>();
    static final String PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";
    static final String PDF = Base64.getEncoder().encodeToString(
            "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.UTF_8));
    static final Actor SELLER = new Actor("seller"), BUYER = new Actor("buyer"), OTHER = new Actor("other"),
            REVIEWER = new Actor("reviewer"), FINANCE = new Actor("finance"),
            FINANCE_CHECKER = new Actor("finance_checker"), SUPPORT = new Actor("support"),
            ADMIN = new Actor("admin");
    static final class Time extends Clock {
        Instant value = Instant.parse("2026-11-15T00:00:00Z");
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }
        public Clock withZone(ZoneId z) {
            return this;
        }
        public Instant instant() {
            return value;
        }
        void add(long seconds) {
            value = value.plusSeconds(seconds);
        }
    }
    static final class Fixture implements AutoCloseable {
        final CatalogUnitOfWork db;
        final RecordJsonCodec json = new RecordJsonCodec();
        final Time time = new Time();
        final CaseSupport s;
        final IdentityCases identity;
        final AuthorizationCases authorization;
        final MerchantOnboardingCases merchantCases;
        final ListingLifecycleCases listings;
        final InventoryCases inventory;
        final CartCases cart;
        final QuotationCases quotations;
        final AppointmentCases appointments;
        final CheckoutCases checkout;
        final PaymentCases pay;
        final SupplierCases suppliers;
        final FulfillmentCases fulfill;
        final AfterSalesCases after;
        final EvidenceCases evidenceCases;
        final ReconciliationCases reconciliation;
        final InvoiceCases invoices;
        final WechatShippingSyncCases wechatShipping;
        final LogisticsQueryCases logistics;
        final QueryFacade query;
        final ReliabilityJobs jobs;
        final com.yifulu.market.trigger.CommandCatalog commands;
        final Map<String, byte[]> files = new HashMap<>();
        Merchant merchant;
        int sequence;
        Fixture() {
            this(new MemoryUnitOfWork(), Settings.local());
        }
        Fixture(CatalogUnitOfWork db) {
            this(db, Settings.local());
        }
        Fixture(CatalogUnitOfWork db, Settings settings) {
            this.db = db;
            s = new CaseSupport(db, json, new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    time, settings);
            authorization = new AuthorizationCases(s);
            identity = new IdentityCases(s, c -> {
                throw new BusinessException("WECHAT_DISABLED_IN_TEST");
            }, authorization);
            merchantCases = new MerchantOnboardingCases(s, authorization);
            listings = new ListingLifecycleCases(s);
            inventory = new InventoryCases(s);
            cart = new CartCases(s);
            quotations = new QuotationCases(s);
            appointments = new AppointmentCases(s);
            checkout = new CheckoutCases(s, TransactionalCheckoutStockRepository::new);
            pay = new PaymentCases(s, null, TransactionalPaymentReservationRepository::new);
            suppliers = new SupplierCases(s);
            fulfill = new FulfillmentCases(s, TransactionalShipmentRecordingRepository::new);
            after = new AfterSalesCases(s, TransactionalPaymentReservationRepository::new);
            reconciliation = new ReconciliationCases(s);
            evidenceCases = new EvidenceCases(s, new BlobPort() {
                public String store(String id, byte[] b) {
                    files.put(id, b.clone());
                    return id;
                }
                public byte[] read(String key) {
                    return files.get(key).clone();
                }
                public void deleteIfExists(String key) {
                    files.remove(key);
                }
            });
            invoices = new InvoiceCases(s);
            wechatShipping = new WechatShippingSyncCases(s,
                    new com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter(false, "", "", json,
                            time,
                            null));
            logistics = new LogisticsQueryCases(s,
                    com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory
                            .unconfiguredTracking(),
                    com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory
                            .unconfiguredWaybill());
            query = new QueryFacade(s, db);
            jobs = new ReliabilityJobs(s, pay);
            jobs.attachWechatShipping(wechatShipping);
            commands = com.yifulu.market.trigger.CommandCatalog.standard(s, merchantCases, listings, inventory, cart,
                    quotations, appointments, checkout, pay, fulfill, after, evidenceCases, reconciliation, identity,
                    authorization, suppliers,
                    invoices, wechatShipping);
            db.transact(tx -> {
                for (var a : List.of(SELLER, BUYER, OTHER, REVIEWER, FINANCE, FINANCE_CHECKER, SUPPORT, ADMIN)) {
                    Set<String> roles = a == REVIEWER
                            ? Set.of("REVIEWER")
                            : (a == FINANCE || a == FINANCE_CHECKER)
                                    ? Set.of("FINANCE")
                                    : a == SUPPORT ? Set.of("SUPPORT") : a == ADMIN ? Set.of("ADMIN") : Set.of();
                    if (tx.find(UserAccount.class, a.userId()).isEmpty())
                        tx.save(new UserAccount(a.userId(), 0, a.userId(), "", "", roles, true), -1);
                }
                return null;
            });
            authorization.migrateLegacyRoles();
            var existing = db.transact(tx -> tx.query(Merchant.class, CaseSupport.owned(SELLER.userId())));
            if (existing.isEmpty()) {
                var e = proof(SELLER, "QUALIFICATION");
                merchant = merchantCases.apply(SELLER, key(),
                        new ScalarRequests.MerchantApply("测试清仓商家", e.id(),
                                Set.of("GENERAL", "EQUIPMENT", "PACKAGING")));
                merchant = merchantCases.reviewMerchant(REVIEWER, key(),
                        new Commands.MerchantReview(merchant.id(), true, "人工审核测试资料", "test-payee"));
            } else
                merchant = existing.get(0);
        }
        String key() {
            return "k" + (++sequence) + "_" + UUID.randomUUID();
        }
        Evidence proof(Actor a, String purpose) {
            return evidenceCases.upload(a, key(), new ScalarRequests.EvidenceUpload("image/png", PNG, purpose));
        }
        Evidence invoicePdf(Actor a) {
            return evidenceCases.upload(a, key(), new ScalarRequests.EvidenceUpload("application/pdf", PDF, "INVOICE"));
        }
        void makeSelfOperated() {
            if (get(Merchant.class, merchant.id()).selfOperated())
                return;
            merchant = merchantCases.changeSellerType(REVIEWER, key(),
                    new Commands.MerchantSellerTypeChange(merchant.id(), "SELF_OPERATED", "切换为自营测试"));
        }
        ClearanceLot lot(String mode, int qty) {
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
                            time.instant().plusSeconds(86400)));
            listings.reviewListing(REVIEWER, key(),
                    new ScalarRequests.ListingReview(lot.id(), lot.version(), true, "披露审核通过"));
            return lot;
        }
        WholesaleOffer offer(int minimum, int step, int stock, String group, String unit) {
            var image = proof(SELLER, "PRODUCT");
            String suffix = sequence + "-" + UUID.randomUUID().toString().substring(0, 8);
            var o = listings.wholesale(SELLER, key(), new Commands.WholesaleCreate(merchant.id(), "spu-" + suffix,
                    "sku-" + suffix, "测试批发商品", "GENERAL", unit, minimum, step,
                    List.of(new WholesaleOffer.Tier(1, 1000), new WholesaleOffer.Tier(50, 950),
                            new WholesaleOffer.Tier(100, 900)),
                    group, Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 300, "规格与价规说明", List.of(image.id()),
                    stock));
            listings.reviewListing(REVIEWER, key(),
                    new ScalarRequests.ListingReview(o.id(), o.version(), true, "审核通过"));
            return o;
        }
        WholesaleOffer offer(int minimum, int step, int stock) {
            return offer(minimum, step, stock, "", "件");
        }
        CheckoutQuote preview(Actor buyer, String id, int qty) {
            return checkout.preview(buyer, key(),
                    new Commands.Preview(List.of(new Commands.Selection(id, qty, "")), delivery("SHIP")));
        }
        CheckoutQuote previewPickup(String id, int qty) {
            return checkout.preview(BUYER, key(),
                    new Commands.Preview(List.of(new Commands.Selection(id, qty, "")), delivery("PICKUP")));
        }
        TradeOrder order(String id, int qty) {
            return checkout.place(BUYER, key(), new ScalarRequests.PlaceOrder(preview(BUYER, id, qty).id()));
        }
        PaymentOrder paid(TradeOrder order) {
            Actor buyer = new Actor(order.ownerId());
            var p = pay.create(buyer, key(), new ScalarRequests.PaymentCreate(order.id(), "TEST"));
            return pay.testConfirm(FINANCE, key(),
                    new ScalarRequests.TestPayment(p.id(), p.amountCents(), p.payeeRef(), "test-txn-" + key()));
        }
        Shipment ship(TradeOrder order, int qty) {
            return fulfill.ship(SELLER, key(),
                    new ScalarRequests.Ship(order.id(), Map.of(order.lines().get(0).lineId(), qty),
                            "测试物流", key(), "测试提货点", time.instant().plusSeconds(3600)));
        }
        AfterSalesCase refund(TradeOrder o, int qty) {
            var e = proof(BUYER, "AFTERSALES");
            return after.open(BUYER, key(), new ScalarRequests.AfterSalesOpen(o.id(), "REFUND_ONLY",
                    Map.of(o.lines().get(0).lineId(), qty), false, "测试少货退款", List.of(e.id())));
        }
        <T extends Aggregate> T get(Class<T> type, String id) {
            return db.transact(tx -> tx.get(type, id));
        }
        <T extends Aggregate> long count(Class<T> type) {
            return db.transact(tx -> tx.query(type, Repository.Query.all())).size();
        }
        public void close() {
            db.close();
        }
    }
    static Delivery delivery(String method) {
        return new Delivery(method, "测试买家", "13800000000", "仅用于验收的测试地址");
    }
    static void eq(Object a, Object b) {
        if (!Objects.equals(a, b))
            throw new AssertionError("Expected " + b + ", got " + a);
    }
    static void yes(boolean c) {
        if (!c)
            throw new AssertionError("Expected true");
    }
    static void reject(String code, Runnable run) {
        try {
            run.run();
            throw new AssertionError("Expected rejection " + code);
        } catch (BusinessException e) {
            eq(e.code(), code);
        }
    }
    static void check(String name, Runnable run) {
        try {
            run.run();
            passed++;
            System.out.println("PASS " + name);
        } catch (Throwable e) {
            failed++;
            failures.add(name + ": " + e);
            System.out.println("FAIL " + name + ": " + e);
            e.printStackTrace(System.out);
        }
    }
    static void test(String name, Consumer<Fixture> test) {
        check(name, () -> {
            try (var f = new Fixture()) {
                test.accept(f);
            }
        });
    }
    public static void main(String[] args) throws Exception {
        passed = 0;
        failed = 0;
        failures.clear();
        test("HTTP_command_response_contracts", f -> {
            for (var command : f.commands.commands()) {
                command.responseTypes().forEach(CommandContractVerification::verifyType);
                yes(!command.access().isBlank());
            }
            var account = f.identity.register("contract_subject", "ContractPass#1234");
            var spec = f.commands.commands().stream().filter(c -> c.name().equals("platform.roles"))
                    .findFirst().orElseThrow();
            var payload = new ScalarRequests.RoleChange(account.userId(), Set.of("SUPPORT"));
            String idem = f.key();
            var first = f.json.parse(f.json.encode(spec.invoke(ADMIN, idem, payload)));
            eq(((Map<?, ?>) first).keySet(), Set.of("id", "version", "login", "platformRoles", "enabled"));
            eq(f.json.parse(f.json.encode(spec.invoke(ADMIN, idem, payload))), first);
        });
        test("HTTP_enriched_quote_expiry_matches_contract", CommandContractVerification::verifyEnrichedQuoteExpiry);
        test("HTTP_invoice_receipt_rechecks_current_permission_on_normal_replay", f -> {
            var account = f.identity.register("receipt_scope", "ContractPass#1234");
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(account.userId(), Set.of("FINANCE")));
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases, f.query, f.jobs, f.commands);
            var request = new com.yifulu.market.api.Transport.Request("POST", "/api/commands/evidence.upload", Map.of(),
                    Map.of("authorization", "Bearer " + account.token(), "idempotency-key", f.key()),
                    f.json.encode(new ScalarRequests.EvidenceUpload("application/pdf", PDF, "INVOICE")), "local");
            int before = f.files.size();
            var first = router.handle(request);
            eq(first.status(), 200);
            var prior = (Map<?, ?>) f.json.parse(new String(first.body(), java.nio.charset.StandardCharsets.UTF_8));
            var metadata = (Map<?, ?>) prior.get("data");
            eq(metadata.keySet(),
                    Set.of("id", "version", "ownerId", "mediaType", "sha256", "sizeBytes", "purpose", "createdAt"));
            eq(metadata.get("ownerId"), account.userId());
            eq(metadata.get("mediaType"), "application/pdf");
            eq(metadata.get("purpose"), "INVOICE");
            eq(metadata.get("sha256"), f.get(Evidence.class, (String) metadata.get("id")).sha256());
            var allowed = router.handle(request);
            eq(allowed.status(), 200);
            var replay = (Map<?, ?>) f.json.parse(new String(allowed.body(), java.nio.charset.StandardCharsets.UTF_8));
            eq(replay.get("data"), prior.get("data"));
            eq(f.files.size(), before + 1);
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(account.userId(), Set.of()));
            long receiptCount = f.count(CommandReceipt.class);
            var denied = router.handle(request);
            eq(denied.status(), 403);
            var error = (Map<?, ?>) f.json.parse(new String(denied.body(), java.nio.charset.StandardCharsets.UTF_8));
            eq(error.get("code"), "FORBIDDEN");
            yes(!error.containsKey("data"));
            eq(f.count(CommandReceipt.class), receiptCount);
            eq(f.files.size(), before + 1);
        });
        check("T001 Money_nonnegative_and_overflow", () -> {
            reject("INVALID_AMOUNT", () -> new Money(-1));
            eq(new Money(105).multiply(3).cents(), 315L);
        });
        check("T002 JSON_duplicate_keys_rejected",
                () -> reject("DUPLICATE_JSON_FIELD", () -> new RecordJsonCodec().parse("{\"a\":1,\"a\":2}")));
        check("T003 JSON_integer_not_truncated", () -> reject("JSON_INTEGER_REQUIRED", () -> new RecordJsonCodec()
                .decode("{\"listingId\":\"a\",\"quantity\":1.5,\"quotationId\":null}", Commands.Selection.class)));
        check("T004 JSON_unknown_price_rejected", () -> reject("UNKNOWN_FIELD_price", () -> new RecordJsonCodec()
                .decode("{\"checkoutQuoteId\":\"x\",\"price\":0}", ScalarRequests.PlaceOrder.class)));
        test("T005 ordinary_buyer_can_purchase", f -> {
            var o = f.offer(1, 1, 10);
            var order = f.order(o.id(), 1);
            eq(order.ownerId(), BUYER.userId());
            eq(order.state(), "PENDING_PAYMENT");
        });
        test("T006 pending_merchant_cannot_publish", f -> {
            var e = f.proof(OTHER, "QUALIFICATION");
            var m = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("未审核商家", e.id(), Set.of("GENERAL")));
            reject("MERCHANT_NOT_ACTIVE",
                    () -> f.listings.wholesale(OTHER, f.key(),
                            new Commands.WholesaleCreate(m.id(), "spu", "sku", "商品", "GENERAL", "件", 1, 1,
                                    List.of(new WholesaleOffer.Tier(1, 1)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                                    List.of(e.id()), 1)));
        });
        test("T007 another_users_qualification_rejected", f -> {
            var e = f.proof(BUYER, "QUALIFICATION");
            reject("NOT_FOUND", () -> f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("商家", e.id(), Set.of("GENERAL"))));
        });
        test("T008 merchant_cannot_review", f -> reject("FORBIDDEN", () -> f.merchantCases.reviewMerchant(SELLER,
                f.key(), new Commands.MerchantReview(f.merchant.id(), true, "自审", "payee"))));
        test("T009 category_whitelist", f -> {
            var e = f.proof(OTHER, "QUALIFICATION");
            reject("CATEGORY_NOT_ALLOWED", () -> f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("商家", e.id(), Set.of("UNAPPROVED"))));
        });
        test("T010 physical_asset_unique", f -> {
            var l = f.lot("PIECE", 5);
            reject("UNIQUE_CLAIM_CONFLICT",
                    () -> f.listings.clearance(SELLER, f.key(),
                            new Commands.ClearanceCreate(f.merchant.id(), "重复资产", "EQUIPMENT", "PIECE", l.assets(),
                                    1000, false, l.disclosure(), l.deliveryMethods(), 0, l.expiresAt())));
        });
        test("T011 heterogeneous_piece_invalid", f -> {
            var l = f.lot("TAKE_ALL", 5);
            reject("PIECE_REQUIRES_HOMOGENEOUS_ASSET", () -> new ClearanceLot("x", 0, f.merchant.id(), "x", "EQUIPMENT",
                    "PIECE", l.assets(), 100, false, l.disclosure(), Set.of(DeliveryMethod.SHIP), 0, l.expiresAt()));
        });
        test("T012 take_all_is_one_lot_total", f -> {
            var l = f.lot("TAKE_ALL", 12);
            eq(f.preview(BUYER, l.id(), 1).goodsCents(), 10000L);
            reject("TAKE_ALL_REQUIRES_ONE_LOT", () -> f.preview(BUYER, l.id(), 2));
        });
        test("T013 take_all_second_buyer_rejected", f -> {
            var l = f.lot("TAKE_ALL", 12);
            var a = f.preview(BUYER, l.id(), 1);
            var b = f.preview(OTHER, l.id(), 1);
            f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(a.id()));
            reject("OUT_OF_STOCK", () -> f.checkout.place(OTHER, f.key(), new ScalarRequests.PlaceOrder(b.id())));
            eq(f.get(InventoryItem.class, l.id()).reserved(), 1);
        });
        test("T014 concurrent_twenty_take_all_one_winner", f -> {
            var l = f.lot("TAKE_ALL", 12);
            var previews = new ArrayList<CheckoutQuote>();
            for (int i = 0; i < 20; i++)
                previews.add(f.preview(i % 2 == 0 ? BUYER : OTHER, l.id(), 1));
            var pool = Executors.newFixedThreadPool(8);
            var wins = new AtomicInteger();
            var unexpected = new ConcurrentLinkedQueue<Throwable>();
            try {
                var futures = new ArrayList<Future<?>>();
                for (var q : previews)
                    futures.add(pool.submit(() -> {
                        try {
                            f.checkout.place(new Actor(q.ownerId()), UUID.randomUUID().toString(),
                                    new ScalarRequests.PlaceOrder(q.id()));
                            wins.incrementAndGet();
                        } catch (BusinessException ex) {
                            if (!ex.code().equals("OUT_OF_STOCK"))
                                unexpected.add(ex);
                        }
                    }));
                for (var task : futures)
                    task.get(10, TimeUnit.SECONDS);
            } catch (Exception e) {
                throw new RuntimeException(e);
            } finally {
                pool.shutdownNow();
            }
            eq(wins.get(), 1);
            yes(unexpected.isEmpty());
            eq(f.count(TradeOrder.class), 1L);
        });
        test("T015 stale_listing_content_review_rejected", f -> {
            var o = f.offer(1, 1, 10);
            var n = f.listings.reprice(SELLER, f.key(),
                    new Commands.Reprice(o.id(), o.version(), 1, 1, List.of(new WholesaleOffer.Tier(1, 1500))));
            reject("CONTENT_VERSION_CONFLICT", () -> f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(o.id(), 0, true, "审核")));
            eq(n.version(), 1L);
        });
        test("T016 expired_clearance_not_purchasable", f -> {
            var l = f.lot("PIECE", 3);
            f.time.add(86401);
            reject("LISTING_EXPIRED", () -> f.preview(BUYER, l.id(), 1));
        });
        test("T017 quotation_bound_to_buyer", f -> {
            var l = f.lot("PIECE", 5);
            var q = f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(l.id(), 2, "询价"));
            q = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(q.id(), 15000, f.time.instant().plusSeconds(60)));
            q = f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(q.id()));
            String id = q.id();
            reject("QUOTE_NOT_OWNED", () -> f.checkout.preview(OTHER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(l.id(), 2, id)), delivery("SHIP"))));
        });
        test("T018 expired_quotation_rejected", f -> {
            var l = f.lot("PIECE", 5);
            var q = f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(l.id(), 2, "询价"));
            q = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(q.id(), 15000, f.time.instant().plusSeconds(60)));
            String id = q.id();
            f.time.add(60);
            reject("QUOTE_EXPIRED_OR_UNAVAILABLE",
                    () -> f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(id)));
        });
        test("T019 quotation_quantity_must_match", f -> {
            var l = f.lot("PIECE", 5);
            var q = f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(l.id(), 2, "询价"));
            q = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(q.id(), 15000, f.time.instant().plusSeconds(60)));
            q = f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(q.id()));
            String id = q.id();
            reject("QUOTE_SCOPE_MISMATCH", () -> f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(l.id(), 1, id)), delivery("SHIP"))));
        });
        test("T020 accepted_quote_does_not_lock_stock", f -> {
            var l = f.lot("PIECE", 5);
            var q = f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(l.id(), 2, "询价"));
            q = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(q.id(), 15000, f.time.instant().plusSeconds(60)));
            f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(q.id()));
            eq(f.get(InventoryItem.class, l.id()).reserved(), 0);
        });
        test("T021 quotation_consumed_once", f -> {
            var l = f.lot("PIECE", 5);
            var q = f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(l.id(), 2, "询价"));
            q = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(q.id(), 15000, f.time.instant().plusSeconds(60)));
            q = f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(q.id()));
            var preview = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(l.id(), 2, q.id())), delivery("SHIP")));
            f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(preview.id()));
            eq(f.get(Quotation.class, q.id()).state(), "CONSUMED");
            reject("CHECKOUT_CHANGED_REPREVIEW",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(preview.id())));
        });
        test("T022 viewing_appointment_no_inventory_effect", f -> {
            var l = f.lot("TAKE_ALL", 5);
            f.appointments.appointment(BUYER, f.key(),
                    new ScalarRequests.AppointmentCreate(l.id(), f.time.instant().plusSeconds(60), "看货"));
            eq(f.get(InventoryItem.class, l.id()).reserved(), 0);
        });
        test("T023 published_suspension_invalidates_checkout", f -> {
            var o = f.offer(1, 1, 5);
            var q = f.preview(BUYER, o.id(), 1);
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(o.id(), "调整"));
            reject("CHECKOUT_CHANGED_REPREVIEW",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id())));
        });
        test("T024 repricing_invalidates_checkout", f -> {
            var o = f.offer(1, 1, 5);
            var q = f.preview(BUYER, o.id(), 1);
            f.listings.reprice(SELLER, f.key(),
                    new Commands.Reprice(o.id(), 0, 1, 1, List.of(new WholesaleOffer.Tier(1, 2000))));
            reject("CHECKOUT_CHANGED_REPREVIEW",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id())));
        });
        test("T025 cart_version_conflict", f -> {
            var o = f.offer(1, 1, 5);
            f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(o.id(), 2, -1));
            reject("VERSION_CONFLICT", () -> f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(o.id(), 3, -1)));
            eq(f.query.cart(BUYER).items().get(0).quantity(), 2);
        });
        test("T026 sku_minimum_step", f -> {
            var o = f.offer(20, 10, 100);
            reject("INVALID_PURCHASE_STEP", () -> f.preview(BUYER, o.id(), 25));
            eq(f.preview(BUYER, o.id(), 30).goodsCents(), 30000L);
        });
        test("T027 separate_step_one_tier_49_50", f -> {
            var o = f.offer(1, 1, 200);
            eq(f.preview(BUYER, o.id(), 49).goodsCents(), 49000L);
            eq(f.preview(BUYER, o.id(), 50).goodsCents(), 47500L);
        });
        test("T028 mixed_explicit_waiver", f -> {
            var p = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 20, true, "件"));
            var x = f.offer(20, 10, 100, p.id(), "件");
            var y = f.offer(20, 10, 100, p.id(), "件");
            var q = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(
                            List.of(new Commands.Selection(x.id(), 10, ""), new Commands.Selection(y.id(), 10, "")),
                            delivery("SHIP")));
            eq(q.goodsCents(), 20000L);
            reject("INVALID_PURCHASE_STEP",
                    () -> f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                            List.of(new Commands.Selection(x.id(), 15, ""), new Commands.Selection(y.id(), 15, "")),
                            delivery("SHIP"))));
        });
        test("T029 mixed_units_not_added", f -> {
            var p = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 2, true, "件"));
            f.offer(1, 1, 100, p.id(), "件");
            reject("MIXED_UNIT_MISMATCH", () -> f.offer(1, 1, 100, p.id(), "箱"));
        });
        test("T030 mixed_amount_excludes_freight", f -> {
            var p = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "AMOUNT", 1100, true, ""));
            var x = f.offer(1, 1, 100, p.id(), "件");
            reject("MIXED_THRESHOLD_NOT_MET", () -> f.preview(BUYER, x.id(), 1));
        });
        test("T031 cross_scene_rejected", f -> {
            var x = f.lot("PIECE", 5);
            var y = f.offer(1, 1, 10);
            reject("ONE_SCENE_PER_ORDER",
                    () -> f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                            List.of(new Commands.Selection(x.id(), 1, ""), new Commands.Selection(y.id(), 1, "")),
                            delivery("SHIP"))));
        });
        test("T032 duplicate_selection_rejected", f -> {
            var x = f.offer(1, 1, 10);
            reject("DUPLICATE_SELECTION",
                    () -> f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                            List.of(new Commands.Selection(x.id(), 1, ""), new Commands.Selection(x.id(), 1, "")),
                            delivery("SHIP"))));
        });
        test("T033 checkout_snapshot_is_server_price", f -> {
            var x = f.offer(1, 1, 10);
            var o = f.order(x.id(), 2);
            eq(o.totalCents(), 2300L);
            yes(o.lines().get(0).disclosureSnapshot().contains("tiers"));
        });
        test("T034 idempotent_order_same_key_same_result", f -> {
            var x = f.offer(1, 1, 10);
            var q = f.preview(BUYER, x.id(), 2);
            String k = f.key();
            var o = f.checkout.place(BUYER, k, new ScalarRequests.PlaceOrder(q.id()));
            var again = f.checkout.place(BUYER, k, new ScalarRequests.PlaceOrder(q.id()));
            eq(o, again);
            eq(f.count(TradeOrder.class), 1L);
        });
        test("T035 idempotency_different_content_conflict", f -> {
            var x = f.offer(1, 1, 10);
            var q = f.preview(BUYER, x.id(), 2);
            var q2 = f.preview(BUYER, x.id(), 1);
            String k = f.key();
            f.checkout.place(BUYER, k, new ScalarRequests.PlaceOrder(q.id()));
            reject("IDEMPOTENCY_CONFLICT", () -> f.checkout.place(BUYER, k, new ScalarRequests.PlaceOrder(q2.id())));
        });
        test("T036 preview_cannot_create_multiple_orders", f -> {
            var x = f.offer(1, 1, 10);
            var q = f.preview(BUYER, x.id(), 2);
            f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            reject("UNIQUE_CLAIM_CONFLICT",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id())));
            eq(f.count(TradeOrder.class), 1L);
        });
        test("T037 transaction_rolls_back_all_stock_lines", f -> {
            var a = f.offer(1, 1, 10);
            var b = f.offer(1, 1, 10);
            var q = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(
                            List.of(new Commands.Selection(a.id(), 2, ""), new Commands.Selection(b.id(), 2, "")),
                            delivery("SHIP")));
            var targets = q.lines().stream().sorted(Comparator.comparing(OrderLine::stockId)).toList();
            String last = targets.get(1).stockId();
            f.inventory.stock(SELLER, f.key(), new ScalarRequests.StockAdjust(last, 0, -10, "盘点"));
            long events = f.count(OutboxEvent.class);
            reject("OUT_OF_STOCK", () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id())));
            eq(f.get(InventoryItem.class, targets.get(0).stockId()).reserved(), 0);
            eq(f.count(TradeOrder.class), 0L);
            eq(f.count(OutboxEvent.class), events);
        });
        test("T038 cannot_remove_reserved_inventory", f -> {
            var x = f.offer(1, 1, 10);
            f.order(x.id(), 5);
            var stock = f.get(InventoryItem.class, x.id());
            reject("CANNOT_REMOVE_RESERVED_STOCK", () -> f.inventory.stock(SELLER, f.key(),
                    new ScalarRequests.StockAdjust(x.id(), stock.version(), -6, "盘点")));
        });
        test("T039 explicit_persisted_version_can_jump", f -> {
            var x = f.offer(1, 1, 10);
            f.db.transact(tx -> {
                var old = tx.get(InventoryItem.class, x.id());
                var next = old.reserve(1).release(1);
                tx.save(next, old.version());
                return null;
            });
            eq(f.get(InventoryItem.class, x.id()).version(), 2L);
            f.inventory.stock(SELLER, f.key(), new ScalarRequests.StockAdjust(x.id(), 2, 1, "补货"));
            eq(f.get(InventoryItem.class, x.id()).version(), 3L);
        });
        test("T040 stale_expected_version_rejected", f -> {
            var x = f.offer(1, 1, 10);
            var stale = f.get(InventoryItem.class, x.id());
            f.inventory.stock(SELLER, f.key(), new ScalarRequests.StockAdjust(x.id(), 0, 1, "补货"));
            reject("VERSION_CONFLICT", () -> f.db.transact(tx -> {
                tx.save(stale.reserve(1), stale.version());
                return null;
            }));
        });
        test("T041 voucher_upload_not_paid", f -> {
            f.makeSelfOperated();
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "BANK"));
            var e = f.proof(BUYER, "PAYMENT");
            f.pay.voucher(BUYER, f.key(), new ScalarRequests.VoucherSubmit(p.id(), List.of(e.id()), "转账凭证"));
            eq(f.get(TradeOrder.class, o.id()).paymentState(), "UNPAID");
        });
        test("T042 non_finance_cannot_confirm_bank", f -> {
            f.makeSelfOperated();
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "BANK"));
            var v = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "转账"));
            reject("FORBIDDEN", () -> f.pay.verifyBank(BUYER, f.key(),
                    new ScalarRequests.BankVerify(v.id(), true, "ref", p.amountCents(), p.payeeRef(),
                            f.time.instant())));
        });
        test("T043 wrong_payment_amount_no_effect", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "TEST"));
            reject("PAYMENT_FACT_MISMATCH", () -> f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(p.id(), 1, p.payeeRef(), "ref")));
            eq(f.get(PaymentOrder.class, p.id()).state(), "PENDING");
        });
        test("payment_capture_deadline_and_late_reversal", PaymentReservationVerification::deadlineAndReversal);
        test("payment_capture_second_line_failure_rolls_back", PaymentReservationVerification::secondLineFailure);
        test("T044 duplicate_payment_fact_one_capture", f -> {
            var x = f.offer(1, 1, 5);
            var o = f.order(x.id(), 1);
            var p = f.paid(o);
            f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(p.id(), p.amountCents(), p.payeeRef(), p.providerTradeNo()));
            eq(f.get(InventoryItem.class, x.id()).sold(), 1);
        });
        test("T045 provider_reference_cannot_pay_two_orders", f -> {
            var x = f.offer(1, 1, 5);
            var o = f.order(x.id(), 1);
            var p = f.paid(o);
            var o2 = f.order(x.id(), 1);
            var p2 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o2.id(), "TEST"));
            reject("UNIQUE_CLAIM_CONFLICT", () -> f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(p2.id(), p2.amountCents(), p2.payeeRef(), p.providerTradeNo())));
        });
        test("T046 timeout_without_payment_releases", f -> {
            var x = f.lot("TAKE_ALL", 5);
            var o = f.order(x.id(), 1);
            f.time.add(1801);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, o.id()).state(), "CANCELLED");
            eq(f.get(InventoryItem.class, x.id()).available(), 1);
        });
        test("T047 unknown_bank_payment_must_not_release", f -> {
            f.makeSelfOperated();
            var x = f.offer(1, 1, 5);
            var o = f.order(x.id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "BANK"));
            var ev = f.proof(BUYER, "PAYMENT");
            f.pay.voucher(BUYER, f.key(), new ScalarRequests.VoucherSubmit(p.id(), List.of(ev.id()), "已打款待核验水单"));
            f.time.add(1801);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, o.id()).state(), "PENDING_PAYMENT");
            f.time.add(f.s.settings.bankReservationTtl().toSeconds());
            f.jobs.expire();
            eq(f.get(TradeOrder.class, o.id()).state(), "CLOSING");
            eq(f.get(InventoryItem.class, x.id()).reserved(), 1);
        });
        test("T048 finance_checked_bank_close_releases", f -> {
            f.makeSelfOperated();
            var x = f.offer(1, 1, 5);
            var o = f.order(x.id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "BANK"));
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o.id()));
            f.pay.confirmUnpaid(FINANCE, f.key(), new ScalarRequests.CloseUnpaid(o.id(), p.id(), "银行未到账核查记录"));
            eq(f.get(InventoryItem.class, x.id()).reserved(), 0);
        });
        test("T049 late_payment_never_steals_new_reservation", f -> {
            var x = f.lot("TAKE_ALL", 5);
            var o = f.order(x.id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            var q = f.preview(OTHER, x.id(), 1);
            var newer = f.checkout.place(OTHER, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(p.id(), p.amountCents(), p.payeeRef(), "late"));
            eq(f.get(TradeOrder.class, o.id()).state(), "PAYMENT_EXCEPTION");
            eq(f.get(TradeOrder.class, newer.id()).state(), "PENDING_PAYMENT");
            eq(f.get(InventoryItem.class, x.id()).reserved(), 1);
        });
        test("T050 late_payment_full_reversal", f -> {
            var x = f.lot("TAKE_ALL", 5);
            var o = f.order(x.id(), 1);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(p.id(), p.amountCents(), p.payeeRef(), "late"));
            var refund = f.after.resolveLatePayment(FINANCE, f.key(),
                    new ScalarRequests.LatePaymentRefund(o.id(), "迟到到账全额冲正"));
            reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(refund.id(), "late-refund-self", refund.amountCents())));
            f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(refund.id(), "late-refund", refund.amountCents()));
            eq(f.get(TradeOrder.class, o.id()).paymentState(), "REFUNDED_EXCEPTION");
            eq(f.get(InventoryItem.class, x.id()).available(), 1);
        });
        test("T051 other_user_cannot_ship", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(o);
            reject("FORBIDDEN", () -> f.fulfill.ship(OTHER, f.key(),
                    new ScalarRequests.Ship(o.id(), Map.of(o.lines().get(0).lineId(), 1), "carrier", "track", null,
                            null)));
        });
        test("T052 overship_rejected", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(o);
            reject("OVERSHIP", () -> f.ship(o, 2));
        });
        test("T053 repeated_cumulative_receipt_no_double_count", f -> {
            var o = f.order(f.offer(1, 1, 10).id(), 6);
            f.paid(o);
            var ship = f.ship(o, 6);
            var c = new ScalarRequests.Receive(ship.id(), Map.of(o.lines().get(0).lineId(), 3));
            f.fulfill.receive(BUYER, f.key(), c);
            f.fulfill.receive(BUYER, f.key(), c);
            eq(f.get(TradeOrder.class, o.id()).received().get(o.lines().get(0).lineId()), 3);
        });
        test("T054 receipt_cannot_go_backwards", f -> {
            var o = f.order(f.offer(1, 1, 10).id(), 6);
            f.paid(o);
            var ship = f.ship(o, 6);
            f.fulfill.receive(BUYER, f.key(),
                    new ScalarRequests.Receive(ship.id(), Map.of(o.lines().get(0).lineId(), 3)));
            reject("INVALID_RECEIPT_QUANTITY", () -> f.fulfill.receive(BUYER, f.key(),
                    new ScalarRequests.Receive(ship.id(), Map.of(o.lines().get(0).lineId(), 2))));
        });
        test("T055 receipt_wrong_line_rejected", f -> {
            var o = f.order(f.offer(1, 1, 10).id(), 6);
            f.paid(o);
            var ship = f.ship(o, 6);
            reject("INVALID_SHIPMENT_LINE",
                    () -> f.fulfill.receive(BUYER, f.key(),
                            new ScalarRequests.Receive(ship.id(), Map.of("unknown", 1))));
        });
        test("T056 pickup_code_wrong_rejected", f -> {
            var x = f.lot("TAKE_ALL", 5);
            var q = f.previewPickup(x.id(), 1);
            var o = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            f.paid(o);
            var ship = f.ship(o, 1);
            reject("INVALID_PICKUP_CODE",
                    () -> f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(ship.id(), "invalid")));
        });
        test("T057 pickup_one_time_different_request_keys", f -> {
            var q = f.previewPickup(f.lot("TAKE_ALL", 5).id(), 1);
            var o = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            f.paid(o);
            var ship = f.ship(o, 1);
            String code = f.fulfill.pickupCode(BUYER, ship.id()), key = f.key();
            var c = new ScalarRequests.Pickup(ship.id(), code);
            var first = f.fulfill.pickup(SELLER, key, c);
            eq(first, f.fulfill.pickup(SELLER, key, c));
            reject("PICKUP_ALREADY_USED_OR_UNAVAILABLE", () -> f.fulfill.pickup(SELLER, f.key(), c));
        });
        test("T058 expired_pickup_code", f -> {
            var q = f.previewPickup(f.lot("TAKE_ALL", 5).id(), 1);
            var o = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            f.paid(o);
            var ship = f.ship(o, 1);
            String code = f.fulfill.pickupCode(BUYER, ship.id());
            f.time.add(3601);
            reject("PICKUP_CODE_EXPIRED",
                    () -> f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(ship.id(), code)));
        });
        test("T059 refund_held_quantity_blocks_second_application", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            f.refund(o, 2);
            reject("REFUND_QUANTITY_EXCEEDED", () -> f.refund(o, 1));
        });
        test("T060 withdrawn_refund_releases_budget", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            var as = f.refund(o, 2);
            f.after.withdraw(BUYER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            eq(f.get(TradeOrder.class, o.id()).refundBudget().held(), 0L);
            f.refund(o, 2);
        });
        test("T061 disputed_case_requires_platform_support", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            var as = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), false, "不同意"));
            f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(as.id(), "请求平台处理"));
            reject("FORBIDDEN",
                    () -> f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "自己仲裁")));
            f.after.review(SUPPORT, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "平台依据证据支持"));
        });
        test("T062 approval_is_not_refund_receipt", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            var p = f.paid(o);
            var as = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            eq(refund.state(), "REQUESTED");
            eq(f.get(PaymentOrder.class, p.id()).refundedCents(), 0L);
        });
        test("T063 refund_duplicate_external_receipt_once", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            var p = f.paid(o);
            var as = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            var c = new ScalarRequests.RefundConfirm(refund.id(), "refund-reference", refund.amountCents());
            f.after.confirmRefund(FINANCE, f.key(), c);
            f.after.confirmRefund(FINANCE, f.key(), c);
            eq(f.get(PaymentOrder.class, p.id()).refundedCents(), 1000L);
        });
        test("T064 refund_does_not_restock", f -> {
            var x = f.offer(1, 1, 5);
            var o = f.order(x.id(), 2);
            f.paid(o);
            var as = f.refund(o, 2);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(refund.id(), "ref", refund.amountCents()));
            eq(f.get(InventoryItem.class, x.id()).onHand(), 3);
        });
        test("T065 return_requires_actual_receipt", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            var e = f.proof(BUYER, "AFTERSALES");
            reject("RETURN_QUANTITY_EXCEEDS_RECEIPT",
                    () -> f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(o.id(), "RETURN_REFUND",
                            Map.of(o.lines().get(0).lineId(), 1), false, "退货", List.of(e.id()))));
        });
        test("T066 return_refund_requires_inspection", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            var ship = f.ship(o, 2);
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(ship.id(), ship.quantities()));
            var e = f.proof(BUYER, "AFTERSALES");
            var as = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(o.id(), "RETURN_REFUND",
                    Map.of(o.lines().get(0).lineId(), 1), false, "退货", List.of(e.id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意退货"));
            reject("AFTERSALES_NOT_APPROVED",
                    () -> f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id())));
            f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(as.id(), "物流", "return-track"));
            f.after.inspect(SELLER, f.key(), new ScalarRequests.ReturnInspect(as.id(), "收到退货实物"));
            f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
        });
        test("T067 active_refund_blocks_new_shipment", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            f.refund(o, 1);
            reject("AFTERSALES_BLOCKS_NEW_SHIPMENT", () -> f.ship(o, 1));
        });
        test("T068 merchant_suspension_does_not_block_existing_fulfillment", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            f.paid(o);
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "暂停新交易"));
            f.ship(o, 2);
            eq(f.get(TradeOrder.class, o.id()).fulfillmentState(), "SHIPPED");
        });
        test("T069 private_order_other_buyer_rejected", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "orders", o.id()));
        });
        test("T070 merchant_member_permission_revocation_immediate", f -> {
            var x = f.offer(1, 1, 5);
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), OTHER.userId(), Set.of("CATALOG")));
            f.inventory.stock(OTHER, f.key(), new ScalarRequests.StockAdjust(x.id(), 0, 1, "补货"));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), OTHER.userId(), Set.of()));
            reject("FORBIDDEN",
                    () -> f.inventory.stock(OTHER, f.key(), new ScalarRequests.StockAdjust(x.id(), 1, 1, "补货")));
        });
        test("T092_dynamic_role_binding_scope_and_revoke", f -> {
            var x = f.offer(1, 1, 5);
            var role = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                            "MERCHANT_STOCK_EDITOR", "库存编辑", Set.of("merchant.inventory.adjust")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT", f.merchant.id(), true));
            f.inventory.stock(OTHER, f.key(), new ScalarRequests.StockAdjust(x.id(), 0, 1, "动态角色补货"));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT", f.merchant.id(),
                            false));
            var stock = f.get(InventoryItem.class, x.id());
            reject("FORBIDDEN", () -> f.inventory.stock(OTHER, f.key(),
                    new ScalarRequests.StockAdjust(x.id(), stock.version(), 1, "撤权后补货")));
        });
        test("T093_role_permissions_are_scope_checked", f -> {
            reject("FORBIDDEN",
                    () -> f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                            "BAD_PLATFORM_ROLE", "越权平台角色", Set.of("platform.catalog.manage"))));
            var role = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                    "PLATFORM_CATALOG_REVIEWER", "平台商品审核", Set.of("platform.catalog.manage")));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "PLATFORM", "", true));
        });
        test("T071 outbox_duplicate_dispatch_deduplicated", f -> {
            f.order(f.offer(1, 1, 5).id(), 1);
            f.jobs.dispatch();
            long first = f.count(InboxEntry.class);
            f.jobs.dispatch();
            eq(f.count(InboxEntry.class), first);
            yes(first > 0);
        });
        test("T072 outbox_failed_delivery_retries_without_inbox", f -> {
            var broken = new ReliabilityJobs(f.s, f.pay, e -> {
                throw new IllegalStateException("injected failure");
            });
            broken.dispatch();
            eq(f.count(InboxEntry.class), 0L);
            yes(f.db.transact(tx -> tx.query(OutboxEvent.class, Repository.Query.all())).stream()
                    .anyMatch(e -> e.attempts() > 0));
            f.time.add(10);
            f.jobs.dispatch();
            yes(f.count(InboxEntry.class) > 0);
        });
        test("T073 evidence_other_user_denied", f -> {
            var e = f.proof(BUYER, "PAYMENT");
            reject("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(OTHER, e.id()));
        });
        test("T074 evidence_mime_magic_mismatch", f -> reject("UNSUPPORTED_FILE_TYPE",
                () -> f.evidenceCases.upload(BUYER, f.key(),
                        new ScalarRequests.EvidenceUpload("image/jpeg", PNG, "PAYMENT"))));
        test("T075 reconciliation_matches_channel_facts", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            var p = f.paid(o);
            var r = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(f.merchant.id(), "测试对账来源",
                    List.of(new ScalarRequests.StatementRow(p.providerTradeNo(), p.amountCents(), 0))));
            yes(r.mismatches().isEmpty());
            var bad = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(f.merchant.id(), "不同金额",
                    List.of(new ScalarRequests.StatementRow(p.providerTradeNo(), 1, 0))));
            yes(!bad.mismatches().isEmpty());
        });
        test("T076 unimplemented_wechat_pay_fails_closed", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            reject("PAYMENT_CHANNEL_NOT_ENABLED",
                    () -> f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "WECHAT")));
        });
        check("T077 production_rejects_test_payment_configuration", () -> {
            try {
                new Settings(true, Set.of("GENERAL"), true, true, "approval", "category", Duration.ofMinutes(30),
                        Duration.ofMinutes(5), Duration.ofDays(7));
                throw new AssertionError("Expected gate failure");
            } catch (IllegalArgumentException expected) {
            }
        });
        test("T078 refund_cents_last_unit_remainder", f -> {
            var lines = List.of(new OrderLine("l", "li", "s", 0, "商品", 3, 100, "quote", "{}", ""));
            var one = RefundBudget.empty().reserve(lines, Map.of("l", 1), false, 0);
            var paid = one.budget().confirm(one.allocation());
            var two = paid.reserve(lines, Map.of("l", 2), false, 0);
            eq(one.allocation().total(), 33L);
            eq(two.allocation().total(), 67L);
            eq(two.budget().confirm(two.allocation()).refunded(), 100L);
        });
        test("T079 checkout_expiration_requires_repreview", f -> {
            var x = f.offer(1, 1, 5);
            var q = f.preview(BUYER, x.id(), 1);
            f.time.add(300);
            reject("CHECKOUT_QUOTE_EXPIRED",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id())));
        });
        check("T080 file_restart_keeps_order_cart_and_idempotency", () -> {
            try {
                Path path = Files.createTempDirectory("market-restart-").resolve("db.json");
                String orderId, offerId, cmdKey;
                ScalarRequests.PlaceOrder command;
                try (var f = new Fixture(new FileUnitOfWork(path, new RecordJsonCodec()))) {
                    var o = f.offer(1, 1, 10);
                    offerId = o.id();
                    f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(o.id(), 3, -1));
                    var q = f.preview(BUYER, o.id(), 2);
                    command = new ScalarRequests.PlaceOrder(q.id());
                    cmdKey = f.key();
                    orderId = f.checkout.place(BUYER, cmdKey, command).id();
                }
                try (var f = new Fixture(new FileUnitOfWork(path, new RecordJsonCodec()))) {
                    eq(f.get(TradeOrder.class, orderId).state(), "PENDING_PAYMENT");
                    eq(f.get(InventoryItem.class, offerId).reserved(), 2);
                    eq(f.query.cart(BUYER).items().get(0).quantity(), 3);
                    eq(f.checkout.place(BUYER, cmdKey, command).id(), orderId);
                }
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        check("T081 corrupt_file_never_silently_reset", () -> {
            try {
                Path path = Files.createTempDirectory("market-corrupt-").resolve("db.json");
                Files.writeString(path, "not-json");
                try {
                    new FileUnitOfWork(path, new RecordJsonCodec());
                    throw new AssertionError("corruption accepted");
                } catch (IllegalStateException expected) {
                }
                eq(Files.readString(path), "not-json");
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        check("T082 single_process_file_lock", () -> {
            try {
                Path path = Files.createTempDirectory("market-lock-").resolve("db.json");
                try (var first = new FileUnitOfWork(path, new RecordJsonCodec())) {
                    try {
                        new FileUnitOfWork(path, new RecordJsonCodec());
                        throw new AssertionError("second process permitted");
                    } catch (IllegalStateException expected) {
                    }
                }
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        test("T083 plaintext_credentials_not_in_user_query", f -> {
            var result = f.query.me(BUYER);
            yes(!result.containsKey("passwordHash") && !result.containsKey("openId"));
        });
        test("T084 clearance_cannot_replenish_sold_physical_lot", f -> {
            var x = f.lot("TAKE_ALL", 12);
            var order = f.order(x.id(), 1);
            f.paid(order);
            var stock = f.get(InventoryItem.class, x.id());
            reject("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                    new ScalarRequests.StockAdjust(x.id(), stock.version(), 1, "试图重新卖同批资产")));
        });
        test("T085_product_proof_cannot_be_private_license", f -> {
            var lot = f.lot("PIECE", 2);
            var license = f.proof(SELLER, "QUALIFICATION");
            var d = lot.disclosure();
            var bad = new Disclosure(d.condition(), d.defects(), d.manufactureYear(), d.publicLocation(),
                    List.of(license.id()), d.handoverTerms(), d.afterSalesTerms(), d.policyVersion());
            reject("WRONG_EVIDENCE_PURPOSE",
                    () -> f.listings.clearance(SELLER, f.key(),
                            new Commands.ClearanceCreate(f.merchant.id(), "不能公开营业资料", "EQUIPMENT", "PIECE",
                                    List.of(new ClearanceLot.AssetLine(f.key(), "资产", 1, "件")), 1000, false, bad,
                                    Set.of(DeliveryMethod.SHIP), 0, lot.expiresAt())));
        });
        test("T086_full_goods_refund_closes_fulfillment_without_freight", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(o);
            var a = f.refund(o, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(a.id(), true, "核实"));
            var r = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(a.id()));
            reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(r.id(), "refund-all-goods-self", r.amountCents())));
            f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(r.id(), "refund-all-goods", r.amountCents()));
            eq(f.get(TradeOrder.class, o.id()).state(), "COMPLETED");
        });
        test("T087_appeal_window_starts_at_rejection", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(o);
            var a = f.refund(o, 1);
            f.time.add(9 * 86400);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(a.id(), false, "不同意"));
            var d = f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(a.id(), "请求平台处理"));
            eq(d.state(), "DISPUTED");
        });
        test("T088_clearance_revise_requires_suspend_and_new_review", f -> {
            var lot = f.lot("PIECE", 4);
            var c = new Commands.ClearanceRevise(lot.id(), lot.version(), "修正瑕疵说明", 900, true, lot.disclosure(),
                    lot.deliveryMethods(), lot.deliveryFeeCents(), lot.expiresAt());
            reject("SUSPEND_BEFORE_REVISION", () -> f.listings.reviseClearance(SELLER, f.key(), c));
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(lot.id(), "补全披露"));
            var n = f.listings.reviseClearance(SELLER, f.key(), c);
            eq(n.version(), 1L);
            eq(f.get(Listing.class, lot.id()).state(), "PENDING_REVIEW");
            eq(n.assets(), lot.assets());
        });
        test("T089_clearance_reserved_batch_cannot_revise", f -> {
            var lot = f.lot("TAKE_ALL", 2);
            f.order(lot.id(), 1);
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(lot.id(), "修改"));
            reject("RESERVED_LOT_CANNOT_CHANGE",
                    () -> f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(lot.id(), 0, "修改",
                            900, true, lot.disclosure(), lot.deliveryMethods(), 0, lot.expiresAt())));
        });
        test("T090_order_snapshot_photo_survives_unpublish", f -> {
            var lot = f.lot("PIECE", 3);
            var order = f.order(lot.id(), 1);
            String image = lot.disclosure().images().get(0);
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(lot.id(), "下架商品但保留合同证据"));
            eq(f.evidenceCases.orderProductEvidence(BUYER, order.id(), image).id(), image);
            reject("NOT_FOUND", () -> f.evidenceCases.orderProductEvidence(OTHER, order.id(), image));
        });
        test("T091_order_media_rejects_unrelated_private_proof", f -> {
            var lot = f.lot("PIECE", 3);
            var order = f.order(lot.id(), 1);
            String proof = f.proof(SELLER, "QUALIFICATION").id();
            reject("NOT_FOUND", () -> f.evidenceCases.orderProductEvidence(BUYER, order.id(), proof));
        });
        test("T094_dynamic_merchant_least_privilege_and_cross_merchant_isolation", f -> {
            var x = f.offer(1, 1, 5);
            var order = f.order(x.id(), 1);
            f.paid(order);
            var role = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                            "ONLY_STOCK_ADJUST", "仅库存调整", Set.of("merchant.inventory.adjust")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "MERCHANT", f.merchant.id(), true));
            var inv = f.query.resource(OTHER, "inventory", x.id());
            eq(inv.id(), x.id());
            f.inventory.stock(OTHER, f.key(), new ScalarRequests.StockAdjust(x.id(), inv.version(), 2, "授权库存调整"));
            reject("FORBIDDEN", () -> f.listings.reprice(OTHER, f.key(),
                    new Commands.Reprice(x.id(), x.version(), 1, 1, List.of(new WholesaleOffer.Tier(1, 1200)))));
            reject("FORBIDDEN", () -> f.fulfill.ship(OTHER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(order.lines().get(0).lineId(), 1), "物流", "单号", null,
                            null)));
            reject("FORBIDDEN", () -> f.query.list(OTHER, "orders", "merchant", f.merchant.id(), null, null));
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "orders", order.id()));
            var bProof = f.proof(BUYER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(BUYER, f.key(),
                    new ScalarRequests.MerchantApply("第二家独立商家", bProof.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "审核通过", "payee-2"));
            var bImg = f.proof(BUYER, "PRODUCT");
            var y = f.listings.wholesale(BUYER, f.key(),
                    new Commands.WholesaleCreate(m2.id(), "spu-b", "sku-b", "他店商品", "GENERAL", "件", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 800)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                            List.of(bImg.id()), 5));
            String m2Id = m2.id();
            reject("FORBIDDEN",
                    () -> f.inventory.stock(OTHER, f.key(), new ScalarRequests.StockAdjust(y.id(), 0, 1, "跨店越权调库存")));
            reject("FORBIDDEN", () -> f.query.list(OTHER, "inventory", "merchant", m2Id, null, null));
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "inventory", y.id()));
        });
        test("T095_dynamic_platform_role_scene_isolation_and_role_disable", f -> {
            var role = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                    "CLEARANCE_REVIEW_ONLY", "清仓专项审核", Set.of("platform.clearance.review")));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), role.id(), "PLATFORM", "", true));
            var img = f.proof(SELLER, "PRODUCT");
            var disc = new Disclosure("USED_EQUIPMENT", "如实披露划痕", 2021, "测试城市", List.of(img.id()), "交付条款", "售后条款",
                    "v2.1");
            var lot1 = f.listings.clearance(SELLER, f.key(),
                    new Commands.ClearanceCreate(f.merchant.id(), "待审清仓1", "EQUIPMENT", "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "货架", 2, "件")), 5000, false, disc,
                            Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400)));
            var off1 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-p", "sku-p", "待审批发1", "GENERAL", "件", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                            List.of(img.id()), 10));
            eq(f.listings.reviewListing(OTHER, f.key(),
                    new ScalarRequests.ListingReview(lot1.id(), lot1.version(), true, "动态清仓审核通过")).state(),
                    "PUBLISHED");
            reject("FORBIDDEN", () -> f.listings.reviewListing(OTHER, f.key(),
                    new ScalarRequests.ListingReview(off1.id(), off1.version(), true, "越权审核批发")));
            reject("FORBIDDEN",
                    () -> f.listings.suspendListing(OTHER, f.key(),
                            new ScalarRequests.ListingSuspend(lot1.id(), "无下架管理权")));
            f.authorization.update(ADMIN, f.key(),
                    new ScalarRequests.RoleUpdate(role.id(), "清仓专项审核(停用)", Set.of("platform.clearance.review"), false));
            var lot2 = f.listings.clearance(SELLER, f.key(),
                    new Commands.ClearanceCreate(f.merchant.id(), "待审清仓2", "EQUIPMENT", "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "推车", 2, "件")), 5000, false, disc,
                            Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400)));
            reject("FORBIDDEN", () -> f.listings.reviewListing(OTHER, f.key(),
                    new ScalarRequests.ListingReview(lot2.id(), lot2.version(), true, "停用角色后审核")));
        });
        test("T096_reviewer_cannot_approve_merchant_where_dynamic_member", f -> {
            var mRole = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                            "MERCHANT_ORDER_VIEWER", "订单查看", Set.of("merchant.order.read")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(REVIEWER.userId(), mRole.id(), "MERCHANT", f.merchant.id(),
                            true));
            var img = f.proof(SELLER, "PRODUCT");
            var off = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-s", "sku-s", "自审测试商品", "GENERAL", "件", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                            List.of(img.id()), 5));
            reject("SELF_APPROVAL_FORBIDDEN", () -> f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(off.id(), off.version(), true, "禁止审核所属商家商品")));
            reject("SELF_APPROVAL_FORBIDDEN", () -> f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "禁止处置所属商家")));
            var bProof = f.proof(BUYER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(BUYER, f.key(),
                    new ScalarRequests.MerchantApply("关联审核员申请商家", bProof.id(), Set.of("GENERAL")));
            var m2Role = f.authorization.create(BUYER, f.key(), new ScalarRequests.RoleCreate("MERCHANT", m2.id(),
                    "APPLICANT_STAFF", "准入前成员", Set.of("merchant.order.read")));
            f.authorization.bind(BUYER, f.key(),
                    new ScalarRequests.RoleBindingChange(REVIEWER.userId(), m2Role.id(), "MERCHANT", m2.id(), true));
            reject("SELF_APPROVAL_FORBIDDEN", () -> f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "禁止审核所属商家准入", "payee-x")));
        });
        test("T097_me_endpoint_reflects_dynamic_roles_and_revocation", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(o);
            var mRole = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                            "MERCHANT_SHIPPER", "发货专员", Set.of("merchant.order.ship")));
            var pRole = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                    "PLATFORM_ORDER_AUDITOR", "平台订单巡检", Set.of("platform.order.read")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), mRole.id(), "MERCHANT", f.merchant.id(),
                            true));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), pRole.id(), "PLATFORM", "", true));
            var me = f.query.me(OTHER);
            eq(me.get("platformRoles"), Set.of("PLATFORM_ORDER_AUDITOR"));
            eq(me.get("permissions"), Set.of("platform.order.read"));
            @SuppressWarnings("unchecked")
            var merchants = (List<Map<String, Object>>) me.get("merchants");
            eq(merchants.size(), 1);
            eq(merchants.get(0).get("id"), f.merchant.id());
            eq(merchants.get(0).get("permissions"), Set.of("merchant.order.ship"));
            f.fulfill.ship(OTHER, f.key(),
                    new ScalarRequests.Ship(o.id(), Map.of(o.lines().get(0).lineId(), 1), "顺丰", "SF001", null, null));
            eq(f.query.list(OTHER, "orders", "platform", null, null, null).items().size(), 1);
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), mRole.id(), "MERCHANT", f.merchant.id(),
                            false));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), pRole.id(), "PLATFORM", "", false));
            var revoked = f.query.me(OTHER);
            eq(revoked.get("platformRoles"), Set.of());
            eq(revoked.get("permissions"), Set.of());
            eq(((List<?>) revoked.get("merchants")).size(), 0);
        });
        test("T098_role_catalog_validation_and_scope_query_isolation", f -> {
            reject("UNKNOWN_PERMISSION_CODE",
                    () -> f.authorization.create(SELLER, f.key(),
                            new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                                    "BAD_CODE", "未知权限", Set.of("merchant.super.hack"))));
            reject("ROLE_PERMISSION_SCOPE_MISMATCH",
                    () -> f.authorization.create(SELLER, f.key(),
                            new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                                    "CROSS_SCOPE", "跨域权限", Set.of("platform.order.read"))));
            var mRole = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                            "MERCHANT_QUOTE_STAFF", "报价员", Set.of("merchant.quote.read", "merchant.quote.reply")));
            var pRole = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                    "PLATFORM_FINANCE_RECON", "对账员", Set.of("platform.reconciliation.read")));
            var platformRoles = f.query.list(ADMIN, "roles", "platform", null, null, null).items();
            yes(platformRoles.stream().anyMatch(r -> ((RoleDefinition) r).id().equals(pRole.id())));
            yes(platformRoles.stream().noneMatch(r -> ((RoleDefinition) r).id().equals(mRole.id())));
        });
        test("T099_read_only_uow_forbids_mutation", f -> {
            var x = f.offer(1, 1, 5);
            eq(f.db.readOnly(tx -> tx.get(InventoryItem.class, x.id()).available()), 5);
            try {
                f.db.readOnly(tx -> {
                    ((Repository) tx).save(new InventoryItem("bad", 0, f.merchant.id(), 1, 0, 0, true), -1);
                    return null;
                });
                throw new AssertionError("Expected read-only mutation failure");
            } catch (UnsupportedOperationException expected) {
            }
            try {
                f.db.readOnly(tx -> {
                    ((Repository) tx).claim("ns", "k", "owner");
                    return null;
                });
                throw new AssertionError("Expected read-only claim failure");
            } catch (UnsupportedOperationException expected) {
            }
        });
        test("T100_disabled_user_session_returns_403_and_unauthenticated_401", f -> {
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.evidenceCases, f.query,
                    f.jobs,
                    f.commands);
            var unauth = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/me", Map.of(),
                    Map.of("x-user-id", ADMIN.userId(), "x-role", "ADMIN", "x-workspace", "PLATFORM"), "",
                    "127.0.0.1"));
            eq(unauth.status(), 401);
            var reg = f.identity.register("temp_buyer_1", "Password123456!");
            var okResp = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/me", Map.of(),
                    Map.of("authorization", "Bearer " + reg.token()), "", "127.0.0.1"));
            eq(okResp.status(), 200);
            f.identity.changeStatus(ADMIN, f.key(), new ScalarRequests.UserStatusChange(reg.userId(), false, "风险冻结账号"));
            var disabledResp = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/me", Map.of(),
                    Map.of("authorization", "Bearer " + reg.token()), "", "127.0.0.1"));
            eq(disabledResp.status(), 403);
            reject("SELF_DISABLE_FORBIDDEN", () -> f.identity.changeStatus(ADMIN, f.key(),
                    new ScalarRequests.UserStatusChange(ADMIN.userId(), false, "不能禁用自身")));
            f.identity.changeStatus(ADMIN, f.key(), new ScalarRequests.UserStatusChange(reg.userId(), true, "人工复核解封"));
            eq(router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/me", Map.of(),
                    Map.of("authorization", "Bearer " + reg.token()), "", "127.0.0.1")).status(), 200);
        });
        test("T101_access_context_multi_merchant_and_spoofed_headers_ignored", f -> {
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.evidenceCases, f.query,
                    f.jobs,
                    f.commands);
            var u = f.identity.register("dual_identity", "Password123456!");
            Actor dual = new Actor(u.userId());
            var x = f.offer(1, 1, 5);
            var buyerOrder = f.checkout.place(dual, f.key(),
                    new ScalarRequests.PlaceOrder(f.preview(dual, x.id(), 1).id()));
            eq(buyerOrder.ownerId(), dual.userId());
            var spoofWrite = router.handle(
                    new com.yifulu.market.api.Transport.Request("POST", "/api/commands/inventory.adjust", Map.of(),
                            Map.of("authorization", "Bearer " + u.token(), "idempotency-key", f.key(), "x-merchant-id",
                                    f.merchant.id(), "x-workspace", "MERCHANT", "x-role", "OWNER"),
                            f.json.encode(new ScalarRequests.StockAdjust(x.id(), 1, 1, "伪造头调库存")), "127.0.0.1"));
            eq(spoofWrite.status(), 403);
            var bProof = f.proof(BUYER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(BUYER, f.key(),
                    new ScalarRequests.MerchantApply("第二家商行", bProof.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-m2"));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), dual.userId(), Set.of("CATALOG")));
            f.merchantCases.member(BUYER, f.key(),
                    new ScalarRequests.MemberChange(m2.id(), dual.userId(), Set.of("FULFILLMENT")));
            var ctx = f.db.readOnly(tx -> f.s.accessContext(tx, dual));
            eq(ctx.availableWorkspaces(), Set.of(WorkspaceType.BUYER, WorkspaceType.MERCHANT));
            yes(ctx.hasMerchantPermission(f.merchant.id(), "merchant.inventory.adjust"));
            yes(!ctx.hasMerchantPermission(m2.id(), "merchant.inventory.adjust"));
            yes(ctx.hasMerchantPermission(m2.id(), "merchant.order.ship"));
        });
        test("T102_audit_read_permission_and_monotonic_permission_revision", f -> {
            long r0 = f.db.readOnly(tx -> f.s.permissionRevision(tx, "PLATFORM", ""));
            var auditRole = f.authorization.create(ADMIN, f.key(), new ScalarRequests.RoleCreate("PLATFORM", "",
                    "PLATFORM_AUDITOR", "合规审计员", Set.of("platform.audit.read")));
            long r1 = f.db.readOnly(tx -> f.s.permissionRevision(tx, "PLATFORM", ""));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), auditRole.id(), "PLATFORM", "", true));
            long r2 = f.db.readOnly(tx -> f.s.permissionRevision(tx, "PLATFORM", ""));
            yes(r1 > r0 && r2 > r1);
            yes(!f.query.list(OTHER, "audit", "platform", null, null, null).items().isEmpty());
            reject("FORBIDDEN", () -> f.query.list(OTHER, "outbox", "platform", null, null, null));
            reject("FORBIDDEN", () -> f.authorization.create(OTHER, f.key(),
                    new ScalarRequests.RoleCreate("PLATFORM", "", "ESC_ROLE", "越权建角色", Set.of("platform.order.read"))));
            long mr0 = f.db.readOnly(tx -> f.s.permissionRevision(tx, "MERCHANT", f.merchant.id()));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), BUYER.userId(), Set.of("AFTERSALES")));
            long mr1 = f.db.readOnly(tx -> f.s.permissionRevision(tx, "MERCHANT", f.merchant.id()));
            yes(mr1 > mr0);
        });
        test("T103_controlled_category_dictionary_and_scene_enforcement", f -> {
            eq(f.query.categories(null).size(), 3);
            reject("FORBIDDEN", () -> f.merchantCases.saveCategory(SELLER, f.key(),
                    new Commands.CategorySave("FURNITURE", "商用家具", "", Set.of(MarketScene.CLEARANCE), 40, true)));
            f.merchantCases.saveCategory(REVIEWER, f.key(),
                    new Commands.CategorySave("FURNITURE", "商用家具", "", Set.of(MarketScene.CLEARANCE), 40, true));
            eq(f.query.categories("CLEARANCE").size(), 4);
            eq(f.query.categories("WHOLESALE").size(), 3);
            var bProof = f.proof(BUYER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(BUYER, f.key(),
                    new ScalarRequests.MerchantApply("家具清仓商", bProof.id(), Set.of("FURNITURE")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "审核家具资质", "payee-furn"));
            var img = f.proof(BUYER, "PRODUCT");
            String m2Id = m2.id();
            reject("CATEGORY_NOT_ALLOWED",
                    () -> f.listings.wholesale(BUYER, f.key(),
                            new Commands.WholesaleCreate(m2Id, "spu-f", "sku-f", "误发批发", "FURNITURE", "件", 1, 1,
                                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                                    List.of(img.id()), 5)));
            var disc = new Disclosure("USED_EQUIPMENT", "展厅样品九成新", 2024, "杭州", List.of(img.id()), "自提或物流", "按约定",
                    "v2.1");
            var lot = f.listings.clearance(BUYER, f.key(),
                    new Commands.ClearanceCreate(m2Id, "展厅办公桌清仓", "FURNITURE", "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "办公桌", 5, "张")), 20000, false, disc,
                            Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400)));
            eq(lot.category(), "FURNITURE");
            f.merchantCases.saveCategory(REVIEWER, f.key(),
                    new Commands.CategorySave("FURNITURE", "商用家具", "", Set.of(MarketScene.CLEARANCE), 40, false));
            reject("CATEGORY_NOT_ALLOWED", () -> f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("禁用类目新申请", f.proof(OTHER, "QUALIFICATION").id(),
                            Set.of("FURNITURE"))));
        });
        test("T104_storefront_profile_and_merchant_suspend_restore_lifecycle", f -> {
            var o = f.order(f.offer(1, 1, 5).id(), 1);
            f.paid(o);
            var logo = f.proof(SELLER, "PRODUCT");
            var sf = f.merchantCases.saveStorefront(SELLER, f.key(), new ScalarRequests.StorefrontSave(f.merchant.id(),
                    "华东优选清仓总仓", logo.id(), "专注商用冷链与货架清仓", "400-800-0001", "杭州余杭提货仓"));
            eq(sf.shopName(), "华东优选清仓总仓");
            var pubShop = f.query.shop(f.merchant.id());
            eq(pubShop.get("shopName"), "华东优选清仓总仓");
            yes(!pubShop.containsKey("qualificationRef") && !pubShop.containsKey("payeeRef"));
            reject("WRONG_EVIDENCE_PURPOSE",
                    () -> f.merchantCases.saveStorefront(SELLER, f.key(),
                            new ScalarRequests.StorefrontSave(f.merchant.id(),
                                    "坏Logo", f.proof(SELLER, "QUALIFICATION").id(), "简介", "", "")));
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "阶段性合规复检"));
            reject("NOT_FOUND", () -> f.query.shop(f.merchant.id()));
            var img = f.proof(SELLER, "PRODUCT");
            reject("MERCHANT_NOT_ACTIVE",
                    () -> f.listings.wholesale(SELLER, f.key(),
                            new Commands.WholesaleCreate(f.merchant.id(), "spu-x", "sku-x", "冻结期禁发", "GENERAL", "件", 1,
                                    1, List.of(new WholesaleOffer.Tier(1, 500)), "", Set.of(DeliveryMethod.SHIP), 0,
                                    "说明", List.of(img.id()), 5)));
            f.ship(o, 1);
            reject("FORBIDDEN", () -> f.merchantCases.restoreMerchant(SELLER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "商家不可自解封")));
            var restored = f.merchantCases.restoreMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "复检合格恢复经营"));
            eq(restored.state(), "ACTIVE");
            eq(f.query.shop(f.merchant.id()).get("shopName"), "华东优选清仓总仓");
        });
        test("T105_immutable_review_records_survive_resubmission_and_revision", f -> {
            var p1 = f.proof(OTHER, "QUALIFICATION");
            var m = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("初审商家", p1.id(), Set.of("GENERAL")));
            m = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m.id(), false, "初次资料模糊驳回", ""));
            var p2 = f.proof(OTHER, "QUALIFICATION");
            m = f.merchantCases.resubmitMerchant(OTHER, f.key(),
                    new ScalarRequests.MerchantResubmit(m.id(), p2.id(), Set.of("GENERAL", "PACKAGING")));
            m = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m.id(), true, "补充清晰资质通过", "payee-other"));
            String mId = m.id();
            var reviews = f.query.list(REVIEWER, "reviews", "platform", null, null, null).items().stream()
                    .map(r -> (ReviewRecord) r).filter(r -> r.targetId().equals(mId)).toList();
            eq(reviews.size(), 2);
            yes(reviews.stream().anyMatch(r -> r.decision().equals("REJECTED") && r.reason().equals("初次资料模糊驳回")
                    && r.snapshotJson().contains(p1.id())));
            yes(reviews.stream().anyMatch(r -> r.decision().equals("APPROVED") && r.snapshotJson().contains(p2.id())));
        });
        test("T106_clearance_ownership_year_nullable_and_quote_appointment_guards", f -> {
            var img = f.proof(SELLER, "PRODUCT");
            var disc = new Disclosure("NEW_OVERSTOCK", "包装箱轻微压痕，内部全新", null, "宁波北仑仓", List.of(img.id()), "仓库现场点交",
                    "不支持七天无理由，披露不符可申诉", "v2.1", "本公司自有尾货库存，无抵押查封");
            var lot = f.listings.clearance(SELLER, f.key(),
                    new Commands.ClearanceCreate(f.merchant.id(), "尾货周转筐清仓", "PACKAGING", "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "周转筐", 10, "个")), 3500, true, disc,
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 800,
                            f.time.instant().plusSeconds(86400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(lot.id(), lot.version(), true, "核验权属声明与现场图"));
            var detail = f.query.detail(lot.id());
            var pubDisc = (Disclosure) detail.get("disclosure");
            eq(pubDisc.manufactureYear(), null);
            eq(pubDisc.ownershipDeclaration(), "本公司自有尾货库存，无抵押查封");
            var qReq = f.quotations.requestQuote(BUYER, f.key(),
                    new ScalarRequests.QuoteRequest(lot.id(), 4, "买4个请求议价"));
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(lot.id(), "盘点暂停"));
            reject("LISTING_NOT_PUBLISHED", () -> f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(qReq.id(), 12000, f.time.instant().plusSeconds(3600))));
            reject("LISTING_NOT_PUBLISHED", () -> f.appointments.appointment(BUYER, f.key(),
                    new ScalarRequests.AppointmentCreate(lot.id(), f.time.instant().plusSeconds(600), "暂停期约看")));
            var revised = f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(lot.id(),
                    lot.version(), "尾货周转筐清仓（更新说明）", 3400, true, disc, lot.deliveryMethods(), 800, lot.expiresAt()));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(lot.id(), revised.version(), true, "修订复审通过"));
            reject("CONTENT_VERSION_CONFLICT", () -> f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(qReq.id(), 12000, f.time.instant().plusSeconds(3600))));
        });
        test("T107_wholesale_multi_sku_specs_sibling_aggregation_and_revision", f -> {
            var img = f.proof(SELLER, "PRODUCT");
            var tiers = List.of(new WholesaleOffer.Tier(1, 2200), new WholesaleOffer.Tier(20, 2000),
                    new WholesaleOffer.Tier(100, 1800));
            var sku1 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-crate-60", "CRATE-60-CLR", "加厚物流箱60L",
                            "PACKAGING", "个", 5, 5, tiers, "", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 1200,
                            "食品级PP材质", List.of(img.id()), 200, Map.of("颜色", "透明", "容量", "60L")));
            var sku2 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-crate-60", "CRATE-60-BLU", "加厚物流箱60L",
                            "PACKAGING", "个", 5, 5, tiers, "", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 1200,
                            "食品级PP材质", List.of(img.id()), 150, Map.of("颜色", "蓝色", "容量", "60L")));
            var sku3Pending = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-crate-60", "CRATE-80-BLU", "加厚物流箱80L",
                            "PACKAGING", "个", 5, 5, tiers, "", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 1200,
                            "待审规格", List.of(img.id()), 80, Map.of("颜色", "蓝色", "容量", "80L")));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(sku1.id(), sku1.version(), true, "规格1通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(sku2.id(), sku2.version(), true, "规格2通过"));
            var detail = f.query.detail(sku1.id());
            eq(((Map<?, ?>) detail.get("specs")).get("颜色"), "透明");
            @SuppressWarnings("unchecked")
            var siblings = (List<Map<String, Object>>) detail.get("siblingSkus");
            eq(siblings.size(), 2);
            eq(siblings.get(0).get("skuCode"), "CRATE-60-BLU");
            eq(siblings.get(1).get("skuCode"), "CRATE-60-CLR");
            yes(siblings.stream().noneMatch(s -> s.get("offerId").equals(sku3Pending.id())));
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(sku2.id(), "修订规格文案"));
            var rev = f.listings.reviseWholesale(SELLER, f.key(),
                    new Commands.WholesaleRevise(sku2.id(), sku2.version(), "加厚物流箱60L工业蓝", "工业级加厚", List.of(img.id()),
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 1200,
                            Map.of("颜色", "工业蓝", "容量", "60L")));
            eq(rev.specs().get("颜色"), "工业蓝");
            eq(f.query.detail(sku1.id()).get("siblingSkus") instanceof List<?> l ? l.size() : -1, 1);
            var tooMany = new LinkedHashMap<String, String>();
            for (int i = 0; i < 11; i++)
                tooMany.put("k" + i, "v" + i);
            reject("TOO_MANY_SPECS",
                    () -> f.listings.wholesale(SELLER, f.key(),
                            new Commands.WholesaleCreate(f.merchant.id(), "spu-bad", "SKU-BAD", "超限规格", "PACKAGING",
                                    "个", 1, 1, tiers, "", Set.of(DeliveryMethod.SHIP), 0, "说明", List.of(img.id()), 10,
                                    tooMany)));
        });
        test("T108_pricing_breakdown_standard_tier_mixed_waiver_and_distinct_sku_prices", f -> {
            var img = f.proof(SELLER, "PRODUCT");
            var mix = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 30, true, "个"));
            var s1 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-m", "SKU-M1", "中号箱", "PACKAGING", "个", 20, 5,
                            List.of(new WholesaleOffer.Tier(1, 1000), new WholesaleOffer.Tier(20, 900)), mix.id(),
                            Set.of(DeliveryMethod.SHIP), 500, "中号", List.of(img.id()), 100, Map.of("规格", "中号")));
            var s2 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-m", "SKU-M2", "大号箱", "PACKAGING", "个", 20, 5,
                            List.of(new WholesaleOffer.Tier(1, 1600), new WholesaleOffer.Tier(20, 1400)), mix.id(),
                            Set.of(DeliveryMethod.SHIP), 600, "大号", List.of(img.id()), 100, Map.of("规格", "大号")));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(s1.id(), s1.version(), true, "通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(s2.id(), s2.version(), true, "通过"));
            var quote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(
                            List.of(new Commands.Selection(s1.id(), 10, ""), new Commands.Selection(s2.id(), 20, "")),
                            delivery("SHIP")));
            eq(quote.pricingBreakdown().size(), 2);
            var p1 = quote.pricingBreakdown().stream().filter(x -> x.lineId().equals(s1.id())).findFirst()
                    .orElseThrow();
            var p2 = quote.pricingBreakdown().stream().filter(x -> x.lineId().equals(s2.id())).findFirst()
                    .orElseThrow();
            eq(p1.ruleCode(), "TIER_MIXED_WAIVED");
            eq(p1.matchedTierThreshold(), 1);
            eq(p1.unitPriceCents(), 1000L);
            eq(p1.waiveSkuMinimum(), true);
            eq(p2.ruleCode(), "TIER_MIXED_WAIVED");
            eq(p2.matchedTierThreshold(), 20);
            eq(p2.unitPriceCents(), 1400L);
            eq(quote.goodsCents(), 10000L + 28000L);
            eq(quote.freightCents(), 600L);
            var lot = f.lot("TAKE_ALL", 8);
            var cQuote = f.preview(BUYER, lot.id(), 1);
            eq(cQuote.pricingBreakdown().size(), 1);
            eq(cQuote.pricingBreakdown().get(0).ruleCode(), "LOT_TOTAL");
            eq(cQuote.pricingBreakdown().get(0).explanation(), "清仓整批一口价（固定1批，包含全部资产明细，不按资产件数相乘）");
            var pieceLot = f.lot("PIECE", 5);
            var negotiated = f.quotations.requestQuote(BUYER, f.key(),
                    new ScalarRequests.QuoteRequest(pieceLot.id(), 3, "询价"));
            f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(negotiated.id(), 24000, f.time.instant().plusSeconds(60)));
            f.quotations.acceptQuote(BUYER, f.key(), new ScalarRequests.QuoteId(negotiated.id()));
            var negotiatedPrice = f.checkout.preview(BUYER, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(pieceLot.id(), 3, negotiated.id())), delivery("SHIP")))
                    .pricingBreakdown().get(0);
            eq(negotiatedPrice.goodsCents(), 24000L);
            eq(negotiatedPrice.unitPriceCents(), 10000L);
            eq(negotiatedPrice.explanation(), "清仓议价单 " + negotiated.id() + " 锁定商品总价 24000 分（原挂牌价 10000 分）");
        });
        test("T109_catalog_projection_over_100_mixed_items_no_empty_page_and_multi_filter", f -> {
            for (int i = 0; i < 105; i++)
                f.lot("PIECE", 2);
            var img = f.proof(SELLER, "PRODUCT");
            var w1 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-p109", "SKU-P109-A", "特制防潮缠绕膜", "PACKAGING", "卷",
                            2, 2, List.of(new WholesaleOffer.Tier(1, 2500)), "", Set.of(DeliveryMethod.SHIP), 0, "防潮膜",
                            List.of(img.id()), 50, Map.of("宽度", "50cm")));
            var w2 = f.listings.wholesale(SELLER, f.key(),
                    new Commands.WholesaleCreate(f.merchant.id(), "spu-p109", "SKU-P109-B", "特制防潮缠绕膜", "PACKAGING", "卷",
                            2, 2, List.of(new WholesaleOffer.Tier(1, 3000)), "", Set.of(DeliveryMethod.SHIP), 0,
                            "防潮膜加宽", List.of(img.id()), 40, Map.of("宽度", "60cm")));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(w1.id(), w1.version(), true, "通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(w2.id(), w2.version(), true, "通过"));
            var wholesalePage1 = f.query.catalog("WHOLESALE", null, null, null);
            eq(wholesalePage1.items().size(), 2);
            eq(f.query.catalog("WHOLESALE", "PACKAGING", null, "spu-p109", "SKU-P109-B", f.merchant.id(), null).items()
                    .size(), 1);
            var clearancePage1 = f.query.catalog("CLEARANCE", "EQUIPMENT", "PIECE", null, null, f.merchant.id(), null);
            eq(clearancePage1.items().size(), 100);
            yes(clearancePage1.nextCursor() != null);
            var clearancePage2 = f.query.catalog("CLEARANCE", "EQUIPMENT", "PIECE", null, null, f.merchant.id(),
                    clearancePage1.nextCursor());
            eq(clearancePage2.items().size(), 5);
            eq(clearancePage2.nextCursor(), null);
        });
        test("T110_cart_selection_merchant_grouping_mixed_progress_and_clearance_guard", f -> {
            var lot = f.lot("PIECE", 3);
            reject("CLEARANCE_DIRECT_BUY_ONLY",
                    () -> f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(lot.id(), 1, -1)));
            var mix = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 20, true, "件"));
            var o1 = f.offer(15, 5, 100, mix.id(), "件");
            var o2 = f.offer(15, 5, 100, mix.id(), "件");
            var bProof = f.proof(OTHER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("二号批发商", bProof.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-m2"));
            var oOther = f.listings.wholesale(OTHER, f.key(),
                    new Commands.WholesaleCreate(m2.id(), "spu-2", "sku-2", "二店耗材", "GENERAL", "件", 2, 1,
                            List.of(new WholesaleOffer.Tier(1, 600)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                            List.of(f.proof(OTHER, "PRODUCT").id()), 50));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(oOther.id(), oOther.version(), true, "通过"));
            var c1 = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(o1.id(), 10, -1, true));
            var c2 = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(o2.id(), 10, c1.version(), true));
            var c3 = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(oOther.id(), 2, c2.version(), true));
            var view = f.query.cartView(BUYER);
            @SuppressWarnings("unchecked")
            var groups = (List<Map<String, Object>>) view.get("merchantGroups");
            eq(groups.size(), 2);
            var g1 = groups.stream().filter(g -> g.get("merchantId").equals(f.merchant.id())).findFirst().orElseThrow();
            eq(g1.get("canCheckout"), true);
            eq(g1.get("selectedGoodsCents"), 20000L);
            var c4 = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(o2.id(), 10, c3.version(), false));
            var view2 = f.query.cartView(BUYER);
            @SuppressWarnings("unchecked")
            var groups2 = (List<Map<String, Object>>) view2.get("merchantGroups");
            var g1After = groups2.stream().filter(g -> g.get("merchantId").equals(f.merchant.id())).findFirst()
                    .orElseThrow();
            eq(g1After.get("canCheckout"), false);
            @SuppressWarnings("unchecked")
            var mp = (List<Map<String, Object>>) g1After.get("mixedProgress");
            eq(mp.get(0).get("satisfied"), false);
            eq(mp.get(0).get("shortfall"), 10L);
            eq(c4.version(), 3L);
        });
        test("T111_bank_voucher_merchant_isolation_and_maker_checker_enforcement", f -> {
            f.makeSelfOperated();
            var o = f.order(f.offer(1, 1, 5).id(), 2);
            var p = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o.id(), "BANK"));
            var ev = f.proof(BUYER, "PAYMENT");
            var v = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p.id(), List.of(ev.id()), "对公水单流水号9988"));
            reject("FORBIDDEN", () -> f.query.list(SELLER, "vouchers", "merchant", f.merchant.id(), null, null));
            reject("NOT_FOUND", () -> f.query.resource(SELLER, "vouchers", v.id()));
            reject("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(SELLER, ev.id()));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), FINANCE.userId(), Set.of("FULFILLMENT")));
            reject("MAKER_CHECKER_REQUIRED",
                    () -> f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(v.id(),
                            true, "BANK-TXN-1", p.amountCents(), p.payeeRef(), f.time.instant())));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), FINANCE.userId(), Set.of()));
            f.pay.verifyBank(FINANCE, f.key(),
                    new ScalarRequests.BankVerify(v.id(), true, "BANK-TXN-1", p.amountCents(),
                            p.payeeRef(), f.time.instant()));
            eq(f.get(TradeOrder.class, o.id()).paymentState(), "PAID");
        });
        test("T112_aftersales_return_dispute_preserves_full_immutable_timeline", f -> {
            var x = f.offer(1, 1, 10);
            var o = f.order(x.id(), 4);
            f.paid(o);
            String lineId = o.lines().get(0).lineId();
            var s1 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(o.id(), Map.of(lineId, 2), "顺丰", "SF001", null, null));
            var s2 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(o.id(), Map.of(lineId, 2), "顺丰", "SF002", null, null));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(s1.id(), Map.of(lineId, 2)));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(s2.id(), Map.of(lineId, 2)));
            var ev = f.proof(BUYER, "AFTERSALES");
            var as = f.after.open(BUYER, f.key(), new ScalarRequests.AfterSalesOpen(o.id(), "RETURN_REFUND",
                    Map.of(lineId, 2), false, "两件破损退货", List.of(ev.id())));
            as = f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), false, "外箱完好拒退"));
            as = f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(as.id(), "提供开箱照片申请平台介入"));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), SUPPORT.userId(), Set.of("AFTERSALES")));
            String asId = as.id();
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.after.review(SUPPORT, f.key(),
                            new ScalarRequests.AfterSalesReview(asId, true, "关联成员不能自仲裁")));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), SUPPORT.userId(), Set.of()));
            as = f.after.review(SUPPORT, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "核验开箱证据支持退货退款"));
            eq(as.state(), "RETURN_REQUIRED");
            as = f.after.returnGoods(BUYER, f.key(), new ScalarRequests.ReturnGoods(as.id(), "京东物流", "JD-RET-88"));
            as = f.after.inspect(SELLER, f.key(), new ScalarRequests.ReturnInspect(as.id(), "退货入库清点2件无误"));
            var rf = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rf.id(), "RF-EXT-88", rf.amountCents()));
            var done = f.get(AfterSalesCase.class, as.id());
            eq(done.state(), "REFUNDED");
            eq(done.timeline().size(), 8);
            eq(done.timeline().stream().map(AfterSalesCase.TimelineEntry::action).toList(),
                    List.of("OPENED", "MERCHANT_REJECTED", "BUYER_DISPUTED", "PLATFORM_ARBITRATED_APPROVE",
                            "RETURN_SHIPPED", "RETURN_INSPECTED", "REFUND_REQUESTED", "REFUND_CONFIRMED"));
            yes(done.timeline().stream().anyMatch(t -> t.note().equals("外箱完好拒退")));
            yes(done.timeline().stream().anyMatch(t -> t.note().equals("核验开箱证据支持退货退款")));
        });
        test("T113_dashboard_time_window_kpis_scope_isolation_and_phone_masking", f -> {
            var x = f.offer(1, 1, 4);
            var oldOrder = f.order(x.id(), 1);
            var oldPay = f.paid(oldOrder);
            f.time.add(10L * 86400);
            var recentOrder = f.order(x.id(), 1);
            var recentPay = f.paid(recentOrder);
            var unpaidOrder = f.order(x.id(), 1);
            eq(unpaidOrder.paymentState(), "UNPAID");
            reject("FORBIDDEN", () -> f.query.dashboard(BUYER, "platform", null, "7d"));
            reject("FORBIDDEN", () -> f.query.dashboard(SELLER, "platform", null, "7d"));
            reject("FORBIDDEN", () -> f.query.dashboard(OTHER, "merchant", f.merchant.id(), "7d"));
            var d7 = f.query.dashboard(SELLER, "merchant", f.merchant.id(), "7d");
            eq(d7.get("ordersCreated"), 2L);
            eq(d7.get("paidOrders"), 1L);
            eq(d7.get("paidGmvCents"), recentPay.amountCents());
            eq(d7.get("lowStockItems"), 1L);
            var catalog = f.query.dashboard(REVIEWER, "platform", null, "30d");
            yes(!catalog.containsKey("paidGmvCents"));
            var d30 = f.query.dashboard(FINANCE, "platform", null, "30d");
            eq(d30.get("paidOrders"), 2L);
            eq(d30.get("paidGmvCents"), oldPay.amountCents() + recentPay.amountCents());
            yes(((Map<?, ?>) d30.get("metricDefinitions")).containsKey("paidGmvCents"));
            eq(((TradeOrder) f.query.resource(BUYER, "orders", recentOrder.id())).delivery().phone(), "13800000000");
            eq(((TradeOrder) f.query.resource(SELLER, "orders", recentOrder.id())).delivery().phone(), "13800000000");
            eq(((TradeOrder) f.query.resource(SUPPORT, "orders", recentOrder.id())).delivery().phone(), "138****0000");
            var pOrders = f.query.list(SUPPORT, "orders", "platform", null, null, null).items();
            yes(pOrders.stream().allMatch(o -> ((TradeOrder) o).delivery().phone().equals("138****0000")));
        });
        check("T114_legacy_offer_id_and_listing_stock_id_compatibility", () -> {
            var oldCartItem = new RecordJsonCodec().decode(
                    "{\"offerId\":\"listing-1\",\"merchantId\":\"merchant-1\",\"quantity\":2,\"seenVersion\":3,\"selected\":true}",
                    Cart.Item.class);
            eq(oldCartItem.listingId(), "listing-1");
            var legacyListing = new Listing("listing-2", 0, "merchant-1", "WHOLESALE", "offer-2", 4, "PUBLISHED", "通过",
                    Instant.parse("2026-11-15T00:00:00Z"));
            eq(legacyListing.stockId(), "offer-2");
        });
        test("T115_bootstrap_admin_uses_dynamic_role_binding", f -> {
            var admin = f.identity.bootstrap("new_bootstrap_admin", "Password123456!");
            eq(admin.platformRoles(), Set.of());
            yes(f.db.readOnly(tx -> f.s.platformRoles(tx, new Actor(admin.id()))).contains("ADMIN"));
            yes(f.db.readOnly(tx -> f.s.platformPermissions(tx, new Actor(admin.id())))
                    .contains("platform.role.manage"));
        });
        test("T116_seller_type_review_only_default_merchant_and_public_views", f -> {
            eq(f.merchant.sellerType(), SellerType.MERCHANT);
            eq(f.merchant.selfOperated(), false);
            reject("UNKNOWN_FIELD_sellerType", () -> f.json.decode(
                    "{\"legalName\":\"自封商家\",\"qualificationRef\":\"e1\",\"categories\":[\"GENERAL\"],\"sellerType\":\"SELF_OPERATED\"}",
                    ScalarRequests.MerchantApply.class));
            var pSelf = f.proof(OTHER, "QUALIFICATION");
            var mSelf = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("易富路自营总仓", pSelf.id(), Set.of("GENERAL", "EQUIPMENT")));
            eq(mSelf.sellerType(), SellerType.MERCHANT);
            eq(mSelf.selfOperated(), false);
            String mSelfId = mSelf.id();
            reject("INVALID_SELLER_TYPE", () -> f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(mSelfId, true, "非法类型", "payee-self", "VIP")));
            mSelf = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(mSelf.id(), true, "核验自营资质通过", "payee-self", SellerType.SELF_OPERATED));
            eq(mSelf.sellerType(), SellerType.SELF_OPERATED);
            eq(mSelf.selfOperated(), true);
            var pFac = f.proof(BUYER, "QUALIFICATION");
            var mFac = f.merchantCases.apply(BUYER, f.key(),
                    new ScalarRequests.MerchantApply("义乌源头包装厂", pFac.id(), Set.of("PACKAGING")));
            mFac = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(mFac.id(), true, "核验工厂资质通过", "payee-fac", SellerType.FACTORY));
            eq(mFac.sellerType(), SellerType.FACTORY);
            eq(mFac.selfOperated(), false);
            reject("FORBIDDEN", () -> f.merchantCases.changeSellerType(SELLER, f.key(),
                    new Commands.MerchantSellerTypeChange(f.merchant.id(), SellerType.SELF_OPERATED, "商家不能自封自营")));
            var changed = f.merchantCases.changeSellerType(REVIEWER, f.key(),
                    new Commands.MerchantSellerTypeChange(f.merchant.id(), SellerType.FACTORY, "补充工厂验厂资料"));
            eq(changed.sellerType(), SellerType.FACTORY);
            eq(changed.selfOperated(), false);
            reject("SELLER_TYPE_UNCHANGED", () -> f.merchantCases.changeSellerType(REVIEWER, f.key(),
                    new Commands.MerchantSellerTypeChange(f.merchant.id(), SellerType.FACTORY, "重复同类型")));
            var img = f.proof(OTHER, "PRODUCT");
            var selfOffer = f.listings.wholesale(OTHER, f.key(),
                    new Commands.WholesaleCreate(mSelf.id(), "spu-self", "SKU-SELF-1", "自营五金套装", "GENERAL", "套", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 3600)), "",
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 0, "自营现货", List.of(img.id()), 50));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(selfOffer.id(), selfOffer.version(), true, "通过"));
            @SuppressWarnings("unchecked")
            var catRow = (Map<String, Object>) f.query.catalog("WHOLESALE", null, mSelf.id(), null).items().get(0);
            eq(catRow.get("sellerType"), "SELF_OPERATED");
            eq(f.query.detail(selfOffer.id()).get("sellerType"), "SELF_OPERATED");
            eq(f.query.shop(mSelf.id()).get("sellerType"), "SELF_OPERATED");
            eq(((Merchant) f.query.resource(OTHER, "merchants", mSelf.id())).sellerType(), SellerType.SELF_OPERATED);
            @SuppressWarnings("unchecked")
            var meMerchants = (List<Map<String, Object>>) f.query.me(OTHER).get("merchants");
            eq(meMerchants.get(0).get("sellerType"), "SELF_OPERATED");
        });
        check("T117_legacy_merchant_and_delivery_snapshots_decode_compatibly", () -> {
            var codec = new RecordJsonCodec();
            var legacySelf = codec.decode(
                    "{\"id\":\"mer_legacy_1\",\"version\":2,\"ownerId\":\"u1\",\"legalName\":\"历史自营店\",\"qualificationRef\":\"ev1\",\"categories\":[\"GENERAL\"],\"members\":{},\"state\":\"ACTIVE\",\"reason\":\"通过\",\"payeeRef\":\"pay1\",\"selfOperated\":true}",
                    Merchant.class);
            eq(legacySelf.sellerType(), SellerType.SELF_OPERATED);
            eq(legacySelf.selfOperated(), true);
            var legacyExt = codec.decode(
                    "{\"id\":\"mer_legacy_2\",\"version\":1,\"ownerId\":\"u2\",\"legalName\":\"历史普通店\",\"qualificationRef\":\"ev2\",\"categories\":[\"GENERAL\"],\"members\":{},\"state\":\"ACTIVE\",\"reason\":\"通过\",\"payeeRef\":\"pay2\",\"selfOperated\":false}",
                    Merchant.class);
            eq(legacyExt.sellerType(), SellerType.MERCHANT);
            eq(legacyExt.selfOperated(), false);
            var legacyDelivery = codec.decode(
                    "{\"method\":\"SHIP\",\"receiver\":\"老买家\",\"phone\":\"13800000000\",\"address\":\"杭州市西湖区1号\"}",
                    Delivery.class);
            eq(legacyDelivery.pickupPointId(), "");
            eq(legacyDelivery.pickupPointName(), "");
            eq(legacyDelivery.pickupPointPhone(), "");
            eq(legacyDelivery.pickupPointHours(), "");
        });
        test("T118_pickup_point_rbac_active_guard_and_public_filtering", f -> {
            var pOther = f.proof(OTHER, "QUALIFICATION");
            var mPending = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("待审商家", pOther.id(), Set.of("GENERAL")));
            String pendingId = mPending.id();
            reject("MERCHANT_NOT_ACTIVE", () -> f.merchantCases.createPickupPoint(OTHER, f.key(),
                    new ScalarRequests.PickupPointCreate(pendingId, "未审门店", "测试路1号", "13900000001", "09:00-18:00")));
            var mOther = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(pendingId, true, "通过", "payee-other"));
            reject("FORBIDDEN", () -> f.merchantCases.createPickupPoint(OTHER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(), "越权建他人门店", "测试路2号", "13900000002",
                            "09:00-18:00")));
            var stockOnlyRole = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("MERCHANT",
                    f.merchant.id(), "ONLY_INV_READ", "仅看库存", Set.of("merchant.inventory.read")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(BUYER.userId(), stockOnlyRole.id(),
                            "MERCHANT", f.merchant.id(), true));
            reject("FORBIDDEN", () -> f.merchantCases.createPickupPoint(BUYER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(), "无网点权限员工", "测试路3号", "13900000003",
                            "09:00-18:00")));
            reject("FORBIDDEN", () -> f.query.list(BUYER, "pickupPoints", "merchant", f.merchant.id(), null, null));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(BUYER.userId(), stockOnlyRole.id(),
                            "MERCHANT", f.merchant.id(), false));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), BUYER.userId(), Set.of("FULFILLMENT")));
            var pp1 = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(),
                            "城东直营店", "杭州市上城区九堡100号", "0571-88000001", "08:30-18:00"));
            var pp2 = f.merchantCases.createPickupPoint(BUYER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(),
                            "城西直营店", "杭州市西湖区三墩200号", "0571-88000002", "09:00-19:00"));
            var pp3 = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(),
                            "萧山直营店", "杭州市萧山区市心路300号", "0571-88000003", "09:00-17:30"));
            eq(pp1.state(), "ACTIVE");
            reject("FORBIDDEN", () -> f.merchantCases.updatePickupPoint(OTHER, f.key(),
                    new ScalarRequests.PickupPointUpdate(pp1.id(), "篡改门店", "篡改地址", "000", "00:00", false)));
            reject("FORBIDDEN", () -> f.query.list(OTHER, "pickupPoints", "merchant", f.merchant.id(), null, null));
            reject("FORBIDDEN", () -> f.query.list(OTHER, "pickupPoints", "buyer", null, null, null));
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "pickupPoints", pp1.id()));
            var pp3Disabled = f.merchantCases.updatePickupPoint(BUYER, f.key(),
                    new ScalarRequests.PickupPointUpdate(pp3.id(),
                            pp3.name(), pp3.address(), pp3.contactPhone(), pp3.businessHours(), false));
            eq(pp3Disabled.state(), "DISABLED");
            eq(pp3Disabled.enabled(), false);
            var offer = f.offer(1, 1, 20);
            @SuppressWarnings("unchecked")
            var shopPoints = (List<Map<String, Object>>) f.query.shop(f.merchant.id()).get("pickupPoints");
            @SuppressWarnings("unchecked")
            var detailPoints = (List<Map<String, Object>>) f.query.detail(offer.id()).get("pickupPoints");
            eq(shopPoints.size(), 2);
            eq(detailPoints.size(), 2);
            yes(shopPoints.stream().noneMatch(p -> p.get("id").equals(pp3.id())));
            eq(f.query.list(SELLER, "pickupPoints", "merchant", f.merchant.id(), null, null).items().size(), 3);
            eq(f.query.list(SELLER, "pickupPoints", "merchant", f.merchant.id(), null, "DISABLED").items().size(), 1);
            eq(((PickupPoint) f.query.resource(BUYER, "pickupPoints", pp3.id())).state(), "DISABLED");
            eq(mOther.state(), "ACTIVE");
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "冻结期禁止维护网点"));
            reject("MERCHANT_NOT_ACTIVE", () -> f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(), "冻结新增", "地址", "13800000000", "")));
            reject("MERCHANT_NOT_ACTIVE",
                    () -> f.merchantCases.updatePickupPoint(SELLER, f.key(),
                            new ScalarRequests.PickupPointUpdate(pp1.id(),
                                    pp1.name(), pp1.address(), pp1.contactPhone(), pp1.businessHours(), false)));
        });
        test("T119_pickup_checkout_validation_cross_merchant_and_disable_race", f -> {
            var offer = f.offer(1, 1, 30);
            reject("INVALID_ADDRESS",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery("SHIP", "买家", "13800000000", ""))));
            reject("INVALID_ADDRESS",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery("PICKUP", "买家", "13800000000", ""))));
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new ScalarRequests.StorefrontSave(f.merchant.id(), "测试旗舰店", "", "", "400-000-0000", "余杭区仓前总仓自提点"));
            var sfPickupQuote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                            new Delivery("PICKUP", "买家", "13800000000", "")));
            eq(sfPickupQuote.delivery().address(), "余杭区仓前总仓自提点");
            eq(sfPickupQuote.freightCents(), 0L);
            var pp1 = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(),
                            "一号门店", "杭州市拱墅区莫干山路88号", "0571-88110001", "09:00-18:00"));
            var pp2 = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(),
                            "二号门店", "杭州市滨江区江南大道66号", "0571-88110002", "09:00-18:00"));
            reject("INVALID_DELIVERY",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery("SHIP", "买家", "13800000000", "收货地址"), pp1.id())));
            reject("PICKUP_POINT_REQUIRED",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery("PICKUP", "买家", "13800000000", ""))));
            reject("PICKUP_POINT_NOT_FOUND",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery("PICKUP", "买家", "13800000000", "", "pp_missing"))));
            var pOther = f.proof(OTHER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("另一家商家", pOther.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-m2"));
            var otherPoint = f.merchantCases.createPickupPoint(OTHER, f.key(),
                    new ScalarRequests.PickupPointCreate(m2.id(), "他店网点", "宁波市鄞州区1号", "0574-88000001", "09:00-17:00"));
            reject("PICKUP_POINT_MERCHANT_MISMATCH",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery("PICKUP", "买家", "13800000000", "", otherPoint.id()))));
            var previewBeforeDisable = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery("PICKUP", "买家", "13800000000", "", pp1.id())));
            f.merchantCases.updatePickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointUpdate(pp1.id(), pp1.name(),
                            pp1.address(), pp1.contactPhone(), pp1.businessHours(), false));
            reject("PICKUP_POINT_DISABLED",
                    () -> f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                                    new Delivery("PICKUP", "买家", "13800000000", "", pp1.id()))));
            reject("PICKUP_POINT_DISABLED",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(previewBeforeDisable.id())));
            var previewBeforeEdit = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery("PICKUP", "买家", "13800000000", ""), pp2.id()));
            f.merchantCases.updatePickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointUpdate(pp2.id(), pp2.name(),
                            "杭州市滨江区新迁地址99号", pp2.contactPhone(), pp2.businessHours(), true));
            reject("CHECKOUT_CHANGED_REPREVIEW",
                    () -> f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(previewBeforeEdit.id())));
        });
        test("T120_pickup_order_snapshot_immutability_and_default_shipment_location", f -> {
            var offer = f.offer(1, 1, 20);
            var pp = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(),
                            "城北旗舰门店", "杭州市拱墅区石祥路500号", "0571-88990001", "08:00-20:00"));
            var quote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 4, "")),
                            new Delivery("PICKUP", "提货联系人", "13812345678", ""), pp.id()));
            eq(quote.freightCents(), 0L);
            eq(quote.delivery().pickupPointId(), pp.id());
            eq(quote.delivery().pickupPointName(), "城北旗舰门店");
            eq(quote.delivery().address(), "杭州市拱墅区石祥路500号");
            eq(quote.delivery().pickupPointPhone(), "0571-88990001");
            eq(quote.delivery().pickupPointHours(), "08:00-20:00");
            var order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            f.merchantCases.updatePickupPoint(SELLER, f.key(), new ScalarRequests.PickupPointUpdate(pp.id(), "更名后门店",
                    "迁址后新路999号", "0571-00000000", "10:00-16:00", false));
            var reloaded = f.get(TradeOrder.class, order.id());
            eq(reloaded.delivery().pickupPointId(), pp.id());
            eq(reloaded.delivery().pickupPointName(), "城北旗舰门店");
            eq(reloaded.delivery().address(), "杭州市拱墅区石祥路500号");
            eq(reloaded.delivery().pickupPointPhone(), "0571-88990001");
            eq(reloaded.delivery().pickupPointHours(), "08:00-20:00");
            var masked = (TradeOrder) f.query.resource(SUPPORT, "orders", order.id());
            eq(masked.delivery().phone(), "138****5678");
            eq(masked.delivery().pickupPointName(), "城北旗舰门店");
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var ship1 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(lineId, 2), "", "", "",
                            f.time.instant().plusSeconds(3600)));
            eq(ship1.pickupLocation(), "城北旗舰门店 · 杭州市拱墅区石祥路500号");
            var ship2 = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(order.id(), Map.of(lineId, 2), "", "",
                    "城北旗舰门店 · 二楼大件自提台", f.time.instant().plusSeconds(3600)));
            eq(ship2.pickupLocation(), "城北旗舰门店 · 二楼大件自提台");
            f.fulfill.pickup(SELLER, f.key(),
                    new ScalarRequests.Pickup(ship1.id(), f.fulfill.pickupCode(BUYER, ship1.id())));
            f.fulfill.pickup(SELLER, f.key(),
                    new ScalarRequests.Pickup(ship2.id(), f.fulfill.pickupCode(BUYER, ship2.id())));
            eq(f.get(TradeOrder.class, order.id()).state(), "COMPLETED");
        });
        test("T121_supplier_dropship_listing_validation_and_public_privacy", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "杭州直发工厂", "王厂长", "13900001111", "月结30天"));
            eq(sup.state(), "ACTIVE");
            var img = f.proof(SELLER, "PRODUCT");
            // 直发商品不允许自提
            reject("DROPSHIP_PICKUP_NOT_SUPPORTED",
                    () -> f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                            f.merchant.id(), "spu-bad", "sku-bad", "直发禁止自提", "GENERAL", "箱", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 1000)), "",
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 0, "说明", List.of(img.id()), 10,
                            Map.of(),
                            "SUPPLIER_DROPSHIP", sup.id(), "EXT-BAD", 700L)));
            // 公司仓商品不能填 supplierId
            reject("WAREHOUSE_SUPPLIER_NOT_ALLOWED",
                    () -> f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                            f.merchant.id(), "spu-wh-bad", "sku-wh-bad", "仓库带供应商", "GENERAL", "箱", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                            List.of(img.id()), 10, Map.of(),
                            "COMPANY_WAREHOUSE", sup.id(), "", null)));
            // 合法直发批发商品（带内部成本价）
            var off = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-drop", "sku-drop-1", "直发纸箱", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1200)), "", Set.of(DeliveryMethod.SHIP), 200, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", sup.id(), "SUP-SKU-01", 87654321L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(off.id(), off.version(), true, "通过"));
            // 公开详情不暴露 supplierId / supplierSkuCode / supplierCostCents
            var detail = f.query.detail(off.id());
            eq(detail.get("fulfillmentMode"), "SUPPLIER_DROPSHIP");
            yes(!detail.containsKey("supplierId") && !detail.containsKey("supplierCostCents")
                    && !detail.containsKey("supplierSkuCode"));
            // 买家下单快照也不包含内部采购成本
            var order = f.order(off.id(), 3);
            eq(order.lines().get(0).fulfillmentMode(), FulfillmentMode.SUPPLIER_DROPSHIP);
            eq(order.lines().get(0).supplierId(), sup.id());
            yes(!order.lines().get(0).disclosureSnapshot().contains("supplierCostCents"));
            yes(!order.lines().get(0).disclosureSnapshot().contains("87654321")
                    && !order.lines().get(0).disclosureSnapshot().contains("SUP-SKU-01"));
            // 停用供应商后不能再新建关联直发商品
            f.suppliers.setState(SELLER, f.key(), new ScalarRequests.SupplierStateChange(sup.id(), "DISABLED", "暂停合作"));
            reject("SUPPLIER_NOT_ACTIVE", () -> f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-drop2", "sku-drop-2", "停用供应商直发", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1200)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 10, Map.of(),
                    "SUPPLIER_DROPSHIP", sup.id(), "SUP-SKU-02", 800L)));
        });
        test("T122_mixed_fulfillment_order_splits_dispatches_and_blocks_mixed_parcel", f -> {
            var supA = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "华东A厂", "李A", "13911110001", ""));
            var supB = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "华南B厂", "陈B", "13911110002", ""));
            var img = f.proof(SELLER, "PRODUCT");
            var wh = f.offer(1, 1, 20);
            var dropA = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-a", "sku-a", "A厂代发品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1500)), "", Set.of(DeliveryMethod.SHIP), 100, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", supA.id(), "A-001", 1000L));
            var dropB = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-b", "sku-b", "B厂代发品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 100, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", supB.id(), "B-001", 1400L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropA.id(), dropA.version(), true, "通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropB.id(), dropB.version(), true, "通过"));
            var quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                    new Commands.Selection(wh.id(), 2, ""),
                    new Commands.Selection(dropA.id(), 3, ""),
                    new Commands.Selection(dropB.id(), 4, "")), delivery("SHIP")));
            var order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            // 未付款时不生成代发派单
            eq(f.count(FulfillmentDispatch.class), 0L);
            f.paid(order);
            // 付款后仅为两家直发供应商各生成 1 张隔离派单（公司仓不生成供应商派单）
            var dispatches = f.query.list(SELLER, "dispatches", "merchant", f.merchant.id(), null, null).items();
            eq(dispatches.size(), 2);
            // 禁止同一包裹混装公司仓 + 供应商A，或供应商A + 供应商B
            reject("MIXED_FULFILLMENT_OWNER_IN_SHIPMENT", () -> f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    order.id(), Map.of(wh.id(), 1, dropA.id(), 1), "顺丰", "SF-MIX", "", null)));
            reject("MIXED_FULFILLMENT_OWNER_IN_SHIPMENT", () -> f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                    order.id(), Map.of(dropA.id(), 1, dropB.id(), 1), "顺丰", "SF-MIX2", "", null)));
            // 运营正常分包裹发公司仓和代发兜底，并同步更新派单状态
            var whShip = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(wh.id(), 2), "中通", "ZTO-1", "", null, "ZTO"));
            eq(whShip.fulfillmentMode(), FulfillmentMode.COMPANY_WAREHOUSE);
            eq(whShip.trackingSource(), "OPS_MANUAL");
            eq(whShip.carrierCode(), "ZTO");
            var opsDropShip = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(dropA.id(), 3), "圆通", "YTO-1", "", null, "YTO"));
            eq(opsDropShip.fulfillmentMode(), FulfillmentMode.SUPPLIER_DROPSHIP);
            eq(opsDropShip.supplierId(), supA.id());
            eq(opsDropShip.trackingSource(), "OPS_MANUAL");
            var dispA = f.get(FulfillmentDispatch.class, opsDropShip.dispatchId());
            eq(dispA.state(), "SHIPPED");
        });
        test("T123_supplier_portal_isolation_and_dispatch_ship", f -> {
            var supA = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "隔离测试A", "甲", "13922220001", ""));
            var supB = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "隔离测试B", "乙", "13922220002", ""));
            f.suppliers.setMembers(SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(supA.id(), Set.of(OTHER.userId())));
            // /api/me 返回 SUPPLIER 工作空间与供应商作用域
            var me = f.query.me(OTHER);
            yes(((List<?>) me.get("workspaces")).contains("SUPPLIER"));
            eq(((List<?>) me.get("suppliers")).size(), 1);
            var img = f.proof(SELLER, "PRODUCT");
            var dropA = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-iso-a", "sku-iso-a", "A商品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1800)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", supA.id(), "SA-1", 900L));
            var dropB = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-iso-b", "sku-iso-b", "B商品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2200)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", supB.id(), "SB-1", 1200L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropA.id(), dropA.version(), true, "通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropB.id(), dropB.version(), true, "通过"));
            var quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                    new Commands.Selection(dropA.id(), 2, ""), new Commands.Selection(dropB.id(), 2, "")),
                    delivery("SHIP")));
            var order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
            f.paid(order);
            // 供应商A只能查到自己的派单，且内部采购成本已被脱敏
            var supDispatches = f.query.list(OTHER, "dispatches", "supplier", null, null, null, null).items();
            eq(supDispatches.size(), 1);
            var dispA = (FulfillmentDispatch) supDispatches.get(0);
            eq(dispA.supplierId(), supA.id());
            eq(dispA.lines().get(0).supplierCostCents(), null);
            // 供应商A不能看原始 TradeOrder，也不能看供应商B的派单
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "orders", order.id()));
            var dispB = ((List<FulfillmentDispatch>) f.query
                    .list(SELLER, "dispatches", "merchant", f.merchant.id(), supB.id(), null, null).items()).get(0);
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "dispatches", dispB.id()));
            // 买家不能读 suppliers 或 dispatches
            reject("FORBIDDEN", () -> f.query.list(BUYER, "dispatches", "buyer", null, null, null, null));
            reject("FORBIDDEN", () -> f.query.list(BUYER, "suppliers", "buyer", null, null, null, null));
            reject("NOT_FOUND", () -> f.query.resource(BUYER, "dispatches", dispA.id()));
            // 供应商A门户发货
            var shipA = f.fulfill.dispatchShip(OTHER, f.key(),
                    new ScalarRequests.DispatchShip(dispA.id(), Map.of(dropA.id(), 2), "顺丰", "SF", "SF-PORTAL-001"));
            eq(shipA.trackingSource(), "SUPPLIER_PORTAL");
            eq(shipA.supplierId(), supA.id());
            // 供应商A不能通过门户给供应商B的派单发货
            reject("FORBIDDEN", () -> f.fulfill.dispatchShip(OTHER, f.key(),
                    new ScalarRequests.DispatchShip(dispB.id(), Map.of(dropB.id(), 1), "顺丰", "SF", "SF-BAD")));
            // 供应商A可以查到自己的发货单
            eq(f.query.list(OTHER, "shipments", "supplier", null, null, null, null).items().size(), 1);
        });
        test("T124_supplier_api_callback_auth_idempotency_and_revoke", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "ERP直连厂", "赵", "13933330001", ""));
            var keyResp = f.suppliers.rotateApiKey(SELLER, sup.id());
            String apiKey = (String) keyResp.get("apiKey");
            yes(apiKey.startsWith("supk_"));
            var img = f.proof(SELLER, "PRODUCT");
            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-erp", "sku-erp", "ERP商品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1600)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", sup.id(), "ERP-SKU-9", 1000L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "通过"));
            var order = f.order(drop.id(), 5);
            f.paid(order);
            var disp = ((List<FulfillmentDispatch>) f.query
                    .list(SELLER, "dispatches", "merchant", f.merchant.id(), sup.id(), null, null).items()).get(0);
            // 错误密钥拒绝
            var req = new ScalarRequests.SupplierApiShip(disp.id(), "ERP-PKG-1001", Map.of(drop.id(), 3), "京东物流", "JD",
                    "JD-8888");
            reject("UNAUTHORIZED", () -> f.fulfill.supplierApiShip(sup.id(), "wrong-key", req));
            // 正常回调
            var sh1 = f.fulfill.supplierApiShip(sup.id(), apiKey, req);
            eq(sh1.trackingSource(), "SUPPLIER_API");
            eq(sh1.externalShipmentNo(), "ERP-PKG-1001");
            // 相同 externalShipmentNo + 相同载荷幂等返回同一包裹
            var sh1Replay = f.fulfill.supplierApiShip(sup.id(), apiKey, req);
            eq(sh1Replay.id(), sh1.id());
            // 相同 externalShipmentNo + 不同载荷冲突
            reject("IDEMPOTENCY_CONFLICT", () -> f.fulfill.supplierApiShip(sup.id(), apiKey,
                    new ScalarRequests.SupplierApiShip(disp.id(), "ERP-PKG-1001", Map.of(drop.id(), 2), "京东物流", "JD",
                            "JD-9999")));
            long shipmentCount = f.count(Shipment.class);
            // 停用供应商时错误密钥仍先返回 UNAUTHORIZED（不泄露状态），正确密钥返回 SUPPLIER_DISABLED
            f.suppliers.setState(SELLER, f.key(), new ScalarRequests.SupplierStateChange(sup.id(), "DISABLED", "测试停用"));
            reject("UNAUTHORIZED", () -> f.fulfill.supplierApiShip(sup.id(), "wrong-key",
                    new ScalarRequests.SupplierApiShip(disp.id(), "ERP-PKG-DISABLED", Map.of(drop.id(), 2), "京东物流",
                            "JD",
                            "JD-9998")));
            reject("SUPPLIER_DISABLED", () -> f.fulfill.supplierApiShip(sup.id(), apiKey,
                    new ScalarRequests.SupplierApiShip(disp.id(), "ERP-PKG-DISABLED", Map.of(drop.id(), 2), "京东物流",
                            "JD",
                            "JD-9998")));
            reject("SUPPLIER_DISABLED", () -> f.fulfill.supplierApiShip(sup.id(), apiKey, req));
            f.suppliers.setState(SELLER, f.key(), new ScalarRequests.SupplierStateChange(sup.id(), "ACTIVE", "恢复启用"));
            // 吊销密钥后立即拒绝
            f.suppliers.revokeApiKey(SELLER, f.key(), new ScalarRequests.SupplierId(sup.id()));
            reject("UNAUTHORIZED", () -> f.fulfill.supplierApiShip(sup.id(), apiKey, req));
            eq(f.count(Shipment.class), shipmentCount);
            reject("UNAUTHORIZED", () -> f.fulfill.supplierApiShip(sup.id(), apiKey,
                    new ScalarRequests.SupplierApiShip(disp.id(), "ERP-PKG-1002", Map.of(drop.id(), 2), "京东物流", "JD",
                            "JD-9999")));
        });
        test("T125_tracking_correction_once_and_locked_after_receipt", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "改单测试厂", "钱", "13944440001", ""));
            f.suppliers.setMembers(SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(sup.id(), Set.of(OTHER.userId())));
            var img = f.proof(SELLER, "PRODUCT");
            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-cor", "sku-cor", "改单商品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", sup.id(), "COR-1", 600L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "通过"));
            var order = f.order(drop.id(), 2);
            f.paid(order);
            var disp = ((List<FulfillmentDispatch>) f.query
                    .list(SELLER, "dispatches", "merchant", f.merchant.id(), sup.id(), null, null).items()).get(0);
            var sh = f.fulfill.dispatchShip(OTHER, f.key(),
                    new ScalarRequests.DispatchShip(disp.id(), Map.of(drop.id(), 2), "顺丰", "SF", "SF-TYPO"));
            // 买家不能改单号
            reject("FORBIDDEN", () -> f.fulfill.correctTracking(BUYER, f.key(),
                    new ScalarRequests.CorrectTracking(sh.id(), "圆通", "YTO", "YTO-1", "买家尝试改")));
            // 供应商更正一次成功
            var fixed = f.fulfill.correctTracking(OTHER, f.key(),
                    new ScalarRequests.CorrectTracking(sh.id(), "顺丰速运", "SF", "SF-REAL-01", "录错一位数字"));
            eq(fixed.trackingNo(), "SF-REAL-01");
            eq(fixed.previousTrackingNo(), "SF-TYPO");
            eq(fixed.trackingCorrectionCount(), 1);
            // 第二次更正拒绝
            reject("TRACKING_CORRECTION_LIMIT_REACHED", () -> f.fulfill.correctTracking(SELLER, f.key(),
                    new ScalarRequests.CorrectTracking(sh.id(), "中通", "ZTO", "ZTO-2", "再改一次")));
            // 公司仓包裹买家签收后锁定不能改单号
            var wh = f.offer(1, 1, 10);
            var o2 = f.order(wh.id(), 1);
            f.paid(o2);
            var sh2 = f.ship(o2, 1);
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(sh2.id(), Map.of(wh.id(), 1)));
            reject("SHIPMENT_TRACKING_LOCKED", () -> f.fulfill.correctTracking(SELLER, f.key(),
                    new ScalarRequests.CorrectTracking(sh2.id(), "顺丰", "SF", "SF-LATE", "签收后改")));
        });
        test("T126_supplier_reconciliation_report_and_csv_export", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "对账测试厂", "孙", "13955550001", ""));
            var img = f.proof(SELLER, "PRODUCT");
            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-rec", "sku-rec", "=公式注入商品名", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img.id()), 20, Map.of(),
                    "SUPPLIER_DROPSHIP", sup.id(), "REC-01", 1250L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(drop.id(), drop.version(), true, "通过"));
            var order = f.order(drop.id(), 4);
            f.paid(order);
            var sh = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(drop.id(), 3), "顺丰", "SF-REC-1", "", null, "SF"));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(sh.id(), Map.of(drop.id(), 2)));
            var rep = f.query.supplierReconciliation(SELLER, f.merchant.id(), sup.id(), null, null);
            @SuppressWarnings("unchecked")
            var sum = (Map<String, Object>) rep.get("summary");
            eq(sum.get("orderedQty"), 4L);
            eq(sum.get("shippedQty"), 3L);
            eq(sum.get("receivedQty"), 2L);
            eq(sum.get("estimatedShippedCostCents"), 3750L);
            eq(sum.get("estimatedReceivedCostCents"), 2500L);
            String csv = f.query.supplierReconciliationCsv(rep);
            yes(csv.startsWith("\uFEFFdispatchId,"));
            yes(csv.contains("'=公式注入商品名"));
            yes(csv.contains("SF-REC-1"));
            reject("FORBIDDEN", () -> f.query.supplierReconciliation(BUYER, f.merchant.id(), sup.id(), null, null));
        });
        test("T127_legacy_json_snapshots_decode_cleanly_with_fulfillment_defaults", f -> {
            var oldOffer = f.json.decode(
                    "{\"id\":\"off_old\",\"version\":0,\"merchantId\":\"m1\",\"spuId\":\"s1\",\"skuCode\":\"k1\",\"title\":\"旧批发\",\"category\":\"GENERAL\",\"unit\":\"件\",\"minOrderQty\":1,\"purchaseStep\":1,\"tiers\":[{\"threshold\":1,\"unitPriceCents\":1000}],\"mixedGroupId\":\"\",\"deliveryMethods\":[\"SHIP\"],\"deliveryFeeCents\":0,\"description\":\"desc\",\"images\":[\"img1\"],\"specs\":{}}",
                    WholesaleOffer.class);
            eq(oldOffer.fulfillmentMode(), FulfillmentMode.COMPANY_WAREHOUSE);
            eq(oldOffer.supplierId(), "");
            eq(oldOffer.supplierCostCents(), null);
            var oldLine = f.json.decode(
                    "{\"lineId\":\"l1\",\"listingId\":\"l1\",\"stockId\":\"l1\",\"contentVersion\":0,\"title\":\"旧行\",\"quantity\":2,\"goodsCents\":2000,\"priceBasis\":\"B\",\"disclosureSnapshot\":\"{}\",\"quotationId\":\"\"}",
                    OrderLine.class);
            eq(oldLine.fulfillmentMode(), FulfillmentMode.COMPANY_WAREHOUSE);
            eq(oldLine.supplierId(), "");
            var oldShip = f.json.decode(
                    "{\"id\":\"sh_old\",\"version\":0,\"ownerId\":\"b1\",\"merchantId\":\"m1\",\"orderId\":\"o1\",\"method\":\"SHIP\",\"quantities\":{\"l1\":1},\"received\":{},\"carrier\":\"顺丰\",\"trackingNo\":\"SF1\",\"pickupLocation\":\"\",\"pickupExpiresAt\":null,\"pickupHash\":\"\",\"state\":\"SHIPPED\"}",
                    Shipment.class);
            eq(oldShip.fulfillmentMode(), FulfillmentMode.COMPANY_WAREHOUSE);
            eq(oldShip.trackingSource(), "OPS_MANUAL");
            eq(oldShip.trackingCorrectionCount(), 0);
        });
        test("T128_api_router_masks_supplier_api_key_hash_and_routes_supplier_api", f -> {
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "路由安全厂", "周", "13966660001", ""));
            var keyResp = f.suppliers.rotateApiKey(SELLER, sup.id());
            String apiKey = (String) keyResp.get("apiKey");
            var sess = f.identity.register("sup_ops_user", "Passw0rd123456!");
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), sess.userId(), Set.of("FULFILLMENT")));
            var listResp = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/query",
                    Map.of("view", "suppliers", "scope", "merchant", "merchantId", f.merchant.id()),
                    Map.of("authorization", "Bearer " + sess.token()), "", "127.0.0.1"));
            eq(listResp.status(), 200);
            String body = new String(listResp.body(), java.nio.charset.StandardCharsets.UTF_8);
            yes(!body.contains("apiKeyHash"));
            yes(body.contains("apiKeyPrefix"));
            // 外部回传路由未带密钥返回 401
            var badApi = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/supplier-api/shipments", Map.of(), Map.of(),
                    "{\"dispatchId\":\"d1\",\"externalShipmentNo\":\"e1\",\"quantities\":{\"l1\":1},\"carrier\":\"顺丰\",\"carrierCode\":\"SF\",\"trackingNo\":\"SF1\"}",
                    "127.0.0.1"));
            eq(badApi.status(), 401);
            // 合法密钥回调未知 dispatch 返回 404
            var nfApi = router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/supplier-api/shipments",
                    Map.of(), Map.of("x-supplier-id", sup.id(), "x-supplier-key", apiKey),
                    "{\"dispatchId\":\"disp_missing\",\"externalShipmentNo\":\"e2\",\"quantities\":{\"l1\":1},\"carrier\":\"顺丰\",\"carrierCode\":\"SF\",\"trackingNo\":\"SF1\"}",
                    "127.0.0.1"));
            eq(nfApi.status(), 404);
        });
        test("T129_order_product_evidence_works_for_dropship_after_suspension", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "快照图片测试厂", "吴", "13977770001", ""));
            var wImg = f.proof(SELLER, "PRODUCT");
            var cImg = f.proof(SELLER, "PRODUCT");
            var otherPrivate = f.proof(SELLER, "PAYMENT");
            var dropW = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-snap", "sku-snap", "代发批发快照图", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 0, "代发描述",
                    List.of(wImg.id()), 10, Map.of(),
                    "SUPPLIER_DROPSHIP", sup.id(), "SN-W1", 500L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropW.id(), dropW.version(), true, "通过"));
            var wOrder = f.order(dropW.id(), 1);
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(dropW.id(), "下架测试"));
            eq(f.evidenceCases.orderProductEvidence(BUYER, wOrder.id(), wImg.id()).id(), wImg.id());
            reject("NOT_FOUND", () -> f.evidenceCases.orderProductEvidence(BUYER, wOrder.id(), otherPrivate.id()));

            var disc = new Disclosure("USED_EQUIPMENT", "轻微划痕，功能正常", 2025, "测试仓", List.of(cImg.id()), "现场装卸确认",
                    "按已发布规则", "policy-v1");
            var dropC = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(), "代发清仓快照图", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine(f.key(), "清仓设备", 5, "台")),
                    2000, false, disc, Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plusSeconds(86400),
                    "SUPPLIER_DROPSHIP", sup.id(), "SN-C1", 900L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropC.id(), dropC.version(), true, "通过"));
            var cOrder = f.order(dropC.id(), 1);
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(dropC.id(), "清仓下架测试"));
            eq(f.evidenceCases.orderProductEvidence(BUYER, cOrder.id(), cImg.id()).id(), cImg.id());
            reject("NOT_FOUND", () -> f.evidenceCases.orderProductEvidence(BUYER, cOrder.id(), wImg.id()));
        });
        test("T130_invoice_profile_validation_and_ownership_isolation", f -> {
            // 个人专票拒绝
            reject("SPECIAL_INVOICE_REQUIRES_ENTERPRISE", () -> f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(null, "SPECIAL", "PERSONAL", "张三", "", "a@b.com", "工行",
                            "62220001",
                            "杭州", "0571-1")));
            // 企业缺少税号或格式非法拒绝
            reject("INVALID_TAX_ID", () -> f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(null, "NORMAL", "ENTERPRISE", "杭州采购有限公司", "123", "a@b.com",
                            "", "",
                            "", "")));
            // 专票缺少开户行/账号/地址/电话拒绝
            reject("SPECIAL_INVOICE_FIELDS_REQUIRED", () -> f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(null, "SPECIAL", "ENTERPRISE", "杭州采购有限公司",
                            "91330100MA27X12345",
                            "fin@buyer.com", "工行", "", "", "")));
            // 合法专票与个人普票创建、修改、删除与跨用户隔离
            var p1 = f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(null, "SPECIAL", "ENTERPRISE", "杭州采购有限公司",
                            "91330100MA27X12345",
                            "fin@buyer.com", "中国工商银行杭州分行", "1202020109001234567", "杭州市拱墅区石祥路100号", "0571-88001122"));
            eq(p1.state(), "ACTIVE");
            eq(p1.merchantId(), "");
            var p2 = f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(null, "NORMAL", "PERSONAL", "李四", "", "li@buyer.com", "", "",
                            "",
                            ""));
            eq(p2.taxId(), "");
            // 其他用户不可修改或删除
            reject("NOT_FOUND", () -> f.invoices.saveProfile(OTHER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(p1.id(), "NORMAL", "ENTERPRISE", "篡改抬头", "91330100MA27X12345",
                            "",
                            "", "", "", "")));
            reject("NOT_FOUND",
                    () -> f.invoices.deleteProfile(OTHER, f.key(), new ScalarRequests.InvoiceProfileDelete(p1.id())));
            // 本人修改并删除
            var updated = f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(p1.id(), "NORMAL", "ENTERPRISE", "杭州采购集团",
                            "91330100MA27X12345",
                            "new@buyer.com", "", "", "", ""));
            eq(updated.version(), 1L);
            eq(updated.title(), "杭州采购集团");
            var deleted = f.invoices.deleteProfile(BUYER, f.key(), new ScalarRequests.InvoiceProfileDelete(p1.id()));
            eq(deleted.state(), "DELETED");
            reject("INVOICE_PROFILE_DELETED",
                    () -> f.invoices.deleteProfile(BUYER, f.key(), new ScalarRequests.InvoiceProfileDelete(p1.id())));
        });
        test("T131_invoice_request_only_for_paid_self_operated_orders_and_preserves_snapshot", f -> {
            var prof = f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(null, "NORMAL", "ENTERPRISE", "原抬头公司", "91330100MA27X12345",
                            "inv@buyer.com", "", "", "", ""));
            var offer = f.offer(1, 1, 10);
            var thirdPartyOrder = f.order(offer.id(), 2);
            // 非自营商家拒绝
            reject("INVOICE_SELF_OPERATED_ONLY", () -> f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(thirdPartyOrder.id(), prof.id())));
            // 切换为自营后，历史第三方订单仍按成交快照拒绝；新自营未付款订单拒绝 ORDER_NOT_PAID
            f.makeSelfOperated();
            f.paid(thirdPartyOrder);
            reject("INVOICE_SELF_OPERATED_ONLY", () -> f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(thirdPartyOrder.id(), prof.id())));
            var order = f.order(offer.id(), 2);
            reject("ORDER_NOT_PAID", () -> f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(order.id(), prof.id())));
            // 付款后其他用户不可代申请
            f.paid(order);
            reject("NOT_FOUND", () -> f.invoices.request(OTHER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL", "PERSONAL", "他人", "", "", "",
                            "", "",
                            "")));
            // 存在在途退款冻结时阻止开票
            var as = f.refund(order, 1);
            reject("REFUND_IN_PROGRESS_BLOCKS_INVOICE", () -> f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(order.id(), prof.id())));
            f.after.withdraw(BUYER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            // 正常申请开票，金额由服务端权威计算
            var req = f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(order.id(), prof.id()));
            eq(req.id(), "inv_" + order.id());
            eq(req.state(), "REQUESTED");
            eq(req.amountCents(), order.totalCents());
            eq(req.title(), "原抬头公司");
            // 重复申请拒绝
            reject("INVOICE_ALREADY_EXISTS", () -> f.invoices.request(BUYER, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(order.id(), prof.id())));
            // 后续修改并删除抬头档案不影响历史开票快照
            f.invoices.saveProfile(BUYER, f.key(),
                    new ScalarRequests.InvoiceProfileSave(prof.id(), "NORMAL", "ENTERPRISE",
                            "已变更抬头", "91330100MA27X99999", "", "", "", "", ""));
            f.invoices.deleteProfile(BUYER, f.key(), new ScalarRequests.InvoiceProfileDelete(prof.id()));
            eq(f.get(InvoiceRequest.class, req.id()).title(), "原抬头公司");
            eq(f.get(InvoiceRequest.class, req.id()).taxId(), "91330100MA27X12345");
        });
        test("T132_invoice_issue_pdf_and_buyer_download_isolation", f -> {
            f.makeSelfOperated();
            // PDF 魔数校验与用途隔离：PRODUCT 不可传 PDF，假 PDF 被拒
            reject("UNSUPPORTED_FILE_TYPE", () -> f.evidenceCases.upload(FINANCE, f.key(),
                    new ScalarRequests.EvidenceUpload("application/pdf", PDF, "PRODUCT")));
            reject("UNSUPPORTED_FILE_TYPE", () -> f.evidenceCases.upload(FINANCE, f.key(),
                    new ScalarRequests.EvidenceUpload("application/pdf", PNG, "INVOICE")));
            var pdf = f.invoicePdf(FINANCE);
            var wrongPurpose = f.proof(FINANCE, "PAYMENT");
            var offer = f.offer(1, 1, 10);
            var o1 = f.order(offer.id(), 2);
            f.paid(o1);
            var o2 = f.order(offer.id(), 1);
            f.paid(o2);
            var inv1 = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(o1.id(), null, "NORMAL",
                            "ENTERPRISE", "买方甲", "91330100MA27X11111", "a@b.com", "", "", "", ""));
            var inv2 = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(o2.id(), null, "NORMAL",
                            "ENTERPRISE", "买方甲", "91330100MA27X11111", "a@b.com", "", "", "", ""));
            // 非财务角色不可开票；错误文件用途拒绝
            reject("FORBIDDEN", () -> f.invoices.issue(SELLER, f.key(),
                    new ScalarRequests.InvoiceIssue(inv1.id(), "INV-2026-0001", pdf.id())));
            reject("WRONG_EVIDENCE_PURPOSE", () -> f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(inv1.id(), "INV-2026-0001", wrongPurpose.id())));
            // 财务正常开具
            var issued = f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(inv1.id(), "INV-2026-0001", pdf.id()));
            eq(issued.state(), "ISSUED");
            eq(issued.invoiceNo(), "INV-2026-0001");
            eq(issued.evidenceId(), pdf.id());
            eq(issued.issuedBy(), FINANCE.userId());
            // 同一发票号不可复用在第二笔订单
            var pdf2 = f.invoicePdf(FINANCE);
            reject("UNIQUE_CLAIM_CONFLICT", () -> f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(inv2.id(), "INV-2026-0001", pdf2.id())));
            // 买家本人、财务、商家订单读权限可下载 PDF，无关买家 404 隔离
            eq(f.evidenceCases.authorizedEvidence(BUYER, pdf.id()).mediaType(), "application/pdf");
            eq(f.evidenceCases.authorizedEvidence(FINANCE, pdf.id()).id(), pdf.id());
            eq(f.evidenceCases.authorizedEvidence(SELLER, pdf.id()).id(), pdf.id());
            reject("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(OTHER, pdf.id()));
        });
        test("T133_invoice_reject_and_resubmit_recalculates_net_amount", f -> {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 3);
            f.paid(order);
            var req = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL",
                            "ENTERPRISE", "旧名称公司", "91330100MA27X22222", "", "", "", "", ""));
            var rej = f.invoices.reject(FINANCE, f.key(), new ScalarRequests.InvoiceReject(req.id(), "税号与企业名称不符"));
            eq(rej.state(), "REJECTED");
            eq(rej.rejectReason(), "税号与企业名称不符");
            // 驳回后若发生1件部分退款，再重提应按净已付金额自动重算
            var as = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意部分退"));
            var r = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(r.id(), "REF-PART-1", r.amountCents()));
            var resub = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL",
                            "ENTERPRISE", "正确名称公司", "91330100MA27X33333", "ok@b.com", "", "", "", ""));
            eq(resub.state(), "REQUESTED");
            eq(resub.amountCents(), order.totalCents() - r.amountCents());
            eq(resub.title(), "正确名称公司");
            var pdf = f.invoicePdf(FINANCE);
            var issued = f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(resub.id(), "INV-2026-0002", pdf.id()));
            eq(issued.state(), "ISSUED");
            eq(issued.amountCents(), order.totalCents() - r.amountCents());
        });
        test("T134_refund_on_issued_invoice_triggers_red_flush_and_mark_red_flushed", f -> {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var req = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL",
                            "ENTERPRISE", "红冲测试公司", "91330100MA27X44444", "", "", "", "", ""));
            var bluePdf = f.invoicePdf(FINANCE);
            var issued = f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(req.id(), "BLUE-2026-001", bluePdf.id()));
            eq(issued.state(), "ISSUED");
            // 订单发生退款落账后，已开发票自动进入 RED_FLUSH_REQUIRED
            var as = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意退款"));
            var r = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(r.id(), "REF-RF-1", r.amountCents()));
            var flagged = f.get(InvoiceRequest.class, req.id());
            eq(flagged.state(), "RED_FLUSH_REQUIRED");
            yes(flagged.redFlushReason().contains(r.id()));
            // 待红冲阶段尚未完成红字核销，不可提前覆盖重提
            reject("INVOICE_ALREADY_EXISTS",
                    () -> f.invoices.request(BUYER, f.key(), new ScalarRequests.InvoiceRequestCreate(order.id(), null,
                            "NORMAL", "ENTERPRISE", "红冲测试公司", "91330100MA27X44444", "", "", "", "", "")));
            // 红字发票号不可与蓝字相同
            var redPdf = f.invoicePdf(FINANCE);
            reject("RED_FLUSH_INVOICE_NO_DUPLICATE", () -> f.invoices.markRedFlushed(FINANCE, f.key(),
                    new ScalarRequests.InvoiceMarkRedFlushed(req.id(), "BLUE-2026-001", redPdf.id())));
            // 财务登记红冲完成，买家可下载红字发票，无关用户拒绝
            var flushed = f.invoices.markRedFlushed(FINANCE, f.key(),
                    new ScalarRequests.InvoiceMarkRedFlushed(req.id(), "RED-2026-001", redPdf.id(), req.amountCents()));
            eq(flushed.state(), "RED_FLUSHED");
            eq(flushed.redFlushInvoiceNo(), "RED-2026-001");
            eq(flushed.redFlushEvidenceId(), redPdf.id());
            eq(f.evidenceCases.authorizedEvidence(BUYER, redPdf.id()).id(), redPdf.id());
            reject("NOT_FOUND", () -> f.evidenceCases.authorizedEvidence(OTHER, redPdf.id()));
        });
        test("T135_refund_on_requested_invoice_auto_rejects_stale_request", f -> {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var req = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL",
                            "ENTERPRISE", "未开先退公司", "91330100MA27X55555", "", "", "", "", ""));
            // 尚未开具时发生全额退款（含运费）
            var as = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(order.id(), "REFUND_ONLY",
                            Map.of(order.lines().get(0).lineId(), 2),
                            true, "整单退款", List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意全退"));
            var r = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(r.id(), "REF-FULL-1", r.amountCents()));
            var autoRejected = f.get(InvoiceRequest.class, req.id());
            eq(autoRejected.state(), "REJECTED");
            yes(autoRejected.rejectReason().contains(r.id()));
            // 无法再直接开具旧申请，且全额退款后净额为0不可重提
            var pdf = f.invoicePdf(FINANCE);
            reject("INVOICE_NOT_REQUESTED", () -> f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(req.id(), "INV-STALE-1", pdf.id())));
            reject("INVOICE_AMOUNT_INVALID",
                    () -> f.invoices.request(BUYER, f.key(), new ScalarRequests.InvoiceRequestCreate(order.id(), null,
                            "NORMAL", "ENTERPRISE", "未开先退公司", "91330100MA27X55555", "", "", "", "", "")));
        });
        test("T136_invoice_read_views_and_router_pdf_download_headers", f -> {
            f.makeSelfOperated();
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            var buyerSess = f.identity.register("inv_buyer_http", "Passw0rd123456!");
            var buyerActor = new Actor(buyerSess.userId());
            var prof = f.invoices.saveProfile(buyerActor, f.key(), new ScalarRequests.InvoiceProfileSave(null, "NORMAL",
                    "ENTERPRISE", "路由测试企业", "91330100MA27X66666", "r@b.com", "", "", "", ""));
            // 抬头列表仅本人 buyer 视图可读，平台/商家视图拒绝
            eq(f.query.list(buyerActor, "invoiceProfiles", "buyer", null, null, null).items().size(), 1);
            reject("FORBIDDEN", () -> f.query.list(FINANCE, "invoiceProfiles", "platform", null, null, null));
            reject("FORBIDDEN", () -> f.query.list(SELLER, "invoiceProfiles", "merchant", f.merchant.id(), null, null));
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "invoiceProfiles", prof.id()));
            // 订单开票列表：买家看本人、财务看平台、商家看本店、他人隔离
            var offer = f.offer(1, 1, 10);
            var q = f.checkout.preview(buyerActor, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));
            var order = f.checkout.place(buyerActor, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            f.paid(order);
            var inv = f.invoices.request(buyerActor, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(order.id(), prof.id()));
            var pdf = f.invoicePdf(FINANCE);
            f.invoices.issue(FINANCE, f.key(), new ScalarRequests.InvoiceIssue(inv.id(), "INV-HTTP-001", pdf.id()));
            eq(f.query.list(buyerActor, "invoices", "buyer", null, null, null).items().size(), 1);
            eq(f.query.list(FINANCE, "invoices", "platform", null, null, null).items().size(), 1);
            eq(f.query.list(SELLER, "invoices", "merchant", f.merchant.id(), null, null).items().size(), 1);
            eq(f.query.list(OTHER, "invoices", "buyer", null, null, null).items().size(), 0);
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "invoices", inv.id()));
            var detail = router
                    .handle(new com.yifulu.market.api.Transport.Request("GET", "/api/resources/invoices/" + inv.id(),
                            Map.of(), Map.of("authorization", "Bearer " + buyerSess.token()), "", "127.0.0.1"));
            eq(detail.status(), 200);
            var invoiceData = (Map<?, ?>) ((Map<?, ?>) f.json
                    .parse(new String(detail.body(), java.nio.charset.StandardCharsets.UTF_8))).get("data");
            eq(invoiceData.get("redAmountVerificationRequired"), false);
            var documentHistory = (List<?>) invoiceData.get("history");
            eq(documentHistory.size(), 1);
            var document = (Map<?, ?>) documentHistory.get(0);
            eq(document.keySet(),
                    Set.of("number", "blueInvoiceNo", "evidenceId", "amountCents", "registeredAt", "verifiedAt"));
            eq(document.get("number"), "INV-HTTP-001");
            eq(document.get("evidenceId"), pdf.id());
            eq(((Number) document.get("amountCents")).longValue(), inv.amountCents());
            // ApiRouter 返回 PDF 二进制与安全下载头
            var dl = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/evidence/" + pdf.id(),
                    Map.of(), Map.of("authorization", "Bearer " + buyerSess.token()), "", "127.0.0.1"));
            eq(dl.status(), 200);
            eq(dl.contentType(), "application/pdf");
            yes(dl.headers().getOrDefault("Content-Disposition", "").contains("attachment"));
            yes(new String(dl.body(), java.nio.charset.StandardCharsets.UTF_8).startsWith("%PDF-"));
        });
        test("T137_wechat_shipping_outbox_skips_non_wechat_and_unconfigured_fail_closed", f -> {
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order); // TEST 支付非真实微信支付
            var sh = f.ship(order, 2);
            f.jobs.dispatch();
            var sync = f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh.id()));
            eq(sync.state(), "SKIPPED_NON_WECHAT");
            eq(sync.logisticsType(), 1);
            // 真实微信支付订单但未配置上传开关 -> SKIPPED_NOT_CONFIGURED，不产生任何外呼且重试被 fail-closed 拒绝
            var o2 = f.order(offer.id(), 1);
            f.db.transact(tx -> {
                var cur = tx.get(TradeOrder.class, o2.id());
                var payOrder = new PaymentOrder("pay_" + o2.id(), 0, BUYER.userId(), f.merchant.id(), o2.id(), "WECHAT",
                        cur.payeeRef(), o2.totalCents(), "SUCCEEDED", "4200001234567890", f.time.instant(), 0);
                tx.save(payOrder, -1);
                tx.save(cur.paid(), cur.version());
                return null;
            });
            var sh2 = f.ship(o2, 1);
            f.jobs.dispatch();
            var sync2 = f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh2.id()));
            eq(sync2.state(), "SKIPPED_NOT_CONFIGURED");
            eq(f.wechatShipping.sweep().get("synced"), 0);
            reject("WECHAT_SHIPPING_NOT_CONFIGURED",
                    () -> f.wechatShipping.retry(FINANCE, f.key(), new ScalarRequests.WechatShippingRetry(sync2.id())));
        });
        test("T138_wechat_shipping_outbox_async_sweep_uploads_and_retries_with_backoff", f -> {
            // 绑定买家 openId，模拟真实微信支付单 + 可配置 Fake Port（先失败一次，退避后再成功）
            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, BUYER.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "wx_openid_buyer_001",
                        u.platformRoles(), u.enabled()), u.version());
                return null;
            });
            var calls = new ArrayList<WechatShippingPort.UploadCommand>();
            var failFirst = new java.util.concurrent.atomic.AtomicBoolean(true);
            WechatShippingPort fakePort = new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand c) {
                    calls.add(c);
                    if (failFirst.getAndSet(false))
                        return new UploadResult(false, 40001, "temporary token error", "rid-err-1");
                    return new UploadResult(true, 0, "ok", "rid-ok-1");
                }
            };
            var wxShip = new WechatShippingSyncCases(f.s, fakePort);
            f.jobs.attachWechatShipping(wxShip);

            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.db.transact(tx -> {
                var cur = tx.get(TradeOrder.class, order.id());
                tx.save(new PaymentOrder("pay_" + order.id(), 0, BUYER.userId(), f.merchant.id(), order.id(), "WECHAT",
                        cur.payeeRef(), order.totalCents(), "SUCCEEDED", "42000099887766", f.time.instant(), 0), -1);
                tx.save(cur.paid(), cur.version());
                return null;
            });
            var sh = f.ship(order, 2);
            // 1) Outbox 消费阶段仅入队 PENDING，不调用外部网络
            f.jobs.dispatch();
            eq(calls.size(), 0);
            var queued = f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh.id()));
            eq(queued.state(), "PENDING");
            // 2) 首次 sweep 失败进入 FAILED 并设置退避时间
            var first = wxShip.sweep();
            eq(first.get("failed"), 1);
            eq(calls.size(), 1);
            var failedSync = f.get(WechatShippingSync.class, queued.id());
            eq(failedSync.state(), "FAILED");
            eq(failedSync.attempts(), 1);
            yes(failedSync.nextAttemptAt().isAfter(f.time.instant()));
            // 退避未到期前不重复呼叫
            eq(wxShip.sweep().get("synced"), 0);
            eq(calls.size(), 1);
            // 3) 退避到期后自动重试成功落库 SYNCED
            f.time.add(60);
            var second = wxShip.sweep();
            eq(second.get("synced"), 1);
            eq(calls.size(), 2);
            var synced = f.get(WechatShippingSync.class, queued.id());
            eq(synced.state(), "SYNCED");
            eq(synced.providerTraceId(), "rid-ok-1");
            eq(calls.get(1).logisticsType(), 1);
            eq(calls.get(1).payerOpenId(), "wx_openid_buyer_001");
            // 4) 门店自提核销事件同样走 Outbox -> logisticsType=4
            var pOrder = f.checkout.place(BUYER, f.key(),
                    new ScalarRequests.PlaceOrder(f.previewPickup(offer.id(), 1).id()));
            f.db.transact(tx -> {
                var cur = tx.get(TradeOrder.class, pOrder.id());
                tx.save(new PaymentOrder("pay_" + pOrder.id(), 0, BUYER.userId(), f.merchant.id(), pOrder.id(),
                        "WECHAT", cur.payeeRef(), pOrder.totalCents(), "SUCCEEDED", "42000011223344", f.time.instant(),
                        0), -1);
                tx.save(cur.paid(), cur.version());
                return null;
            });
            var pSh = f.ship(pOrder, 1);
            f.fulfill.pickup(SELLER, f.key(),
                    new ScalarRequests.Pickup(pSh.id(), f.fulfill.pickupCode(BUYER, pSh.id())));
            f.jobs.dispatch();
            eq(wxShip.sweep().get("synced"), 1);
            eq(calls.get(2).logisticsType(), 4);
        });
        test("T139_wechat_shipping_adapter_token_cache_payload_and_fail_closed", f -> {
            var unconf = new com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter(false, "wx123",
                    "sec",
                    f.json, f.time, null);
            yes(!unconf.configured());
            reject("WECHAT_SHIPPING_NOT_CONFIGURED", () -> unconf.upload(new WechatShippingPort.UploadCommand("o1",
                    "s1", "4200001", "op1", 1, "SF", "SF123", "测试货品", "138****5678", true, f.time.instant())));
            var tokenCalls = new AtomicInteger();
            var captured = new ArrayList<String>();
            com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter.Wire wire = (method, url,
                    headers,
                    body) -> {
                if (url.contains("stable_token")) {
                    tokenCalls.incrementAndGet();
                    return new GatewayHttpResponse(200,
                            "{\"access_token\":\"tok_abc\",\"expires_in\":7200}");
                }
                captured.add(body);
                return new GatewayHttpResponse(200,
                        "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_live_test\"}");
            };
            var adapter = new com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter(true,
                    "wx_app_1",
                    "wx_sec_1", f.json, f.time, wire);
            yes(adapter.configured());
            var r1 = adapter.upload(new WechatShippingPort.UploadCommand("o1", "s1", "4200001", "op1", 1, "SF", "SF123",
                    "批发纸箱", "138****5678", true, f.time.instant()));
            var r2 = adapter.upload(new WechatShippingPort.UploadCommand("o2", "s2", "4200002", "op2", 4, "", "",
                    "自提设备", "", true, f.time.instant()));
            yes(r1.accepted());
            yes(r2.accepted());
            eq(tokenCalls.get(), 1); // token 命中缓存
            yes(captured.get(0).contains("\"transaction_id\":\"4200001\""));
            yes(captured.get(0).contains("\"receiver_contact\":\"138****5678\""));
            yes(captured.get(1).contains("\"logistics_type\":4"));
        });
        test("T140_wechat_shipping_manual_retry_rbac_and_read_scope", f -> {
            WechatShippingPort okPort = new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand c) {
                    return new UploadResult(true, 0, "ok", "rid-manual");
                }
            };
            var wxShip = new WechatShippingSyncCases(f.s, okPort);
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 1);
            f.paid(order);
            var sh = f.ship(order, 1);
            // 造一条 FAILED 状态同步单验证读视图权限与手动重试 RBAC
            String syncId = WechatShippingSync.idForShipment(sh.id());
            f.db.transact(tx -> {
                tx.save(new WechatShippingSync(syncId, 0, BUYER.userId(), f.merchant.id(), order.id(), sh.id(),
                        "pay_" + order.id(), "420000777", 1, "SF", "SF999", "FAILED", 3, "NET_ERR", "",
                        f.time.instant().plusSeconds(600), null, f.time.instant()), -1);
                return null;
            });
            // 买家不可读内部微信同步视图和资源
            reject("FORBIDDEN", () -> f.query.list(BUYER, "wechatShipping", "buyer", null, null, null));
            reject("NOT_FOUND", () -> f.query.resource(BUYER, "wechatShipping", syncId));
            // 平台财务/商家可读
            eq(f.query.list(FINANCE, "wechatShipping", "platform", null, null, null).items().size(), 1);
            eq(f.query.list(SELLER, "wechatShipping", "merchant", f.merchant.id(), null, null).items().size(), 1);
            // 非财务不可触发手动重试
            reject("FORBIDDEN", () -> wxShip.retry(SELLER, f.key(), new ScalarRequests.WechatShippingRetry(syncId)));
            var retried = wxShip.retry(FINANCE, f.key(), new ScalarRequests.WechatShippingRetry(syncId));
            eq(retried.state(), "PENDING");
            eq(retried.attempts(), 0);
        });
        test("T141_logistics_tracking_and_waybill_adapters_fail_closed_and_http_json", f -> {
            // 默认 NONE 严格 fail-closed
            var noneT = com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory
                    .trackingFromEnvironment(Map.of(), false, f.json, f.time, null);
            var noneW = com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory
                    .waybillFromEnvironment(Map.of(), false, f.json, null);
            yes(!noneT.configured());
            yes(!noneW.configured());
            reject("LOGISTICS_TRACKING_NOT_CONFIGURED", () -> noneT.query("SF", "SF1", "5678"));
            reject("WAYBILL_NOT_CONFIGURED", () -> noneW.create(new WaybillPort.WaybillRequest("m1", "o1", "SF", "发",
                    "13800000001", "杭州", "收", "13800000002", "上海", "货")));
            // LIVE_MODE 拒绝非 HTTPS 物流网关
            boolean rejectedHttp = false;
            try {
                com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory.trackingFromEnvironment(
                        Map.of("LOGISTICS_TRACKING_PROVIDER", "HTTP_JSON", "LOGISTICS_TRACKING_ENDPOINT",
                                "http://insecure.local/track", "LOGISTICS_TRACKING_API_KEY", "k1"),
                        true, f.json, f.time, null);
            } catch (IllegalArgumentException ex) {
                rejectedHttp = true;
            }
            yes(rejectedHttp);
            // HTTP_JSON 注入 Wire 正常解析轨迹与面单
            com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory.Wire tWire = (m, u, h,
                    b) -> new GatewayHttpResponse(200,
                            "{\"state\":\"IN_TRANSIT\",\"events\":[{\"time\":\"2026-11-15T01:00:00Z\",\"status\":\"COLLECTED\",\"description\":\"顺丰已揽收\",\"location\":\"杭州\"}]}");
            var tPort = com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory
                    .trackingFromEnvironment(
                            Map.of("LOGISTICS_TRACKING_PROVIDER", "HTTP_JSON", "LOGISTICS_TRACKING_ENDPOINT",
                                    "https://logistics.example/track", "LOGISTICS_TRACKING_API_KEY", "key1"),
                            true, f.json, f.time, tWire);
            var tr = tPort.query("SF", "SF100", "5678");
            eq(tr.state(), "IN_TRANSIT");
            eq(tr.events().size(), 1);
            eq(tr.events().get(0).location(), "杭州");
            com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory.Wire wWire = (m, u, h,
                    b) -> {
                eq(h.get("Idempotency-Key"), "verified-local-receipt");
                return new GatewayHttpResponse(200,
                        "{\"waybillId\":\"wb_001\",\"carrierCode\":\"SF\",\"trackingNo\":\"SF888001\",\"printPayload\":\"ZPL^XA^XZ\"}");
            };
            var wPort = com.yifulu.market.infrastructure.adapter.port.logistics.LogisticsAdapterFactory
                    .waybillFromEnvironment(Map.of("WAYBILL_PROVIDER", "HTTP_JSON", "WAYBILL_ENDPOINT",
                            "https://waybill.example", "WAYBILL_API_KEY", "key2"), true, f.json, wWire);
            var wb = wPort.create(new WaybillPort.WaybillRequest("m1", "o1", "SF", "发", "13800000001", "杭州", "收",
                    "13800000002", "上海", "货"), "verified-local-receipt");
            eq(wb.waybillId(), "wb_001");
            eq(wb.trackingNo(), "SF888001");
        });
        test("T142_router_health_exposes_slice4_readiness_and_tracking_route_isolation", f -> {
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            router.enableWechatShipping(f.wechatShipping);
            router.enableLogistics(f.logistics);
            var h = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/health", Map.of(), Map.of(),
                    "", "127.0.0.1"));
            eq(h.status(), 200);
            String hBody = new String(h.body(), java.nio.charset.StandardCharsets.UTF_8);
            yes(hBody.contains("\"wechatShippingUpload\":false"));
            yes(hBody.contains("\"logisticsTrackingProvider\":\"NONE\""));
            yes(hBody.contains("\"waybillProvider\":\"NONE\""));
            var buyerSess = f.identity.register("s4_buyer", "Passw0rd123456!");
            var otherSess = f.identity.register("s4_other", "Passw0rd123456!");
            var buyerActor = new Actor(buyerSess.userId());
            var offer = f.offer(1, 1, 10);
            var order = f.checkout.place(buyerActor, f.key(),
                    new ScalarRequests.PlaceOrder(f.preview(buyerActor, offer.id(), 1).id()));
            f.paid(order);
            var sh = f.ship(order, 1);
            // 未配置物流商 -> 本人访问返回 503，无关用户返回 404
            eq(router.handle(
                    new com.yifulu.market.api.Transport.Request("GET", "/api/shipments/" + sh.id() + "/tracking",
                            Map.of(), Map.of("authorization", "Bearer " + buyerSess.token()), "", "127.0.0.1"))
                    .status(), 503);
            eq(router.handle(
                    new com.yifulu.market.api.Transport.Request("GET", "/api/shipments/" + sh.id() + "/tracking",
                            Map.of(), Map.of("authorization", "Bearer " + otherSess.token()), "", "127.0.0.1"))
                    .status(), 404);
        });
        check("T143_enum_codec_roundtrip_blank_optional_and_domain_error_codes", () -> {
            var codec = new RecordJsonCodec();
            eq(codec.encode(SellerType.SELF_OPERATED), "\"SELF_OPERATED\"");
            eq(codec.decode("\"FACTORY\"", SellerType.class), SellerType.FACTORY);
            eq(codec.encode(Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP)), "[\"PICKUP\",\"SHIP\"]");
            // 可选枚举传空串时解码为 null 并由构造器赋予安全领域默认值
            var reviewBlank = codec.decode(
                    "{\"merchantId\":\"m1\",\"approve\":true,\"reason\":\"ok\",\"payeeRef\":\"p1\",\"sellerType\":\"\"}",
                    Commands.MerchantReview.class);
            eq(reviewBlank.sellerType(), null);
            // 必填枚举传空串仍由领域构造器拦截
            reject("INVALID_DELIVERY",
                    () -> codec.decode(
                            "{\"method\":\"\",\"receiver\":\"张\",\"phone\":\"13800000000\",\"address\":\"杭州\"}",
                            Delivery.class));
            // 非法枚举值按 CodedEnum 抛出精确业务异常，非 CodedEnum 抛出通用 INVALID_ENUM_<NAME>
            reject("INVALID_SELLER_TYPE", () -> codec.decode(
                    "{\"merchantId\":\"m1\",\"approve\":true,\"reason\":\"ok\",\"payeeRef\":\"p1\",\"sellerType\":\"SUPER_VIP\"}",
                    Commands.MerchantReview.class));
            reject("INVALID_FULFILLMENT_MODE", () -> codec.decode("\"THIRD_PARTY_MAGIC\"", FulfillmentMode.class));
            reject("INVALID_DELIVERY", () -> codec.decode("\"DRONE\"", DeliveryMethod.class));
            reject("INVALID_SCENE", () -> codec.decode("\"AUCTION\"", MarketScene.class));
            reject("INVALID_ENUM_PLAINSAMPLEENUM", () -> codec.decode("\"GAMMA\"", PlainSampleEnum.class));
            reject("JSON_EXPECTED_STRING", () -> codec.decode("123", SellerType.class));
        });
        check("T144_strict_request_rejects_unknown_fields_while_snapshot_tolerates_removed_fields", () -> {
            var codec = new RecordJsonCodec();
            String jsonWithRemoved = "{\"id\":\"mer_s1\",\"version\":1,\"ownerId\":\"u1\",\"legalName\":\"演进测试店\",\"qualificationRef\":\"ev1\",\"categories\":[\"GENERAL\"],\"members\":{},\"state\":\"ACTIVE\",\"reason\":\"ok\",\"payeeRef\":\"pay1\",\"selfOperated\":false,\"sellerType\":\"FACTORY\",\"deprecatedLegacyNote\":\"v1-field\",\"removedFlag\":true}";
            reject("UNKNOWN_FIELD_deprecatedLegacyNote", () -> codec.decode(jsonWithRemoved, Merchant.class));
            var restored = codec.decodeSnapshot(jsonWithRemoved, Merchant.class);
            eq(restored.id(), "mer_s1");
            eq(restored.sellerType(), SellerType.FACTORY);
        });
        check("T145_snapshot_upcaster_renames_fields_and_backfills_missing_primitives", () -> {
            var upcasters = SnapshotUpcasters.defaults().toBuilder()
                    .register(EvolvedSampleRecord.class, SnapshotUpcasters.renameField("legacyName", "currentName"))
                    .build();
            var codec = new RecordJsonCodec(upcasters);
            String oldJson = "{\"id\":\"ev_1\",\"legacyName\":\"迁移后名称\",\"retiredColumn\":\"ignore-me\"}";
            reject("UNKNOWN_FIELD_retiredColumn", () -> codec.decode(oldJson, EvolvedSampleRecord.class));
            var migrated = codec.decodeSnapshot(oldJson, EvolvedSampleRecord.class);
            eq(migrated.id(), "ev_1");
            eq(migrated.currentName(), "迁移后名称");
            eq(migrated.archived(), false);
            eq(migrated.retryCount(), 0);
            eq(migrated.surchargeCents(), 0L);
            // 显式写入 null 的原始类型字段即使在快照模式下仍须拒绝，防静默数据损坏
            reject("JSON_REQUIRED_PRIMITIVE", () -> codec.decodeSnapshot(
                    "{\"id\":\"ev_2\",\"currentName\":\"x\",\"archived\":null,\"retryCount\":1,\"surchargeCents\":0}",
                    EvolvedSampleRecord.class));
        });
        check("T146_file_uow_reloads_golden_v21_snapshots_with_deprecated_fields_and_legacy_cart", () -> {
            try {
                Path dir = Files.createTempDirectory("market-golden-snap-");
                Path dbFile = dir.resolve("golden.json");
                String rawDb = """
                        {
                          "schemaVersion": 2,
                          "claims": {"merchantSku:h1": "off_g1"},
                          "aggregates": [
                            {
                              "type": "Merchant",
                              "value": {
                                "id": "mer_g1", "version": 1, "ownerId": "u_s1", "legalName": "黄金样本自营仓",
                                "qualificationRef": "ev_q1", "categories": ["GENERAL"], "members": {},
                                "state": "ACTIVE", "reason": "ok", "payeeRef": "pay_g1", "selfOperated": true,
                                "obsoleteV20Tag": "should-be-ignored"
                              }
                            },
                            {
                              "type": "Category",
                              "value": {
                                "id": "GENERAL", "version": 0, "code": "GENERAL", "name": "日用百货",
                                "parentCode": "", "scenes": ["CLEARANCE", "WHOLESALE"], "sortOrder": 10,
                                "enabled": true, "legacyIcon": "box"
                              }
                            },
                            {
                              "type": "WholesaleOffer",
                              "value": {
                                "id": "off_g1", "version": 0, "merchantId": "mer_g1", "spuId": "spu_g1",
                                "skuCode": "SKU_G1", "title": "黄金样本纸箱", "category": "GENERAL", "unit": "箱",
                                "minOrderQty": 1, "purchaseStep": 1, "tiers": [{"threshold": 1, "unitPriceCents": 1500}],
                                "mixedGroupId": "", "deliveryMethods": ["SHIP", "PICKUP"], "deliveryFeeCents": 0,
                                "description": "黄金样本", "images": ["ev_img1"], "specs": {},
                                "removedDraftMemo": "v2.0"
                              }
                            },
                            {
                              "type": "Cart",
                              "value": {
                                "id": "u_b1", "version": 2,
                                "items": [{"offerId": "off_g1", "merchantId": "mer_g1", "quantity": 3, "seenVersion": 0}]
                              }
                            },
                            {
                              "type": "Shipment",
                              "value": {
                                "id": "sh_g1", "version": 0, "ownerId": "u_b1", "merchantId": "mer_g1",
                                "orderId": "ord_g1", "method": "SHIP", "quantities": {"off_g1": 3}, "received": {},
                                "carrier": "顺丰", "trackingNo": "SF_GOLDEN_1", "pickupLocation": "",
                                "pickupExpiresAt": null, "pickupHash": "", "state": "SHIPPED",
                                "legacyDispatcherNote": "old-field"
                              }
                            },
                            {
                              "type": "RefundOrder",
                              "value": {
                                "id": "refund_as_g1", "version": 1, "ownerId": "u_b1", "merchantId": "mer_g1",
                                "orderId": "ord_g1", "paymentId": "pay_ord_g1", "afterSalesId": "as_g1",
                                "amountCents": 1500, "state": "REQUESTED", "providerRefundNo": null,
                                "confirmedAt": null
                              }
                            }
                          ]
                        }
                        """;
                Files.writeString(dbFile, rawDb);
                try (var uow = new FileUnitOfWork(dbFile, new RecordJsonCodec())) {
                    var m = uow.readOnly(tx -> tx.get(Merchant.class, "mer_g1"));
                    eq(m.sellerType(), SellerType.SELF_OPERATED);
                    var cat = uow.readOnly(tx -> tx.get(Category.class, "GENERAL"));
                    eq(cat.scenes(), Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE));
                    var off = uow.readOnly(tx -> tx.get(WholesaleOffer.class, "off_g1"));
                    eq(off.fulfillmentMode(), FulfillmentMode.COMPANY_WAREHOUSE);
                    eq(off.deliveryMethods(), Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP));
                    var cart = uow.readOnly(tx -> tx.get(Cart.class, "u_b1"));
                    eq(cart.items().get(0).listingId(), "off_g1");
                    eq(cart.items().get(0).selected(), true);
                    var sh = uow.readOnly(tx -> tx.get(Shipment.class, "sh_g1"));
                    eq(sh.method(), DeliveryMethod.SHIP);
                    eq(sh.fulfillmentMode(), FulfillmentMode.COMPANY_WAREHOUSE);
                    var rf = uow.readOnly(tx -> tx.get(RefundOrder.class, "refund_as_g1"));
                    eq(rf.requestedBy(), "");
                    eq(rf.authorizedBy(), null);
                    eq(rf.authorizedAt(), null);
                }
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        test("T147_cart_batch_change_atomic_rollback_delta_and_idempotency", f -> {
            var sku1 = f.offer(2, 2, 50);
            var sku2 = f.offer(2, 2, 50);
            String idem = f.key();
            var batchCmd = new ScalarRequests.CartBatchChange(List.of(
                    new ScalarRequests.CartItemMutation(sku1.id(), null, 4, true),
                    new ScalarRequests.CartItemMutation(sku2.id(), null, 6, false)), null);
            var c1 = f.cart.batchCart(BUYER, idem, batchCmd);
            eq(c1.version(), 0L);
            eq(c1.items().size(), 2);
            eq(c1.items().get(0).quantity(), 4);
            eq(c1.items().get(0).selected(), true);
            eq(c1.items().get(1).quantity(), 6);
            eq(c1.items().get(1).selected(), false);
            // 幂等重放不会将 delta 翻倍
            var replay = f.cart.batchCart(BUYER, idem, batchCmd);
            eq(replay.version(), 0L);
            eq(replay.items().get(0).quantity(), 4);
            eq(replay.items().get(1).quantity(), 6);
            // 第2个SKU下架后，整批加购回滚，第1个SKU数量与版本号保持不变（0部分提交）
            f.listings.suspendListing(SELLER, f.key(), new ScalarRequests.ListingSuspend(sku2.id(), "临时下架"));
            reject("LISTING_NOT_PUBLISHED", () -> f.cart.batchCart(BUYER, f.key(),
                    new ScalarRequests.CartBatchChange(List.of(
                            new ScalarRequests.CartItemMutation(sku1.id(), null, 10, true),
                            new ScalarRequests.CartItemMutation(sku2.id(), null, 2, true)), null)));
            var afterRollback = f.query.cart(BUYER);
            eq(afterRollback.version(), 0L);
            eq(afterRollback.items().get(0).quantity(), 4);
            eq(afterRollback.items().get(1).quantity(), 6);
            // expectedVersion 校验冲突与下架商品移除（quantity=0）
            reject("VERSION_CONFLICT", () -> f.cart.batchCart(BUYER, f.key(),
                    new ScalarRequests.CartBatchChange(
                            List.of(new ScalarRequests.CartItemMutation(sku1.id(), 8, null, true)),
                            99L)));
            var cleaned = f.cart.batchCart(BUYER, f.key(),
                    new ScalarRequests.CartBatchChange(List.of(
                            new ScalarRequests.CartItemMutation(sku1.id(), null, 2, true),
                            new ScalarRequests.CartItemMutation(sku2.id(), 0, null, null)), 0L));
            eq(cleaned.version(), 1L);
            eq(cleaned.items().size(), 1);
            eq(cleaned.items().get(0).listingId(), sku1.id());
            eq(cleaned.items().get(0).quantity(), 6);
        });
        test("T148_checkout_from_cart_atomic_deduction_concurrent_edit_and_disabled_pickup_fallback", f -> {
            var sku1 = f.offer(5, 5, 100);
            var sku2 = f.offer(5, 5, 100);
            var pOther = f.proof(OTHER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("第二批发商", pOther.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-m2", SellerType.FACTORY));
            var img2 = f.proof(OTHER, "PRODUCT");
            var otherSku = f.listings.wholesale(OTHER, f.key(), new Commands.WholesaleCreate(m2.id(), "spu-m2",
                    "sku-m2", "异店商品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 800)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(img2.id()), 30));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(otherSku.id(), otherSku.version(), true, "通过"));

            f.cart.batchCart(BUYER, f.key(), new ScalarRequests.CartBatchChange(List.of(
                    new ScalarRequests.CartItemMutation(sku1.id(), 10, null, true),
                    new ScalarRequests.CartItemMutation(sku2.id(), 10, null, false),
                    new ScalarRequests.CartItemMutation(otherSku.id(), 5, null, true)), null));

            // 1) fromCart=true 预览期间另一标签页将 sku1 从 10 调增至 25 -> 下单原子扣减后保留差额 15，不影响未勾选和异店商品
            var quoteCart = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(sku1.id(), 10, "")), delivery("SHIP"), null,
                            true));
            yes(quoteCart.fromCart());
            f.cart.batchCart(BUYER, f.key(), new ScalarRequests.CartBatchChange(List.of(
                    new ScalarRequests.CartItemMutation(sku1.id(), 25, null, true)), null));
            f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quoteCart.id()));
            var cartAfterPartial = f.query.cart(BUYER);
            eq(cartAfterPartial.items().size(), 3);
            eq(cartAfterPartial.items().get(0).quantity(), 15);
            eq(cartAfterPartial.items().get(1).quantity(), 10);
            eq(cartAfterPartial.items().get(2).quantity(), 5);

            // 2) 再将剩余15件从进货车结算 -> sku1 被彻底移除，其余2项完好
            var quoteAll = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(sku1.id(), 15, "")), delivery("SHIP"), null,
                            true));
            f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quoteAll.id()));
            var cartAfterFull = f.query.cart(BUYER);
            eq(cartAfterFull.items().size(), 2);
            eq(cartAfterFull.items().get(0).listingId(), sku2.id());
            eq(cartAfterFull.items().get(1).listingId(), otherSku.id());

            // 3) Direct Buy (fromCart=false) 不触碰进货车
            var directQuote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(sku2.id(), 5, "")), delivery("SHIP"), null,
                            false));
            f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(directQuote.id()));
            eq(f.query.cart(BUYER).items().get(0).quantity(), 10);

            // 4) 停用全部 PickupPoint：无总仓自提地址时报 PICKUP_POINT_DISABLED，配置总仓地址后自动回退
            var pp = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointCreate(f.merchant.id(), "临时自提点", "杭州滨江1号", "0571-88880000",
                            "09:00-18:00"));
            f.merchantCases.updatePickupPoint(SELLER, f.key(),
                    new ScalarRequests.PickupPointUpdate(pp.id(), pp.name(), pp.address(), pp.contactPhone(),
                            pp.businessHours(), false));
            reject("PICKUP_POINT_DISABLED", () -> f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(sku1.id(), 5, "")),
                            new Delivery(DeliveryMethod.PICKUP, "自提人", "13800000000", ""), null, false)));
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new ScalarRequests.StorefrontSave(f.merchant.id(), "测试旗舰店", "", "简介", "0571-88889999",
                            "杭州余杭总仓自提台"));
            var fallbackQuote = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(sku1.id(), 5, "")),
                            new Delivery(DeliveryMethod.PICKUP, "自提人", "13800000000", ""), null, false));
            eq(fallbackQuote.delivery().address(), "杭州余杭总仓自提台");
            eq(f.query.shop(f.merchant.id()).get("legalName"), "测试清仓商家");
            @SuppressWarnings("unchecked")
            var sibs = (List<Map<String, Object>>) f.query.detail(sku1.id()).get("siblingSkus");
            eq(sibs.get(0).get("fulfillmentMode"), "COMPANY_WAREHOUSE");
            eq(sibs.get(0).get("deliveryFeeCents"), 300L);
        });
        test("T149_pickup_code_lookup_partial_pickup_cross_merchant_and_rate_limit", f -> {
            var offer = f.offer(1, 1, 20);
            var q = f.previewPickup(offer.id(), 5);
            var order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(q.id()));
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var sh1 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(lineId, 2), "", "", "1号自提台",
                            f.time.instant().plusSeconds(3600)));
            String code1 = f.fulfill.pickupCode(BUYER, sh1.id());

            // 1) 门店按8位提货码反查包裹预览，分批自提不提前完结订单
            var preview1 = f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), code1);
            eq(preview1.get("shipmentId"), sh1.id());
            eq(preview1.get("orderId"), order.id());
            eq(preview1.get("willCompleteOrder"), false);
            @SuppressWarnings("unchecked")
            var previewLines = (List<Map<String, Object>>) preview1.get("lines");
            eq(previewLines.get(0).get("shipmentQty"), 2);
            eq(previewLines.get(0).get("orderedQty"), 5);
            eq(previewLines.get(0).get("receivedQty"), 0);

            // 2) 跨商家隔离
            var pOther = f.proof(OTHER, "QUALIFICATION");
            var m2 = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("隔离商家", pOther.id(), Set.of("GENERAL")));
            m2 = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(m2.id(), true, "通过", "payee-iso"));
            final String m2Id = m2.id();
            reject("FORBIDDEN", () -> f.fulfill.lookupPickupByCode(OTHER, f.merchant.id(), code1));
            reject("INVALID_PICKUP_CODE", () -> f.fulfill.lookupPickupByCode(OTHER, m2Id, code1));

            // 3) 核销第1批包裹后订单仍保持 ACTIVE
            f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(sh1.id(), code1));
            var afterFirst = f.get(TradeOrder.class, order.id());
            eq(afterFirst.state(), "ACTIVE");
            eq(afterFirst.received().get(lineId), 2);

            // 4) 备妥第2批剩余3件，预览显示 willCompleteOrder=true；连续 >8 次错码触发 RATE_LIMITED
            var sh2 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(lineId, 3), "", "", "1号自提台",
                            f.time.instant().plusSeconds(3600)));
            String code2 = f.fulfill.pickupCode(BUYER, sh2.id());
            eq(f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), code2).get("willCompleteOrder"), true);
            for (int i = 0; i < 8; i++) {
                reject("INVALID_PICKUP_CODE",
                        () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), "00000000"));
            }
            reject("RATE_LIMITED", () -> f.fulfill.lookupPickupByCode(SELLER, f.merchant.id(), code2));
            reject("RATE_LIMITED", () -> f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(sh2.id(), code2)));
            // 5分钟滑动窗口过后自动恢复可核销
            f.time.add(301);
            f.fulfill.pickup(SELLER, f.key(), new ScalarRequests.Pickup(sh2.id(), code2));
            eq(f.get(TradeOrder.class, order.id()).state(), "COMPLETED");
        });
        test("T150_dropship_dispatch_auto_cancel_on_refund_and_supplier_shipments_pagination_over_120", f -> {
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "代发测试厂", "周厂", "13900001111", ""));
            f.suppliers.setMembers(SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(sup.id(), Set.of(OTHER.userId())));
            var img = f.proof(SELLER, "PRODUCT");
            var dropOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(f.merchant.id(),
                    "spu-drop-150", "sku-drop-150", "代发直邮纸箱", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "代发",
                    List.of(img.id()), 50, Map.of(), FulfillmentMode.SUPPLIER_DROPSHIP, sup.id(), "SUP-150", 1200L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropOffer.id(), dropOffer.version(), true, "通过"));

            // 1) 代发订单全额退款确认后，PENDING FulfillmentDispatch 自动转为 CANCELLED
            var order1 = f.order(dropOffer.id(), 3);
            var payment = f.paid(order1);
            f.pay.testConfirm(FINANCE, f.key(), new ScalarRequests.TestPayment(payment.id(), payment.amountCents(),
                    payment.payeeRef(), payment.providerTradeNo()));
            var dispatches = f.query.list(OTHER, "dispatches", "supplier", null, null, null, null).items();
            eq(dispatches.size(), 1);
            String disp1Id = ((FulfillmentDispatch) dispatches.get(0)).id();
            var as = f.after.open(BUYER, f.key(),
                    new ScalarRequests.AfterSalesOpen(order1.id(), "REFUND_ONLY", Map.of(dropOffer.id(), 3), false,
                            "买家取消代发订单", List.of(f.proof(BUYER, "AFTERSALES").id())));
            reject("AFTERSALES_BLOCKS_NEW_SHIPMENT", () -> f.fulfill.dispatchShip(OTHER, f.key(),
                    new ScalarRequests.DispatchShip(disp1Id, Map.of(dropOffer.id(), 3), "顺丰", "SF", "SF-BLOCKED")));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意全退"));
            var ref = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(ref.id(), "REF-DISP-150", ref.amountCents()));
            eq(f.get(TradeOrder.class, order1.id()).state(), "CLOSED");
            var cancelledDispatch = f.get(FulfillmentDispatch.class, disp1Id);
            eq(cancelledDispatch.state(), "CANCELLED");
            long eventCount = f.count(OutboxEvent.class);
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(ref.id(), "REF-DISP-150", ref.amountCents()));
            eq(f.get(FulfillmentDispatch.class, disp1Id), cancelledDispatch);
            eq(f.count(OutboxEvent.class), eventCount);

            // 2) 超过 120 条自营仓包裹后，供应商 shipments 分页仍可在单页扫描内精确返回代发包裹
            var whOffer = f.offer(1, 1, 200);
            var whOrder = f.order(whOffer.id(), 125);
            f.paid(whOrder);
            String whLineId = whOrder.lines().get(0).lineId();
            for (int i = 0; i < 125; i++) {
                f.fulfill.ship(SELLER, f.key(),
                        new ScalarRequests.Ship(whOrder.id(), Map.of(whLineId, 1), "顺丰", "WH-" + i, null, null));
            }
            var order2 = f.order(dropOffer.id(), 2);
            f.paid(order2);
            var disp2 = (FulfillmentDispatch) f.query
                    .list(OTHER, "dispatches", "supplier", null, null, null, "PENDING").items().get(0);
            var supShip = f.fulfill.dispatchShip(OTHER, f.key(),
                    new ScalarRequests.DispatchShip(disp2.id(), Map.of(dropOffer.id(), 2), "中通", "ZTO", "ZTO-SUP-150"));
            var supShipPage = f.query.list(OTHER, "shipments", "supplier", null, null, null, null);
            eq(supShipPage.items().size(), 1);
            eq(((Shipment) supShipPage.items().get(0)).id(), supShip.id());
        });
        test("T151_partial_refund_red_flushed_invoice_allows_net_balance_rerequest", f -> {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);
            var order = f.order(offer.id(), 3); // 3000 + 300 freight = 3300
            f.paid(order);
            var req1 = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL",
                            "ENTERPRISE", "红冲重开测试公司", "91330100MA27X77777", "fin@co.com", "", "", "", ""));
            eq(req1.amountCents(), 3300L);
            var bluePdf1 = f.invoicePdf(FINANCE);
            f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(req1.id(), "BLUE-151-001", bluePdf1.id()));

            // 部分退款 1 件 (1000 分) -> RED_FLUSH_REQUIRED -> RED_FLUSHED
            var as = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), true, "同意退1件"));
            var ref = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(ref.id(), "REF-151-1", ref.amountCents()));
            var redPdf = f.invoicePdf(FINANCE);
            var flushed = f.invoices.markRedFlushed(FINANCE, f.key(),
                    new ScalarRequests.InvoiceMarkRedFlushed(req1.id(), "RED-151-001", redPdf.id(),
                            req1.amountCents()));
            eq(flushed.state(), "RED_FLUSHED");

            // 净额 2300 > 0：允许重提开票申请并保留历史红冲审计字段
            var req2 = f.invoices.request(BUYER, f.key(),
                    new ScalarRequests.InvoiceRequestCreate(order.id(), null, "NORMAL",
                            "ENTERPRISE", "红冲重开新抬头公司", "91330100MA27X77778", "new@co.com", "", "", "", ""));
            eq(req2.state(), "REQUESTED");
            eq(req2.amountCents(), 2300L);
            eq(req2.title(), "红冲重开新抬头公司");
            eq(req2.redFlushInvoiceNo(), "RED-151-001");
            eq(req2.redFlushEvidenceId(), redPdf.id());
            eq(f.evidenceCases.authorizedEvidence(BUYER, redPdf.id()).id(), redPdf.id());

            var bluePdf2 = f.invoicePdf(FINANCE);
            var reissued = f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(req2.id(), "BLUE-151-002", bluePdf2.id()));
            eq(reissued.state(), "ISSUED");
            eq(reissued.amountCents(), 2300L);
            eq(reissued.invoiceNo(), "BLUE-151-002");
            eq(reissued.redFlushInvoiceNo(), "RED-151-001");
            eq(f.evidenceCases.authorizedEvidence(BUYER, bluePdf2.id()).id(), bluePdf2.id());
            eq(f.evidenceCases.authorizedEvidence(BUYER, redPdf.id()).id(), redPdf.id());
        });
        test("T152_corporate_bank_payment_extends_reservation_to_72h_without_premature_closing", f -> {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            Instant initialExpiry = order.expiresAt();
            f.time.add(600); // 下单10分钟后选择对公转账（第一阶段固定至下单起24h上传水单窗口）
            var bankPay = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(order.id(), "BANK"));
            var extendedOrder = f.get(TradeOrder.class, order.id());
            var extendedHold = f.get(StockReservation.class, order.id());
            yes(extendedOrder.expiresAt().isAfter(initialExpiry));
            eq(extendedOrder.expiresAt(), order.createdAt().plus(Duration.ofHours(24)));
            eq(extendedHold.expiresAt(), extendedOrder.expiresAt());

            // 超过原30m锁库窗口（推进2小时），跑批不得误判超时关单
            f.time.add(7200);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, order.id()).state(), "PENDING_PAYMENT");

            // 首次上传水单进入第二阶段（固定顺延至当前时间 + 72h），24小时后财务审核入账正常成交而非 PAYMENT_EXCEPTION
            var ev = f.proof(BUYER, "PAYMENT");
            Instant voucherTime = f.time.instant();
            var voucher = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(bankPay.id(), List.of(ev.id()), "对公电汇水单"));
            eq(f.get(TradeOrder.class, order.id()).expiresAt(), voucherTime.plus(Duration.ofHours(72)));
            eq(f.get(StockReservation.class, order.id()).expiresAt(), voucherTime.plus(Duration.ofHours(72)));
            f.time.add(24 * 3600);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, order.id()).state(), "PENDING_PAYMENT");
            f.pay.verifyBank(FINANCE, f.key(),
                    new ScalarRequests.BankVerify(voucher.id(), true, "BANK-TX-72H-OK", bankPay.amountCents(),
                            bankPay.payeeRef(), f.time.instant()));
            var paidOrder = f.get(TradeOrder.class, order.id());
            eq(paidOrder.state(), "ACTIVE");
            eq(paidOrder.paymentState(), "PAID");
            eq(f.get(StockReservation.class, order.id()).state(), "CONFIRMED");
        });
        test("T153_wechat_shipping_carrier_mapping_tracking_resync_live_login_guard_and_csv_sanitizer", f -> {
            // 1) 中文快递名自动映射标准微信编码，显式 carrierCode 优先，且更正单号重入队 PENDING 重传
            eq(WechatShippingSync.resolveExpressCompany("", "顺丰速运"), "SF");
            eq(WechatShippingSync.resolveExpressCompany("", "中通快递"), "ZTO");
            eq(WechatShippingSync.resolveExpressCompany("", "圆通速递"), "YTO");
            eq(WechatShippingSync.resolveExpressCompany("", "申通"), "STO");
            eq(WechatShippingSync.resolveExpressCompany("", "韵达"), "YD");
            eq(WechatShippingSync.resolveExpressCompany("", "极兔速递"), "JTSD");
            eq(WechatShippingSync.resolveExpressCompany("", "京东物流"), "JD");
            eq(WechatShippingSync.resolveExpressCompany("", "德邦快递"), "DBL");
            eq(WechatShippingSync.resolveExpressCompany("", "中国邮政EMS"), "EMS");
            eq(WechatShippingSync.resolveExpressCompany("", "跨越速运"), "KYE");
            eq(WechatShippingSync.resolveExpressCompany("", "安能物流"), "ANE");
            eq(WechatShippingSync.resolveExpressCompany("CUSTOM_CODE", "顺丰速运"), "CUSTOM_CODE");

            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, BUYER.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "wx_openid_153",
                        u.platformRoles(), u.enabled()), u.version());
                return null;
            });
            var uploads = new ArrayList<WechatShippingPort.UploadCommand>();
            var wxShip = new WechatShippingSyncCases(f.s, new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand c) {
                    uploads.add(c);
                    return new UploadResult(true, 0, "ok", "rid-" + uploads.size());
                }
            });
            f.jobs.attachWechatShipping(wxShip);
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 1);
            f.db.transact(tx -> {
                var cur = tx.get(TradeOrder.class, order.id());
                tx.save(new PaymentOrder("pay_" + order.id(), 0, BUYER.userId(), f.merchant.id(), order.id(), "WECHAT",
                        cur.payeeRef(), order.totalCents(), "SUCCEEDED", "4200001530001", f.time.instant(), 0), -1);
                tx.save(cur.paid(), cur.version());
                return null;
            });
            var sh = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(order.id(), Map.of(order.lines().get(0).lineId(), 1), "顺丰速运", "SF-OLD-1",
                            null,
                            null, null));
            f.jobs.dispatch();
            eq(wxShip.sweep().get("synced"), 1);
            eq(uploads.get(0).expressCompany(), "SF");
            eq(uploads.get(0).trackingNo(), "SF-OLD-1");

            f.fulfill.correctTracking(SELLER, f.key(),
                    new ScalarRequests.CorrectTracking(sh.id(), "中通快递", null, "ZTO-NEW-2", "录错快递更正"));
            var requeued = f.get(WechatShippingSync.class, WechatShippingSync.idForShipment(sh.id()));
            eq(requeued.state(), "PENDING");
            eq(requeued.attempts(), 0);
            eq(requeued.expressCompany(), "ZTO");
            eq(requeued.trackingNo(), "ZTO-NEW-2");
            f.jobs.dispatch();
            eq(wxShip.sweep().get("synced"), 1);
            eq(uploads.size(), 2);
            eq(uploads.get(1).expressCompany(), "ZTO");
            eq(uploads.get(1).trackingNo(), "ZTO-NEW-2");

            // 2) bootstrap 防抢注提权 + LIVE_MODE 系统保留名拦截 + CSV 前导空白公式注入防御
            f.identity.register("preexisting_buyer", "BuyerSecret12345!");
            boolean blockedTakeover = false;
            try {
                f.identity.bootstrap("preexisting_buyer", "WrongBootstrapPass123!");
            } catch (IllegalStateException expected) {
                blockedTakeover = expected.getMessage().contains("preexisting_buyer");
            }
            yes(blockedTakeover);
            var validBoot = f.identity.bootstrap("preexisting_buyer", "BuyerSecret12345!");
            yes(f.s.uow.readOnly(tx -> f.s.platformRolesForUser(tx, validBoot.id())).contains("ADMIN"));

            var liveSettings = new Settings(true, Set.of("GENERAL"), false, false, "APPROVAL-1", "CAT-1",
                    Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7));
            var liveSupport = new CaseSupport(new MemoryUnitOfWork(), f.json, f.s.security, f.time, liveSettings);
            var liveIdentity = new IdentityCases(liveSupport, c -> "", new AuthorizationCases(liveSupport));
            for (String reserved : List.of("admin", "market_admin", "root", "system", "demo_shop", "buyer_demo_01")) {
                reject("RESERVED_LOGIN", () -> liveIdentity.register(reserved, "ValidPassw0rd123!"));
            }

            eq(SupplierReconciliationQueryService.csvCell("  =cmd|'/C calc'!A0"), "'  =cmd|'/C calc'!A0");
            eq(SupplierReconciliationQueryService.csvCell("\t@SUM(A1:A2)"), "\"'\t@SUM(A1:A2)\"");
            eq(SupplierReconciliationQueryService.csvCell(" \n+1+2"), "\"' \n+1+2\"");
        });
        check("T154_batch_findall_and_enriched_query_views_single_read_transaction", () -> {
            var readTxCount = new AtomicInteger();
            var findAllCount = new AtomicInteger();
            var countingDb = new MemoryUnitOfWork() {
                @Override
                public synchronized <T> T readOnly(Function<ReadRepository, T> work) {
                    readTxCount.incrementAndGet();
                    return super.readOnly(delegate -> work.apply(new ReadRepository() {
                        public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                            return delegate.find(type, id);
                        }
                        public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                            findAllCount.incrementAndGet();
                            return delegate.findAll(type, ids);
                        }
                        public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query q) {
                            return delegate.query(type, q);
                        }
                    }));
                }
            };
            try (var f = new Fixture(countingDb)) {
                f.makeSelfOperated();
                f.merchantCases.saveStorefront(SELLER, f.key(),
                        new ScalarRequests.StorefrontSave(f.merchant.id(), "自营严选总仓", "", "简介", "400-800-0001", "杭州总仓"));
                f.merchantCases.createPickupPoint(SELLER, f.key(),
                        new ScalarRequests.PickupPointCreate(f.merchant.id(), "城东自提点", "杭州九堡1号", "0571-11112222",
                                "09:00-18:00"));
                var off = f.offer(2, 2, 30);
                var lot = f.lot("TAKE_ALL", 5);

                readTxCount.set(0);
                findAllCount.set(0);
                var enrichedListings = f.query.list(SELLER, "listings", "merchant", f.merchant.id(), null, null, null,
                        null, true);
                eq(readTxCount.get(), 1);
                yes(findAllCount.get() >= 4);
                eq(enrichedListings.items().size(), 2);
                @SuppressWarnings("unchecked")
                var firstRow = (Map<String, Object>) enrichedListings.items().get(0);
                yes(firstRow.get("_detail") != null);
                yes(firstRow.get("_inventory") != null);
                eq(firstRow.get("_merchantName"), "自营严选总仓");
                eq(firstRow.get("_sellerType"), "SELF_OPERATED");
                eq(firstRow.get("_merchantActive"), true);

                // 未传 enrich=true 保持原聚合类型返回
                var rawListings = f.query.list(SELLER, "listings", "merchant", f.merchant.id(), null, null, null);
                yes(rawListings.items().get(0) instanceof Listing);

                // merchants / quotes / aftersales enrich=true 与 orderId 精确过滤
                var enrichedMerchants = f.query.list(REVIEWER, "merchants", "platform", null, null, null, null, null,
                        true);
                @SuppressWarnings("unchecked")
                var mRow = (Map<String, Object>) enrichedMerchants.items().get(0);
                eq(mRow.get("_shopName"), "自营严选总仓");
                eq(mRow.get("_pickupPointCount"), 1);

                f.quotations.requestQuote(BUYER, f.key(), new ScalarRequests.QuoteRequest(lot.id(), 1, "诚意包批"));
                var enrichedQuotes = f.query.list(BUYER, "quotes", "buyer", null, null, null, null, null, true);
                @SuppressWarnings("unchecked")
                var qRow = (Map<String, Object>) enrichedQuotes.items().get(0);
                eq(qRow.get("_lotTitle"), lot.title());
                @SuppressWarnings("unchecked")
                var qLot = (Map<String, Object>) qRow.get("_lot");
                yes(!qLot.containsKey("supplierCostCents"));

                var o1 = f.order(off.id(), 2);
                f.paid(o1);
                var o2 = f.order(off.id(), 2);
                f.paid(o2);
                var as1 = f.refund(o1, 2);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as1.id(), true, "同意"));
                f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(as1.id()));
                var enrichedAs = f.query.list(SUPPORT, "aftersales", "platform", null, null, null, null, null, true);
                @SuppressWarnings("unchecked")
                var asRow = (Map<String, Object>) enrichedAs.items().get(0);
                yes(((TradeOrder) asRow.get("_order")).delivery().phone().contains("****"));
                yes(asRow.get("_refund") != null);

                eq(f.query.list(BUYER, "payments", "buyer", null, null, null, null, o1.id(), false).items().size(), 1);
                eq(f.query.list(BUYER, "refunds", "buyer", null, null, null, null, o1.id(), false).items().size(), 1);
                eq(f.query.list(BUYER, "refunds", "buyer", null, null, null, null, o2.id(), false).items().size(), 0);
            }
        });
        test("T155_logistics_waybill_and_wechat_shipping_simulators_fail_closed_in_live_and_close_sandbox_loop", f -> {
            // 1) LIVE_MODE=true 严格禁止任何物流/面单/微信发货沙箱启动
            boolean rejectedLiveTrack = false, rejectedLiveWb = false, rejectedLiveWxShip = false;
            try {
                LogisticsAdapterFactory.trackingFromEnvironment(Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"),
                        true, f.json, f.time, null);
            } catch (IllegalArgumentException expected) {
                rejectedLiveTrack = expected.getMessage().contains("LIVE_MODE=true");
            }
            try {
                LogisticsAdapterFactory.waybillFromEnvironment(Map.of("WAYBILL_PROVIDER", "SIMULATOR"), true, f.json,
                        null);
            } catch (IllegalArgumentException expected) {
                rejectedLiveWb = expected.getMessage().contains("LIVE_MODE=true");
            }
            try {
                WechatShippingAdapter.fromEnvironment(Map.of("WECHAT_SHIPPING_SIMULATOR_ENABLED", "true"), true, f.json,
                        f.time);
            } catch (IllegalArgumentException expected) {
                rejectedLiveWxShip = expected.getMessage().contains("LIVE_MODE=true");
            }
            yes(rejectedLiveTrack && rejectedLiveWb && rejectedLiveWxShip);

            // 2) LIVE_MODE=false 下沙箱电子面单、沙箱轨迹（未签收 vs 已签收）与模拟微信发货同步（含抖动重试）完整闭环
            var simTrack = LogisticsAdapterFactory.trackingFromEnvironment(
                    Map.of("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"), false, f.json, f.time, null);
            var simWb = LogisticsAdapterFactory.waybillFromEnvironment(Map.of("WAYBILL_PROVIDER", "SIMULATOR"), false,
                    f.json, null);
            var simLog = new LogisticsQueryCases(f.s, simTrack, simWb);
            var simWxPort = WechatShippingAdapter.fromEnvironment(Map.of("WECHAT_SHIPPING_SIMULATOR_ENABLED", "true"),
                    false, f.json, f.time);
            var simWxShip = new WechatShippingSyncCases(f.s, simWxPort);
            f.jobs.attachWechatShipping(simWxShip);

            var offer = f.offer(1, 1, 20);
            var prev = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                            new Delivery(DeliveryMethod.SHIP, "沙箱收货员", "13812349876", "杭州市滨江区江南大道100号")));
            var ord = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(prev.id()));

            // 未付款订单不允许申请电子面单
            reject("PAYMENT_NOT_CONFIRMED", () -> simLog.issueWaybill(SELLER,
                    new ScalarRequests.WaybillIssue(f.merchant.id(), ord.id(), null, null, "SF")));

            // 模拟微信支付成功（providerTradeNo = SIMULATED_...）
            f.s.uow.transact(tx -> {
                tx.save(new PaymentOrder("pay_" + ord.id(), 0, ord.ownerId(), ord.merchantId(), ord.id(),
                        "WECHAT", ord.payeeRef(), ord.totalCents(), "SUCCEEDED", "SIMULATED_TX_T155",
                        f.time.instant(), 0), -1);
                var co = tx.get(TradeOrder.class, ord.id());
                tx.save(co.paid(), co.version());
                return null;
            });

            // 商家一键申请顺丰模拟电子面单
            var wb = simLog.issueWaybill(SELLER,
                    new ScalarRequests.WaybillIssue(f.merchant.id(), ord.id(), null, null, "SF"));
            eq(wb.provider(), "SIMULATOR");
            yes(wb.trackingNo().startsWith("SF1688"));
            yes(wb.printPayload().contains("模拟电子面单"));

            // 首次用 SIM-RETRY- 单号测试模拟发货同步失败后重试恢复
            String lineId = ord.lines().get(0).lineId();
            var sh = f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(ord.id(), Map.of(lineId, 2), "顺丰速运",
                    "SIM-RETRY-" + wb.trackingNo(), null, null, "SF"));
            f.jobs.dispatch();
            eq(simWxShip.sweep().get("failed"), 1);
            String syncId = WechatShippingSync.idForShipment(sh.id());
            eq(f.get(WechatShippingSync.class, syncId).state(), "FAILED");
            simWxShip.retry(FINANCE, f.key(), new ScalarRequests.WechatShippingRetry(syncId));
            eq(simWxShip.sweep().get("synced"), 1);
            eq(f.get(WechatShippingSync.class, syncId).state(), "SYNCED");
            yes(f.get(WechatShippingSync.class, syncId).providerTraceId().startsWith("SIM_WXS_"));

            // 未签收时轨迹为 OUT_FOR_DELIVERY；买家签收后变为 DELIVERED
            var trBefore = simLog.shipmentTracking(BUYER, sh.id());
            eq(trBefore.provider(), "SIMULATOR");
            eq(trBefore.state(), "OUT_FOR_DELIVERY");
            yes(trBefore.events().get(0).description().contains("9876"));
            f.fulfill.receive(BUYER, f.key(), new ScalarRequests.Receive(sh.id(), Map.of(lineId, 2)));
            var trAfter = simLog.shipmentTracking(BUYER, sh.id());
            eq(trAfter.state(), "DELIVERED");
            eq(trAfter.events().get(0).status(), "DELIVERED");
        });
        test("T156_p0_rbac_escalation_preset_immutable_and_last_admin_guard", f -> {
            // 1) 仅持有 merchant.staff.manage 的员工不得创建或绑定越权角色，也不得给自己提权
            var hrRole = f.authorization.create(SELLER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(),
                            "HR_ONLY", "仅员工管理", Set.of("merchant.staff.manage")));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), hrRole.id(), "MERCHANT", f.merchant.id(),
                            true));
            reject("PRIVILEGE_ESCALATION_FORBIDDEN", () -> f.authorization.create(OTHER, f.key(),
                    new ScalarRequests.RoleCreate("MERCHANT", f.merchant.id(), "ESCALATE", "越权角色",
                            Set.of("merchant.refund.request"))));
            var refundRole = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("MERCHANT",
                    f.merchant.id(), "REFUND_STAFF", "售后退款岗", Set.of("merchant.refund.request")));
            reject("SELF_ROLE_BINDING_FORBIDDEN", () -> f.authorization.bind(OTHER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), hrRole.id(), "MERCHANT", f.merchant.id(),
                            true)));
            reject("PRIVILEGE_ESCALATION_FORBIDDEN", () -> f.authorization.bind(OTHER, f.key(),
                    new ScalarRequests.RoleBindingChange(BUYER.userId(), refundRole.id(), "MERCHANT", f.merchant.id(),
                            true)));
            reject("PRIVILEGE_ESCALATION_FORBIDDEN", () -> f.merchantCases.member(OTHER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), BUYER.userId(), Set.of("AFTERSALES"))));
            reject("SELF_ROLE_BINDING_FORBIDDEN", () -> f.merchantCases.member(OTHER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), OTHER.userId(), Set.of("AFTERSALES"))));
            // 降权/清除高权限角色与成员同样必须被拦截
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(BUYER.userId(), refundRole.id(), "MERCHANT", f.merchant.id(),
                            true));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), BUYER.userId(), Set.of("AFTERSALES")));
            reject("PRIVILEGE_ESCALATION_FORBIDDEN", () -> f.authorization.update(OTHER, f.key(),
                    new ScalarRequests.RoleUpdate(refundRole.id(), "试图清空高权限角色", Set.of(), false)));
            reject("PRIVILEGE_ESCALATION_FORBIDDEN", () -> f.authorization.bind(OTHER, f.key(),
                    new ScalarRequests.RoleBindingChange(BUYER.userId(), refundRole.id(), "MERCHANT", f.merchant.id(),
                            false)));
            reject("PRIVILEGE_ESCALATION_FORBIDDEN", () -> f.merchantCases.member(OTHER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), BUYER.userId(), Set.of())));
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(BUYER.userId(), refundRole.id(), "MERCHANT", f.merchant.id(),
                            false));
            f.merchantCases.member(SELLER, f.key(),
                    new ScalarRequests.MemberChange(f.merchant.id(), BUYER.userId(), Set.of()));

            // 2) 预设平台 ADMIN 角色不可篡改/停用，且不可解绑最后一个有效管理员或绑定已停用用户
            String adminRoleId = f.s.uow.readOnly(tx -> tx
                    .query(com.yifulu.market.domain.identity.model.aggregate.RoleDefinition.class,
                            new Repository.Query(null, "", null, null, 100))
                    .stream()
                    .filter(r -> r.scopeType().equals("PLATFORM") && r.code().equals("ADMIN")).findFirst()
                    .orElseThrow().id());
            reject("PRESET_ROLE_IMMUTABLE", () -> f.authorization.update(ADMIN, f.key(),
                    new ScalarRequests.RoleUpdate(adminRoleId, "被篡改管理员", Set.of(), false)));
            reject("LAST_ADMIN_CANNOT_BE_REMOVED", () -> f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(ADMIN.userId(), adminRoleId, "PLATFORM", "", false)));
            f.identity.changeStatus(ADMIN, f.key(),
                    new ScalarRequests.UserStatusChange(OTHER.userId(), false, "临时停用测试"));
            reject("ACCOUNT_DISABLED", () -> f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(OTHER.userId(), refundRole.id(), "MERCHANT", f.merchant.id(),
                            true)));
            f.identity.changeStatus(ADMIN, f.key(), new ScalarRequests.UserStatusChange(OTHER.userId(), true, "恢复启用"));

            // 3) 已停业/驳回商家不得继续新建角色或改绑成员
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(f.merchant.id(), "风控暂停"));
            reject("MERCHANT_NOT_ACTIVE", () -> f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate(
                    "MERCHANT", f.merchant.id(), "AFTER_SUSPEND", "停业后建角色", Set.of("merchant.order.read"))));
        });
        test("T157_p0_pickup_code_zero_padding_aftersales_final_reject_and_timely_closing_payment", f -> {
            // 1) 500 个随机发货单号生成的自提码 100% 严格为 8 位数字且包含前导 0 样本
            int leadingZeroCount = 0;
            for (int i = 0; i < 500; i++) {
                String code = com.yifulu.market.infrastructure.security.Crypto.pickupCode(
                        "test-pickup-secret-32-chars-minimum", "ship_pad_test_" + i);
                yes(code.matches("\\d{8}"));
                if (code.startsWith("0"))
                    leadingZeroCount++;
            }
            yes(leadingZeroCount > 0);

            // 2) 平台仲裁驳回售后直接终局 CLOSED 并立即释放退款预算，禁止 REJECTED <-> DISPUTED 无限循环
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var as = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(as.id(), false, "商家驳回"));
            f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(as.id(), "申请平台仲裁"));
            var finalClosed = f.after.review(SUPPORT, f.key(),
                    new ScalarRequests.AfterSalesReview(as.id(), false, "平台核实驳回"));
            eq(finalClosed.state(), "CLOSED");
            eq(f.get(TradeOrder.class, order.id()).refundBudget().held(), 0L);
            reject("INVALID_AFTERSALES_STATE",
                    () -> f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(as.id(), "试图二次无限申诉")));

            // 3) 商家成员买自家商品不得自审售后
            var sellerSelfOrder = f.checkout.place(SELLER, f.key(),
                    new ScalarRequests.PlaceOrder(f.checkout.preview(SELLER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                    new Delivery(DeliveryMethod.SHIP, "自购员", "13800001111", "杭州市1号")))
                            .id()));
            var selfPay = f.pay.create(SELLER, f.key(), new ScalarRequests.PaymentCreate(sellerSelfOrder.id(), "TEST"));
            f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(selfPay.id(), selfPay.amountCents(), selfPay.payeeRef(),
                            "tx-self-p0"));
            var selfEv = f.proof(SELLER, "AFTERSALES");
            var selfAs = f.after.open(SELLER, f.key(),
                    new ScalarRequests.AfterSalesOpen(sellerSelfOrder.id(), "REFUND_ONLY",
                            Map.of(sellerSelfOrder.lines().get(0).lineId(), 1), false, "测试自审拦截", List.of(selfEv.id())));
            reject("SELF_APPROVAL_FORBIDDEN", () -> f.after.review(SELLER, f.key(),
                    new ScalarRequests.AfterSalesReview(selfAs.id(), true, "试图自己批准自己售后")));

            // 4) 订单刚进入 CLOSING 但收到有效期内按时支付且库存仍 RESERVED 时应正常成交，不误判 PAYMENT_EXCEPTION
            f.makeSelfOperated();
            var o2 = f.order(offer.id(), 1);
            var p2 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o2.id(), "BANK"));
            Instant onTime = f.time.instant();
            var v2 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p2.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "按时转账水单"));
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(o2.id()));
            eq(f.get(TradeOrder.class, o2.id()).state(), "CLOSING");
            f.pay.verifyBank(FINANCE, f.key(),
                    new ScalarRequests.BankVerify(v2.id(), true, "BANK-CLOSING-ONTIME", p2.amountCents(), p2.payeeRef(),
                            onTime));
            eq(f.get(TradeOrder.class, o2.id()).state(), "ACTIVE");
            eq(f.get(TradeOrder.class, o2.id()).paymentState(), "PAID");
        });
        test("T158_p0_invoice_upload_guard_wechat_shipping_split_and_starvation_and_npe_500", f -> {
            // 1) 普通买家与商家不得上传 INVOICE 凭证，财务允许
            reject("FORBIDDEN", () -> f.evidenceCases.upload(BUYER, f.key(),
                    new ScalarRequests.EvidenceUpload("application/pdf", PDF, "INVOICE")));
            reject("FORBIDDEN", () -> f.evidenceCases.upload(SELLER, f.key(),
                    new ScalarRequests.EvidenceUpload("application/pdf", PDF, "INVOICE")));
            eq(f.evidenceCases
                    .upload(FINANCE, f.key(), new ScalarRequests.EvidenceUpload("application/pdf", PDF, "INVOICE"))
                    .purpose(),
                    "INVOICE");

            // 2) WechatShippingAdapter: 拆单末包保持 delivery_mode=2 + is_all_delivered=true，截断秒，URL 编码 token
            var captured = new ArrayList<String>();
            var capturedUrls = new ArrayList<String>();
            com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter.Wire wire = (method, url,
                    headers,
                    body) -> {
                if (url.contains("stable_token"))
                    return new GatewayHttpResponse(200,
                            "{\"access_token\":\"tok+a/b=c\",\"expires_in\":7200}");
                capturedUrls.add(url);
                captured.add(body);
                return new GatewayHttpResponse(200,
                        "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_split\"}");
            };
            var adapter = new com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter(true,
                    "wx_app_p0",
                    "wx_sec_p0", f.json, f.time, wire);
            var splitFinal = new WechatShippingPort.UploadCommand("o_split", "s_split_2", "tx_split", "op_1", 1, "SF",
                    "SF888", "分包裹尾单", "138****0000", true, true, f.time.instant().plusNanos(987_654_321L));
            yes(adapter.upload(splitFinal).accepted());
            yes(captured.get(0).contains("\"delivery_mode\":2"));
            yes(captured.get(0).contains("\"is_all_delivered\":true"));
            yes(!captured.get(0).contains(".987654321"));
            yes(capturedUrls.get(0).contains("tok%2Ba%2Fb%3Dc"));

            // 3) WechatShippingSyncCases.sweep() 跨轮游标旋转不被 520 条退避中 FAILED 饿死，且拆单尾包保持 splitDelivery=true
            var uploadedCommands = new ArrayList<WechatShippingPort.UploadCommand>();
            WechatShippingPort countingPort = new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand c) {
                    uploadedCommands.add(c);
                    return new UploadResult(true, 0, "ok", "rid-" + c.shipmentId());
                }
            };
            var syncCases = new WechatShippingSyncCases(f.s, countingPort);
            var offer = f.offer(1, 1, 10);
            var ord = f.order(offer.id(), 2);
            f.paid(ord);
            String ordLineId = ord.lines().get(0).lineId();
            var sh1 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(ord.id(), Map.of(ordLineId, 1), "顺丰", "SF_SP_1", null, null));
            var sh2 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(ord.id(), Map.of(ordLineId, 1), "顺丰", "SF_SP_2", null, null));
            f.s.uow.transact(tx -> {
                var buyerAcc = tx.get(com.yifulu.market.domain.identity.model.aggregate.UserAccount.class,
                        BUYER.userId());
                tx.save(new com.yifulu.market.domain.identity.model.aggregate.UserAccount(buyerAcc.id(),
                        buyerAcc.version() + 1,
                        buyerAcc.login(), buyerAcc.passwordHash(), "openid_p0_starve", buyerAcc.platformRoles(),
                        buyerAcc.enabled()), buyerAcc.version());
                Instant future = f.time.instant().plusSeconds(3600);
                var firstSync = new WechatShippingSync(WechatShippingSync.idForShipment(sh1.id()), 0,
                        BUYER.userId(), f.merchant.id(), ord.id(), sh1.id(), "pay_" + ord.id(), "tx_due_521",
                        1, "SF", "SF_SP_1", "PENDING", 0, "", "", f.time.instant(), null, f.time.instant());
                tx.save(firstSync, -1);
                tx.save(firstSync.markSynced("rid-" + sh1.id(), f.time.instant()), firstSync.version());
                for (int i = 0; i < 520; i++) {
                    String sid = String.format(java.util.Locale.ROOT, "wxship_00_%04d", i);
                    tx.save(new WechatShippingSync(sid, 0, BUYER.userId(), f.merchant.id(), ord.id(), "sh_f_" + i,
                            "pay_" + ord.id(), "tx_f_" + i, 1, "SF", "SF" + i, "FAILED", 1, "backoff", "", future, null,
                            f.time.instant()), -1);
                }
                tx.save(new WechatShippingSync("wxship_99_due", 0, BUYER.userId(), f.merchant.id(), ord.id(),
                        sh2.id(), "pay_" + ord.id(), "tx_due_521", 1, "SF", "SF_SP_2", "FAILED", 1, "retry", "",
                        f.time.instant().minusSeconds(5), null, f.time.instant()), -1);
                return null;
            });
            eq(syncCases.sweep().get("synced"), 0);
            eq(syncCases.sweep().get("synced"), 1);
            eq(uploadedCommands.size(), 1);
            eq(uploadedCommands.get(0).shipmentId(), sh2.id());
            yes(uploadedCommands.get(0).allDelivered());
            yes(uploadedCommands.get(0).splitDelivery());
            yes(!sh1.id().equals(sh2.id()));

            // 4) ApiRouter 不再将 NullPointerException 静默吞为 400 INVALID_REQUEST，必须返回 500 INTERNAL_ERROR
            var brokenRouter = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    null, f.jobs, f.commands);
            var npeResp = brokenRouter.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/categories",
                    Map.of(), Map.of(), "", "127.0.0.1"));
            eq(npeResp.status(), 500);
            yes(new String(npeResp.body(), java.nio.charset.StandardCharsets.UTF_8).contains("INTERNAL_ERROR"));
        });
        test("T159_structured_diagnostic_logs_request_id_and_real_health_probes", f -> {
            var emitted = new ArrayList<String>();
            var jsonLogger = new com.yifulu.market.infrastructure.logging.StructuredJsonLogger(f.time, emitted::add);
            var loggedSupport = new CaseSupport(f.s.uow, f.json, f.s.security, f.time, f.s.settings, jsonLogger);

            // 1) 结构化日志递归脱敏（字段 + 异常消息/嵌套 cause/suppressed 堆栈）、保留键防覆盖与 SQLState 提取
            var sqlCause = new java.sql.SQLException(
                    "Connect failed jdbc:mysql://root:DbUrlPass99@10.0.0.8:3306/market?user=root&password=JdbcSecret88",
                    "40001", 1205);
            sqlCause.addSuppressed(new RuntimeException(
                    "Gateway body {\"api_key\":\"ErpKeySecret77\",\"access_token\":\"WxTokSecret66\"} "
                            + "-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKY=\n-----END PRIVATE KEY-----"));
            var wrapper = new IllegalStateException(
                    "Upstream rejected Authorization: Bearer LiveTok55 x-supplier-key=SupKey44", sqlCause);
            var fields = new LinkedHashMap<String, Object>();
            fields.put("requestId", "req-log-01");
            fields.put("password", "SuperSecret123!");
            fields.put("wechat_api_v3_key", "V3KeySecret!");
            fields.put("jdbc_url", "jdbc:mysql://host/db?password=inlineSecret");
            fields.put("event", "spoofed.event");
            fields.put("level", "DEBUG");
            fields.put("nested", Map.of("access_token", "tok_nested_secret", "safeKey", "okVal"));
            jsonLogger.error("db.probe_test", fields, wrapper);
            eq(emitted.size(), 1);
            String line0 = emitted.get(0);
            yes(line0.contains("\"level\":\"ERROR\""));
            yes(line0.contains("\"event\":\"db.probe_test\""));
            yes(line0.contains("\"field_event\":\"spoofed.event\""));
            yes(line0.contains("\"field_level\":\"DEBUG\""));
            yes(line0.contains("\"sqlState\":\"40001\""));
            yes(line0.contains("\"sqlErrorCode\":1205"));
            yes(line0.contains("\"password\":\"[REDACTED]\""));
            yes(line0.contains("\"wechat_api_v3_key\":\"[REDACTED]\""));
            yes(line0.contains("\"jdbc_url\":\"[REDACTED]\""));
            yes(line0.contains("\"access_token\":\"[REDACTED]\""));
            yes(line0.contains("\"safeKey\":\"okVal\""));
            yes(line0.contains("IllegalStateException") && line0.contains("java.sql.SQLException"));
            for (String leaked : List.of("SuperSecret123!", "V3KeySecret!", "inlineSecret", "tok_nested_secret",
                    "DbUrlPass99", "JdbcSecret88", "ErpKeySecret77", "WxTokSecret66", "MIIEvAIBADAN", "LiveTok55",
                    "SupKey44")) {
                yes(!line0.contains(leaked));
            }

            // 2) ApiRouter X-Request-Id 透传与非法头过滤 + 500 内部异常结构化堆栈记录 + /api/health 真实探活 503
            emitted.clear();
            var router = new com.yifulu.market.trigger.ApiRouter(loggedSupport, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases, f.query, f.jobs, f.commands);

            var okCat = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/categories", Map.of(),
                    Map.of("x-request-id", "trace-upstream-2026"), "", "127.0.0.1"));
            eq(okCat.status(), 200);
            eq(okCat.headers().get("X-Request-Id"), "trace-upstream-2026");
            yes(emitted.stream().anyMatch(
                    l -> l.contains("\"event\":\"http.request\"")
                            && l.contains("\"requestId\":\"trace-upstream-2026\"")
                            && l.contains("\"code\":\"OK\"")));

            var unsafeHeader = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/categories",
                    Map.of(), Map.of("x-request-id", "evil\r\ninjection"), "", "127.0.0.1"));
            eq(unsafeHeader.status(), 200);
            yes(unsafeHeader.headers().get("X-Request-Id")
                    .matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"));

            emitted.clear();
            var npeRouter = new com.yifulu.market.trigger.ApiRouter(loggedSupport, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases, null, f.jobs, f.commands);
            var npeRes = npeRouter.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/categories",
                    Map.of(), Map.of("x-request-id", "req-npe-500"), "", "127.0.0.1"));
            eq(npeRes.status(), 500);
            eq(npeRes.headers().get("X-Request-Id"), "req-npe-500");
            yes(emitted.stream().anyMatch(l -> l.contains("\"event\":\"http.internal_error\"")
                    && l.contains("\"requestId\":\"req-npe-500\"")
                    && l.contains("\"code\":\"INTERNAL_ERROR\"")
                    && l.contains("NullPointerException")));

            // 3) LocalBlobStore / FileUnitOfWork / HealthProbe 退化时 /api/health 返回 503 DOWN
            Path probeDir;
            try {
                probeDir = Files.createTempDirectory("market-health-probe-");
            } catch (Exception ex) {
                throw new RuntimeException(ex);
            }
            try {
                var healthyBlob = new com.yifulu.market.infrastructure.storage.LocalBlobStore(
                        probeDir.resolve("blob-ok"), 1024L);
                var fullDiskBlob = new com.yifulu.market.infrastructure.storage.LocalBlobStore(
                        probeDir.resolve("blob-full"), Long.MAX_VALUE);
                yes(healthyBlob.healthy());
                yes(!fullDiskBlob.healthy());

                var fileUow = new FileUnitOfWork(probeDir.resolve("db/local.json"), f.json);
                yes(fileUow.healthy());
                fileUow.close();
                fileUow.close();
                yes(!fileUow.healthy());

                router.enableHealthProbe(new com.yifulu.market.trigger.ApiRouter.HealthProbe() {
                    public boolean storageHealthy() {
                        return true;
                    }
                    public boolean diskHealthy() {
                        return fullDiskBlob.healthy();
                    }
                    public boolean schedulerHealthy() {
                        return true;
                    }
                });
                emitted.clear();
                var downRes = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/health", Map.of(),
                        Map.of(), "", "127.0.0.1"));
                eq(downRes.status(), 503);
                String downBody = new String(downRes.body(), java.nio.charset.StandardCharsets.UTF_8);
                yes(downBody.contains("\"status\":\"DOWN\""));
                yes(downBody.contains("\"diskStatus\":\"DOWN\""));
                yes(downBody.contains("\"storageStatus\":\"UP\""));
                yes(emitted.stream().anyMatch(l -> l.contains("\"event\":\"http.health_degraded\"")));
            } finally {
                try (var walk = Files.walk(probeDir)) {
                    walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                        try {
                            Files.deleteIfExists(p);
                        } catch (Exception ignored) {
                        }
                    });
                } catch (Exception ignored) {
                }
            }
        });
        test("T160_pr50_refund_dual_person_maker_checker_all_three_paths", f -> {
            f.db.transact(tx -> {
                var u = tx.get(UserAccount.class, BUYER.userId());
                tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), "openid-pr50",
                        u.platformRoles(), u.enabled()), u.version());
                return null;
            });

            Path simDir;
            try {
                simDir = Files.createTempDirectory("market-pr50-wx-");
            } catch (Exception ex) {
                throw new RuntimeException(ex);
            }
            try {
                // 1) Path 1: 微信支付售后退款 — Finance A 发起 requestRefund -> Finance A 执行 executeRefund 被拒，Finance B 执行成功
                var simPort = new WechatPaySimulator(simDir.resolve("wx-sim.json"), f.json, f.time);
                var wxPay = new PaymentCases(f.s, simPort, TransactionalPaymentReservationRepository::new);
                var wx = new WechatPaymentCases(f.s, wxPay, f.after, simPort);
                var item = f.offer(1, 1, 20);
                var wxOrd = f.order(item.id(), 2);
                var wxPayment = wxPay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(wxOrd.id(), "WECHAT"));
                wx.prepare(BUYER, wxPayment.id());
                wx.simulate(BUYER, wxPayment.id(), "SUCCESS");
                var wxAs = f.refund(wxOrd, 1);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(wxAs.id(), false, "先驳回触发平台仲裁"));
                f.after.dispute(BUYER, f.key(), new ScalarRequests.AfterSalesDispute(wxAs.id(), "申请平台客服介入"));
                f.after.review(SUPPORT, f.key(), new ScalarRequests.AfterSalesReview(wxAs.id(), true, "仲裁支持部分退款"));
                var wxRef = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(wxAs.id()));
                eq(wxRef.state(), "REQUESTED");
                eq(wxRef.requestedBy(), FINANCE.userId());
                eq(wxRef.authorizedBy(), null);
                eq(wxRef.authorizedAt(), null);
                reject("MAKER_CHECKER_REQUIRED", () -> wx.executeRefund(FINANCE, wxRef.id()));
                eq(f.get(RefundOrder.class, wxRef.id()).state(), "REQUESTED");
                var wxRefDone = wx.executeRefund(FINANCE_CHECKER, wxRef.id());
                eq(wxRefDone.state(), "SUCCEEDED");
                eq(wxRefDone.requestedBy(), FINANCE.userId());
                eq(wxRefDone.authorizedBy(), FINANCE_CHECKER.userId());
                yes(wxRefDone.authorizedAt() != null);

                // 2) Path 2: 银行转账售后退款 — Finance A 发起 requestRefund -> Finance A 调用 confirmRefund 被拒，Finance B 复核成功
                f.makeSelfOperated();
                var bankOrd = f.order(item.id(), 2);
                var bankPay = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(bankOrd.id(), "BANK"));
                var voucher = f.pay.voucher(BUYER, f.key(),
                        new ScalarRequests.VoucherSubmit(bankPay.id(), List.of(f.proof(BUYER, "PAYMENT").id()),
                                "对公汇款"));
                f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(voucher.id(), true, "BANK-IN-PR50-01",
                        bankPay.amountCents(), bankPay.payeeRef(), f.time.instant()));
                var bankAs = f.refund(bankOrd, 1);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(bankAs.id(), true, "同意退差"));
                var bankRef = f.after.requestRefund(FINANCE, f.key(), new ScalarRequests.AfterSalesId(bankAs.id()));
                eq(bankRef.requestedBy(), FINANCE.userId());
                reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(bankRef.id(), "BANK-OUT-SELF", bankRef.amountCents())));
                eq(f.get(RefundOrder.class, bankRef.id()).state(), "REQUESTED");
                var bankRefDone = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                        new ScalarRequests.RefundConfirm(bankRef.id(), "BANK-OUT-PR50-01", bankRef.amountCents()));
                eq(bankRefDone.state(), "SUCCEEDED");
                eq(bankRefDone.requestedBy(), FINANCE.userId());
                eq(bankRefDone.authorizedBy(), FINANCE_CHECKER.userId());
                yes(bankRefDone.authorizedAt() != null);
                yes(bankRefDone.confirmedAt() != null);

                // 3) Path 3A: 逾期到账冲正 (BANK/TEST) — Finance A 调用 resolveLatePayment -> Finance A confirmRefund 被拒，Finance B 复核成功
                var lateBankOrd = f.order(item.id(), 1);
                var lateBankPay = f.pay.create(BUYER, f.key(),
                        new ScalarRequests.PaymentCreate(lateBankOrd.id(), "BANK"));
                var lateVoucher = f.pay.voucher(BUYER, f.key(),
                        new ScalarRequests.VoucherSubmit(lateBankPay.id(), List.of(f.proof(BUYER, "PAYMENT").id()),
                                "逾期水单"));
                f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(lateBankOrd.id()));
                f.pay.confirmUnpaid(FINANCE_CHECKER, f.key(),
                        new ScalarRequests.CloseUnpaid(lateBankOrd.id(), lateBankPay.id(), "首次查账未到"));
                eq(f.get(TradeOrder.class, lateBankOrd.id()).state(), "CANCELLED");
                f.pay.verifyBank(FINANCE, f.key(),
                        new ScalarRequests.BankVerify(lateVoucher.id(), true, "BANK-LATE-PR50-02",
                                lateBankPay.amountCents(), lateBankPay.payeeRef(), f.time.instant()));
                eq(f.get(TradeOrder.class, lateBankOrd.id()).state(), "PAYMENT_EXCEPTION");
                var lateBankRef = f.after.resolveLatePayment(FINANCE, f.key(),
                        new ScalarRequests.LatePaymentRefund(lateBankOrd.id(), "逾期银行到账冲正"));
                eq(lateBankRef.requestedBy(), FINANCE.userId());
                reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(lateBankRef.id(), "BANK-LATE-OUT-SELF",
                                lateBankRef.amountCents())));
                var lateBankDone = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                        new ScalarRequests.RefundConfirm(lateBankRef.id(), "BANK-LATE-OUT-OK",
                                lateBankRef.amountCents()));
                eq(lateBankDone.state(), "SUCCEEDED");
                eq(lateBankDone.requestedBy(), FINANCE.userId());
                eq(lateBankDone.authorizedBy(), FINANCE_CHECKER.userId());
                yes(lateBankDone.authorizedAt() != null);

                // 4) Path 3B: 逾期到账冲正 (WECHAT) — Finance A 调用 resolveLatePayment -> Finance A confirmRefund & executeRefund 均被拒，Finance B 成功
                var lateWxPort = new WechatPayPort() {
                    WechatPayPort.PaymentFact paidFact;
                    public boolean configured(String m, String p) {
                        return true;
                    }
                    public Prepay prepay(PayRequest r) {
                        return new Prepay("1", "n", "prepay_id=late", "RSA", "sig");
                    }
                    public PaymentFact query(String m, String p, String n) {
                        return paidFact;
                    }
                    public void close(String m, String p, String n) {
                    }
                    public RefundFact refund(RefundRequest r) {
                        return new RefundFact(r.merchantId(), r.payeeRef(), r.outTradeNo(), r.outRefundNo(),
                                r.transactionId(), "WX-LATE-REF-01", r.totalCents(), r.refundCents(), "CNY", "SUCCESS");
                    }
                    public RefundFact queryRefund(String m, String p, String n) {
                        return null;
                    }
                    public Notification notification(String k, Map<String, String> h, String b) {
                        throw new BusinessException("UNUSED");
                    }
                };
                var lateWxPayCases = new PaymentCases(f.s, lateWxPort, TransactionalPaymentReservationRepository::new);
                var lateWxCases = new WechatPaymentCases(f.s, lateWxPayCases, f.after, lateWxPort);
                var lateWxOrd = f.order(item.id(), 1);
                var lateWxPay = lateWxPayCases.create(BUYER, f.key(),
                        new ScalarRequests.PaymentCreate(lateWxOrd.id(), "WECHAT"));
                f.time.add(1801);
                f.jobs.expire();
                eq(f.get(TradeOrder.class, lateWxOrd.id()).state(), "CLOSING");
                lateWxPort.paidFact = new WechatPayPort.PaymentFact(lateWxPay.merchantId(), lateWxPay.payeeRef(),
                        f.s.security.hash(lateWxPay.id()).substring(0, 32), "WX-LATE-TX-01", "openid-pr50",
                        lateWxPay.amountCents(), "CNY", "SUCCESS", f.time.instant());
                lateWxCases.query(BUYER, lateWxPay.id());
                eq(f.get(TradeOrder.class, lateWxOrd.id()).state(), "PAYMENT_EXCEPTION");
                var lateWxRef = f.after.resolveLatePayment(FINANCE, f.key(),
                        new ScalarRequests.LatePaymentRefund(lateWxOrd.id(), "微信关单后迟到入账冲正"));
                eq(lateWxRef.requestedBy(), FINANCE.userId());
                reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(lateWxRef.id(), "MANUAL-LATE-SELF", lateWxRef.amountCents())));
                reject("MAKER_CHECKER_REQUIRED", () -> lateWxCases.executeRefund(FINANCE, lateWxRef.id()));
                var lateWxDone = lateWxCases.executeRefund(FINANCE_CHECKER, lateWxRef.id());
                eq(lateWxDone.state(), "SUCCEEDED");
                eq(lateWxDone.requestedBy(), FINANCE.userId());
                eq(lateWxDone.authorizedBy(), FINANCE_CHECKER.userId());
                yes(lateWxDone.authorizedAt() != null);

                // 5) 历史快照兼容与时间线兜底防绕过：无 requestedBy/authorizedBy/authorizedAt 的旧快照可升版解码，且 timeline 兜底仍拒绝同一财务自批
                String legacyJson = "{\"id\":\"refund_legacy_01\",\"version\":0,\"ownerId\":\"buyer\",\"merchantId\":\""
                        + f.merchant.id()
                        + "\",\"orderId\":\"ord_1\",\"paymentId\":\"pay_1\",\"afterSalesId\":\"as_1\",\"amountCents\":500,\"state\":\"REQUESTED\",\"providerRefundNo\":null,\"confirmedAt\":null}";
                var decodedLegacy = f.json.decodeSnapshot(legacyJson, RefundOrder.class);
                eq(decodedLegacy.requestedBy(), "");
                eq(decodedLegacy.authorizedBy(), null);
                eq(decodedLegacy.authorizedAt(), null);
                reject("REFUND_APPROVAL_REQUIRED",
                        () -> decodedLegacy.confirm("WX-UNAPPROVED", 500, f.time.instant()));

                var legacyOrd = f.order(item.id(), 2);
                f.paid(legacyOrd);
                var legacyAs = f.refund(legacyOrd, 1);
                f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(legacyAs.id(), true, "同意"));
                var createdLegacyRef = f.after.requestRefund(FINANCE, f.key(),
                        new ScalarRequests.AfterSalesId(legacyAs.id()));
                f.db.transact(tx -> {
                    var current = tx.get(RefundOrder.class, createdLegacyRef.id());
                    tx.save(new RefundOrder(current.id(), current.version() + 1, current.ownerId(),
                            current.merchantId(), current.orderId(), current.paymentId(), current.afterSalesId(),
                            current.amountCents(), "REQUESTED", null, null, "", null, null), current.version());
                    return null;
                });
                reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                        new ScalarRequests.RefundConfirm(createdLegacyRef.id(), "LEGACY-SELF",
                                createdLegacyRef.amountCents())));
                var legacyApproved = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                        new ScalarRequests.RefundConfirm(createdLegacyRef.id(), "LEGACY-CHECKER",
                                createdLegacyRef.amountCents()));
                eq(legacyApproved.state(), "SUCCEEDED");
                eq(legacyApproved.authorizedBy(), FINANCE_CHECKER.userId());
            } finally {
                try (var walk = Files.walk(simDir)) {
                    walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                        try {
                            Files.deleteIfExists(p);
                        } catch (Exception ignored) {
                        }
                    });
                } catch (Exception ignored) {
                }
            }
        });
        test("T161_pr51_bank_two_stage_deadline_cap_and_unsubmitted_expiry", f -> {
            // 0) Settings 9-arg / 10-arg 构造器默认 24h 上传水单窗口及旧版 12 字段 PaymentOrder 快照兼容反序列化
            var nineArg = new Settings(false, Set.of("GENERAL"), true, true, "APP", "CAT", Duration.ofMinutes(30),
                    Duration.ofMinutes(5), Duration.ofDays(7));
            eq(nineArg.bankVoucherUploadTtl(), Duration.ofHours(24));
            var tenArg = new Settings(false, Set.of("GENERAL"), true, true, "APP", "CAT", Duration.ofMinutes(30),
                    Duration.ofMinutes(5), Duration.ofDays(7), Duration.ofHours(48));
            eq(tenArg.bankVoucherUploadTtl(), Duration.ofHours(24));
            String legacyJson = "{\"amountCents\":1000,\"channel\":\"BANK\",\"id\":\"pay_legacy\",\"merchantId\":\"m1\","
                    + "\"orderId\":\"ord_legacy\",\"ownerId\":\"u1\",\"paidAt\":null,\"payeeRef\":\"p1\","
                    + "\"providerTradeNo\":null,\"refundedCents\":0,\"state\":\"PENDING\",\"version\":2}";
            var decodedLegacy = f.json.decodeSnapshot(legacyJson, PaymentOrder.class);
            eq(decodedLegacy.id(), "pay_legacy");
            eq(decodedLegacy.voucherDeadlineAt(), null);
            eq(decodedLegacy.verificationDeadlineAt(), null);
            eq(decodedLegacy.prepayRequestedAt(), null);

            // 1) 第一阶段上限：重复调用 payment.create(BANK)（换新幂等键）不得突破 createdAt + 24h；未传水单到期自动关单并释放锁库
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 5);
            var o1 = f.order(offer.id(), 2);
            eq(f.get(InventoryItem.class, offer.id()).available(), 3);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 2);
            f.time.add(600);
            var p1 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o1.id(), "BANK"));
            Instant stage1Cap = o1.createdAt().plus(Duration.ofHours(24));
            eq(p1.voucherDeadlineAt(), stage1Cap);
            eq(p1.verificationDeadlineAt(), null);
            eq(f.get(TradeOrder.class, o1.id()).expiresAt(), stage1Cap);
            eq(f.get(StockReservation.class, o1.id()).expiresAt(), stage1Cap);
            long vOrderAfterFirst = f.get(TradeOrder.class, o1.id()).version();
            long vHoldAfterFirst = f.get(StockReservation.class, o1.id()).version();

            f.time.add(3600);
            var p1Repeat = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o1.id(), "BANK"));
            eq(p1Repeat.id(), p1.id());
            eq(f.get(TradeOrder.class, o1.id()).expiresAt(), stage1Cap);
            eq(f.get(StockReservation.class, o1.id()).expiresAt(), stage1Cap);
            eq(f.get(TradeOrder.class, o1.id()).version(), vOrderAfterFirst);
            eq(f.get(StockReservation.class, o1.id()).version(), vHoldAfterFirst);

            // 推进至超过第一阶段 24h 上限，从未上传水单的对公单应关闭 PaymentOrder 并取消订单、释放库存
            f.time.add(23 * 3600);
            f.jobs.expire();
            eq(f.get(PaymentOrder.class, p1.id()).state(), "CLOSED");
            eq(f.get(TradeOrder.class, o1.id()).state(), "CANCELLED");
            eq(f.get(StockReservation.class, o1.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);

            // 2) 第二阶段上限：首次上传水单顺延至 now + 72h；10h 后二次/三次补传水单仅存记录，绝不再顺延锁库时限
            var o2 = f.order(offer.id(), 3);
            eq(f.get(InventoryItem.class, offer.id()).available(), 2);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 3);
            var p2 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o2.id(), "BANK"));
            f.time.add(5 * 3600);
            Instant firstVoucherAt = f.time.instant();
            Instant stage2Cap = firstVoucherAt.plus(Duration.ofHours(72));
            var v1 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p2.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "首张对公回单"));
            eq(f.get(PaymentOrder.class, p2.id()).verificationDeadlineAt(), stage2Cap);
            eq(f.get(TradeOrder.class, o2.id()).expiresAt(), stage2Cap);
            eq(f.get(StockReservation.class, o2.id()).expiresAt(), stage2Cap);

            f.time.add(10 * 3600);
            var v2 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p2.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "10小时后补传水单"));
            eq(v2.state(), "SUBMITTED");
            eq(f.get(PaymentOrder.class, p2.id()).verificationDeadlineAt(), stage2Cap);
            eq(f.get(TradeOrder.class, o2.id()).expiresAt(), stage2Cap);
            eq(f.get(StockReservation.class, o2.id()).expiresAt(), stage2Cap);

            // 即使财务驳回首张水单后买家再传第 3 张水单，仍严守 stage2Cap 不得无限续期
            f.pay.verifyBank(FINANCE, f.key(),
                    new ScalarRequests.BankVerify(v1.id(), false, "流水模糊请重传", p2.amountCents(), p2.payeeRef(), null));
            f.time.add(5 * 3600);
            var v3 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p2.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "驳回后补传清晰水单"));
            eq(v3.state(), "SUBMITTED");
            eq(f.get(TradeOrder.class, o2.id()).expiresAt(), stage2Cap);
            eq(f.get(StockReservation.class, o2.id()).expiresAt(), stage2Cap);

            // 3) 已传水单的对公单超过第二阶段上限后进入 CLOSING，且保留 RESERVED 库存直至财务核查决定
            f.time.add(58 * 3600);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, o2.id()).state(), "CLOSING");
            eq(f.get(PaymentOrder.class, p2.id()).state(), "PENDING");
            eq(f.get(StockReservation.class, o2.id()).state(), "RESERVED");
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 3);
            f.pay.confirmUnpaid(FINANCE, f.key(), new ScalarRequests.CloseUnpaid(o2.id(), p2.id(), "核对网银72h未到账"));
            eq(f.get(TradeOrder.class, o2.id()).state(), "CANCELLED");
            eq(f.get(StockReservation.class, o2.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);

            // 4) 历史快照保护：verificationDeadlineAt=null 但库内存在 PaymentVoucher 时，到期同样进 CLOSING 不误放库存
            var o3 = f.order(offer.id(), 1);
            var p3 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o3.id(), "BANK"));
            f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p3.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "历史存量水单"));
            f.db.transact(tx -> {
                var cur = tx.get(PaymentOrder.class, p3.id());
                tx.save(new PaymentOrder(cur.id(), cur.version() + 1, cur.ownerId(), cur.merchantId(), cur.orderId(),
                        cur.channel(), cur.payeeRef(), cur.amountCents(), cur.state(), cur.providerTradeNo(),
                        cur.paidAt(), cur.refundedCents()), cur.version());
                return null;
            });
            eq(f.get(PaymentOrder.class, p3.id()).verificationDeadlineAt(), null);
            f.time.add(73 * 3600);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, o3.id()).state(), "CLOSING");
            eq(f.get(StockReservation.class, o3.id()).state(), "RESERVED");
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 1);

            // 5) 单调性防脑裂：当 reservationTtl > bankVoucherUploadTtl > bankReservationTtl 时，
            //    voucherDeadlineAt 与 verificationDeadlineAt 均保持与 order.expiresAt() 一致，绝不回退至过去时间
            var longHoldSettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofHours(96), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(12), Duration.ofHours(24));
            var longHoldSupport = new CaseSupport(f.db, f.json, f.s.security, f.time, longHoldSettings);
            var longCheckout = new CheckoutCases(longHoldSupport, TransactionalCheckoutStockRepository::new);
            var longPay = new PaymentCases(longHoldSupport, null, TransactionalPaymentReservationRepository::new);
            var longQuote = longCheckout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));
            var o4 = longCheckout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(longQuote.id()));
            Instant longExpiry = o4.expiresAt();
            eq(longExpiry, o4.createdAt().plus(Duration.ofHours(96)));
            // 推进 30h（已超过 24h bankVoucherUploadTtl，但仍在 96h 订单有效期内）
            f.time.add(30 * 3600);
            var p4 = longPay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(o4.id(), "BANK"));
            eq(p4.voucherDeadlineAt(), longExpiry);
            eq(f.get(TradeOrder.class, o4.id()).expiresAt(), longExpiry);
            eq(f.get(StockReservation.class, o4.id()).expiresAt(), longExpiry);
            // 再推进 6h 上传首张水单（now + 12h 仍早于 96h longExpiry），verificationDeadlineAt 同样对齐 longExpiry
            f.time.add(6 * 3600);
            longPay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(p4.id(), List.of(f.proof(BUYER, "PAYMENT").id()), "长锁库单调性校验"));
            var p4AfterVoucher = f.get(PaymentOrder.class, p4.id());
            eq(p4AfterVoucher.voucherDeadlineAt(), longExpiry);
            eq(p4AfterVoucher.verificationDeadlineAt(), longExpiry);
            eq(f.get(TradeOrder.class, o4.id()).expiresAt(), longExpiry);
            eq(f.get(StockReservation.class, o4.id()).expiresAt(), longExpiry);
        });
        test("T162_pr52_trusted_proxy_isolated_buckets_and_atomic_pickup_limit", f -> {
            // 1) TrustedProxyResolver：防直连伪造、从右向左剥离可信代理、主机名注入 0 DNS 查询并安全回退
            var defaultResolver = com.yifulu.market.trigger.TrustedProxyResolver.fromEnvironment(Map.of());
            eq(defaultResolver.resolveClientIp("203.0.113.50",
                    Map.of("x-forwarded-for", "198.51.100.7", "x-real-ip", "198.51.100.8")), "203.0.113.50");
            eq(defaultResolver.resolveClientIp("127.0.0.1",
                    Map.of("x-forwarded-for", "198.51.100.7")), "198.51.100.7");
            eq(defaultResolver.resolveClientIp("::1",
                    Map.of("x-real-ip", "198.51.100.9")), "198.51.100.9");

            var blankResolver = com.yifulu.market.trigger.TrustedProxyResolver
                    .fromEnvironment(Map.of("TRUSTED_PROXY_CIDRS", "   "));
            eq(blankResolver.resolveClientIp("127.0.0.1",
                    Map.of("x-forwarded-for", "198.51.100.7", "x-real-ip", "198.51.100.8")), "127.0.0.1");

            var multiHopResolver = new com.yifulu.market.trigger.TrustedProxyResolver(
                    "127.0.0.1/32,::1/128,10.0.0.0/8,2001:db8::/32");
            eq(multiHopResolver.resolveClientIp("10.0.0.5",
                    Map.of("x-forwarded-for", "198.51.100.7, 10.0.0.2")), "198.51.100.7");
            eq(multiHopResolver.resolveClientIp("10.0.0.5",
                    Map.of("x-forwarded-for", "1.1.1.1, 198.51.100.7, 10.0.0.2")), "198.51.100.7");
            eq(multiHopResolver.resolveClientIp("10.0.0.5",
                    Map.of("x-forwarded-for", "10.0.0.9, 10.0.0.2")), "10.0.0.9");
            eq(multiHopResolver.resolveClientIp("2001:db8::1",
                    Map.of("x-forwarded-for", "198.51.100.42, 2001:db8::2")), "198.51.100.42");
            // IPv4-mapped IPv6、方括号 IPv6 字面量、严格 %zone 校验与 /0 全通 CIDR
            eq(multiHopResolver.resolveClientIp("::ffff:127.0.0.1",
                    Map.of("x-forwarded-for", "198.51.100.77")), "198.51.100.77");
            eq(multiHopResolver.resolveClientIp("::ffff:10.0.0.5",
                    Map.of("x-forwarded-for", "[2001:db8::42], [::1]")), "2001:db8:0:0:0:0:0:42");
            eq(multiHopResolver.resolveClientIp("[::1]",
                    Map.of("x-forwarded-for", "198.51.100.88")), "198.51.100.88");
            var linkLocalResolver = new com.yifulu.market.trigger.TrustedProxyResolver("fe80::/10");
            eq(linkLocalResolver.resolveClientIp("fe80::1%eth0",
                    Map.of("x-real-ip", "[2001:db8::42]")), "2001:db8:0:0:0:0:0:42");
            // 空 zone (fe80::1%) 与多 % (fe80::1%eth0%extra) 必须作为非法字面量拒绝，不信任代理头
            yes(com.yifulu.market.trigger.TrustedProxyResolver.normalizeIpLiteral("fe80::1%eth0", true).isPresent());
            yes(com.yifulu.market.trigger.TrustedProxyResolver.normalizeIpLiteral("fe80::1%", true).isEmpty());
            yes(com.yifulu.market.trigger.TrustedProxyResolver.normalizeIpLiteral("fe80::1%eth0%extra", true)
                    .isEmpty());
            yes(com.yifulu.market.trigger.TrustedProxyResolver.normalizeIpLiteral("[::1]", false).isPresent());
            yes(com.yifulu.market.trigger.TrustedProxyResolver.normalizeIpLiteral("[2001:db8::42]", false)
                    .isPresent());
            eq(linkLocalResolver.resolveClientIp("fe80::1%",
                    Map.of("x-real-ip", "198.51.100.99")), "fe80::1%");
            var catchAllResolver = new com.yifulu.market.trigger.TrustedProxyResolver("0.0.0.0/0,::/0");
            eq(catchAllResolver.resolveClientIp("203.0.113.50",
                    Map.of("x-real-ip", "198.51.100.123")), "198.51.100.123");
            eq(catchAllResolver.resolveClientIp("2001:4860:4860::8888",
                    Map.of("x-real-ip", "[2001:db8::42]")), "2001:db8:0:0:0:0:0:42");

            long dnsStartNanos = System.nanoTime();
            for (int i = 0; i < 50; i++) {
                String unresolvableHost = "attacker-dns-canary-" + i + "-" + UUID.randomUUID() + ".invalid";
                eq(multiHopResolver.resolveClientIp("10.0.0.5",
                        Map.of("x-forwarded-for", unresolvableHost + ", 10.0.0.2")), "10.0.0.5");
                eq(multiHopResolver.resolveClientIp("10.0.0.5",
                        Map.of("x-real-ip", unresolvableHost)), "10.0.0.5");
            }
            long dnsElapsedMs = (System.nanoTime() - dnsStartNanos) / 1_000_000L;
            yes(dnsElapsedMs < 500L);

            // 2) 真 LRU 容量淘汰 + 上传前置鉴权/声明长度拦截/防双计限流
            var tinyLru = new com.yifulu.market.trigger.LruRateLimiter(f.time, 3);
            tinyLru.acquire("k1", 2);
            tinyLru.acquire("k2", 2);
            tinyLru.acquire("k3", 2);
            tinyLru.acquire("k1", 2); // k1 变为最近访问，k2 成为最久未用
            tinyLru.acquire("k4", 2); // 淘汰 k2
            reject("RATE_LIMITED", () -> tinyLru.acquire("k1", 2)); // k1 未被误删，第 3 次触发限流
            tinyLru.acquire("k2", 2); // k2 已被淘汰，重新计数通过

            // 超长键哈希截断防护：200KB 键绝不原样常驻内存，长度严格 <= 160 且区分不同后缀
            var keyBoundLimiter = new com.yifulu.market.trigger.LruRateLimiter(f.time, 10);
            String hugePrefix = "u".repeat(200_000);
            keyBoundLimiter.acquire(hugePrefix + "_A", 1);
            keyBoundLimiter.acquire(hugePrefix + "_B", 1);
            reject("RATE_LIMITED", () -> keyBoundLimiter.acquire(hugePrefix + "_A", 1));
            yes(keyBoundLimiter.maxStoredKeyLengthForTest() <= com.yifulu.market.trigger.LruRateLimiter.MAX_KEY_LENGTH);

            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            var buyerSession = f.identity.register("pr52_buyer", "StrongPass!123456");
            var disabledSession = f.identity.register("pr52_disabled", "StrongPass!123456");
            f.identity.changeStatus(ADMIN, f.key(),
                    new ScalarRequests.UserStatusChange(disabledSession.userId(), false, "冻结测试"));

            var pre413NonUpload = router.preflight("POST", "/api/auth/login",
                    Map.of("content-length", "262145"), 262_145L, "198.51.100.11");
            yes(pre413NonUpload.isPresent());
            eq(pre413NonUpload.get().status(), 413);

            var pre413Upload = router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("content-length", "4000001", "authorization", "Bearer " + buyerSession.token()),
                    4_000_001L, "198.51.100.11");
            yes(pre413Upload.isPresent());
            eq(pre413Upload.get().status(), 413);

            var pre401Missing = router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("content-length", "1000000"), 1_000_000L, "198.51.100.11");
            yes(pre401Missing.isPresent());
            eq(pre401Missing.get().status(), 401);

            var pre401Fake = router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("content-length", "1000000", "authorization", "Bearer fake-invalid-token"),
                    1_000_000L, "198.51.100.11");
            yes(pre401Fake.isPresent());
            eq(pre401Fake.get().status(), 401);

            var pre403Disabled = router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("content-length", "1000", "authorization", "Bearer " + disabledSession.token()),
                    1_000L, "198.51.100.11");
            yes(pre403Disabled.isPresent());
            eq(pre403Disabled.get().status(), 403);

            String uploadJson = f.json.encode(new ScalarRequests.EvidenceUpload("image/png", PNG, "AFTERSALES"));
            for (int i = 0; i < 60; i++) {
                var headers = Map.of("authorization", "Bearer " + buyerSession.token(),
                        "idempotency-key", "up-pr52-" + i,
                        "content-length", String.valueOf(uploadJson.length()));
                var preOk = router.preflight("POST", "/api/commands/evidence.upload", headers, uploadJson.length(),
                        "198.51.100.11");
                yes(preOk.isEmpty());
                var upRes = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                        "/api/commands/evidence.upload", Map.of(), headers, uploadJson, "198.51.100.11"), true);
                eq(upRes.status(), 200);
            }
            var pre429Upload = router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("authorization", "Bearer " + buyerSession.token(), "content-length", "100"),
                    100L, "198.51.100.11");
            yes(pre429Upload.isPresent());
            eq(pre429Upload.get().status(), 429);

            // 同 IP 多账号上传总量封顶 (180/min)：防止单 IP 批量注册小号无限放大上传带宽
            var upUser2 = f.identity.register("pr52_up_2", "StrongPass!123456");
            var upUser3 = f.identity.register("pr52_up_3", "StrongPass!123456");
            var upUser4 = f.identity.register("pr52_up_4", "StrongPass!123456");
            for (var u : List.of(upUser2, upUser3)) {
                for (int i = 0; i < 60; i++) {
                    yes(router.preflight("POST", "/api/commands/evidence.upload",
                            Map.of("authorization", "Bearer " + u.token(), "content-length", "100"),
                            100L, "198.51.100.11").isEmpty());
                }
            }
            // 198.51.100.11 已累计 60 + 60 + 60 = 180 次通过，第 181 次换第 4 个账号在同一 IP 仍被 429 拦截，换新 IP 则放行
            var ipUploadCapped = router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("authorization", "Bearer " + upUser4.token(), "content-length", "100"),
                    100L, "198.51.100.11");
            yes(ipUploadCapped.isPresent());
            eq(ipUploadCapped.get().status(), 429);
            yes(router.preflight("POST", "/api/commands/evidence.upload",
                    Map.of("authorization", "Bearer " + upUser4.token(), "content-length", "100"),
                    100L, "198.51.100.12").isEmpty());

            // 3) 认证桶 (IP 60/min + 账号 15/min) 与供应商发货 API 桶 (120/min) 完全隔离
            f.identity.register("office_alice", "StrongPass!123456");
            f.identity.register("office_bob", "StrongPass!123456");
            String sharedOfficeIp = "198.51.100.20";
            for (int i = 0; i < 15; i++) {
                var badAlice = router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/auth/login",
                        Map.of(), Map.of(), "{\"login\":\"  Office_Alice \",\"password\":\"wrong\"}", sharedOfficeIp));
                eq(badAlice.status(), 401);
            }
            var aliceLimited = router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/auth/login",
                    Map.of(), Map.of(), "{\"login\":\"office_alice\",\"password\":\"StrongPass!123456\"}",
                    sharedOfficeIp));
            eq(aliceLimited.status(), 429);

            // 同办公网 IP 下其他员工账号仍可正常登录
            var bobOk = router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/auth/login",
                    Map.of(), Map.of(), "{\"login\":\"office_bob\",\"password\":\"StrongPass!123456\"}",
                    sharedOfficeIp));
            eq(bobOk.status(), 200);

            // 继续耗尽该 IP 的 /api/auth/* 60/min 总配额
            for (int i = 0; i < 44; i++) {
                router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/auth/wechat",
                        Map.of(), Map.of(), "{\"code\":\"wx-" + i + "\"}", sharedOfficeIp));
            }
            var ipAuthExhausted = router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/auth/login",
                    Map.of(), Map.of(), "{\"login\":\"office_bob\",\"password\":\"StrongPass!123456\"}",
                    sharedOfficeIp));
            eq(ipAuthExhausted.status(), 429);

            // 验证买家登录洪峰绝不饿死同 IP 或任意供应商的 /api/supplier-api/shipments 回调
            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "PR52隔离代发厂", "陈厂", "13900002222", ""));
            var rotatedKey = f.suppliers.rotateApiKey(SELLER, sup.id());
            var prodImg = f.proof(SELLER, "PRODUCT");
            var dropOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(f.merchant.id(),
                    "spu-pr52-drop", "sku-pr52-drop", "PR52代发品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "代发",
                    List.of(prodImg.id()), 20, Map.of(), FulfillmentMode.SUPPLIER_DROPSHIP, sup.id(), "SUP-52", 1000L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(dropOffer.id(), dropOffer.version(), true, "通过"));
            var dropOrder = f.order(dropOffer.id(), 2);
            f.paid(dropOrder);
            var disp = (FulfillmentDispatch) f.query
                    .list(SELLER, "dispatches", "merchant", f.merchant.id(), sup.id(), null, "PENDING")
                    .items().get(0);
            String supShipBody = f.json.encode(new ScalarRequests.SupplierApiShip(disp.id(), "ERP-PR52-1",
                    Map.of(dropOffer.id(), 2), "顺丰", "SF", "SF-PR52-001"));
            // 外部未授权攻击者 IP 伪造真实 X-Supplier-Id + 错误密钥高频冲撞：攻击者自身被 429 封禁，但绝不能锁死真实供应商！
            String attackerIp = "203.0.113.66";
            for (int i = 0; i < 15; i++) {
                var spoofAttempt = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                        "/api/supplier-api/shipments", Map.of(),
                        Map.of("x-supplier-id", sup.id(), "x-supplier-key", "wrong-key-" + i),
                        supShipBody, attackerIp));
                eq(spoofAttempt.status(), 401);
            }
            var attackerLocked = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/supplier-api/shipments", Map.of(),
                    Map.of("x-supplier-id", sup.id(), "x-supplier-key", "wrong-key-16"),
                    supShipBody, attackerIp));
            eq(attackerLocked.status(), 429);

            // 单 IP 随机轮换伪造 X-Supplier-Id 同样受独立 IP 级失败上限约束，不可绕过限流或冲刷合法条目
            String rotatingAttackerIp = "203.0.113.67";
            for (int i = 0; i < 30; i++) {
                eq(router.handle(new com.yifulu.market.api.Transport.Request("POST",
                        "/api/supplier-api/shipments", Map.of(),
                        Map.of("x-supplier-id", "fake_sup_" + i, "x-supplier-key", "wrong"),
                        supShipBody, rotatingAttackerIp)).status(), 401);
            }
            eq(router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/supplier-api/shipments", Map.of(),
                    Map.of("x-supplier-id", "fake_sup_31", "x-supplier-key", "wrong"),
                    supShipBody, rotatingAttackerIp)).status(), 429);

            // 真实供应商在另一 IP（甚至与刚发生买家登录洪峰相同的 sharedOfficeIp）持正确密钥依然 200 成功回传
            var supResp = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/supplier-api/shipments", Map.of(),
                    Map.of("x-supplier-id", sup.id(), "x-supplier-key", (String) rotatedKey.get("apiKey")),
                    supShipBody, sharedOfficeIp));
            eq(supResp.status(), 200);

            // 4) 提货码防爆破：7 次错码 + 1 次合法核销不清空前序失败 + 再 2 次错码命中 429，且 24 并发错码严格 <= 8 次评估
            var pickupRole = f.authorization.create(SELLER, f.key(), new ScalarRequests.RoleCreate("MERCHANT",
                    f.merchant.id(), "PR52_PICKUP_CLERK", "自提核销员", Set.of("merchant.pickup.verify")));
            var sellerSession = f.identity.register("pr52_clerk_1", "StrongPass!123456");
            var clerk2Session = f.identity.register("pr52_clerk_2", "StrongPass!123456");
            var clerk3Session = f.identity.register("pr52_clerk_3", "StrongPass!123456");
            for (var sUser : List.of(sellerSession, clerk2Session, clerk3Session)) {
                f.authorization.bind(SELLER, f.key(),
                        new ScalarRequests.RoleBindingChange(sUser.userId(), pickupRole.id(),
                                "MERCHANT", f.merchant.id(), true));
            }
            var pkOffer = f.offer(1, 1, 30);
            var pkQuote = f.previewPickup(pkOffer.id(), 4);
            var pkOrder = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(pkQuote.id()));
            f.paid(pkOrder);
            String pkLineId = pkOrder.lines().get(0).lineId();
            var pkShip1 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(pkOrder.id(), Map.of(pkLineId, 2), "", "", "1号自提台",
                            f.time.instant().plusSeconds(3600)));
            var pkShip2 = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(pkOrder.id(), Map.of(pkLineId, 2), "", "", "1号自提台",
                            f.time.instant().plusSeconds(3600)));
            String validCode1 = f.fulfill.pickupCode(BUYER, pkShip1.id());

            String clerkIp = "198.51.100.30";
            String wrongLookupBody = f.json.encode(new ScalarRequests.PickupLookup(f.merchant.id(), "00000000"));
            for (int i = 0; i < 7; i++) {
                var r = router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/pickup-code/lookup",
                        Map.of(), Map.of("authorization", "Bearer " + sellerSession.token()), wrongLookupBody,
                        clerkIp));
                eq(r.status(), 422);
            }
            // 第 8 次操作为合法核销：必须成功，但绝不能清空前 7 次错误记录
            String validPickupBody = f.json.encode(new ScalarRequests.Pickup(pkShip1.id(), validCode1));
            var redeemOk = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/commands/shipment.pickup", Map.of(),
                    Map.of("authorization", "Bearer " + sellerSession.token(), "idempotency-key", "pk-redeem-52"),
                    validPickupBody, clerkIp));
            eq(redeemOk.status(), 200);

            // 核销后再输错第 8 次（返回 422 INVALID_PICKUP_CODE），紧接着第 9 次错码必须立即触发 429 RATE_LIMITED
            var eighthWrong = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/pickup-code/lookup", Map.of(),
                    Map.of("authorization", "Bearer " + sellerSession.token()), wrongLookupBody, clerkIp));
            eq(eighthWrong.status(), 422);
            var ninthWrong = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/pickup-code/lookup", Map.of(),
                    Map.of("authorization", "Bearer " + sellerSession.token()), wrongLookupBody, clerkIp));
            eq(ninthWrong.status(), 429);

            // 同门店 Wi-Fi 下 clerk2 未超限仍可正常操作，但同 IP 轮换多账号累计满 20 次错码后第 21 次同样被二级 IP 桶拦截
            for (int i = 0; i < 7; i++) {
                eq(router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/pickup-code/lookup",
                        Map.of(), Map.of("authorization", "Bearer " + clerk2Session.token()), wrongLookupBody,
                        clerkIp)).status(), 422);
            }
            for (int i = 0; i < 5; i++) {
                eq(router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/pickup-code/lookup",
                        Map.of(), Map.of("authorization", "Bearer " + clerk3Session.token()), wrongLookupBody,
                        clerkIp)).status(), 422);
            }
            // 此时 clerkIp 累计 8 + 7 + 5 = 20 次失败，clerk3 个人仅 5 次 (<8)，第 21 次同 IP 尝试必须触发 429
            eq(router.handle(new com.yifulu.market.api.Transport.Request("POST", "/api/pickup-code/lookup",
                    Map.of(), Map.of("authorization", "Bearer " + clerk3Session.token()), wrongLookupBody,
                    clerkIp)).status(), 429);

            // 24 线程并发冲撞测试：新店员账号从独立 IP 同时发起 24 次错码请求，最多只能有 8 次进入 INVALID_PICKUP_CODE
            var burstClerk = f.identity.register("pr52_burst_clerk", "StrongPass!123456");
            f.authorization.bind(SELLER, f.key(),
                    new ScalarRequests.RoleBindingChange(burstClerk.userId(), pickupRole.id(),
                            "MERCHANT", f.merchant.id(), true));
            int threads = 24;
            var startGun = new CountDownLatch(1);
            var doneGate = new CountDownLatch(threads);
            var invalidEvaluations = new AtomicInteger();
            var rateLimitedCount = new AtomicInteger();
            var unexpectedStatus = new AtomicInteger();
            var pool = Executors.newFixedThreadPool(threads);
            try {
                for (int t = 0; t < threads; t++) {
                    final int idx = t;
                    pool.submit(() -> {
                        try {
                            startGun.await(5, TimeUnit.SECONDS);
                            String badBody = f.json.encode(new ScalarRequests.PickupLookup(f.merchant.id(),
                                    String.format("%08d", 10_000_000 + idx)));
                            var res = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                                    "/api/pickup-code/lookup", Map.of(),
                                    Map.of("authorization", "Bearer " + burstClerk.token()),
                                    badBody, "198.51.100.99"));
                            if (res.status() == 422) {
                                invalidEvaluations.incrementAndGet();
                            } else if (res.status() == 429) {
                                rateLimitedCount.incrementAndGet();
                            } else {
                                unexpectedStatus.incrementAndGet();
                            }
                        } catch (Exception ex) {
                            unexpectedStatus.incrementAndGet();
                        } finally {
                            doneGate.countDown();
                        }
                    });
                }
                startGun.countDown();
                yes(doneGate.await(10, TimeUnit.SECONDS));
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                throw new RuntimeException(ie);
            } finally {
                pool.shutdownNow();
            }
            eq(unexpectedStatus.get(), 0);
            eq(invalidEvaluations.get(), 8);
            eq(rateLimitedCount.get(), 16);
            // 确保 pkShip2 在窗口过期后仍可由原店员正常核销
            f.time.add(301);
            String validCode2 = f.fulfill.pickupCode(BUYER, pkShip2.id());
            var finalPickup = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/commands/shipment.pickup", Map.of(),
                    Map.of("authorization", "Bearer " + burstClerk.token(), "idempotency-key", "pk-redeem-52-2"),
                    f.json.encode(new ScalarRequests.Pickup(pkShip2.id(), validCode2)), "198.51.100.99"));
            eq(finalPickup.status(), 200);
        });
        test("T163_pr53_windowed_payment_and_cross_day_refund_reconciliation", f -> {
            // 1) S10 只读快照探针：验证对账扫描与 TradeOrder 批量加载全部在 readOnly 中执行，写事务零扫描
            int[] metrics = new int[6]; // [roPayQuery, roRefQuery, roFindAll, rwPayQuery, rwRefQuery, rwTradeGet]
            UnitOfWork instrumentedUow = new UnitOfWork() {
                @Override
                public <T> T transact(java.util.function.Function<Repository, T> work) {
                    return f.db.transact(tx -> work.apply(new Repository() {
                        @Override
                        public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                            if (type == TradeOrder.class)
                                metrics[5]++;
                            return tx.find(type, id);
                        }
                        @Override
                        public <A extends Aggregate> Optional<A> findForUpdate(Class<A> type, String id) {
                            if (type == TradeOrder.class)
                                metrics[5]++;
                            return tx.findForUpdate(type, id);
                        }
                        @Override
                        public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                            if (type == TradeOrder.class)
                                metrics[5]++;
                            return tx.findAll(type, ids);
                        }
                        @Override
                        public <A extends Aggregate> List<A> query(Class<A> type, Query q) {
                            if (type == PaymentOrder.class)
                                metrics[3]++;
                            if (type == RefundOrder.class)
                                metrics[4]++;
                            return tx.query(type, q);
                        }
                        @Override
                        public void save(Aggregate aggregate, long expectedVersion) {
                            tx.save(aggregate, expectedVersion);
                        }
                        @Override
                        public Optional<String> claimOwner(String namespace, String key) {
                            return tx.claimOwner(namespace, key);
                        }
                        @Override
                        public void claim(String namespace, String key, String ownerId) {
                            tx.claim(namespace, key, ownerId);
                        }
                    }));
                }
                @Override
                public <T> T readOnly(java.util.function.Function<ReadRepository, T> work) {
                    return f.db.readOnly(tx -> work.apply(new ReadRepository() {
                        @Override
                        public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                            return tx.find(type, id);
                        }
                        @Override
                        public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                            if (type == TradeOrder.class)
                                metrics[2]++;
                            return tx.findAll(type, ids);
                        }
                        @Override
                        public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query q) {
                            if (type == PaymentOrder.class)
                                metrics[0]++;
                            if (type == RefundOrder.class)
                                metrics[1]++;
                            return tx.query(type, q);
                        }
                        @Override
                        public Optional<String> claimOwner(String namespace, String key) {
                            return tx.claimOwner(namespace, key);
                        }
                    }));
                }
            };
            var probedSupport = new CaseSupport(instrumentedUow, f.json, f.s.security, f.time, f.s.settings);
            var probedReconciliation = new ReconciliationCases(probedSupport);

            // 2) P0-03 跨日支付 + 退款双流账期对账（11-20 历史单 + 11-26 支付 + 11-27 部分退款）
            f.time.value = Instant.parse("2026-11-20T09:00:00Z");
            var offer = f.offer(1, 1, 20);
            var oHist = f.order(offer.id(), 1);
            f.paid(oHist);

            f.time.value = Instant.parse("2026-11-26T10:30:00Z");
            var oNov26 = f.order(offer.id(), 2);
            var pNov26Pending = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(oNov26.id(), "TEST"));
            var pNov26 = f.pay.testConfirm(FINANCE, f.key(),
                    new ScalarRequests.TestPayment(pNov26Pending.id(), pNov26Pending.amountCents(),
                            pNov26Pending.payeeRef(), "TX_NOV26_001"));
            f.ship(oNov26, 2);

            f.time.value = Instant.parse("2026-11-27T15:20:00Z");
            var afterCase = f.refund(oNov26, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(afterCase.id(), true, "同意退1件"));
            var rfPending = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(afterCase.id()));
            var rfNov27 = f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rfPending.id(), "RF_NOV27_001", rfPending.amountCents()));
            var updatedPayNov26 = f.get(PaymentOrder.class, pNov26.id());
            yes(updatedPayNov26.refundedCents() == rfNov27.amountCents() && updatedPayNov26.refundedCents() > 0);

            Instant nov26Start = Instant.parse("2026-11-26T00:00:00Z");
            Instant nov27Start = Instant.parse("2026-11-27T00:00:00Z");
            Instant nov28Start = Instant.parse("2026-11-28T00:00:00Z");

            Arrays.fill(metrics, 0);
            String idemNov26 = f.key();
            var reconNov26 = probedReconciliation.reconcile(FINANCE, idemNov26, new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "T+1-2026-11-26",
                    List.of(new ScalarRequests.StatementRow(
                            "TX_NOV26_001",
                            pNov26.amountCents(),
                            0,
                            "PAYMENT",
                            "TEST",
                            pNov26.payeeRef(),
                            null,
                            Instant.parse("2026-11-26T10:30:00Z"))),
                    nov26Start,
                    nov27Start,
                    "TEST",
                    pNov26.payeeRef()));
            yes(reconNov26.mismatches().isEmpty());
            eq(reconNov26.status(), "MATCHED");
            eq(reconNov26.state(), "MATCHED");
            eq(reconNov26.comparedPayments(), 1);
            eq(reconNov26.comparedRefunds(), 0);
            eq(reconNov26.comparedRows(), 1);
            eq(reconNov26.periodStart(), nov26Start);
            eq(reconNov26.periodEnd(), nov27Start);
            eq(reconNov26.channel(), "TEST");
            eq(reconNov26.payeeRef(), pNov26.payeeRef());
            // 证实扫描完全在 readOnly 快照执行，写事务零扫描
            yes(metrics[0] >= 1 && metrics[1] >= 1 && metrics[2] == 1);
            eq(metrics[3], 0);
            eq(metrics[4], 0);
            eq(metrics[5], 0);

            // 幂等重放直接命中回执，不重跑只读扫描；篡改载荷复用同一幂等键返回 IDEMPOTENCY_CONFLICT 且零扫描
            Arrays.fill(metrics, 0);
            var replayNov26 = probedReconciliation.reconcile(FINANCE, idemNov26, new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "T+1-2026-11-26",
                    List.of(new ScalarRequests.StatementRow(
                            "TX_NOV26_001",
                            pNov26.amountCents(),
                            0,
                            "PAYMENT",
                            "TEST",
                            pNov26.payeeRef(),
                            null,
                            Instant.parse("2026-11-26T10:30:00Z"))),
                    nov26Start,
                    nov27Start,
                    "TEST",
                    pNov26.payeeRef()));
            eq(replayNov26.id(), reconNov26.id());
            eq(metrics[0], 0);
            eq(metrics[1], 0);

            Arrays.fill(metrics, 0);
            reject("IDEMPOTENCY_CONFLICT",
                    () -> probedReconciliation.reconcile(FINANCE, idemNov26, new ScalarRequests.Reconcile(
                            f.merchant.id(), "T+1-2026-11-26-MUTATED", List.of(), nov26Start, nov27Start, "TEST",
                            pNov26.payeeRef())));
            eq(metrics[0], 0);
            eq(metrics[1], 0);

            // 未授权买家与已停用财务账号在入参校验/扫描前即被拦截（FORBIDDEN / ACCOUNT_DISABLED，零扫描）
            Arrays.fill(metrics, 0);
            reject("FORBIDDEN", () -> probedReconciliation.reconcile(BUYER, f.key(),
                    new ScalarRequests.Reconcile("m_nonexistent", "UNAUTH", List.of(), nov26Start, null, null, null)));
            eq(metrics[0], 0);
            eq(metrics[1], 0);

            var disabledFinReg = f.identity.register("disabled_fin_pr53", "SafePass#20261127");
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(disabledFinReg.userId(), Set.of("FINANCE")));
            f.identity.changeStatus(ADMIN, f.key(),
                    new ScalarRequests.UserStatusChange(disabledFinReg.userId(), false, "停用风控核验"));
            Arrays.fill(metrics, 0);
            reject("ACCOUNT_DISABLED", () -> probedReconciliation.reconcile(new Actor(disabledFinReg.userId()), f.key(),
                    new ScalarRequests.Reconcile("m_nonexistent", "DISABLED", List.of(), nov26Start, null, null,
                            null)));
            eq(metrics[0], 0);
            eq(metrics[1], 0);

            // 11-27 日账单仅含跨日退款流水：100% 匹配，不因原支付单在 11-26 而报错
            var reconNov27 = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "T+1-2026-11-27",
                    List.of(new ScalarRequests.StatementRow(
                            null,
                            0,
                            rfNov27.amountCents(),
                            "REFUND",
                            "TEST",
                            pNov26.payeeRef(),
                            "RF_NOV27_001",
                            Instant.parse("2026-11-27T15:20:00Z"))),
                    nov27Start,
                    nov28Start,
                    "TEST",
                    null));
            yes(reconNov27.mismatches().isEmpty());
            eq(reconNov27.status(), "MATCHED");
            eq(reconNov27.comparedPayments(), 0);
            eq(reconNov27.comparedRefunds(), 1);
            eq(reconNov27.comparedRows(), 1);

            // 11-27 退款差异检测：缺失、金额不符、未知外部退款
            var missRefund = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(), "T+1-2026-11-27-EMPTY", List.of(), nov27Start, nov28Start, "TEST", null));
            eq(missRefund.status(), "MISMATCH_DETECTED");
            eq(missRefund.mismatches(), List.of("EXTERNAL_REFUND_MISSING:" + rfNov27.id()));

            var badRefund = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "T+1-2026-11-27-BAD",
                    List.of(
                            new ScalarRequests.StatementRow("RF_NOV27_001", 0, rfNov27.amountCents() - 1, "REFUND",
                                    null,
                                    null, null, null),
                            new ScalarRequests.StatementRow("RF_GHOST_999", 0, 100, "REFUND", null, null, null, null)),
                    nov27Start,
                    nov28Start,
                    "TEST",
                    null));
            eq(badRefund.status(), "MISMATCH_DETECTED");
            eq(badRefund.mismatches(),
                    List.of("REFUND_AMOUNT_MISMATCH:" + rfNov27.id(), "UNKNOWN_EXTERNAL_REFUND:RF_GHOST_999"));

            // SUMMARY 复合行（paidCents>0 && refundedCents>0 + providerRefundNo）在双日窗口内自动拆分为收+退双流核对
            var summaryBoth = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "SUMMARY-SPLIT-NOV26-27",
                    List.of(new ScalarRequests.StatementRow(
                            "TX_NOV26_001",
                            pNov26.amountCents(),
                            rfNov27.amountCents(),
                            "SUMMARY",
                            "TEST",
                            pNov26.payeeRef(),
                            "RF_NOV27_001",
                            null)),
                    nov26Start,
                    nov28Start,
                    "TEST",
                    null));
            yes(summaryBoth.mismatches().isEmpty());
            eq(summaryBoth.comparedPayments(), 1);
            eq(summaryBoth.comparedRefunds(), 1);
            eq(summaryBoth.comparedRows(), 2);

            // SUMMARY 行在账期模式下禁止 0 金额空行，且含退款金额时必须显式提供 providerRefundNo
            reject("STATEMENT_AMOUNT_INVALID", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "SUMMARY-ZERO",
                            List.of(new ScalarRequests.StatementRow("TX_NOV26_001", 0, 0, "SUMMARY", null, null, null,
                                    null)),
                            nov26Start, nov27Start, "TEST", null)));
            reject("INVALID_REFUND_NO", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "SUMMARY-REF-NO-MISSING",
                            List.of(new ScalarRequests.StatementRow("TX_NOV26_001", 0, rfNov27.amountCents(), "SUMMARY",
                                    "TEST", null, null, null)),
                            nov27Start, nov28Start, "TEST", null)));

            // 同一笔原支付单（TX_NOV26_001）在同一账期内发生两笔部分退款（RF_NOV27_001 + RF_NOV27_002）不误判重复且全量匹配
            f.time.value = Instant.parse("2026-11-27T18:10:00Z");
            var afterCase2 = f.refund(oNov26, 1);
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(afterCase2.id(), true, "同意退剩余1件"));
            var rfPending2 = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(afterCase2.id()));
            var rfNov27Second = f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(rfPending2.id(), "RF_NOV27_002", rfPending2.amountCents()));
            var dualPartialRefunds = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "T+1-2026-11-27-TWO-REFUNDS",
                    List.of(
                            new ScalarRequests.StatementRow("TX_NOV26_001", 0, rfNov27.amountCents(), "REFUND", "TEST",
                                    pNov26.payeeRef(), "RF_NOV27_001", Instant.parse("2026-11-27T15:20:00Z")),
                            new ScalarRequests.StatementRow("TX_NOV26_001", 0, rfNov27Second.amountCents(), "REFUND",
                                    "TEST",
                                    pNov26.payeeRef(), "RF_NOV27_002", Instant.parse("2026-11-27T18:10:00Z"))),
                    nov27Start,
                    nov28Start,
                    "TEST",
                    pNov26.payeeRef()));
            yes(dualPartialRefunds.mismatches().isEmpty());
            eq(dualPartialRefunds.status(), "MATCHED");
            eq(dualPartialRefunds.comparedPayments(), 0);
            eq(dualPartialRefunds.comparedRefunds(), 2);
            eq(dualPartialRefunds.comparedRows(), 2);

            // 3) 窗口边界、>35 天拦截、occurredAt 越界拦截与 5,000 行上限验证（含 HTTP 422 状态码核实）
            reject("INVALID_RECONCILIATION_WINDOW", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "HALF-WIN", List.of(), nov26Start, null, null,
                            null)));
            reject("INVALID_RECONCILIATION_WINDOW", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "ZERO-WIN", List.of(), nov26Start, nov26Start, null,
                            null)));
            reject("INVALID_RECONCILIATION_WINDOW", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "OVER-35D", List.of(), nov26Start,
                            nov26Start.plus(Duration.ofDays(35)).plusSeconds(1), null, null)));
            reject("STATEMENT_ROW_OUT_OF_WINDOW", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "OUT-OF-WIN",
                            List.of(new ScalarRequests.StatementRow("TX_NOV26_001", pNov26.amountCents(), 0, "PAYMENT",
                                    null,
                                    null, null, nov27Start)),
                            nov26Start, nov27Start, null, null)));

            var sixHundredRows = new ArrayList<ScalarRequests.StatementRow>(600);
            for (int i = 0; i < 600; i++) {
                sixHundredRows
                        .add(new ScalarRequests.StatementRow("EXT_BULK_" + i, 100, 0, "PAYMENT", "TEST", null, null,
                                null));
            }
            var bulk600 = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(), "BULK-600", sixHundredRows, nov28Start, nov28Start.plus(Duration.ofDays(1)),
                    "TEST", null));
            eq(bulk600.mismatches().size(), 600);

            var overLimitRows = new ArrayList<ScalarRequests.StatementRow>(5_001);
            for (int i = 0; i < 5_001; i++) {
                overLimitRows.add(new ScalarRequests.StatementRow("EXT_OVER_" + i, 100, 0));
            }
            reject("STATEMENT_ROW_LIMIT", () -> probedReconciliation.reconcile(FINANCE, f.key(),
                    new ScalarRequests.Reconcile(f.merchant.id(), "OVER-5000", overLimitRows)));

            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            var finReg = f.identity.register("fin_pr53", "SafePass#20261127");
            f.identity.grant(ADMIN, f.key(), new ScalarRequests.RoleChange(finReg.userId(), Set.of("FINANCE")));
            var finLogin = f.identity.login("fin_pr53", "SafePass#20261127");
            var badWinHttp = router.handle(new com.yifulu.market.api.Transport.Request(
                    "POST",
                    "/api/commands/finance.reconcile",
                    Map.of(),
                    Map.of("authorization", "Bearer " + finLogin.token(), "idempotency-key", f.key()),
                    f.json.encode(new ScalarRequests.Reconcile(f.merchant.id(), "HTTP-36D", List.of(), nov26Start,
                            nov26Start.plus(Duration.ofDays(36)), null, null)),
                    "127.0.0.1"));
            eq(badWinHttp.status(), 422);
            yes(new String(badWinHttp.body(), java.nio.charset.StandardCharsets.UTF_8)
                    .contains("INVALID_RECONCILIATION_WINDOW"));

            // 4) (channel, payeeRef) 复合键消歧与 AMBIGUOUS_TRADE_NO 告警
            Instant nov29Start = Instant.parse("2026-11-29T00:00:00Z");
            f.time.value = Instant.parse("2026-11-28T11:00:00Z");
            var oSharedTest = f.order(offer.id(), 1);
            var pSharedTestPend = f.pay.create(BUYER, f.key(),
                    new ScalarRequests.PaymentCreate(oSharedTest.id(), "TEST"));
            var pSharedTest = f.pay.testConfirm(FINANCE, f.key(), new ScalarRequests.TestPayment(
                    pSharedTestPend.id(), pSharedTestPend.amountCents(), pSharedTestPend.payeeRef(), "SHARED_NO_777"));

            f.makeSelfOperated();
            var oSharedBank = f.order(offer.id(), 1);
            var pSharedBankPend = f.pay.create(BUYER, f.key(),
                    new ScalarRequests.PaymentCreate(oSharedBank.id(), "BANK"));
            var bankProof = f.proof(BUYER, "PAYMENT");
            var voucher = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(pSharedBankPend.id(), List.of(bankProof.id()), "对公汇款"));
            f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(
                    voucher.id(), true, "SHARED_NO_777", pSharedBankPend.amountCents(), pSharedBankPend.payeeRef(),
                    f.time.instant()));

            var ambiguous = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "UNSCOPED-SHARED",
                    List.of(new ScalarRequests.StatementRow("SHARED_NO_777", pSharedTest.amountCents(), 0)),
                    nov28Start,
                    nov29Start,
                    null,
                    null));
            eq(ambiguous.status(), "MISMATCH_DETECTED");
            yes(ambiguous.mismatches().contains("AMBIGUOUS_TRADE_NO:SHARED_NO_777"));

            var scopedBankOnly = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "SCOPED-BANK",
                    List.of(new ScalarRequests.StatementRow("SHARED_NO_777", pSharedBankPend.amountCents(), 0)),
                    nov28Start,
                    nov29Start,
                    "BANK",
                    pSharedBankPend.payeeRef()));
            yes(scopedBankOnly.mismatches().isEmpty());
            eq(scopedBankOnly.comparedPayments(), 1);

            var scopedDualChannel = probedReconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(),
                    "SCOPED-DUAL",
                    List.of(
                            new ScalarRequests.StatementRow("SHARED_NO_777", pSharedTest.amountCents(), 0, "PAYMENT",
                                    "TEST",
                                    pSharedTest.payeeRef(), null, null),
                            new ScalarRequests.StatementRow("SHARED_NO_777", pSharedBankPend.amountCents(), 0,
                                    "PAYMENT",
                                    "BANK", pSharedBankPend.payeeRef(), null, null)),
                    nov28Start,
                    nov29Start,
                    null,
                    null));
            yes(scopedDualChannel.mismatches().isEmpty());
            eq(scopedDualChannel.comparedPayments(), 2);

            // 5) SnapshotUpcasters 兼容旧版 8 字段 Reconciliation 快照（comparedPayments 继承 comparedRows）
            var upcastMismatch = f.json.decodeSnapshot(
                    "{\"id\":\"recon_legacy_1\",\"version\":0,\"ownerId\":\"u_1\",\"merchantId\":\"" + f.merchant.id()
                            + "\",\"createdAt\":\"2026-11-01T00:00:00Z\",\"sourceReference\":\"LEGACY-1\","
                            + "\"mismatches\":[\"AMOUNT_MISMATCH:pay_1\"],\"comparedRows\":1}",
                    Reconciliation.class);
            eq(upcastMismatch.status(), "MISMATCH_DETECTED");
            eq(upcastMismatch.comparedPayments(), 1);
            eq(upcastMismatch.comparedRefunds(), 0);
            yes(upcastMismatch.periodStart() == null && upcastMismatch.periodEnd() == null);

            var upcastMatched = f.json.decodeSnapshot(
                    "{\"id\":\"recon_legacy_2\",\"version\":0,\"ownerId\":\"u_1\",\"merchantId\":\"" + f.merchant.id()
                            + "\",\"createdAt\":\"2026-11-01T00:00:00Z\",\"sourceReference\":\"LEGACY-2\","
                            + "\"mismatches\":[],\"comparedRows\":2}",
                    Reconciliation.class);
            eq(upcastMatched.status(), "MATCHED");
            eq(upcastMatched.comparedPayments(), 2);
            eq(upcastMatched.comparedRefunds(), 0);
        });
        check("T164_pr54_pii_envelope_encryption_all_copies_aad_and_key_rotation", () -> {
            Path tempDir = null;
            try {
                tempDir = Files.createTempDirectory("market-pr54-pii-");
                var codec = new RecordJsonCodec();
                String key1Hex = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
                String key2Hex = "fedcba9876543210fedcba987654321000112233445566778899aabbccddeeff";
                String backupKeyHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00";
                var cipherK1 = com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher
                        .fromKeyringSpec("k1:" + key1Hex, "k1", codec);
                var cipherK1K2 = com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher
                        .fromKeyringSpec("k1:" + key1Hex + ",k2:" + key2Hex, "k2", codec);
                var cipherK2Only = com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher
                        .fromKeyringSpec("k2:" + key2Hex, "k2", codec);

                // 0a) AggregateTypes.ALL 全量显式分类门禁（38 个聚合必须零重叠、零遗漏归入敏感或非敏感白名单）
                Set<String> nonSensitiveAllowlist = Set.of(
                        "Session", "RoleDefinition", "RoleBinding", "PermissionRevision",
                        "Category", "ClearanceLot", "Listing", "WholesaleOffer", "MixedBatchPolicy",
                        "InventoryItem", "StockReservation", "Cart",
                        "AuditEntry", "OutboxEvent", "InboxEntry", "Evidence", "SchedulerLease");
                Set<String> sensitiveSet = com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.SENSITIVE_TYPES;
                yes(Collections.disjoint(sensitiveSet, nonSensitiveAllowlist));
                var unionClassified = new HashSet<String>(sensitiveSet);
                unionClassified.addAll(nonSensitiveAllowlist);
                Set<String> allRegisteredNames = new HashSet<>();
                for (var cls : AggregateTypes.ALL) {
                    allRegisteredNames.add(AggregateTypes.name(cls));
                }
                eq(allRegisteredNames.size(), 38);
                eq(unionClassified, allRegisteredNames);

                // 0b) LIVE_MODE=true 密钥卫生与密钥分离门禁：拒绝缺省、过短、dev-derived（含非主密钥）、全同字节弱密钥、派生密钥复用及与 BACKUP_ENCRYPTION_KEY 撞钥
                String livePickupSecret = "0123456789abcdef0123456789abcdef";
                try {
                    com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.fromEnvironment(
                            Map.of(), true, livePickupSecret, codec);
                    throw new AssertionError("Expected LIVE_MODE=true without PII_KEYS to fail");
                } catch (IllegalArgumentException expected) {
                    yes(expected.getMessage().contains("LIVE_MODE=true"));
                }
                try {
                    com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.fromEnvironment(
                            Map.of("PII_KEYS", "k1:dG9vLXNob3J0", "PII_ACTIVE_KEY_ID", "k1"),
                            true, livePickupSecret, codec);
                    throw new AssertionError("Expected short PII_KEYS to fail");
                } catch (IllegalArgumentException expected) {
                    yes(expected.getMessage().contains("32 bytes"));
                }
                // dev-derived 即便仅作为旧密钥出现在 PII_KEYS 中也必须拒绝
                try {
                    com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.fromEnvironment(
                            Map.of("PII_KEYS", "dev-derived:" + key1Hex + ",k2:" + key2Hex, "PII_ACTIVE_KEY_ID", "k2"),
                            true, livePickupSecret, codec);
                    throw new AssertionError("Expected dev-derived kid in LIVE_MODE keyring to fail");
                } catch (IllegalArgumentException expected) {
                    yes(expected.getMessage().contains("dev-derived"));
                }
                // 全零 / 全同字节弱密钥拒绝
                try {
                    com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.fromEnvironment(
                            Map.of("PII_KEYS", "k1:" + "00".repeat(32), "PII_ACTIVE_KEY_ID", "k1"),
                            true, livePickupSecret, codec);
                    throw new AssertionError("Expected constant-byte key in LIVE_MODE to fail");
                } catch (IllegalArgumentException expected) {
                    yes(expected.getMessage().contains("constant-byte"));
                }
                // 复用 PICKUP_SECRET HMAC 派生结果作为生产密钥拒绝
                var mac = javax.crypto.Mac.getInstance("HmacSHA256");
                mac.init(new javax.crypto.spec.SecretKeySpec(
                        livePickupSecret.getBytes(java.nio.charset.StandardCharsets.UTF_8), "HmacSHA256"));
                String derivedHex = java.util.HexFormat.of().formatHex(
                        mac.doFinal("market-pii-envelope-v1".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                try {
                    com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.fromEnvironment(
                            Map.of("PII_KEYS", "k1:" + derivedHex, "PII_ACTIVE_KEY_ID", "k1"),
                            true, livePickupSecret, codec);
                    throw new AssertionError("Expected HMAC dev-derived material in LIVE_MODE to fail");
                } catch (IllegalArgumentException expected) {
                    yes(expected.getMessage().contains("dev-derived"));
                }
                // PII_KEYS 与 BACKUP_ENCRYPTION_KEY 复用同一 32 字节密钥拒绝
                try {
                    com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher.fromEnvironment(
                            Map.of(
                                    "PII_KEYS", "k1:" + key1Hex + ",k2:" + key2Hex,
                                    "PII_ACTIVE_KEY_ID", "k2",
                                    "BACKUP_ENCRYPTION_KEY", key1Hex),
                            true, livePickupSecret, codec);
                    throw new AssertionError("Expected PII_KEYS == BACKUP_ENCRYPTION_KEY to fail");
                } catch (IllegalArgumentException expected) {
                    yes(expected.getMessage().contains("BACKUP_ENCRYPTION_KEY"));
                }

                var logSink = new ArrayList<String>();
                var piiLogger = new com.yifulu.market.infrastructure.logging.StructuredJsonLogger(
                        new Time(), logSink::add);
                piiLogger.warn("security.pii.audit_check", Map.of(
                        "receiver", "PII_BUYER_沈括",
                        "phone", "13766554433",
                        "address", "苏州市工业园区星湖街999号加密仓B座",
                        "taxId", "91330108MA2CC9876X",
                        "bankAccount", "5719008877665544332",
                        "pii_keys", key1Hex,
                        "backup_encryption_key", backupKeyHex,
                        "safeKey", "keep-visible"), null);
                String redactedLog = logSink.get(0);
                yes(redactedLog.contains("\"safeKey\":\"keep-visible\""));
                for (String secretLeak : List.of("PII_BUYER_沈括", "13766554433", "星湖街999号",
                        "91330108MA2CC9876X", "5719008877665544332", key1Hex, backupKeyHex)) {
                    yes(!redactedLog.contains(secretLeak));
                }

                // 1) 全副本落盘加密校验：订单、结算预览、供应商代发派单、自提网点、发票抬头/申请、对公凭证与 CommandReceipt 零明文
                Path dbFile = tempDir.resolve("local-database.json");
                String quoteId, orderId, dispatchId, profileId, profile2Id, invoiceReqId, voucherId, placeCmdKey;
                ScalarRequests.PlaceOrder placeCmd;
                try (var f = new Fixture(new FileUnitOfWork(dbFile, codec, cipherK1))) {
                    f.makeSelfOperated();
                    f.merchantCases.createPickupPoint(SELLER, f.key(), new ScalarRequests.PickupPointCreate(
                            f.merchant.id(), "滨江加密自提点", "杭州市滨江区网商路699号自提专柜", "0571-86665555", "09:00-19:00"));
                    var sup = f.suppliers.create(SELLER, f.key(), new ScalarRequests.SupplierCreate(
                            f.merchant.id(), "苏州代发保密工厂", "PII_SUP_CONTACT_周敏", "13988776655", "代发机密备注7788"));
                    var img = f.proof(SELLER, "PRODUCT");
                    var dropOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                            f.merchant.id(), "spu-pii-1", "sku-pii-1", "加密测试工业纸箱", "GENERAL", "箱", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 2500)), "", Set.of(DeliveryMethod.SHIP), 300, "说明",
                            List.of(img.id()), 30, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "SUP-PII-01", 1800L));
                    f.listings.reviewListing(REVIEWER, f.key(),
                            new ScalarRequests.ListingReview(dropOffer.id(), dropOffer.version(), true, "审核通过"));

                    var piiDelivery = new Delivery("SHIP", "PII_BUYER_沈括", "13766554433",
                            "苏州市工业园区星湖街999号加密仓B座");
                    var quote = f.checkout.preview(BUYER, f.key(),
                            new Commands.Preview(List.of(new Commands.Selection(dropOffer.id(), 2, "")), piiDelivery));
                    quoteId = quote.id();
                    placeCmd = new ScalarRequests.PlaceOrder(quoteId);
                    placeCmdKey = f.key();
                    var order = f.checkout.place(BUYER, placeCmdKey, placeCmd);
                    orderId = order.id();

                    var payOrder = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(orderId, "BANK"));
                    var payEv = f.proof(BUYER, "PAYMENT");
                    var voucher = f.pay.voucher(BUYER, f.key(), new ScalarRequests.VoucherSubmit(
                            payOrder.id(), List.of(payEv.id()), "PII_VOUCHER_NOTE_对公水单附言776655"));
                    voucherId = voucher.id();
                    f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(
                            voucherId, true, "PII_BANK_REF_ICBC_202611270099", payOrder.amountCents(),
                            payOrder.payeeRef(), f.time.instant()));

                    var dispatches = f.db.readOnly(tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all()));
                    eq(dispatches.size(), 1);
                    dispatchId = dispatches.get(0).id();
                    f.fulfill.ship(SELLER, f.key(), new ScalarRequests.Ship(
                            orderId, Map.of(order.lines().get(0).lineId(), 2), "顺丰", "SF_PII_TRACK_9001", "", null,
                            "SF"));

                    var prof1 = f.invoices.saveProfile(BUYER, f.key(), new ScalarRequests.InvoiceProfileSave(
                            null, "SPECIAL", "ENTERPRISE", "杭州密文验收实业有限公司", "91330108MA2CC9876X",
                            "finance-pii@corp-test.cn", "招商银行杭州高新支行", "5719008877665544332",
                            "杭州市滨江区江南大道1888号密文大厦19F", "0571-88997766"));
                    profileId = prof1.id();
                    var prof2 = f.invoices.saveProfile(OTHER, f.key(), new ScalarRequests.InvoiceProfileSave(
                            null, "NORMAL", "ENTERPRISE", "宁波对照企业有限公司", "91330200MA28Y5432Z",
                            "other-pii@corp-test.cn", "", "", "", ""));
                    profile2Id = prof2.id();
                    var invReq = f.invoices.request(BUYER, f.key(),
                            ScalarRequests.InvoiceRequestCreate.fromProfile(orderId, profileId));
                    invoiceReqId = invReq.id();
                }

                String rawDiskJson = Files.readString(dbFile, java.nio.charset.StandardCharsets.UTF_8);
                yes(rawDiskJson.contains("\"_enc\":\"AES-256-GCM\""));
                yes(rawDiskJson.contains("\"kid\":\"k1\""));
                for (String canary : List.of(
                        "PII_BUYER_沈括", "13766554433", "星湖街999号加密仓B座",
                        "网商路699号自提专柜", "0571-86665555",
                        "PII_SUP_CONTACT_周敏", "13988776655", "代发机密备注7788",
                        "91330108MA2CC9876X", "finance-pii@corp-test.cn", "5719008877665544332",
                        "江南大道1888号密文大厦19F", "0571-88997766", "91330200MA28Y5432Z",
                        "PII_VOUCHER_NOTE_对公水单附言776655", "PII_BANK_REF_ICBC_202611270099",
                        "SF_PII_TRACK_9001")) {
                    if (rawDiskJson.contains(canary)) {
                        throw new AssertionError("Plaintext PII leaked into local-database.json: " + canary);
                    }
                }

                @SuppressWarnings("unchecked")
                Map<String, Object> parsedDisk = (Map<String, Object>) codec.parse(rawDiskJson);
                @SuppressWarnings("unchecked")
                List<Map<String, Object>> diskRows = (List<Map<String, Object>>) parsedDisk.get("aggregates");
                Set<String> requiredEncryptedTypes = Set.of(
                        "TradeOrder", "CheckoutQuote", "FulfillmentDispatch", "Shipment",
                        "InvoiceProfile", "InvoiceRequest", "PaymentVoucher",
                        "Merchant", "Supplier", "PickupPoint", "UserAccount", "ReviewRecord", "CommandReceipt");
                var seenEncryptedTypes = new HashSet<String>();
                for (Map<String, Object> r : diskRows) {
                    String t = (String) r.get("type");
                    if (requiredEncryptedTypes.contains(t)) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> v = (Map<String, Object>) r.get("value");
                        eq(v.get("_enc"), "AES-256-GCM");
                        eq(v.get("kid"), "k1");
                        seenEncryptedTypes.add(t);
                    }
                }
                eq(seenEncryptedTypes, requiredEncryptedTypes);

                // 2) AAD 防篡改校验：同类型不同 ID 移植密文、跨类型移植密文均必须 fail-closed 抛出 PII_DECRYPTION_FAILED
                Path swappedIdFile = tempDir.resolve("tamper-id.json");
                Map<String, Object> prof1Env = null;
                for (Map<String, Object> r : diskRows) {
                    if ("InvoiceProfile".equals(r.get("type")) && profileId.equals(r.get("id"))) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> v = (Map<String, Object>) r.get("value");
                        prof1Env = v;
                    }
                }
                yes(prof1Env != null);
                var swappedRows = new ArrayList<Map<String, Object>>(diskRows.size());
                for (Map<String, Object> r : diskRows) {
                    var copyRow = new LinkedHashMap<>(r);
                    if ("InvoiceProfile".equals(r.get("type")) && profile2Id.equals(r.get("id"))) {
                        copyRow.put("value", prof1Env);
                    }
                    swappedRows.add(copyRow);
                }
                Files.writeString(swappedIdFile, codec.encode(Map.of(
                        "schemaVersion", parsedDisk.get("schemaVersion"),
                        "aggregates", swappedRows,
                        "claims", parsedDisk.get("claims"))));
                try (var ignored = new FileUnitOfWork(swappedIdFile, codec, cipherK1)) {
                    throw new AssertionError("Expected AAD ID mismatch to fail");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "PII_DECRYPTION_FAILED");
                }

                Path swappedTypeFile = tempDir.resolve("tamper-type.json");
                var crossTypeRows = new ArrayList<Map<String, Object>>(diskRows.size());
                for (Map<String, Object> r : diskRows) {
                    var copyRow = new LinkedHashMap<>(r);
                    if ("CheckoutQuote".equals(r.get("type")) && quoteId.equals(r.get("id"))) {
                        copyRow.put("type", "TradeOrder");
                    }
                    crossTypeRows.add(copyRow);
                }
                Files.writeString(swappedTypeFile, codec.encode(Map.of(
                        "schemaVersion", parsedDisk.get("schemaVersion"),
                        "aggregates", crossTypeRows,
                        "claims", parsedDisk.get("claims"))));
                try (var ignored = new FileUnitOfWork(swappedTypeFile, codec, cipherK1)) {
                    throw new AssertionError("Expected AAD aggregateType mismatch to fail");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "PII_DECRYPTION_FAILED");
                }

                // 3) 兼容存量 v2.1 明文行 + 通过 POST /api/admin/reencrypt-pii 驱动密钥轮换 (k1 -> k2) + 审计留痕 + 退役 k1 后纯 k2 正常读取与幂等重放
                var mixedRows = new ArrayList<Map<String, Object>>(diskRows);
                mixedRows.add(Map.of(
                        "type", "PickupPoint",
                        "id", "pp_legacy_plain_1",
                        "value", Map.of(
                                "id", "pp_legacy_plain_1",
                                "version", 0,
                                "merchantId", "mer_legacy",
                                "name", "旧版明文网点",
                                "address", "旧版存量明文路100号",
                                "contactPhone", "13500009999",
                                "businessHours", "08:00-18:00",
                                "enabled", true,
                                "updatedAt", "2026-01-01T00:00:00Z")));
                Files.writeString(dbFile, codec.encode(Map.of(
                        "schemaVersion", parsedDisk.get("schemaVersion"),
                        "aggregates", mixedRows,
                        "claims", parsedDisk.get("claims"))));

                // 未执行轮换前若直接撤掉 k1，必须因找不到 kid=k1 拒绝启动
                try (var ignored = new FileUnitOfWork(dbFile, codec, cipherK2Only)) {
                    throw new AssertionError("Retiring k1 before re-encryption must fail");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "PII_DECRYPTION_FAILED");
                }

                // P1-04: PII_ALLOW_PLAINTEXT_READ=false 时遇到存量敏感明文行必须 fail-closed 抛出 PII_PLAINTEXT_FORBIDDEN，
                // 但非敏感聚合明文必须允许正常读取
                var strictCipherK1K2 = cipherK1K2.withAllowPlaintextRead(false);
                eq(strictCipherK1K2.decrypt("WholesaleOffer", "off_non_sensitive", "{\"id\":\"off_non_sensitive\"}"),
                        "{\"id\":\"off_non_sensitive\"}");
                try {
                    strictCipherK1K2.decrypt("PickupPoint", "pp_legacy_plain_1", "{\"id\":\"pp_legacy_plain_1\"}");
                    throw new AssertionError("Expected PII_PLAINTEXT_FORBIDDEN on plaintext sensitive aggregate");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "PII_PLAINTEXT_FORBIDDEN");
                }
                try (var ignored = new FileUnitOfWork(dbFile, codec, strictCipherK1K2)) {
                    throw new AssertionError("FileUnitOfWork must reject plaintext sensitive row when strict");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "PII_PLAINTEXT_FORBIDDEN");
                }

                // LocalBlobStore POSIX 权限常量与当前文件系统行为核验
                Path blobTestDir = tempDir.resolve("blob-perms-check");
                var localBlob = new com.yifulu.market.infrastructure.storage.LocalBlobStore(blobTestDir, 0L);
                eq(java.nio.file.attribute.PosixFilePermissions.toString(
                        com.yifulu.market.infrastructure.storage.LocalBlobStore.DIR_POSIX_PERMS), "rwx------");
                eq(java.nio.file.attribute.PosixFilePermissions.toString(
                        com.yifulu.market.infrastructure.storage.LocalBlobStore.FILE_POSIX_PERMS), "rw-------");
                String storedBlobKey = localBlob.store("file_0123456789abcdef0123456789abcdef",
                        new byte[]{9, 8, 7, 6});
                yes(Arrays.equals(localBlob.read(storedBlobKey), new byte[]{9, 8, 7, 6}));
                if (localBlob.isPosixSupported()) {
                    eq(java.nio.file.attribute.PosixFilePermissions.toString(
                            Files.getPosixFilePermissions(blobTestDir, java.nio.file.LinkOption.NOFOLLOW_LINKS)),
                            "rwx------");
                    eq(java.nio.file.attribute.PosixFilePermissions.toString(
                            Files.getPosixFilePermissions(
                                    blobTestDir.resolve(storedBlobKey), java.nio.file.LinkOption.NOFOLLOW_LINKS)),
                            "rw-------");
                }
                Path nonExistentRoDir = tempDir.resolve("ro-blob-must-not-create");
                var roMissingBlob = com.yifulu.market.infrastructure.storage.LocalBlobStore
                        .forReadOnlyVerification(nonExistentRoDir);
                yes(!Files.exists(nonExistentRoDir));
                try {
                    roMissingBlob.store("file_fedcba9876543210fedcba9876543210", new byte[]{1});
                    throw new AssertionError("Expected forReadOnlyVerification LocalBlobStore to reject store()");
                } catch (UnsupportedOperationException expected) {
                    yes(expected.getMessage().contains("Read-only"));
                }
                var roExistingBlob = com.yifulu.market.infrastructure.storage.LocalBlobStore
                        .forReadOnlyVerification(blobTestDir);
                yes(Arrays.equals(roExistingBlob.read(storedBlobKey), new byte[]{9, 8, 7, 6}));

                int totalRotated = 0;
                try (var fRotate = new Fixture(new FileUnitOfWork(dbFile, codec, cipherK1K2))) {
                    eq(fRotate.get(PickupPoint.class, "pp_legacy_plain_1").contactPhone(), "13500009999");
                    eq(fRotate.get(TradeOrder.class, orderId).delivery().receiver(), "PII_BUYER_沈括");

                    var adminRouter = new com.yifulu.market.trigger.ApiRouter(
                            fRotate.s, fRotate.identity, fRotate.fulfill, fRotate.suppliers,
                            fRotate.evidenceCases, fRotate.query, fRotate.jobs, fRotate.commands);
                    fRotate.identity.bootstrap("rot_admin_54", "RotAdmin#Passw0rd_2026!");
                    var adminSession = fRotate.identity.login("rot_admin_54", "RotAdmin#Passw0rd_2026!");
                    var buyerSession = fRotate.identity.register("rot_buyer_54", "RotBuyer#Passw0rd_2026!");

                    // GET /api/admin/pii-encryption-status & POST /api/admin/reencrypt-pii: 未登录 401、普通买家 403
                    eq(adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(), Map.of(), "",
                            "127.0.0.1")).status(), 401);
                    eq(adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(),
                            Map.of("authorization", "Bearer " + buyerSession.token()), "",
                            "127.0.0.1")).status(), 403);
                    var preStatusResp = adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(),
                            Map.of("authorization", "Bearer " + adminSession.token()), "",
                            "127.0.0.1"));
                    eq(preStatusResp.status(), 200);
                    @SuppressWarnings("unchecked")
                    Map<String, Object> preStatusData = (Map<String, Object>) ((Map<String, Object>) codec.parse(
                            new String(preStatusResp.body(), java.nio.charset.StandardCharsets.UTF_8))).get("data");
                    eq(((Number) preStatusData.get("unencryptedCount")).longValue(), 1L);
                    yes(((Number) preStatusData.get("staleKeyCount")).longValue() >= 13L);
                    eq(preStatusData.get("activeKeyId"), "k2");
                    eq(preStatusData.get("allowPlaintextRead"), Boolean.TRUE);
                    eq(preStatusData.get("fullyEncrypted"), Boolean.FALSE);

                    // 未登录 401、普通买家 403
                    eq(adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                            "POST", "/api/admin/reencrypt-pii", Map.of(), Map.of(), "{\"batchLimit\":4}",
                            "127.0.0.1")).status(), 401);
                    eq(adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                            "POST", "/api/admin/reencrypt-pii", Map.of(),
                            Map.of("authorization", "Bearer " + buyerSession.token()),
                            "{\"batchLimit\":4}", "127.0.0.1")).status(), 403);

                    long auditsBefore = fRotate.count(AuditEntry.class);
                    while (true) {
                        var resp = adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                                "POST", "/api/admin/reencrypt-pii", Map.of(),
                                Map.of("authorization", "Bearer " + adminSession.token()),
                                "{\"batchLimit\":4}", "127.0.0.1"));
                        eq(resp.status(), 200);
                        @SuppressWarnings("unchecked")
                        Map<String, Object> envBody = (Map<String, Object>) codec.parse(
                                new String(resp.body(), java.nio.charset.StandardCharsets.UTF_8));
                        @SuppressWarnings("unchecked")
                        Map<String, Object> dataMap = (Map<String, Object>) envBody.get("data");
                        eq(dataMap.get("activeKeyId"), "k2");
                        eq(((Number) dataMap.get("batchLimit")).intValue(), 4);
                        yes(dataMap.containsKey("remainingUnencrypted") && dataMap.containsKey("remainingStaleKey"));
                        int batch = ((Number) dataMap.get("reencrypted")).intValue();
                        if (batch == 0) {
                            eq(((Number) dataMap.get("remainingUnencrypted")).longValue(), 0L);
                            eq(((Number) dataMap.get("remainingStaleKey")).longValue(), 0L);
                            break;
                        }
                        totalRotated += batch;
                    }
                    var postStatusResp = adminRouter.handle(new com.yifulu.market.api.Transport.Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(),
                            Map.of("authorization", "Bearer " + adminSession.token()), "",
                            "127.0.0.1"));
                    eq(postStatusResp.status(), 200);
                    @SuppressWarnings("unchecked")
                    Map<String, Object> postStatusData = (Map<String, Object>) ((Map<String, Object>) codec.parse(
                            new String(postStatusResp.body(), java.nio.charset.StandardCharsets.UTF_8))).get("data");
                    eq(((Number) postStatusData.get("unencryptedCount")).longValue(), 0L);
                    eq(((Number) postStatusData.get("staleKeyCount")).longValue(), 0L);
                    eq(postStatusData.get("fullyEncrypted"), Boolean.TRUE);

                    yes(fRotate.count(AuditEntry.class) > auditsBefore);
                    yes(fRotate.db.readOnly(tx -> tx.query(AuditEntry.class, Repository.Query.all())).stream()
                            .anyMatch(a -> "ReencryptSensitiveAggregates".equals(a.command())
                                    && "k2".equals(a.targetId())));
                }
                yes(totalRotated >= 14);
                String rotatedDiskJson = Files.readString(dbFile, java.nio.charset.StandardCharsets.UTF_8);
                yes(!rotatedDiskJson.contains("\"kid\":\"k1\""));
                yes(rotatedDiskJson.contains("\"kid\":\"k2\""));
                yes(!rotatedDiskJson.contains("13500009999") && !rotatedDiskJson.contains("旧版存量明文路100号"));

                // 退役 k1 且开启 PII_ALLOW_PLAINTEXT_READ=false 封口模式，仅保留 k2 重启验证全部聚合与幂等回执
                var strictCipherK2Only = cipherK2Only.withAllowPlaintextRead(false);
                try (var f2 = new Fixture(new FileUnitOfWork(dbFile, codec, strictCipherK2Only))) {
                    eq(f2.db.piiEncryptionStatus().allowPlaintextRead(), false);
                    eq(f2.db.piiEncryptionStatus().fullyEncrypted(), true);
                    eq(f2.get(TradeOrder.class, orderId).delivery().phone(), "13766554433");
                    eq(f2.get(CheckoutQuote.class, quoteId).delivery().address(), "苏州市工业园区星湖街999号加密仓B座");
                    eq(f2.get(FulfillmentDispatch.class, dispatchId).receiver(), "PII_BUYER_沈括");
                    eq(f2.get(InvoiceProfile.class, profileId).taxId(), "91330108MA2CC9876X");
                    eq(f2.get(InvoiceRequest.class, invoiceReqId).bankAccount(), "5719008877665544332");
                    eq(f2.get(PaymentVoucher.class, voucherId).bankReference(), "PII_BANK_REF_ICBC_202611270099");
                    eq(f2.get(PickupPoint.class, "pp_legacy_plain_1").address(), "旧版存量明文路100号");
                    eq(f2.checkout.place(BUYER, placeCmdKey, placeCmd).id(), orderId);
                }

                // 4) S03 BackupArchiveCipher 流式分块加密解密、AAD 文件名绑定与截断/篡改防御
                byte[] backupKey = com.yifulu.market.infrastructure.security.BackupArchiveCipher
                        .parseKey(backupKeyHex);
                Path plainArchive = tempDir.resolve("sample-backup.bin");
                byte[] samplePayload = new byte[5000];
                for (int i = 0; i < samplePayload.length; i++)
                    samplePayload[i] = (byte) ((i * 31 + 7) & 0xFF);
                Files.write(plainArchive, samplePayload);
                Path encArchive = tempDir.resolve("market-20261127.bundle.enc");
                Path decArchive = tempDir.resolve("restored-backup.bin");
                com.yifulu.market.infrastructure.security.BackupArchiveCipher.encryptFile(
                        plainArchive, encArchive, backupKey, "market-20261127.bundle.enc", 1024);
                com.yifulu.market.infrastructure.security.BackupArchiveCipher.decryptFile(
                        encArchive, decArchive, backupKey, "market-20261127.bundle.enc");
                yes(Arrays.equals(samplePayload, Files.readAllBytes(decArchive)));

                // 文件名 AAD 不一致拒绝解密
                try {
                    com.yifulu.market.infrastructure.security.BackupArchiveCipher.decryptFile(
                            encArchive, tempDir.resolve("wrong-aad.bin"), backupKey, "renamed-other-day.bundle.enc");
                    throw new AssertionError("Expected backup AAD filename mismatch to fail");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "BACKUP_DECRYPTION_FAILED");
                }
                // 截断尾块拒绝解密且不残留半成品明文文件
                byte[] fullEncBytes = Files.readAllBytes(encArchive);
                Path truncatedEnc = tempDir.resolve("truncated.bundle.enc");
                Path truncatedOut = tempDir.resolve("truncated.out");
                Files.write(truncatedEnc, Arrays.copyOf(fullEncBytes, fullEncBytes.length - 40));
                try {
                    com.yifulu.market.infrastructure.security.BackupArchiveCipher.decryptFile(
                            truncatedEnc, truncatedOut, backupKey, "market-20261127.bundle.enc");
                    throw new AssertionError("Expected truncated backup archive to fail");
                } catch (IllegalStateException expected) {
                    eq(expected.getMessage(), "BACKUP_DECRYPTION_FAILED");
                }
                yes(!Files.exists(truncatedOut));
            } catch (Exception e) {
                throw new RuntimeException(e);
            } finally {
                if (tempDir != null) {
                    try (var walk = Files.walk(tempDir)) {
                        walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                            try {
                                Files.deleteIfExists(p);
                            } catch (Exception ignored) {
                            }
                        });
                    } catch (Exception ignored) {
                    }
                }
            }
        });
        test("T165_pr55_cart_step_moq_account_deletion_and_mode_a_scope_flags", f -> {
            // 1) Cart step & mixed-batch-aware MOQ validation
            var stdOffer = f.offer(10, 5, 100);
            reject("BELOW_MINIMUM",
                    () -> f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(stdOffer.id(), 5, -1)));
            reject("INVALID_PURCHASE_STEP",
                    () -> f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(stdOffer.id(), 12, -1)));
            reject("BELOW_MINIMUM",
                    () -> f.cart.batchCart(BUYER, f.key(), new ScalarRequests.CartBatchChange(
                            List.of(new ScalarRequests.CartItemMutation(stdOffer.id(), null, 5, true)), null)));
            reject("INVALID_PURCHASE_STEP",
                    () -> f.cart.batchCart(BUYER, f.key(), new ScalarRequests.CartBatchChange(
                            List.of(new ScalarRequests.CartItemMutation(stdOffer.id(), null, 13, true)), null)));
            eq(f.query.cart(BUYER).items().size(), 0);
            var cartOk = f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(stdOffer.id(), 10, -1));
            var cartStepOk = f.cart.batchCart(BUYER, f.key(), new ScalarRequests.CartBatchChange(
                    List.of(new ScalarRequests.CartItemMutation(stdOffer.id(), null, 5, true)), cartOk.version()));
            eq(cartStepOk.items().get(0).quantity(), 15);
            f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(stdOffer.id(), 0, cartStepOk.version()));
            eq(f.query.cart(BUYER).items().size(), 0);

            // Mixed policy WITHOUT waiver still enforces single-SKU MOQ
            var mixNoWaive = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 20, false, "件"));
            var strictMixedOffer = f.offer(10, 5, 100, mixNoWaive.id(), "件");
            reject("BELOW_MINIMUM",
                    () -> f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(strictMixedOffer.id(), 5, 2L)));

            // Mixed policy WITH waiver allows qty < singleSkuMoq when qty >= 1 and satisfies purchaseStep (and unit matches)
            var mixWaive = f.listings.mixed(SELLER, f.key(),
                    new ScalarRequests.MixedCreate(f.merchant.id(), "QUANTITY", 5, true, "件"));
            var waiveSkuA = f.offer(6, 2, 100, mixWaive.id(), "件");
            var waiveSkuB = f.offer(6, 1, 100, mixWaive.id(), "件");
            reject("MIXED_UNIT_MISMATCH", () -> f.offer(6, 2, 100, mixWaive.id(), "箱"));
            reject("INVALID_PURCHASE_STEP",
                    () -> f.cart.cart(BUYER, f.key(), new ScalarRequests.CartChange(waiveSkuA.id(), 3, 2L)));
            var mixCart = f.cart.batchCart(BUYER, f.key(), new ScalarRequests.CartBatchChange(List.of(
                    new ScalarRequests.CartItemMutation(waiveSkuA.id(), 2, null, true),
                    new ScalarRequests.CartItemMutation(waiveSkuB.id(), 3, null, true)), 2L));
            eq(mixCart.items().size(), 2);
            var mixQuote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                    new Commands.Selection(waiveSkuA.id(), 2, ""),
                    new Commands.Selection(waiveSkuB.id(), 3, "")), delivery("SHIP"), null, true));
            eq(mixQuote.goodsCents(), 5000L);

            // P1-2: Removing non-existent/missing cart item (qty=0) & unchecking (selected=false) repriced/suspended SKU
            var cartNoopDel = f.cart.cart(BUYER, f.key(),
                    new ScalarRequests.CartChange("lst_deleted_nonexistent", 0, mixCart.version()));
            f.listings.reprice(SELLER, f.key(),
                    new Commands.Reprice(stdOffer.id(), stdOffer.version(), 30, 10,
                            List.of(new WholesaleOffer.Tier(1, 1000))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(stdOffer.id(), 1L, true, "涨起批量审核通过"));
            var repricedCart1 = f.cart.cart(BUYER, f.key(),
                    new ScalarRequests.CartChange(stdOffer.id(), 30, cartNoopDel.version(), true));
            f.listings.reprice(SELLER, f.key(),
                    new Commands.Reprice(stdOffer.id(), 1L, 50, 10, List.of(new WholesaleOffer.Tier(1, 1000))));
            // Even while PENDING_REVIEW and qty(30) < new minOrderQty(50), buyer can uncheck (selected=false) via cart & batchCart!
            var uncheckedSingle = f.cart.cart(BUYER, f.key(),
                    new ScalarRequests.CartChange(stdOffer.id(), 30, repricedCart1.version(), false));
            eq(uncheckedSingle.items().stream().filter(i -> i.listingId().equals(stdOffer.id())).findFirst()
                    .orElseThrow().selected(), false);
            f.listings.reprice(SELLER, f.key(),
                    new Commands.Reprice(stdOffer.id(), 2L, 10, 5, List.of(new WholesaleOffer.Tier(1, 1000))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(stdOffer.id(), 3L, true, "恢复10件起批"));
            var removedRepriced = f.cart.cart(BUYER, f.key(),
                    new ScalarRequests.CartChange(stdOffer.id(), 0, uncheckedSingle.version()));
            long buyerCartVer = removedRepriced.version();

            // 2) Account deletion (identity.deleteAccount) obligations & statutory retention
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases, f.query, f.jobs, f.commands);
            reject("LAST_ADMIN_CANNOT_BE_REMOVED",
                    () -> f.identity.deleteAccount(ADMIN, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            reject("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(SELLER, f.key(), new ScalarRequests.AccountDelete("DELETE")));

            // P0-2: SUSPENDED merchant owner & bound staff, and DISABLED supplier member STILL blocked from self-deleting
            var suspOwnerReg = f.identity.register("susp_owner_55", "SafePass_123456!");
            var suspStaffReg = f.identity.register("susp_staff_55", "SafePass_123456!");
            var suspOwnerActor = new Actor(suspOwnerReg.userId());
            var suspQual = f.proof(suspOwnerActor, "QUALIFICATION");
            var suspMer = f.merchantCases.apply(suspOwnerActor, f.key(),
                    new ScalarRequests.MerchantApply("待暂停商行", suspQual.id(), Set.of("GENERAL")));
            // APPLIED merchant owner cannot self-delete
            reject("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(suspOwnerActor, f.key(),
                            new ScalarRequests.AccountDelete("DELETE")));
            suspMer = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(suspMer.id(), true, "通过", "payee-susp", SellerType.MERCHANT));
            f.merchantCases.member(suspOwnerActor, f.key(),
                    new ScalarRequests.MemberChange(suspMer.id(), suspStaffReg.userId(), Set.of("CATALOG")));
            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new ScalarRequests.MerchantStatusReason(suspMer.id(), "违规调查暂停营业"));
            reject("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(suspOwnerActor, f.key(),
                            new ScalarRequests.AccountDelete("DELETE")));
            reject("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(new Actor(suspStaffReg.userId()), f.key(),
                            new ScalarRequests.AccountDelete("DELETE")));

            var sup = f.suppliers.create(SELLER, f.key(),
                    new ScalarRequests.SupplierCreate(f.merchant.id(), "代发合作厂", "赵厂长", "13900001111", ""));
            var supStaffReg = f.identity.register("sup_staff_55", "SafePass_123456!");
            f.suppliers.setMembers(SELLER, f.key(),
                    new ScalarRequests.SupplierMembersSet(sup.id(), Set.of(supStaffReg.userId())));
            reject("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(new Actor(supStaffReg.userId()), f.key(),
                            new ScalarRequests.AccountDelete("DELETE")));
            f.suppliers.setState(SELLER, f.key(),
                    new ScalarRequests.SupplierStateChange(sup.id(), "DISABLED", "临时停用代发厂"));
            reject("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                    () -> f.identity.deleteAccount(new Actor(supStaffReg.userId()), f.key(),
                            new ScalarRequests.AccountDelete("DELETE")));

            f.makeSelfOperated();
            var negLot = f.lot("PIECE", 5);
            var delReg = f.identity.register("buyer_del_55", "SafePass_123456!");
            var delActor = new Actor(delReg.userId());
            reject("INVALID_CONFIRMATION",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("delete")));

            // P1-1: Open Quotation & Appointment block account deletion until withdrawn / declined / expired
            var openQuoteReq = f.quotations.requestQuote(delActor, f.key(),
                    new ScalarRequests.QuoteRequest(negLot.id(), 1, "诚心询价"));
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            var issuedQuote = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(openQuoteReq.id(), 8000L,
                            f.time.instant().plus(Duration.ofHours(4))));
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            f.quotations.withdrawQuote(SELLER, f.key(), new ScalarRequests.QuoteId(issuedQuote.id()));

            var openApt = f.appointments.appointment(delActor, f.key(),
                    new ScalarRequests.AppointmentCreate(negLot.id(), f.time.instant().plus(Duration.ofHours(6)),
                            "预约现场验货"));
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            f.appointments.appointmentReply(SELLER, f.key(),
                    new ScalarRequests.AppointmentReply(openApt.id(), "今日仓库盘点暂缓接待", false));

            f.cart.cart(delActor, f.key(), new ScalarRequests.CartChange(stdOffer.id(), 10, -1));
            var delQuote = f.checkout.preview(delActor, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(stdOffer.id(), 10, "")), delivery("SHIP")));
            var delOrder = f.checkout.place(delActor, f.key(), new ScalarRequests.PlaceOrder(delQuote.id()));
            // Unpaid PENDING_PAYMENT order blocks deletion (409 via ApiRouter)
            var pendingDelRes = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/commands/identity.deleteAccount", Map.of(),
                    Map.of("authorization", "Bearer " + delReg.token(), "idempotency-key", f.key()),
                    "{\"confirmation\":\"DELETE\"}", "127.0.0.1"));
            eq(pendingDelRes.status(), 409);
            yes(new String(pendingDelRes.body(), java.nio.charset.StandardCharsets.UTF_8)
                    .contains("ACCOUNT_HAS_ACTIVE_OBLIGATIONS"));

            f.paid(delOrder);
            // Paid ACTIVE order blocks deletion
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));

            String lineId = delOrder.lines().get(0).lineId();
            var shp = f.fulfill.ship(SELLER, f.key(),
                    new ScalarRequests.Ship(delOrder.id(), Map.of(lineId, 10), "顺丰", "SF-PR55-1", null, null));
            f.fulfill.receive(delActor, f.key(), new ScalarRequests.Receive(shp.id(), Map.of(lineId, 10)));
            eq(f.get(TradeOrder.class, delOrder.id()).state(), "COMPLETED");

            // Open InvoiceRequest (REQUESTED) blocks deletion
            var invProf = f.invoices.saveProfile(delActor, f.key(), new ScalarRequests.InvoiceProfileSave(
                    null, "NORMAL", "ENTERPRISE", "测试采购商行", "91330100MA27X99999", "tax@example.com", "", "", "", ""));
            var invReq = f.invoices.request(delActor, f.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(delOrder.id(), invProf.id()));
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            var pdfEv = f.invoicePdf(FINANCE);
            f.invoices.issue(FINANCE, f.key(),
                    new ScalarRequests.InvoiceIssue(invReq.id(), "INV-PR55-001", pdfEv.id()));

            // Open AfterSalesCase, unconfirmed RefundOrder, & RED_FLUSH_REQUIRED invoice block deletion
            var afEv = f.proof(delActor, "AFTERSALES");
            var afCase = f.after.open(delActor, f.key(),
                    new ScalarRequests.AfterSalesOpen(delOrder.id(), "REFUND_ONLY", Map.of(lineId, 2), false, "破损2件",
                            List.of(afEv.id())));
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            f.after.review(SELLER, f.key(), new ScalarRequests.AfterSalesReview(afCase.id(), true, "同意退2件"));
            var refOrd = f.after.requestRefund(SELLER, f.key(), new ScalarRequests.AfterSalesId(afCase.id()));
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));
            f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(refOrd.id(), "REF-PR55-1", refOrd.amountCents()));
            eq(f.get(com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest.class, invReq.id()).state(),
                    "RED_FLUSH_REQUIRED");
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> f.identity.deleteAccount(delActor, f.key(), new ScalarRequests.AccountDelete("DELETE")));

            var redPdf = f.invoicePdf(FINANCE);
            f.invoices.markRedFlushed(FINANCE, f.key(),
                    new ScalarRequests.InvoiceMarkRedFlushed(invReq.id(), "RED-PR55-001", redPdf.id(),
                            invReq.amountCents()));

            // All obligations terminal -> account deletion succeeds cleanly & soft-deletes InvoiceProfile
            var okDelRes = router.handle(new com.yifulu.market.api.Transport.Request("POST",
                    "/api/commands/identity.deleteAccount", Map.of(),
                    Map.of("authorization", "Bearer " + delReg.token(), "idempotency-key", f.key()),
                    "{\"confirmation\":\"DELETE\"}", "127.0.0.1"));
            eq(okDelRes.status(), 200);
            var tombstoned = f.get(UserAccount.class, delReg.userId());
            yes(!tombstoned.enabled());
            eq(tombstoned.login(), "deleted_" + delReg.userId());
            eq(tombstoned.openId(), "");
            eq(f.get(com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile.class, invProf.id()).state(),
                    "DELETED");
            eq(f.db.readOnly(tx -> tx.find(Cart.class, delReg.userId()).orElseThrow().items().size()), 0);
            // Old token is revoked (401) and old credentials cannot login
            var staleMe = router.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/me", Map.of(),
                    Map.of("authorization", "Bearer " + delReg.token()), "", "127.0.0.1"));
            eq(staleMe.status(), 401);
            reject("INVALID_CREDENTIALS", () -> f.identity.login("buyer_del_55", "SafePass_123456!"));
            // Historical TradeOrder remains auditable by platform/finance with original ownerId
            eq(f.get(TradeOrder.class, delOrder.id()).ownerId(), delReg.userId());
            // Re-registering same login gets a fresh UserAccount with 0 historical order leakage
            var freshReg = f.identity.register("buyer_del_55", "NewSafePass_123456!");
            yes(!freshReg.userId().equals(delReg.userId()));
            eq(f.query.list(new Actor(freshReg.userId()), "orders", "buyer", null, null, null).items().size(), 0);

            // 3) Mode-A server-side scope flags (ENABLED_SCENES, ALLOWED_SELLER_TYPES, PC_STOREFRONT_ENABLED)
            var preLot = f.lot("PIECE", 5);
            String preLotImgId = preLot.disclosure().images().get(0);
            var preQ = f.quotations.requestQuote(BUYER, f.key(),
                    new ScalarRequests.QuoteRequest(preLot.id(), 1, "节前询价"));
            var preQIssued = f.quotations.issueQuote(SELLER, f.key(),
                    new ScalarRequests.QuoteIssue(preQ.id(), 7000L, f.time.instant().plus(Duration.ofHours(4))));
            var preApt = f.appointments.appointment(BUYER, f.key(),
                    new ScalarRequests.AppointmentCreate(preLot.id(), f.time.instant().plus(Duration.ofHours(5)),
                            "节前看货"));
            var otherQual = f.proof(OTHER, "QUALIFICATION");
            var thirdPartyMerApplied = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("外部第三方商行", otherQual.id(), Set.of("GENERAL", "EQUIPMENT")));
            var thirdPartyMer = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(thirdPartyMerApplied.id(), true, "通过", "payee-3p",
                            SellerType.MERCHANT));
            var tpImg = f.proof(OTHER, "PRODUCT");
            var tpOffer = f.listings.wholesale(OTHER, f.key(), new Commands.WholesaleCreate(thirdPartyMer.id(),
                    "spu-3p", "sku-3p", "第三方批发品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 900)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(tpImg.id()), 20));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(tpOffer.id(), tpOffer.version(), true, "通过"));
            var tpLotImg = f.proof(OTHER, "PRODUCT");
            var tpLot = f.listings.clearance(OTHER, f.key(), new Commands.ClearanceCreate(thirdPartyMer.id(),
                    "第三方清仓货", "EQUIPMENT", "PIECE", List.of(new ClearanceLot.AssetLine("tp-a1", "冷柜", 3, "台")),
                    9000, true,
                    new Disclosure("USED_EQUIPMENT", "划痕", 2021, "义乌", List.of(tpLotImg.id()), "自提", "按规则", "v1"),
                    Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plus(Duration.ofDays(3))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ScalarRequests.ListingReview(tpLot.id(), tpLot.version(), true, "通过"));

            // Put third-party SKU in BUYER cart BEFORE switching to Mode-A, then verify cartView & unchecking in Mode-A
            var preModeACart = f.cart.cart(BUYER, f.key(),
                    new ScalarRequests.CartChange(tpOffer.id(), 2, buyerCartVer, true));
            final long cartVerInModeA = preModeACart.version();

            var modeASettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), false);
            var modeAFixture = new Fixture(f.db, modeASettings);
            var modeARouter = new com.yifulu.market.trigger.ApiRouter(modeAFixture.s, modeAFixture.identity,
                    modeAFixture.fulfill, modeAFixture.suppliers, modeAFixture.evidenceCases, modeAFixture.query,
                    modeAFixture.jobs, modeAFixture.commands);
            var modeAHealth = modeARouter.handle(new com.yifulu.market.api.Transport.Request("GET", "/api/health",
                    Map.of(), Map.of(), "", "127.0.0.1"));
            String healthJson = new String(modeAHealth.body(), java.nio.charset.StandardCharsets.UTF_8);
            yes(healthJson.contains("\"enabledScenes\":[\"WHOLESALE\"]"));
            yes(healthJson.contains("\"allowedSellerTypes\":[\"SELF_OPERATED\"]"));
            yes(healthJson.contains("\"pcStorefrontEnabled\":false"));

            // P0-1 & P1-3: CLEARANCE scene disabled across create, revise, catalog, detail, media, quote, appointment, cart
            var lotImg = modeAFixture.proof(SELLER, "PRODUCT");
            var lotDisc = new Disclosure("USED_EQUIPMENT", "划痕", 2022, "杭州", List.of(lotImg.id()), "自提", "按规则", "v1");
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.listings.clearance(SELLER, modeAFixture.key(),
                    new Commands.ClearanceCreate(f.merchant.id(), "禁发清仓", "EQUIPMENT", "PIECE",
                            List.of(new ClearanceLot.AssetLine("a-55", "货架", 2, "套")), 5000, false, lotDisc,
                            Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plus(Duration.ofDays(3)))));
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.quotations.requestQuote(BUYER, modeAFixture.key(),
                    new ScalarRequests.QuoteRequest(preLot.id(), 1, "禁询价")));
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.quotations.acceptQuote(BUYER, modeAFixture.key(),
                    new ScalarRequests.QuoteId(preQIssued.id())));
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.appointments.appointment(BUYER, modeAFixture.key(),
                    new ScalarRequests.AppointmentCreate(preLot.id(), f.time.instant().plus(Duration.ofHours(5)),
                            "禁预约")));
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.appointments.appointmentReply(SELLER, modeAFixture.key(),
                    new ScalarRequests.AppointmentReply(preApt.id(), "回复", true)));
            reject("NOT_FOUND", () -> modeAFixture.evidenceCases.publicProductEvidence(preLot.id(), preLotImgId));
            modeAFixture.listings.suspendListing(SELLER, modeAFixture.key(),
                    new ScalarRequests.ListingSuspend(preLot.id(), "下架测试"));
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.listings.reviseClearance(SELLER, modeAFixture.key(),
                    new Commands.ClearanceRevise(preLot.id(), preLot.version(), "修订清仓", 5000, false, lotDisc,
                            Set.of(DeliveryMethod.SHIP), 0, f.time.instant().plus(Duration.ofDays(3)))));
            var catSceneRes = modeARouter.handle(new com.yifulu.market.api.Transport.Request("GET",
                    "/api/catalog", Map.of("scene", "CLEARANCE"), Map.of(), "", "127.0.0.1"));
            eq(catSceneRes.status(), 422);
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.query.detail(preLot.id()));
            reject("SCENE_NOT_ENABLED", () -> modeAFixture.cart.cart(BUYER, modeAFixture.key(),
                    new ScalarRequests.CartChange(preLot.id(), 1, cartVerInModeA)));

            // Non-SELF_OPERATED sellerType disabled in apply, shop, media, listing create/reprice, review, quote/apt, cart, checkout
            var preCandReg = f.identity.register("pre_cand_factory_55", "SafePass_123456!");
            var preCandActor = new Actor(preCandReg.userId());
            var preCandQual = f.proof(preCandActor, "QUALIFICATION");
            var candMer = f.merchantCases.apply(preCandActor, f.key(),
                    new ScalarRequests.MerchantApply("切换前待审工厂", preCandQual.id(), Set.of("GENERAL")));

            var candReg = modeAFixture.identity.register("cand_factory_55", "SafePass_123456!");
            var candActor = new Actor(candReg.userId());
            var candQual = modeAFixture.proof(candActor, "QUALIFICATION");
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.merchantCases.apply(candActor, modeAFixture.key(),
                    new ScalarRequests.MerchantApply("申请工厂", candQual.id(), Set.of("GENERAL"))));
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.merchantCases.reviewMerchant(REVIEWER,
                    modeAFixture.key(),
                    new Commands.MerchantReview(candMer.id(), true, "尝试批为工厂", "payee-fac", SellerType.FACTORY)));
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.query.shop(thirdPartyMer.id()));
            reject("NOT_FOUND", () -> modeAFixture.evidenceCases.publicProductEvidence(tpOffer.id(), tpImg.id()));
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.listings.reprice(OTHER, modeAFixture.key(),
                    new Commands.Reprice(tpOffer.id(), tpOffer.version(), 2, 1,
                            List.of(new WholesaleOffer.Tier(1, 850)))));
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.query.detail(tpOffer.id()));
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.cart.cart(BUYER, modeAFixture.key(),
                    new ScalarRequests.CartChange(tpOffer.id(), 3, cartVerInModeA)));
            reject("SELLER_TYPE_NOT_ENABLED", () -> modeAFixture.checkout.preview(BUYER, modeAFixture.key(),
                    new Commands.Preview(List.of(new Commands.Selection(tpOffer.id(), 1, "")), delivery("SHIP"))));

            // P1-2 & P1-3: cartView marks disallowed sellerType purchasable=false, and buyer CAN uncheck/remove it
            @SuppressWarnings("unchecked")
            var cartGroups = (List<Map<String, Object>>) modeAFixture.query.cartView(BUYER).get("merchantGroups");
            var tpGroup = cartGroups.stream().filter(g -> thirdPartyMer.id().equals(g.get("merchantId"))).findFirst()
                    .orElseThrow();
            eq(tpGroup.get("canCheckout"), false);
            @SuppressWarnings("unchecked")
            var tpLine = ((List<Map<String, Object>>) tpGroup.get("lines")).get(0);
            eq(tpLine.get("statusCode"), "SELLER_TYPE_NOT_ENABLED");
            eq(tpLine.get("purchasable"), false);
            var uncheckedTp = modeAFixture.cart.batchCart(BUYER, modeAFixture.key(),
                    new ScalarRequests.CartBatchChange(
                            List.of(new ScalarRequests.CartItemMutation(tpOffer.id(), 2, null, false)),
                            cartVerInModeA));
            var removedTp = modeAFixture.cart.cart(BUYER, modeAFixture.key(),
                    new ScalarRequests.CartChange(tpOffer.id(), 0, uncheckedTp.version()));
            final long cartVerAfterModeAClean = removedTp.version();

            // Unfiltered catalog only exposes SELF_OPERATED WHOLESALE items
            for (Object row : modeAFixture.query.catalog(null, null, null, null).items()) {
                @SuppressWarnings("unchecked")
                var map = (Map<String, Object>) row;
                eq(map.get("scene"), "WHOLESALE");
                eq(map.get("sellerType"), "SELF_OPERATED");
            }
            // SELF_OPERATED WHOLESALE checkout continues to work seamlessly
            var selfOkQuote = modeAFixture.checkout.preview(BUYER, modeAFixture.key(),
                    new Commands.Preview(List.of(new Commands.Selection(stdOffer.id(), 10, "")), delivery("SHIP")));
            var selfOkOrd = modeAFixture.checkout.place(BUYER, modeAFixture.key(),
                    new ScalarRequests.PlaceOrder(selfOkQuote.id()));
            eq(selfOkOrd.state(), "PENDING_PAYMENT");

            // ENABLED_SCENES=CLEARANCE + ALLOWED_SELLER_TYPES=SELF_OPERATED disables WHOLESALE & blocks 3P clearance quote/apt
            var clearanceOnlySettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.CLEARANCE), Set.of(SellerType.SELF_OPERATED), true);
            var clearanceOnlyFixture = new Fixture(f.db, clearanceOnlySettings);
            reject("SCENE_NOT_ENABLED", () -> clearanceOnlyFixture.cart.cart(BUYER, clearanceOnlyFixture.key(),
                    new ScalarRequests.CartChange(stdOffer.id(), 10, cartVerAfterModeAClean)));
            reject("SCENE_NOT_ENABLED", () -> clearanceOnlyFixture.checkout.preview(BUYER, clearanceOnlyFixture.key(),
                    new Commands.Preview(List.of(new Commands.Selection(stdOffer.id(), 10, "")), delivery("SHIP"))));
            reject("SELLER_TYPE_NOT_ENABLED", () -> clearanceOnlyFixture.quotations.requestQuote(BUYER,
                    clearanceOnlyFixture.key(), new ScalarRequests.QuoteRequest(tpLot.id(), 1, "禁向第三方询价")));
            reject("SELLER_TYPE_NOT_ENABLED", () -> clearanceOnlyFixture.appointments.appointment(BUYER,
                    clearanceOnlyFixture.key(),
                    new ScalarRequests.AppointmentCreate(tpLot.id(), f.time.instant().plus(Duration.ofHours(5)),
                            "禁向第三方预约")));
        });
        test("T166_pr56_bank_late_claim_refund_provider_time_and_5k_reconcile", f -> {
            // 1) P0-01 Path A: BANK PaymentOrder created without voucher -> expire() closes PaymentOrder & releases stock
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 5);
            f.time.value = Instant.parse("2026-11-25T08:00:00Z");
            var ord1 = f.order(offer.id(), 2);
            var bankPay1 = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ord1.id(), "BANK"));
            eq(f.get(InventoryItem.class, offer.id()).available(), 3);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 2);

            f.time.value = bankPay1.voucherDeadlineAt().plusSeconds(60);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, ord1.id()).state(), "CANCELLED");
            eq(f.get(PaymentOrder.class, bankPay1.id()).state(), "CLOSED");
            eq(f.get(StockReservation.class, ord1.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);

            // Guard & validation checks on payment.claimBank
            Instant arrived1 = ord1.createdAt().plusSeconds(1200);
            reject("FORBIDDEN", () -> f.pay.claimBank(BUYER, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_REF_FORBIDDEN", ord1.totalCents(), ord1.payeeRef(),
                            arrived1, null)));
            reject("FORBIDDEN", () -> f.pay.claimBank(SELLER, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_REF_FORBIDDEN2", ord1.totalCents(), ord1.payeeRef(),
                            arrived1, null)));
            var bankDisabledSettings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), false, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7));
            var bankDisabledPay = new PaymentCases(new CaseSupport(f.db, f.json, f.s.security, f.time,
                    bankDisabledSettings), null, TransactionalPaymentReservationRepository::new);
            reject("BANK_CHANNEL_DISABLED", () -> bankDisabledPay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_DISABLED_01", ord1.totalCents(), ord1.payeeRef(),
                            arrived1, null)));
            reject("INVALID_BANK_RECEIVED_TIME", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_BAD_TIME_NULL", ord1.totalCents(), ord1.payeeRef(),
                            null, null)));
            reject("INVALID_BANK_RECEIVED_TIME", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_BAD_TIME_FUTURE", ord1.totalCents(), ord1.payeeRef(),
                            f.time.instant().plusSeconds(301), null)));
            reject("INVALID_BANK_RECEIVED_TIME", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_BAD_TIME_BEFORE_ORDER", ord1.totalCents(),
                            ord1.payeeRef(), ord1.createdAt().minusSeconds(301), null)));
            reject("INVALID_BANK_REFERENCE", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "   ", ord1.totalCents(), ord1.payeeRef(), arrived1,
                            null)));
            reject("INVALID_NOTE", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_LONG_NOTE", ord1.totalCents(), ord1.payeeRef(),
                            arrived1,
                            "N".repeat(501))));
            reject("PAYMENT_FACT_MISMATCH", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_WRONG_AMT", ord1.totalCents() + 1, ord1.payeeRef(),
                            arrived1, null)));
            reject("PAYMENT_FACT_MISMATCH", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_WRONG_PAYEE", ord1.totalCents(), "wrong-payee",
                            arrived1, null)));

            // Maker-checker: grant FINANCE to SELLER temporarily or test buyer/merchant-member rejection
            String finRoleId = f.db
                    .readOnly(tx -> tx.query(com.yifulu.market.domain.identity.model.aggregate.RoleDefinition.class,
                            Repository.Query.all()))
                    .stream()
                    .filter(r -> "PLATFORM".equals(r.scopeType()) && "FINANCE".equals(r.code()))
                    .findFirst().orElseThrow().id();
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(SELLER.userId(), finRoleId, "PLATFORM", "", true));
            reject("MAKER_CHECKER_REQUIRED", () -> f.pay.claimBank(SELLER, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_SELF_MERCHANT", ord1.totalCents(), ord1.payeeRef(),
                            arrived1, null)));
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(SELLER.userId(), finRoleId, "PLATFORM", "", false));

            // Non-BANK PaymentOrder rejected with NOT_BANK_PAYMENT
            var testOrd = f.order(offer.id(), 1);
            f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(testOrd.id(), "TEST"));
            reject("NOT_BANK_PAYMENT", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(testOrd.id(), "BANK_ON_TEST", testOrd.totalCents(), testOrd.payeeRef(),
                            f.time.instant(), null)));
            f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(testOrd.id()));
            f.pay.confirmUnpaid(FINANCE, f.key(),
                    new ScalarRequests.CloseUnpaid(testOrd.id(), "pay_" + testOrd.id(), "测试未付关单释放库存"));

            // Valid claimBank on expired unvouchered BANK order -> SUCCEEDED + PAYMENT_EXCEPTION + encrypted ReviewRecord
            var claimed1 = f.pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                    ord1.id(), "BANK_LATE_ARRIVED_01", ord1.totalCents(), ord1.payeeRef(), arrived1, "买家公户实收未传水单"));
            eq(claimed1.state(), "SUCCEEDED");
            eq(claimed1.providerTradeNo(), "BANK_LATE_ARRIVED_01");
            eq(claimed1.paidAt(), arrived1);
            eq(f.get(TradeOrder.class, ord1.id()).state(), "PAYMENT_EXCEPTION");
            eq(f.get(TradeOrder.class, ord1.id()).paymentState(), "CAPTURED_EXCEPTION");
            eq(f.get(StockReservation.class, ord1.id()).state(), "RELEASED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);
            eq(f.get(InventoryItem.class, offer.id()).sold(), 0);

            var claimReviews1 = f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all())).stream()
                    .filter(r -> claimed1.id().equals(r.targetId()) && "BANK_CLAIMED".equals(r.decision()))
                    .toList();
            eq(claimReviews1.size(), 1);
            eq(claimReviews1.get(0).reason(), "买家公户实收未传水单");

            // Second claim with different bankReference rejected; same bankReference idempotent (no duplicate ReviewRecord)
            eq(f.pay.claimBank(FINANCE_CHECKER, f.key(), new ScalarRequests.BankClaim(
                    ord1.id(), "BANK_LATE_ARRIVED_01", ord1.totalCents(), ord1.payeeRef(), arrived1, null)).id(),
                    claimed1.id());
            eq(f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all())).stream()
                    .filter(r -> claimed1.id().equals(r.targetId()) && "BANK_CLAIMED".equals(r.decision()))
                    .count(), 1L);
            reject("SECOND_PAYMENT_NEEDS_RECONCILIATION", () -> f.pay.claimBank(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.BankClaim(ord1.id(), "BANK_SECOND_WIRE_01", ord1.totalCents(), ord1.payeeRef(),
                            arrived1, null)));

            // Finance Maker A -> reverseLate; Finance Checker B (B != A) -> confirmRefund
            var lateRef1 = f.after.resolveLatePayment(FINANCE, f.key(),
                    new ScalarRequests.LatePaymentRefund(ord1.id(), "无水单逾期公户到账原路退回"));
            eq(lateRef1.id(), "late_" + ord1.id());
            reject("MAKER_CHECKER_REQUIRED", () -> f.after.confirmRefund(FINANCE, f.key(),
                    new ScalarRequests.RefundConfirm(lateRef1.id(), "BANK_REF_SELF_BLOCK", lateRef1.amountCents())));
            var lateDone1 = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(lateRef1.id(), "BANK_REF_OK_01", lateRef1.amountCents(),
                            f.time.instant().minusSeconds(30)));
            eq(lateDone1.state(), "SUCCEEDED");
            eq(f.get(TradeOrder.class, ord1.id()).state(), "CANCELLED");
            eq(f.get(TradeOrder.class, ord1.id()).paymentState(), "REFUNDED_EXCEPTION");
            eq(f.get(InventoryItem.class, offer.id()).available(), 5);

            // 2) P0-01 Path B: Buyer never created PaymentOrder before order expired -> claimBank creates & transitions
            var ord2 = f.order(offer.id(), 1);
            f.time.value = ord2.expiresAt().plusSeconds(60);
            f.jobs.expire();
            eq(f.get(TradeOrder.class, ord2.id()).state(), "CANCELLED");
            yes(f.db.readOnly(tx -> tx.find(PaymentOrder.class, "pay_" + ord2.id())).isEmpty());
            var claimed2 = f.pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                    ord2.id(), "BANK_NO_PAYORD_LATE_02", ord2.totalCents(), ord2.payeeRef(),
                    ord2.createdAt().plusSeconds(600), "未点去付款直接按合同公户汇款"));
            eq(claimed2.id(), "pay_" + ord2.id());
            eq(claimed2.channel(), "BANK");
            eq(claimed2.state(), "SUCCEEDED");
            eq(f.get(TradeOrder.class, ord2.id()).state(), "PAYMENT_EXCEPTION");
            eq(f.get(StockReservation.class, ord2.id()).state(), "RELEASED");
            var lateRef2 = f.after.resolveLatePayment(FINANCE, f.key(),
                    new ScalarRequests.LatePaymentRefund(ord2.id(), "无支付单逾期汇款退回"));
            var lateDone2 = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new ScalarRequests.RefundConfirm(lateRef2.id(), "BANK_REF_OK_02", lateRef2.amountCents()));
            eq(lateDone2.state(), "SUCCEEDED");
            eq(f.get(TradeOrder.class, ord2.id()).paymentState(), "REFUNDED_EXCEPTION");

            // 3) P0-01 Path C: Active PENDING_PAYMENT order within deadline -> claimBank fulfills order (ACTIVE, PAID)
            var ord3 = f.order(offer.id(), 2);
            eq(f.get(InventoryItem.class, offer.id()).available(), 3);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 2);
            var claimed3 = f.pay.claimBank(FINANCE, f.key(), new ScalarRequests.BankClaim(
                    ord3.id(), "BANK_ONTIME_CLAIM_03", ord3.totalCents(), ord3.payeeRef(),
                    ord3.createdAt().plusSeconds(120), "有效期内无水单网银实收放行"));
            eq(claimed3.state(), "SUCCEEDED");
            eq(f.get(TradeOrder.class, ord3.id()).state(), "ACTIVE");
            eq(f.get(TradeOrder.class, ord3.id()).paymentState(), "PAID");
            eq(f.get(StockReservation.class, ord3.id()).state(), "CONFIRMED");
            eq(f.get(InventoryItem.class, offer.id()).available(), 3);
            eq(f.get(InventoryItem.class, offer.id()).reserved(), 0);
            eq(f.get(InventoryItem.class, offer.id()).sold(), 2);
            reject("SECOND_PAYMENT_NEEDS_RECONCILIATION", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ord3.id(), "BANK_DUP_DIFF_03", ord3.totalCents(), ord3.payeeRef(),
                            ord3.createdAt().plusSeconds(120), null)));

            // 3b) P0-1 Split-brain guard: SUBMITTED voucher blocks claimBank (VOUCHER_REVIEW_REQUIRED),
            //     and verifyBank(approve=false) after SUCCEEDED is blocked (PAYMENT_ALREADY_CONFIRMED)
            var ordVoucher = f.order(offer.id(), 1);
            var payVoucher = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ordVoucher.id(), "BANK"));
            var payProof1 = f.proof(BUYER, "PAYMENT");
            var payProof2 = f.proof(BUYER, "PAYMENT");
            var voucher1 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(payVoucher.id(), List.of(payProof1.id()), "首张水单"));
            var voucher2 = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(payVoucher.id(), List.of(payProof2.id()), "补充清晰水单"));
            reject("VOUCHER_REVIEW_REQUIRED", () -> f.pay.claimBank(FINANCE, f.key(),
                    new ScalarRequests.BankClaim(ordVoucher.id(), "BANK_BYPASS_VOUCHER", ordVoucher.totalCents(),
                            ordVoucher.payeeRef(), f.time.instant(), "存在待审水单应走verifyBank")));
            // Approve voucher2 -> payment becomes SUCCEEDED; then rejecting voucher1 must fail with PAYMENT_ALREADY_CONFIRMED
            f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(
                    voucher2.id(), true, "BANK_VOUCHER2_OK", payVoucher.amountCents(), payVoucher.payeeRef(),
                    f.time.instant()));
            eq(f.get(PaymentOrder.class, payVoucher.id()).state(), "SUCCEEDED");
            reject("PAYMENT_ALREADY_CONFIRMED", () -> f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(
                    voucher1.id(), false, "REJECT:不应在入账后驳回", payVoucher.amountCents(), payVoucher.payeeRef(),
                    null)));
            eq(f.get(PaymentVoucher.class, voucher1.id()).state(), "CLOSED");

            // 4) P1-01: liveMode BANK refund requires refundedAt, validates [paidAt, now+300s], & cross-day windowing
            var liveSettings = new Settings(true, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, false,
                    "APPROVAL-LIVE-56", "CAT-LIVE-56", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72), Duration.ofHours(24),
                    EnumSet.allOf(MarketScene.class), EnumSet.allOf(SellerType.class), true,
                    "浙江易富路自营供应链有限公司", "招商银行杭州萧山支行", "5719088899990001");
            try (var liveFixture = new Fixture(new MemoryUnitOfWork(), liveSettings)) {
                liveFixture.makeSelfOperated();
                var liveOffer = liveFixture.offer(1, 1, 5);
                liveFixture.time.value = OffsetDateTime.parse("2026-11-26T20:00:00+08:00").toInstant();
                var liveOrd = liveFixture.order(liveOffer.id(), 1);
                var liveClaim = liveFixture.pay.claimBank(FINANCE, liveFixture.key(), new ScalarRequests.BankClaim(
                        liveOrd.id(), "BANK_LIVE_PAY_56", liveOrd.totalCents(), liveOrd.payeeRef(),
                        liveFixture.time.instant(), "正式模式网银入账"));
                liveFixture.ship(liveOrd, 1);
                var liveAs = liveFixture.refund(liveOrd, 1);
                liveFixture.after.review(SELLER, liveFixture.key(),
                        new ScalarRequests.AfterSalesReview(liveAs.id(), true, "正式模式退货退款"));
                var liveRf = liveFixture.after.requestRefund(FINANCE, liveFixture.key(),
                        new ScalarRequests.AfterSalesId(liveAs.id()));

                Instant bankRefundSuccessAt = OffsetDateTime.parse("2026-11-26T23:59:30+08:00").toInstant();
                liveFixture.time.value = OffsetDateTime.parse("2026-11-27T00:08:00+08:00").toInstant();

                reject("INVALID_REFUND_TIME",
                        () -> liveFixture.after.confirmRefund(FINANCE_CHECKER, liveFixture.key(),
                                new ScalarRequests.RefundConfirm(liveRf.id(), "BANK_LIVE_RF_NULL", liveRf.amountCents(),
                                        null)));
                reject("INVALID_REFUND_TIME",
                        () -> liveFixture.after.confirmRefund(FINANCE_CHECKER, liveFixture.key(),
                                new ScalarRequests.RefundConfirm(liveRf.id(), "BANK_LIVE_RF_BEFORE_PAID",
                                        liveRf.amountCents(), liveClaim.paidAt().minusSeconds(1))));
                reject("INVALID_REFUND_TIME",
                        () -> liveFixture.after.confirmRefund(FINANCE_CHECKER, liveFixture.key(),
                                new ScalarRequests.RefundConfirm(liveRf.id(), "BANK_LIVE_RF_FUTURE",
                                        liveRf.amountCents(),
                                        liveFixture.time.instant().plusSeconds(301))));

                var liveRfDone = liveFixture.after.confirmRefund(FINANCE_CHECKER, liveFixture.key(),
                        new ScalarRequests.RefundConfirm(liveRf.id(), "BANK_LIVE_RF_OK_56", liveRf.amountCents(),
                                bankRefundSuccessAt));
                eq(liveRfDone.providerRefundedAt(), bankRefundSuccessAt);
                eq(liveRfDone.confirmedAt(), liveFixture.time.instant());

                Instant cstNov26 = OffsetDateTime.parse("2026-11-26T00:00:00+08:00").toInstant();
                Instant cstNov27 = OffsetDateTime.parse("2026-11-27T00:00:00+08:00").toInstant();
                Instant cstNov28 = OffsetDateTime.parse("2026-11-28T00:00:00+08:00").toInstant();
                var d1BankRecon = liveFixture.reconciliation.reconcile(FINANCE, liveFixture.key(),
                        new ScalarRequests.Reconcile(
                                liveFixture.merchant.id(), "LIVE-BANK-NOV26",
                                List.of(
                                        new ScalarRequests.StatementRow("BANK_LIVE_PAY_56", liveClaim.amountCents(), 0,
                                                "PAYMENT",
                                                "BANK", liveOrd.payeeRef(), null, liveClaim.paidAt()),
                                        new ScalarRequests.StatementRow("BANK_LIVE_PAY_56", 0, liveRfDone.amountCents(),
                                                "REFUND",
                                                "BANK", liveOrd.payeeRef(), "BANK_LIVE_RF_OK_56", bankRefundSuccessAt)),
                                cstNov26, cstNov27, "BANK", liveOrd.payeeRef()));
                eq(d1BankRecon.status(), "MATCHED");
                eq(d1BankRecon.comparedPayments(), 1);
                eq(d1BankRecon.comparedRefunds(), 1);

                var d2BankRecon = liveFixture.reconciliation.reconcile(FINANCE, liveFixture.key(),
                        new ScalarRequests.Reconcile(
                                liveFixture.merchant.id(), "LIVE-BANK-NOV27", List.of(), cstNov27, cstNov28, "BANK",
                                liveOrd.payeeRef()));
                eq(d2BankRecon.status(), "MATCHED");
                eq(d2BankRecon.comparedRefunds(), 0);
            }

            // Legacy 14-field RefundOrder JSON snapshot upcaster fallback (confirmedAt -> providerRefundedAt)
            String legacySucceededJson = "{\"id\":\"rf_leg_56\",\"version\":2,\"ownerId\":\"u1\",\"merchantId\":\"m1\","
                    + "\"orderId\":\"o1\",\"paymentId\":\"p1\",\"afterSalesId\":\"as1\",\"amountCents\":500,"
                    + "\"state\":\"SUCCEEDED\",\"providerRefundNo\":\"OLD_RF_1\","
                    + "\"confirmedAt\":\"2026-11-26T10:20:30Z\",\"requestedBy\":\"fin1\","
                    + "\"authorizedBy\":\"fin2\",\"authorizedAt\":\"2026-11-26T10:19:00Z\"}";
            var upcastSucceeded = f.json.decodeSnapshot(legacySucceededJson, RefundOrder.class);
            eq(upcastSucceeded.providerRefundedAt(), Instant.parse("2026-11-26T10:20:30Z"));
            eq(upcastSucceeded.confirmedAt(), Instant.parse("2026-11-26T10:20:30Z"));

            String legacyRequestedJson = "{\"id\":\"rf_leg_req_56\",\"version\":0,\"ownerId\":\"u1\",\"merchantId\":\"m1\","
                    + "\"orderId\":\"o1\",\"paymentId\":\"p1\",\"afterSalesId\":\"as1\",\"amountCents\":500,"
                    + "\"state\":\"REQUESTED\",\"providerRefundNo\":null,\"confirmedAt\":null,"
                    + "\"requestedBy\":\"fin1\",\"authorizedBy\":null,\"authorizedAt\":null}";
            var upcastRequested = f.json.decodeSnapshot(legacyRequestedJson, RefundOrder.class);
            eq(upcastRequested.providerRefundedAt(), null);

            // 5) P1-02: O(N + M) 5,000-row reconciliation + adversarial same-externalNo distinct-payee + preflight
            Instant scaleStart = Instant.parse("2026-12-10T00:00:00Z");
            Instant scaleEnd = Instant.parse("2026-12-11T00:00:00Z");
            String scalePayee = "payee_scale_5k";
            var scaleRows = new ArrayList<ScalarRequests.StatementRow>(5_000);
            f.db.transact(tx -> {
                for (int i = 0; i < 4_000; i++) {
                    String pid = String.format("pay_sc56_%04d", i);
                    String txNo = String.format("SC56_TX_%04d", i);
                    long amt = 5_000L + i;
                    Instant pAt = scaleStart.plusSeconds(10 + i);
                    tx.save(new PaymentOrder(pid, 0, BUYER.userId(), f.merchant.id(), ord3.id(), "BANK", scalePayee,
                            amt, "SUCCEEDED", txNo, pAt, i < 1_000 ? 1_000L : 0L, null, null, null), -1);
                    if (i < 1_000) {
                        String rid = String.format("ref_sc56_%04d", i);
                        String rfNo = String.format("SC56_RF_%04d", i);
                        Instant rAt = scaleStart.plusSeconds(20_000 + i);
                        tx.save(new RefundOrder(rid, 0, BUYER.userId(), f.merchant.id(), ord3.id(), pid, null, 1_000L,
                                "SUCCEEDED", rfNo, scaleEnd.plusSeconds(120), FINANCE.userId(),
                                FINANCE_CHECKER.userId(), rAt.minusSeconds(10), rAt), -1);
                    }
                }
                return null;
            });
            for (int i = 0; i < 4_000; i++) {
                scaleRows
                        .add(new ScalarRequests.StatementRow(String.format("SC56_TX_%04d", i), 5_000L + i, 0, "PAYMENT",
                                "BANK", scalePayee, null, scaleStart.plusSeconds(10 + i)));
            }
            for (int i = 0; i < 1_000; i++) {
                scaleRows.add(new ScalarRequests.StatementRow(String.format("SC56_TX_%04d", i), 0, 1_000L, "REFUND",
                        "BANK", scalePayee, String.format("SC56_RF_%04d", i), scaleStart.plusSeconds(20_000 + i)));
            }
            long t0 = System.nanoTime();
            var recon5k = f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                    f.merchant.id(), "CORE-5K-PR56", scaleRows, scaleStart, scaleEnd, "BANK", scalePayee));
            long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
            eq(recon5k.status(), "MATCHED");
            eq(recon5k.comparedPayments(), 4_000);
            eq(recon5k.comparedRefunds(), 1_000);
            eq(recon5k.comparedRows(), 5_000);
            yes(recon5k.mismatches().isEmpty());
            yes(elapsedMs < 5_000L);

            // Wildcard overlap DUPLICATE_STATEMENT_ROW & AMBIGUOUS_TRADE_NO parity
            reject("DUPLICATE_STATEMENT_ROW",
                    () -> f.reconciliation.reconcile(FINANCE, f.key(), new ScalarRequests.Reconcile(
                            f.merchant.id(), "DUP-WILDCARD-PR56",
                            List.of(
                                    new ScalarRequests.StatementRow("SAME_TX_1", 1000, 0, "PAYMENT", "BANK", null, null,
                                            scaleStart.plusSeconds(1)),
                                    new ScalarRequests.StatementRow("SAME_TX_1", 1000, 0, "PAYMENT", null, "payee_a",
                                            null,
                                            scaleStart.plusSeconds(2))),
                            scaleStart, scaleEnd, null, null)));

            // ApiRouter preflight for /api/commands/finance.reconcile (auth, RBAC, 2MiB limit, 30/min rate limit)
            var router = new com.yifulu.market.trigger.ApiRouter(f.s, f.identity, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            var unauthPre = router.preflight("POST", "/api/commands/finance.reconcile",
                    Map.of("content-length", "800000"), 800_000L, "10.0.0.56");
            yes(unauthPre.isPresent());
            eq(unauthPre.get().status(), 401);

            var buyerSess = f.identity.register("buyer_pre_56", "SafeBuyerPass_56!");
            var buyerPre = router.preflight("POST", "/api/commands/finance.reconcile",
                    Map.of("authorization", "Bearer " + buyerSess.token(), "content-length", "800000"),
                    800_000L, "10.0.0.56");
            yes(buyerPre.isPresent());
            eq(buyerPre.get().status(), 403);

            var finSess = f.identity.register("fin_pre_56", "SafeFinancePass_56!");
            f.authorization.bind(ADMIN, f.key(),
                    new ScalarRequests.RoleBindingChange(finSess.userId(), finRoleId, "PLATFORM", "", true));
            var tooBigPre = router.preflight("POST", "/api/commands/finance.reconcile",
                    Map.of("authorization", "Bearer " + finSess.token(), "content-length", "2097153"),
                    2_097_153L, "10.0.0.57");
            yes(tooBigPre.isPresent());
            eq(tooBigPre.get().status(), 413);

            for (int i = 0; i < 30; i++) {
                var okPre = router.preflight("POST", "/api/commands/finance.reconcile",
                        Map.of("authorization", "Bearer " + finSess.token(), "content-length", "900000"),
                        900_000L, "10.0.0.58");
                yes(okPre.isEmpty());
            }
            var rateLimitedPre = router.preflight("POST", "/api/commands/finance.reconcile",
                    Map.of("authorization", "Bearer " + finSess.token(), "content-length", "900000"),
                    900_000L, "10.0.0.58");
            yes(rateLimitedPre.isPresent());
            eq(rateLimitedPre.get().status(), 429);
        });
        test("T167_pr57_account_deletion_lifecycle_mutex_and_lock_order_invariant", f -> {
            final List<List<String>> txLocks = new ArrayList<>();
            final Set<String> simulatedMidDeleteUsers = new HashSet<>();
            var tracingDb = new MemoryUnitOfWork() {
                @Override
                public synchronized <T> T transact(Function<Repository, T> work) {
                    var currentLocks = new ArrayList<String>();
                    txLocks.add(currentLocks);
                    return super.transact(delegate -> work.apply(new Repository() {
                        @Override
                        public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                            return delegate.find(type, id);
                        }
                        @Override
                        public <A extends Aggregate> Optional<A> findForUpdate(Class<A> type, String id) {
                            currentLocks.add(AggregateTypes.name(type) + ":" + id);
                            if (type == UserAccount.class && simulatedMidDeleteUsers.contains(id)) {
                                return delegate.find(UserAccount.class, id).map(u -> type.cast(u.anonymizeDeleted()));
                            }
                            return delegate.findForUpdate(type, id);
                        }
                        @Override
                        public <A extends Aggregate> List<A> query(Class<A> type, Query q) {
                            return delegate.query(type, q);
                        }
                        @Override
                        public Optional<String> claimOwner(String namespace, String key) {
                            return delegate.claimOwner(namespace, key);
                        }
                        @Override
                        public void save(Aggregate aggregate, long expectedVersion) {
                            delegate.save(aggregate, expectedVersion);
                        }
                        @Override
                        public void claim(String namespace, String key, String ownerId) {
                            delegate.claim(namespace, key, ownerId);
                        }
                        @Override
                        public void releaseClaim(String namespace, String key, String ownerId) {
                            delegate.releaseClaim(namespace, key, ownerId);
                        }
                    }));
                }
            };
            var tf = new Fixture(tracingDb);
            tf.makeSelfOperated();
            Path wxSimDir;
            try {
                wxSimDir = Files.createTempDirectory("pr57-wxsim");
            } catch (java.io.IOException e) {
                throw new RuntimeException(e);
            }
            var simPay = new WechatPaySimulator(wxSimDir.resolve("wx.json"), tf.json, tf.time);
            var wxPayments = new PaymentCases(tf.s, simPay, TransactionalPaymentReservationRepository::new);
            var wxCases = new WechatPaymentCases(tf.s, wxPayments, tf.after, simPay);
            var offer = tf.offer(2, 2, 50);
            var lot = tf.lot("PIECE", 5);

            // 1) Read-only paths never acquire FOR UPDATE locks
            txLocks.clear();
            tf.query.catalog(null, null, null, null);
            tf.query.detail(offer.id());
            tf.query.me(BUYER);
            tf.query.cartView(BUYER);
            tf.query.list(BUYER, "orders", "buyer", null, null, null);
            yes(txLocks.isEmpty());

            // Helper: verify UserAccount:<uid> is strictly lock[0], and zero shared catalog/merchant locks on buyer paths
            BiConsumer<String, Boolean> assertFirstLockIsUser = (expectedUserId, forbidCatalogAndMerchantLocks) -> {
                yes(!txLocks.isEmpty());
                var locks = txLocks.get(txLocks.size() - 1);
                yes(!locks.isEmpty());
                eq(locks.get(0), "UserAccount:" + expectedUserId);
                if (forbidCatalogAndMerchantLocks) {
                    for (String lk : locks) {
                        yes(!lk.startsWith("Merchant:")
                                && !lk.startsWith("Listing:")
                                && !lk.startsWith("ClearanceLot:")
                                && !lk.startsWith("WholesaleOffer:")
                                && !lk.startsWith("MixedBatchPolicy:"));
                    }
                }
            };

            // 2) Verify strict first-lock order across every buyer obligation & PII/cart write path
            var actorReg = tf.identity.register("pr57_lock_buyer", "SafePass_123456!");
            assertFirstLockIsUser.accept(actorReg.userId(), true);
            Actor u = new Actor(actorReg.userId());

            txLocks.clear();
            tf.identity.login("pr57_lock_buyer", "SafePass_123456!");
            assertFirstLockIsUser.accept(u.userId(), true);

            txLocks.clear();
            var c1 = tf.cart.cart(u, tf.key(), new ScalarRequests.CartChange(offer.id(), 4, -1));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "Cart:" + u.userId()));

            txLocks.clear();
            tf.cart.batchCart(u, tf.key(), new ScalarRequests.CartBatchChange(
                    List.of(new ScalarRequests.CartItemMutation(offer.id(), 6, null, true)), c1.version()));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "Cart:" + u.userId()));

            txLocks.clear();
            var qReq = tf.quotations.requestQuote(u, tf.key(), new ScalarRequests.QuoteRequest(lot.id(), 1, "询价锁序校验"));
            assertFirstLockIsUser.accept(u.userId(), true);
            var qIss = tf.quotations.issueQuote(SELLER, tf.key(),
                    new ScalarRequests.QuoteIssue(qReq.id(), 6000L, tf.time.instant().plus(Duration.ofHours(3))));
            txLocks.clear();
            var qAcc = tf.quotations.acceptQuote(u, tf.key(), new ScalarRequests.QuoteId(qIss.id()));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "Quotation:" + qAcc.id()));

            txLocks.clear();
            var apt = tf.appointments.appointment(u, tf.key(),
                    new ScalarRequests.AppointmentCreate(lot.id(), tf.time.instant().plus(Duration.ofHours(4)),
                            "预约看货"));
            assertFirstLockIsUser.accept(u.userId(), true);
            tf.appointments.appointmentReply(SELLER, tf.key(),
                    new ScalarRequests.AppointmentReply(apt.id(), "改期关闭", false));

            txLocks.clear();
            var clearPreview = tf.checkout.preview(u, tf.key(), new Commands.Preview(
                    List.of(new Commands.Selection(lot.id(), 1, qAcc.id())), delivery("SHIP")));
            assertFirstLockIsUser.accept(u.userId(), true);

            txLocks.clear();
            var clearOrder = tf.checkout.place(u, tf.key(), new ScalarRequests.PlaceOrder(clearPreview.id()));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "InventoryItem:" + lot.id(),
                    "Quotation:" + qAcc.id()));

            txLocks.clear();
            tf.pay.cancel(u, tf.key(), new ScalarRequests.OrderId(clearOrder.id()));
            assertFirstLockIsUser.accept(u.userId(), true);

            txLocks.clear();
            var cartPreview = tf.checkout.preview(u, tf.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 6, "")), delivery("SHIP"), null, true));
            assertFirstLockIsUser.accept(u.userId(), true);

            txLocks.clear();
            var ord = tf.checkout.place(u, tf.key(), new ScalarRequests.PlaceOrder(cartPreview.id()));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "InventoryItem:" + offer.id(),
                    "Cart:" + u.userId()));

            // WeChat prepay & Bank voucher lock UserAccount before TradeOrder & PaymentOrder
            var wxOrdQuote = tf.checkout.preview(u, tf.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));
            var wxOrd = tf.checkout.place(u, tf.key(), new ScalarRequests.PlaceOrder(wxOrdQuote.id()));
            txLocks.clear();
            var wxPay = wxPayments.create(u, tf.key(), new ScalarRequests.PaymentCreate(wxOrd.id(), "WECHAT"));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0).subList(0, 3), List.of("UserAccount:" + u.userId(), "TradeOrder:" + wxOrd.id(),
                    "PaymentOrder:" + wxPay.id()));
            txLocks.clear();
            wxCases.prepare(u, wxPay.id());
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "TradeOrder:" + wxOrd.id(),
                    "PaymentOrder:" + wxPay.id()));
            wxPayments.cancel(u, tf.key(), new ScalarRequests.OrderId(wxOrd.id()));
            wxCases.close(u, wxPay.id());

            txLocks.clear();
            var bankPay = tf.pay.create(u, tf.key(), new ScalarRequests.PaymentCreate(ord.id(), "BANK"));
            assertFirstLockIsUser.accept(u.userId(), true);
            var payEv = tf.proof(u, "PAYMENT");
            txLocks.clear();
            var vch = tf.pay.voucher(u, tf.key(),
                    new ScalarRequests.VoucherSubmit(bankPay.id(), List.of(payEv.id()), "回单"));
            assertFirstLockIsUser.accept(u.userId(), true);
            tf.pay.verifyBank(FINANCE, tf.key(), new ScalarRequests.BankVerify(
                    vch.id(), true, "BNK-PR57-1", bankPay.amountCents(), bankPay.payeeRef(), tf.time.instant()));

            String lineId = ord.lines().get(0).lineId();
            var shp = tf.fulfill.ship(SELLER, tf.key(),
                    new ScalarRequests.Ship(ord.id(), Map.of(lineId, 6), "顺丰", "SF-PR57-1", null, null));
            txLocks.clear();
            tf.fulfill.receive(u, tf.key(), new ScalarRequests.Receive(shp.id(), Map.of(lineId, 6)));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "TradeOrder:" + ord.id(), "Shipment:" + shp.id()));

            // Invoice profile save/delete & invoice request on COMPLETED order
            txLocks.clear();
            var prof = tf.invoices.saveProfile(u, tf.key(), new ScalarRequests.InvoiceProfileSave(
                    null, "NORMAL", "ENTERPRISE", "锁序校验采购部", "91330100MA27Z88888", "inv@pr57.cn", "", "", "", ""));
            assertFirstLockIsUser.accept(u.userId(), true);
            txLocks.clear();
            tf.invoices.saveProfile(u, tf.key(), new ScalarRequests.InvoiceProfileSave(
                    prof.id(), "NORMAL", "ENTERPRISE", "锁序校验采购部2", "91330100MA27Z88888", "inv@pr57.cn", "", "", "",
                    ""));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "InvoiceProfile:" + prof.id()));

            txLocks.clear();
            var invReq = tf.invoices.request(u, tf.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(ord.id(), prof.id()));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "TradeOrder:" + ord.id(),
                    "InvoiceRequest:" + invReq.id()));
            tf.invoices.reject(FINANCE, tf.key(), new ScalarRequests.InvoiceReject(invReq.id(), "测试退回结清"));

            var prof2 = tf.invoices.saveProfile(u, tf.key(), new ScalarRequests.InvoiceProfileSave(
                    null, "NORMAL", "ENTERPRISE", "待删抬头", "91330100MA27Z88889", "inv2@pr57.cn", "", "", "", ""));
            txLocks.clear();
            tf.invoices.deleteProfile(u, tf.key(), new ScalarRequests.InvoiceProfileDelete(prof2.id()));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "InvoiceProfile:" + prof2.id()));

            // After-sales open, dispute, withdraw, returnGoods
            var afEv = tf.proof(u, "AFTERSALES");
            txLocks.clear();
            var af1 = tf.after.open(u, tf.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 2), false, "售后锁序校验", List.of(afEv.id())));
            assertFirstLockIsUser.accept(u.userId(), true);
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "TradeOrder:" + ord.id()));
            tf.after.review(SELLER, tf.key(), new ScalarRequests.AfterSalesReview(af1.id(), false, "先驳回测申诉"));
            txLocks.clear();
            tf.after.dispute(u, tf.key(), new ScalarRequests.AfterSalesDispute(af1.id(), "申诉锁序校验"));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "AfterSalesCase:" + af1.id()));
            txLocks.clear();
            tf.after.withdraw(u, tf.key(), new ScalarRequests.AfterSalesId(af1.id()));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "TradeOrder:" + ord.id(),
                    "AfterSalesCase:" + af1.id()));

            var af2 = tf.after.open(u, tf.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "RETURN_REFUND", Map.of(lineId, 2), false, "退货锁序校验", List.of(afEv.id())));
            tf.after.review(SELLER, tf.key(), new ScalarRequests.AfterSalesReview(af2.id(), true, "同意退货"));
            txLocks.clear();
            tf.after.returnGoods(u, tf.key(), new ScalarRequests.ReturnGoods(af2.id(), "顺丰", "SF-RET-57"));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "AfterSalesCase:" + af2.id()));
            tf.after.inspect(SELLER, tf.key(), new ScalarRequests.ReturnInspect(af2.id(), "验货通过"));
            var rf = tf.after.requestRefund(SELLER, tf.key(), new ScalarRequests.AfterSalesId(af2.id()));
            tf.after.confirmRefund(FINANCE, tf.key(),
                    new ScalarRequests.RefundConfirm(rf.id(), "RF-PR57-1", rf.amountCents()));

            // Merchant apply & resubmit on REJECTED merchant lock UserAccount first
            var qualEv = tf.proof(u, "QUALIFICATION");
            txLocks.clear();
            var appMer = tf.merchantCases.apply(u, tf.key(),
                    new ScalarRequests.MerchantApply("待审测试商行57", qualEv.id(), Set.of("GENERAL")));
            assertFirstLockIsUser.accept(u.userId(), false);
            tf.merchantCases.reviewMerchant(REVIEWER, tf.key(),
                    new Commands.MerchantReview(appMer.id(), false, "驳回用于测试重提互斥", ""));
            txLocks.clear();
            tf.merchantCases.resubmitMerchant(u, tf.key(),
                    new ScalarRequests.MerchantResubmit(appMer.id(), qualEv.id(), Set.of("GENERAL")));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "Merchant:" + appMer.id()));
            tf.merchantCases.reviewMerchant(REVIEWER, tf.key(),
                    new Commands.MerchantReview(appMer.id(), false, "再次驳回保持可注销", ""));

            // 3) Simulate concurrent deleteAccount commit between CaseSupport.user() non-locking read and lockActiveUser()
            var expQuoteReq = tf.quotations.requestQuote(u, tf.key(),
                    new ScalarRequests.QuoteRequest(lot.id(), 1, "待过期询价"));
            txLocks.clear();
            var expQuoteIss = tf.quotations.issueQuote(SELLER, tf.key(),
                    new ScalarRequests.QuoteIssue(expQuoteReq.id(), 5900L, tf.time.instant().plusSeconds(60)));
            eq(txLocks.get(0), List.of("UserAccount:" + u.userId(), "Quotation:" + expQuoteReq.id()));
            tf.time.add(120);

            var racePreview = tf.checkout.preview(u, tf.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));
            var lot2 = tf.lot("PIECE", 3);
            simulatedMidDeleteUsers.add(u.userId());
            reject("ACCOUNT_DISABLED",
                    () -> tf.checkout.place(u, tf.key(), new ScalarRequests.PlaceOrder(racePreview.id())));
            reject("ACCOUNT_DISABLED", () -> tf.after.open(u, tf.key(), new ScalarRequests.AfterSalesOpen(
                    ord.id(), "REFUND_ONLY", Map.of(lineId, 2), false, "并发售后拦截", List.of(afEv.id()))));
            reject("ACCOUNT_DISABLED", () -> tf.invoices.request(u, tf.key(),
                    ScalarRequests.InvoiceRequestCreate.fromProfile(ord.id(), prof.id())));
            reject("ACCOUNT_DISABLED", () -> tf.invoices.saveProfile(u, tf.key(), new ScalarRequests.InvoiceProfileSave(
                    null, "NORMAL", "ENTERPRISE", "并发新增抬头", "91330100MA27Z88890", "x@pr57.cn", "", "", "", "")));
            reject("ACCOUNT_DISABLED",
                    () -> tf.cart.cart(u, tf.key(), new ScalarRequests.CartChange(offer.id(), 2, -1)));
            reject("ACCOUNT_DISABLED", () -> tf.merchantCases.resubmitMerchant(u, tf.key(),
                    new ScalarRequests.MerchantResubmit(appMer.id(), qualEv.id(), Set.of("GENERAL"))));
            reject("ACCOUNT_DISABLED", () -> tf.quotations.requestQuote(u, tf.key(),
                    new ScalarRequests.QuoteRequest(lot2.id(), 1, "并发询价拦截")));
            reject("ACCOUNT_DISABLED", () -> tf.quotations.issueQuote(SELLER, tf.key(),
                    new ScalarRequests.QuoteIssue(expQuoteIss.id(), 5800L,
                            tf.time.instant().plus(Duration.ofHours(2)))));
            reject("ACCOUNT_DISABLED", () -> tf.appointments.appointment(u, tf.key(),
                    new ScalarRequests.AppointmentCreate(lot2.id(), tf.time.instant().plus(Duration.ofHours(3)),
                            "并发预约拦截")));
            simulatedMidDeleteUsers.clear();

            // 4) Real deleteAccount sorts PermissionRevision scopes in ascending key order, tombstones user,
            //    and blocks posthumous quotation.issue, admin grant, and changeStatus resurrection
            tf.identity.grant(ADMIN, tf.key(), new ScalarRequests.RoleChange(u.userId(), Set.of("SUPPORT")));
            tracingDb.transact(tx -> {
                var rA = tf.authorization.ensurePresetRole(tx, "MERCHANT", "mer_000_rej", "CATALOG");
                var rZ = tf.authorization.ensurePresetRole(tx, "MERCHANT", "mer_zzz_rej", "CATALOG");
                tx.save(new Merchant("mer_zzz_rej", 0, SELLER.userId(), "驳回商行Z", qualEv.id(), Set.of("GENERAL"),
                        Map.of(), "REJECTED", "", "", false), -1);
                tx.save(new Merchant("mer_000_rej", 0, SELLER.userId(), "驳回商行A", qualEv.id(), Set.of("GENERAL"),
                        Map.of(), "REJECTED", "", "", false), -1);
                tx.save(new RoleBinding("bind_z_" + u.userId(), 0, u.userId(), "MERCHANT", "mer_zzz_rej", rZ.id(),
                        true), -1);
                tx.save(new RoleBinding("bind_a_" + u.userId(), 0, u.userId(), "MERCHANT", "mer_000_rej", rA.id(),
                        true), -1);
                return null;
            });
            txLocks.clear();
            tf.identity.deleteAccount(u, tf.key(), new ScalarRequests.AccountDelete("DELETE"));
            assertFirstLockIsUser.accept(u.userId(), false);
            var revLocks = txLocks.get(0).stream().filter(k -> k.startsWith("PermissionRevision:")).toList();
            eq(revLocks, List.of(
                    "PermissionRevision:MERCHANT:mer_000_rej",
                    "PermissionRevision:MERCHANT:mer_zzz_rej",
                    "PermissionRevision:PLATFORM"));
            reject("ACCOUNT_DISABLED", () -> tf.quotations.issueQuote(SELLER, tf.key(),
                    new ScalarRequests.QuoteIssue(expQuoteIss.id(), 5800L,
                            tf.time.instant().plus(Duration.ofHours(2)))));
            reject("ACCOUNT_DISABLED", () -> tf.identity.grant(ADMIN, tf.key(),
                    new ScalarRequests.RoleChange(u.userId(), Set.of("SUPPORT"))));
            reject("ACCOUNT_DISABLED", () -> tf.identity.changeStatus(ADMIN, tf.key(),
                    new ScalarRequests.UserStatusChange(u.userId(), true, "禁止复活已注销匿名账号")));

            // 5) Late payment confirmations (testConfirm, verifyBank, real WeChat applyPayment) lock UserAccount(ownerId)
            //    as Lock #0 AND still record PAYMENT_EXCEPTION even after buyer deleteAccount scrubbed openId
            var wxRealPort = new WechatPayPort() {
                @Override
                public boolean configured(String merchantId, String payeeRef) {
                    return true;
                }
                @Override
                public Prepay prepay(PayRequest request) {
                    return new Prepay("1", "n", "prepay_id=1", "RSA", "sig");
                }
                @Override
                public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                    throw new BusinessException("WECHAT_HTTP_404");
                }
                @Override
                public void close(String merchantId, String payeeRef, String outTradeNo) {
                }
                @Override
                public RefundFact refund(RefundRequest request) {
                    throw new UnsupportedOperationException();
                }
                @Override
                public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                    throw new UnsupportedOperationException();
                }
                @Override
                public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                    throw new UnsupportedOperationException();
                }
            };
            var wxRealPayments = new PaymentCases(tf.s, wxRealPort, TransactionalPaymentReservationRepository::new);
            var wxRealCases = new WechatPaymentCases(tf.s, wxRealPayments, tf.after, wxRealPort);
            String wxBuyerId = "usr_pr57_wx_late";
            String realOpenId = "wx_real_openid_pr57_9988";
            tracingDb.transact(tx -> {
                tx.claim("wechatOpenId", tf.s.security.hash(realOpenId), wxBuyerId);
                tx.save(new UserAccount(wxBuyerId, 0, "wx_pr57_late_buyer", "", realOpenId, Set.of(), true), -1);
                return null;
            });
            Actor wxBuyer = new Actor(wxBuyerId);
            var latePreview = tf.checkout.preview(wxBuyer, tf.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));
            var lateOrd = tf.checkout.place(wxBuyer, tf.key(), new ScalarRequests.PlaceOrder(latePreview.id()));
            var latePay = wxRealPayments.create(wxBuyer, tf.key(),
                    new ScalarRequests.PaymentCreate(lateOrd.id(), "WECHAT"));
            wxRealPayments.cancel(wxBuyer, tf.key(), new ScalarRequests.OrderId(lateOrd.id()));
            wxRealCases.close(wxBuyer, latePay.id());
            eq(tf.get(TradeOrder.class, lateOrd.id()).state(), "CANCELLED");

            tf.identity.deleteAccount(wxBuyer, tf.key(), new ScalarRequests.AccountDelete("DELETE"));
            var scrubbedUser = tf.get(UserAccount.class, wxBuyerId);
            yes(!scrubbedUser.enabled() && scrubbedUser.login().startsWith("deleted_")
                    && scrubbedUser.openId().isEmpty());

            String outTradeNo = tf.s.security.hash(latePay.id()).substring(0, 32);
            reject("PAYMENT_PAYER_MISMATCH", () -> wxRealCases.applyPayment(new WechatPayPort.PaymentFact(
                    latePay.merchantId(), latePay.payeeRef(), outTradeNo, "WX_LATE_TX_57", "",
                    latePay.amountCents(), "CNY", "SUCCESS", tf.time.instant())));
            txLocks.clear();
            var recordedLate = wxRealCases.applyPayment(new WechatPayPort.PaymentFact(
                    latePay.merchantId(), latePay.payeeRef(), outTradeNo, "WX_LATE_TX_57", realOpenId,
                    latePay.amountCents(), "CNY", "SUCCESS", tf.time.instant()));
            eq(recordedLate.state(), "SUCCEEDED");
            eq(tf.get(TradeOrder.class, lateOrd.id()).state(), "PAYMENT_EXCEPTION");
            eq(txLocks.get(0).subList(0, 3), List.of(
                    "UserAccount:" + wxBuyerId,
                    "TradeOrder:" + lateOrd.id(),
                    "PaymentOrder:" + latePay.id()));

            // Also verify PaymentCases.claimBank acquires UserAccount:<ownerId> as Lock #0 even after deleteAccount
            txLocks.clear();
            var claimedPostDel = tf.pay.claimBank(FINANCE, tf.key(), new ScalarRequests.BankClaim(
                    clearOrder.id(), "BNK_CLAIM_POST_DEL_57", clearOrder.totalCents(), clearOrder.payeeRef(),
                    tf.time.instant(), "注销后对公到账补录"));
            eq(claimedPostDel.state(), "SUCCEEDED");
            eq(tf.get(TradeOrder.class, clearOrder.id()).state(), "PAYMENT_EXCEPTION");
            eq(txLocks.get(0).subList(0, 2), List.of(
                    "UserAccount:" + u.userId(),
                    "TradeOrder:" + clearOrder.id()));
        });
        test("T168_pr62_live_bank_payee_wechat_login_finance_orders_and_newest_pagination", f -> {
            // 1) LIVE_MODE=true && BANK_TRANSFER_ENABLED=true requires non-blank BANK_ACCOUNT_NAME/BRANCH/NO
            boolean rejectedBlankBank = false;
            try {
                new Settings(true, Set.of("GENERAL"), true, false, "FIN-62", "CAT-62",
                        Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7));
            } catch (IllegalArgumentException expected) {
                rejectedBlankBank = expected.getMessage().contains("BANK_ACCOUNT_NAME");
            }
            yes(rejectedBlankBank);

            var validLiveBank = new Settings(true, Set.of("GENERAL"), true, false, "FIN-62", "CAT-62",
                    Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7),
                    Duration.ofHours(72), Duration.ofHours(24),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), false,
                    "浙江易富路自营有限公司", "招行萧山支行", "571988880001");
            eq(validLiveBank.bankPayeeDisclosure().get("accountName"), "浙江易富路自营有限公司");
            eq(validLiveBank.bankPayeeDisclosure().get("simulated"), false);

            // 2) /api/health exposes bankPayee (simulated in demo, authoritative in live) & wechatLogin flag
            var unconfWxId = new IdentityCases(f.s,
                    new com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter("", "", f.json),
                    f.authorization);
            var demoRouter = new com.yifulu.market.trigger.ApiRouter(f.s, unconfWxId, f.fulfill, f.suppliers,
                    f.evidenceCases,
                    f.query, f.jobs, f.commands);
            var demoHealthRes = demoRouter.handle(new com.yifulu.market.api.Transport.Request(
                    "GET", "/api/health", Map.of(), Map.of(), "", "127.0.0.1"));
            String demoHealthBody = new String(demoHealthRes.body(), java.nio.charset.StandardCharsets.UTF_8);
            yes(demoHealthBody.contains("\"wechatLogin\":false"));
            yes(demoHealthBody.contains("\"bankPayee\":{"));
            yes(demoHealthBody.contains("\"simulated\":true"));

            var confWxId = new IdentityCases(f.s,
                    new com.yifulu.market.infrastructure.adapter.port.wechat.WechatIdentityAdapter("wx123", "sec456",
                            f.json),
                    f.authorization);
            var liveSupport62 = new CaseSupport(new MemoryUnitOfWork(), f.json, f.s.security, f.time, validLiveBank);
            var liveRouter62 = new com.yifulu.market.trigger.ApiRouter(liveSupport62, confWxId, f.fulfill, f.suppliers,
                    f.evidenceCases, f.query, f.jobs, f.commands);
            var liveHealthRes = liveRouter62.handle(new com.yifulu.market.api.Transport.Request(
                    "GET", "/api/health", Map.of(), Map.of(), "", "127.0.0.1"));
            String liveHealthBody = new String(liveHealthRes.body(), java.nio.charset.StandardCharsets.UTF_8);
            yes(liveHealthBody.contains("\"wechatLogin\":true"));
            yes(liveHealthBody.contains("\"accountNo\":\"571988880001\""));
            yes(liveHealthBody.contains("\"simulated\":false"));

            // 3) CatalogQueryService.catalog loops past >100 non-SELF_OPERATED listings in Mode-A so page 1 is non-empty
            var tpImg = f.proof(OTHER, "PRODUCT");
            var tpQual = f.proof(OTHER, "QUALIFICATION");
            var tpMer = f.merchantCases.apply(OTHER, f.key(),
                    new ScalarRequests.MerchantApply("大批量第三方厂", tpQual.id(), Set.of("GENERAL")));
            tpMer = f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(tpMer.id(), true, "通过", "payee-tp62", SellerType.FACTORY));
            final String tpMerId = tpMer.id();
            for (int i = 0; i < 105; i++) {
                String tid = String.format("off_000_tp62_%03d", i);
                f.db.transact(tx -> {
                    tx.save(new InventoryItem(tid, 0, tpMerId, 10, 0, 0, true), -1);
                    tx.save(new WholesaleOffer(tid, 0, tpMerId, "spu_tp62", "SKU_TP_" + tid,
                            "前排第三方货" + tid, "GENERAL", "箱", 1, 1,
                            List.of(new WholesaleOffer.Tier(1, 1000)), "",
                            Set.of(DeliveryMethod.SHIP), 0, "说明", List.of(tpImg.id()), Map.<String, String>of()), -1);
                    tx.save(new Listing(tid, 0, tpMerId, "WHOLESALE", tid, 0, "PUBLISHED",
                            "通过", f.time.instant(), tid), -1);
                    return null;
                });
            }
            f.merchantCases.changeSellerType(REVIEWER, f.key(),
                    new Commands.MerchantSellerTypeChange(f.merchant.id(), SellerType.SELF_OPERATED, "转为平台自营"));
            String selfTid = "off_zzz_self62_001";
            var selfImg = f.proof(SELLER, "PRODUCT");
            f.db.transact(tx -> {
                tx.save(new InventoryItem(selfTid, 0, f.merchant.id(), 20, 0, 0, true), -1);
                tx.save(new WholesaleOffer(selfTid, 0, f.merchant.id(), "spu_self62", "SKU_SELF_62",
                        "后排自营货", "GENERAL", "箱", 1, 1,
                        List.of(new WholesaleOffer.Tier(1, 1200)), "",
                        Set.of(DeliveryMethod.SHIP), 0, "说明", List.of(selfImg.id()), Map.<String, String>of()), -1);
                tx.save(new Listing(selfTid, 0, f.merchant.id(), "WHOLESALE", selfTid, 0,
                        "PUBLISHED", "通过", f.time.instant(), selfTid), -1);
                return null;
            });
            var modeA62Settings = new Settings(false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY", Duration.ofMinutes(30), Duration.ofMinutes(5),
                    Duration.ofDays(7), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), Set.of(SellerType.SELF_OPERATED), false);
            var modeA62 = new Fixture(f.db, modeA62Settings);
            var modeAPage1 = modeA62.query.catalog(null, null, null, null);
            eq(modeAPage1.items().size(), 1);
            @SuppressWarnings("unchecked")
            var firstCatalogRow = (Map<String, Object>) modeAPage1.items().get(0);
            eq(firstCatalogRow.get("id"), selfTid);

            // 4) verifyBank preserves finance note in ReviewRecord while keeping providerTradeNo clean,
            //    and FINANCE can read platform orders (masked) via ReadAccessPolicy
            var ordA = f.order(selfTid, 2);
            var ordB = f.order(selfTid, 3);
            var payA = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(ordA.id(), "BANK"));
            var vocImg = f.proof(BUYER, "PAYMENT");
            var vocA = f.pay.voucher(BUYER, f.key(),
                    new ScalarRequests.VoucherSubmit(payA.id(), List.of(vocImg.id()), "买家公户水单"));
            Instant actualArrival = ordA.createdAt().plusSeconds(90);
            f.pay.verifyBank(FINANCE, f.key(), new ScalarRequests.BankVerify(
                    vocA.id(), true, "CMB_REAL_SEQ_62", payA.amountCents(), payA.payeeRef(), actualArrival,
                    "核对招行电子回单金额与账号无误"));
            var confirmedPayA = f.get(PaymentOrder.class, payA.id());
            eq(confirmedPayA.providerTradeNo(), "CMB_REAL_SEQ_62");
            eq(confirmedPayA.paidAt(), actualArrival);
            yes(f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all())).stream()
                    .anyMatch(r -> vocA.id().equals(r.targetId())
                            && "VOUCHER_VERIFIED".equals(r.decision())
                            && "核对招行电子回单金额与账号无误".equals(r.reason())));

            // ordA was updated AFTER ordB was placed, so newest-first list returns ordA BEFORE ordB!
            var financeOrders = f.query.list(FINANCE, "orders", "platform", null, null, null).items();
            eq(financeOrders.size(), 2);
            eq(((TradeOrder) financeOrders.get(0)).id(), ordA.id());
            eq(((TradeOrder) financeOrders.get(1)).id(), ordB.id());
            yes(((TradeOrder) financeOrders.get(0)).delivery().phone().contains("*"));
            reject("FORBIDDEN", () -> f.query.list(FINANCE, "shipments", "platform", null, null, null));
        });
        System.out.println("RESULT passed=" + passed + " failed=" + failed);
        if (failed > 0)
            throw new AssertionError(String.join("\n", failures));
    }
}
