package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.PDF;
import static com.yifulu.market.verification.MarketTestWorld.PNG;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.AbnormalRefundResolutionRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.cases.commerce.AppointmentCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.operations.DashboardQueryService;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.operations.ResourceListEnricher;
import com.yifulu.market.cases.operations.ResourceMaskingPolicy;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Wave 1A 跨模块后端核心根因修复回归套件：
 * 覆盖 #494、#470、#457、#454、#436、#493、#509、#510、#437、#438、#439、#444、#483、#484、#478、#453。
 */
class W1aBackendCoreFixesTest {

    @Test
    void productEvidenceSupportsSameMerchantCollaborationAndIsolatesCrossMerchantAndUnauthorizedMembers() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shopA = f.merchant.id();

            var staffCatalog = registerActor(f, "w1a_cat_staff");
            var staffAfterSales = registerActor(f, "w1a_as_staff");
            var exStaff = registerActor(f, "w1a_ex_staff");
            var otherOwner = registerActor(f, "w1a_other_owner");

            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(staffCatalog.userId(), Role.CATALOG.code(), "MERCHANT", shopA,
                            true));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(staffAfterSales.userId(), Role.AFTERSALES.code(), "MERCHANT",
                            shopA, true));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(exStaff.userId(), Role.CATALOG.code(), "MERCHANT", shopA, true));

            var merchantB = f.merchantCases.apply(otherOwner, f.key(),
                    new MerchantApplyRequestDTO("跨店测试商行", f.proof(otherOwner, "QUALIFICATION").id(),
                            Set.of("GENERAL", "EQUIPMENT")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(merchantB.id(), true, "approved", "payee-w1a-b"));

            var ownerImg = f.proof(SELLER, "PRODUCT");
            var ownerQual = f.proof(SELLER, "QUALIFICATION");
            var exBoundImg = f.proof(exStaff, "PRODUCT");
            var exUnboundImg = f.proof(exStaff, "PRODUCT");

            // 店长创建未上架批发与清仓商品，离职员工创建绑定图片商品后撤权
            var ownerOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    shopA, "spu-494-1", "sku-494-1", "店长未上架批发", "GENERAL", "件", 2, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "原说明", List.of(ownerImg.id()), 20));
            var ownerLot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    shopA, "店长未上架清仓", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-494-1", "设备", 3, "台")), 5000L, true,
                    new Disclosure("USED_EQUIPMENT", "微瑕", 2024, "上海", List.of(ownerImg.id()),
                            "自提或物流", "标准售后", "v1"),
                    Set.of(DeliveryMethod.SHIP), 0L, f.time.instant().plusSeconds(86400)));
            f.listings.wholesale(exStaff, f.key(), new Commands.WholesaleCreate(
                    shopA, "spu-494-ex", "sku-494-ex", "离职员工旧品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 900L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "绑定图商品", List.of(exBoundImg.id()), 10));
            f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(exStaff.userId(), Role.CATALOG.code(), "MERCHANT", shopA, false));

            String catToken = tokenFor(f, staffCatalog);
            String asToken = tokenFor(f, staffAfterSales);
            String otherToken = tokenFor(f, otherOwner);

            // 同店商品运营可预览店长未上架图与已绑定离职员工图，但不能看离职员工未绑定图或店长资质图
            assertEquals(200, api.get("/api/evidence/" + ownerImg.id(), catToken).status());
            assertEquals(200, api.get("/api/evidence/" + exBoundImg.id(), catToken).status());
            assertEquals(404, api.get("/api/evidence/" + exUnboundImg.id(), catToken).status());
            assertEquals(404, api.get("/api/evidence/" + ownerQual.id(), catToken).status());

            // 同店无商品权员工（AFTERSALES）与跨店店主均严格 404
            assertEquals(404, api.get("/api/evidence/" + ownerImg.id(), asToken).status());
            assertEquals(404, api.get("/api/evidence/" + ownerImg.id(), otherToken).status());

            // 同店员工可保留原图修订批发/清仓商品，也可复用原图克隆新规格
            var revisedOffer = f.listings.reviseWholesale(staffCatalog, f.key(), new Commands.WholesaleRevise(
                    ownerOffer.id(), ownerOffer.version(), "同店员工修订批发", "新说明",
                    List.of(ownerImg.id()), Set.of(DeliveryMethod.SHIP), 0L, Map.of()));
            assertEquals("同店员工修订批发", revisedOffer.title());

            var clonedOffer = f.listings.wholesale(staffCatalog, f.key(), new Commands.WholesaleCreate(
                    shopA, "spu-494-1", "sku-494-clone", "同店员工克隆新规格", "GENERAL", "件", 2, 1,
                    List.of(new WholesaleOffer.Tier(1, 1100L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "克隆复用店长与旧品图", List.of(ownerImg.id(), exBoundImg.id()), 15));
            assertEquals(List.of(ownerImg.id(), exBoundImg.id()), clonedOffer.images());

            var revisedLot = f.listings.reviseClearance(staffCatalog, f.key(), new Commands.ClearanceRevise(
                    ownerLot.id(), ownerLot.version(), "同店员工修订清仓", 4800L, true,
                    ownerLot.disclosure(), Set.of(DeliveryMethod.SHIP), 0L, f.time.instant().plusSeconds(86400)));
            assertEquals("同店员工修订清仓", revisedLot.title());

            // 严防同店员工引用非 PRODUCT 凭证或离职员工未绑定图，严防跨店引用本店图（均 404）
            assertCode(CommonErrorCode.NOT_FOUND, () -> f.listings.wholesale(staffCatalog, f.key(),
                    new Commands.WholesaleCreate(shopA, "spu-bad-1", "sku-bad-1", "越权引用资质", "GENERAL", "件",
                            1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                            "desc", List.of(ownerQual.id()), 10)));
            assertCode(CommonErrorCode.NOT_FOUND, () -> f.listings.wholesale(staffCatalog, f.key(),
                    new Commands.WholesaleCreate(shopA, "spu-bad-2", "sku-bad-2", "引用未绑定离职图", "GENERAL", "件",
                            1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                            "desc", List.of(exUnboundImg.id()), 10)));
            assertCode(CommonErrorCode.NOT_FOUND, () -> f.listings.wholesale(otherOwner, f.key(),
                    new Commands.WholesaleCreate(merchantB.id(), "spu-cross", "sku-cross", "跨店盗图", "GENERAL", "件",
                            1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                            "desc", List.of(ownerImg.id()), 10)));
        }
    }

    @Test
    void readOnlyReconciliationAuditorCannotUploadInvoicePdfButCanStillDownload() {
        try (var f = new MarketTestWorld()) {
            var auditor = registerActor(f, "w1a_recon_only");
            var reconOnlyAuth = overridePlatformPermissions(
                    f.s, auditor.userId(), Set.of(PermissionCatalog.PLATFORM_RECONCILIATION_READ));
            var evidenceCases = new EvidenceCases(f.s, reconOnlyAuth, f.s, inMemoryStorage(f), f.s.evidenceStore());

            var invoicePdf = f.evidenceCases.upload(
                    FINANCE, f.key(), new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE"));

            assertCode(CommonErrorCode.FORBIDDEN, () -> evidenceCases.upload(
                    auditor, f.key(), new EvidenceUploadRequestDTO("application/pdf", PDF, "INVOICE")));
            assertCode(CommonErrorCode.FORBIDDEN, () -> evidenceCases.uploadBinary(
                    auditor, f.key(), "INVOICE", "application/pdf", Base64.getDecoder().decode(PDF)));

            // 只读下载权限保留
            assertEquals(invoicePdf.id(), evidenceCases.authorizedEvidence(auditor, invoicePdf.id()).id());
        }
    }

    @Test
    void merchantRefundRequesterAndPlatformPaymentVerifierHaveSymmetricAfterSalesReadAndEvidenceAccess() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            var offer = f.offer(1, 1, 5);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            var afterImg = f.proof(BUYER, "AFTERSALES");
            var after = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(order.lines().get(0).lineId(), 1), false, "质量问题",
                    List.of(afterImg.id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "商家同意"));

            // #457: 仅持 merchant.refund.request 的商家员工可读售后单与买家举证图
            var refundReqStaff = registerActor(f, "w1a_refund_req_staff");
            var refundReqAuth = overrideMerchantPermissions(
                    f.s, refundReqStaff.userId(), f.merchant.id(), Set.of(PermissionCatalog.MERCHANT_REFUND_REQUEST));
            var merchantEvidenceCases = new EvidenceCases(f.s, refundReqAuth, f.s, inMemoryStorage(f),
                    f.s.evidenceStore());
            var merchantReadPolicy = new ReadAccessPolicy(refundReqAuth);

            assertEquals(afterImg.id(), merchantEvidenceCases.authorizedEvidence(refundReqStaff, afterImg.id()).id());
            f.db.readOnly(tx -> {
                merchantReadPolicy.listScope(tx, refundReqStaff, "aftersales", "merchant", f.merchant.id());
                merchantReadPolicy.authorizeResource(tx, refundReqStaff, after, "aftersales");
                return null;
            });

            // 跨商家仅持 merchant.refund.request 仍 404
            var otherOwner = registerActor(f, "w1a_as_other_owner");
            var merchantB = f.merchantCases.apply(otherOwner, f.key(),
                    new MerchantApplyRequestDTO("他店", f.proof(otherOwner, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(merchantB.id(), true, "ok", "payee-457-b"));
            var crossMerchantAuth = overrideMerchantPermissions(
                    f.s, refundReqStaff.userId(), merchantB.id(), Set.of(PermissionCatalog.MERCHANT_REFUND_REQUEST));
            var crossEvidenceCases = new EvidenceCases(f.s, crossMerchantAuth, f.s, inMemoryStorage(f),
                    f.s.evidenceStore());
            assertCode(CommonErrorCode.NOT_FOUND,
                    () -> crossEvidenceCases.authorizedEvidence(refundReqStaff, afterImg.id()));

            // #454: 平台纯财务（仅 platform.payment.verify / Role.FINANCE）可只读售后列表、详情与举证图，并可发起 refund.request
            String financeToken = tokenFor(f, FINANCE);
            assertEquals(200, api.get("/api/query",
                    Map.of("view", "aftersales", "scope", "platform", "enrich", "true"), financeToken).status());
            assertEquals(200, api.get("/api/resources/aftersales/" + after.id(), financeToken).status());
            assertEquals(200, api.get("/api/evidence/" + afterImg.id(), financeToken).status());

            // 仅 platform.payment.verify 单权限（无 reconciliation.read / aftersales.decide）同样对齐
            var verifyOnly = registerActor(f, "w1a_verify_only");
            var verifyOnlyAuth = overridePlatformPermissions(
                    f.s, verifyOnly.userId(), Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
            var verifyEvidence = new EvidenceCases(f.s, verifyOnlyAuth, f.s, inMemoryStorage(f), f.s.evidenceStore());
            var verifyReadPolicy = new ReadAccessPolicy(verifyOnlyAuth);
            assertEquals(afterImg.id(), verifyEvidence.authorizedEvidence(verifyOnly, afterImg.id()).id());
            f.db.readOnly(tx -> {
                verifyReadPolicy.listScope(tx, verifyOnly, "aftersales", "platform", null);
                verifyReadPolicy.authorizeResource(tx, verifyOnly, after, "aftersales");
                return null;
            });

            // 但纯财务仍不能越权执行售后裁决，且仍可发起退款单并满足双人复核
            assertCode(CommonErrorCode.FORBIDDEN, () -> f.after.review(
                    FINANCE, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "越权裁决")));
            var refund = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(after.id()));
            assertEquals(FINANCE.userId(), refund.requestedBy());
        }
    }

    @Test
    void merchantClearanceEditHasSymmetricAppointmentReadDashboardAndReplyAccess() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 5);
            var apt = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lot.id(), f.time.instant().plusSeconds(3600), "预约看货"));

            var clearanceEditor = registerActor(f, "w1a_clearance_edit_only");
            var editorAuth = overrideMerchantPermissions(
                    f.s, clearanceEditor.userId(), f.merchant.id(), Set.of(PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
            var readPolicy = new ReadAccessPolicy(editorAuth);
            var dashboard = new DashboardQueryService(editorAuth, f.s);
            var appointmentCases = new AppointmentCases(f.s, editorAuth, f.s, f.s);

            // 可读 appointments 列表与详情，但不可越权读 quotes
            f.db.readOnly(tx -> {
                readPolicy.listScope(tx, clearanceEditor, "appointments", "merchant", f.merchant.id());
                readPolicy.authorizeResource(tx, clearanceEditor, apt, "appointments");
                assertCode(CommonErrorCode.FORBIDDEN,
                        () -> readPolicy.listScope(tx, clearanceEditor, "quotes", "merchant", f.merchant.id()));
                return null;
            });

            // 看板返回 pendingAppointments 且不泄露 pendingQuotes
            var dash = dashboard.dashboard(clearanceEditor, "merchant", f.merchant.id(), "7d");
            assertEquals(1L, dash.get("pendingAppointments"));
            assertFalse(dash.containsKey("pendingQuotes"));

            // 可正常执行回复看货预约
            var replied = appointmentCases.appointmentReply(
                    clearanceEditor, f.key(), new AppointmentReplyRequestDTO(apt.id(), "欢迎到仓看货", true));
            assertEquals("ACCEPTED", replied.state());
        }
    }

    @Test
    void atomicRevisionPreservesPublishedStateOnFailureAndExposesClearanceLockFlagsWithoutInventoryPermission() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shop = f.merchant.id();

            // 1. 批发商品在售校验失败不误下架，校验通过直接原子下架并修订入待审
            var offer = f.offer(2, 1, 20);
            assertCode("INVALID_TITLE", () -> f.listings.reviseWholesale(SELLER, f.key(), new Commands.WholesaleRevise(
                    offer.id(), offer.version(), "长".repeat(161), "说明", offer.images(),
                    offer.deliveryMethods(), offer.deliveryFeeCents(), offer.specs())));
            var stillPublishedOffer = f.get(WholesaleOffer.class, offer.id());
            assertSame(ListingState.PUBLISHED, stillPublishedOffer.stateEnum());
            assertEquals(offer.version(), stillPublishedOffer.version());

            var revisedOffer = f.listings.reviseWholesale(SELLER, f.key(), new Commands.WholesaleRevise(
                    offer.id(), stillPublishedOffer.version(), "原子修订批发标题", "新说明", offer.images(),
                    offer.deliveryMethods(), offer.deliveryFeeCents(), offer.specs()));
            assertSame(ListingState.PENDING_REVIEW, revisedOffer.stateEnum());
            assertEquals(stillPublishedOffer.version() + 1, revisedOffer.version());

            // 2. 清仓批次：有预占（reserved > 0）或整批已售（TAKE_ALL && sold > 0）时，校验失败且线上 PUBLISHED 绝对不变
            var reservedLot = f.lot("PIECE", 5);
            f.order(reservedLot.id(), 1); // reserved = 1
            assertCode(CatalogErrorCode.RESERVED_LOT_CANNOT_CHANGE,
                    () -> f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(
                            reservedLot.id(), reservedLot.version(), "尝试改预占批", 4000L, true,
                            reservedLot.disclosure(), reservedLot.deliveryMethods(), 0L,
                            f.time.instant().plusSeconds(86400))));
            assertSame(ListingState.PUBLISHED, f.get(ClearanceLot.class, reservedLot.id()).stateEnum());

            var soldTakeAllLot = f.lot("TAKE_ALL", 2);
            var takeAllOrder = f.order(soldTakeAllLot.id(), 1);
            f.paid(takeAllOrder); // sold = 1, reserved = 0
            assertCode(CatalogErrorCode.LOT_ALREADY_SOLD,
                    () -> f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(
                            soldTakeAllLot.id(), soldTakeAllLot.version(), "尝试改已售整批", 4000L, false,
                            soldTakeAllLot.disclosure(), soldTakeAllLot.deliveryMethods(), 0L,
                            f.time.instant().plusSeconds(86400))));
            assertSame(ListingState.PUBLISHED, f.get(ClearanceLot.class, soldTakeAllLot.id()).stateEnum());

            var freeLot = f.lot("PIECE", 4);

            // 3. #509 无库存查看权限的清仓编辑员：_inventory=null，但 _hasReserved / _soldTakeAll 精确返回布尔锁标志
            var noInvEditor = registerActor(f, "w1a_no_inv_clearance_editor");
            var noInvAuth = overrideMerchantPermissions(
                    f.s, noInvEditor.userId(), shop, Set.of(PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
            var enricher = new ResourceListEnricher(noInvAuth, f.s, new ResourceMaskingPolicy(noInvAuth));
            var page = new ReadPage(
                    List.of(reservedLot.toListing(), soldTakeAllLot.toListing(), freeLot.toListing(),
                            revisedOffer.toListing()),
                    null);
            Map<String, Map<String, Object>> enrichedById = f.db.readOnly(tx -> {
                ReadPage out = enricher.enrichListings(tx, noInvEditor, page, false);
                var byId = new LinkedHashMap<String, Map<String, Object>>();
                for (Object item : out.items()) {
                    @SuppressWarnings("unchecked")
                    var row = (Map<String, Object>) item;
                    byId.put((String) row.get("id"), row);
                }
                return byId;
            });

            assertNull(enrichedById.get(reservedLot.id()).get("_inventory"));
            assertEquals(Boolean.TRUE, enrichedById.get(reservedLot.id()).get("_hasReserved"));
            assertEquals(Boolean.FALSE, enrichedById.get(reservedLot.id()).get("_soldTakeAll"));

            assertNull(enrichedById.get(soldTakeAllLot.id()).get("_inventory"));
            assertEquals(Boolean.FALSE, enrichedById.get(soldTakeAllLot.id()).get("_hasReserved"));
            assertEquals(Boolean.TRUE, enrichedById.get(soldTakeAllLot.id()).get("_soldTakeAll"));

            assertNull(enrichedById.get(freeLot.id()).get("_inventory"));
            assertEquals(Boolean.FALSE, enrichedById.get(freeLot.id()).get("_hasReserved"));
            assertEquals(Boolean.FALSE, enrichedById.get(freeLot.id()).get("_soldTakeAll"));

            assertEquals(Boolean.FALSE, enrichedById.get(revisedOffer.id()).get("_hasReserved"));
            assertEquals(Boolean.FALSE, enrichedById.get(revisedOffer.id()).get("_soldTakeAll"));

            // HTTP 端 ReadContracts 正常序列化 _hasReserved 与 _soldTakeAll
            var httpRows = queryRowsById(f, api, SELLER,
                    Map.of("view", "listings", "scope", "merchant", "merchantId", shop, "enrich", "true"));
            assertEquals(Boolean.TRUE, httpRows.get(reservedLot.id()).get("_hasReserved"));
            assertEquals(Boolean.TRUE, httpRows.get(soldTakeAllLot.id()).get("_soldTakeAll"));
            assertEquals(Boolean.FALSE, httpRows.get(freeLot.id()).get("_hasReserved"));
        }
    }

    @Test
    void listingsQuerySupportsSceneFilterAndPreventsOver100ClearanceLotsCrowdingOutWholesale() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shop = f.merchant.id();
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "微瑕", 2024, "杭州", List.of(img.id()),
                    "物流", "标准售后", "v1");

            // 先建 2 个批发商品
            var offer1 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    shop, "spu-510-1", "sku-510-1", "批发商品一", "GENERAL", "件", 2, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "批发一", List.of(img.id()), 30));
            f.time.add(1);
            var offer2 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    shop, "spu-510-2", "sku-510-2", "批发商品二", "GENERAL", "件", 2, 1,
                    List.of(new WholesaleOffer.Tier(1, 1200L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "批发二", List.of(img.id()), 30));

            // 再建 105 个清仓批次，并把最早建的 1 个在最后时刻驳回
            ClearanceLot firstLot = null;
            for (int i = 0; i < 105; i++) {
                f.time.add(1);
                var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                        shop, "清仓批-" + i, "EQUIPMENT", "PIECE",
                        List.of(new ClearanceLot.AssetLine("AST-510-" + i, "设备-" + i, 2, "台")),
                        3000L, false, disclosure, Set.of(DeliveryMethod.SHIP), 0L,
                        f.time.instant().plusSeconds(86400 * 10)));
                if (i == 0) {
                    firstLot = lot;
                }
            }
            assertNotNull(firstLot);
            f.time.add(5);
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(firstLot.id(), firstLot.version(), false, "补充瑕疵细节"));

            String sellerToken = tokenFor(f, SELLER);

            // 1. scene=WHOLESALE：首屏立即返回全部 2 个批发品，绝不被 105 条清仓挤空
            var wsRes = api.get("/api/query",
                    Map.of("view", "listings", "scope", "merchant", "merchantId", shop, "scene", "WHOLESALE"),
                    sellerToken);
            assertEquals(200, wsRes.status(), wsRes::bodyText);
            var wsPage = wsRes.dataMap(f.json);
            @SuppressWarnings("unchecked")
            var wsItems = (List<Map<String, Object>>) wsPage.get("items");
            assertEquals(2, wsItems.size());
            assertNull(wsPage.get("nextCursor"));
            assertEquals(Set.of(offer1.id(), offer2.id()),
                    Set.of(wsItems.get(0).get("id"), wsItems.get(1).get("id")));

            // 2. scene=CLEARANCE：首屏 100 条包含最新被驳回的批次，翻页后无重无漏共 105 条
            var clrPage1Res = api.get("/api/query",
                    Map.of("view", "listings", "scope", "merchant", "merchantId", shop, "scene", "CLEARANCE"),
                    sellerToken);
            assertEquals(200, clrPage1Res.status(), clrPage1Res::bodyText);
            var clrPage1 = clrPage1Res.dataMap(f.json);
            @SuppressWarnings("unchecked")
            var clrItems1 = (List<Map<String, Object>>) clrPage1.get("items");
            assertEquals(100, clrItems1.size());
            assertEquals(firstLot.id(), clrItems1.get(0).get("id"), "最新被驳回清仓批次应排在首屏最前");
            String nextCursor = (String) clrPage1.get("nextCursor");
            assertNotNull(nextCursor);

            var clrPage2Res = api.get("/api/query",
                    Map.of("view", "listings", "scope", "merchant", "merchantId", shop,
                            "scene", "CLEARANCE", "cursor", nextCursor),
                    sellerToken);
            assertEquals(200, clrPage2Res.status(), clrPage2Res::bodyText);
            var clrPage2 = clrPage2Res.dataMap(f.json);
            @SuppressWarnings("unchecked")
            var clrItems2 = (List<Map<String, Object>>) clrPage2.get("items");
            assertEquals(5, clrItems2.size());
            assertNull(clrPage2.get("nextCursor"));
            var allClearanceIds = new HashSet<Object>();
            clrItems1.forEach(item -> allClearanceIds.add(item.get("id")));
            clrItems2.forEach(item -> allClearanceIds.add(item.get("id")));
            assertEquals(105, allClearanceIds.size());

            // 3. 不传 scene：兼容全量合并分页（100 + 7 = 107 唯一挂牌）
            var allIds = new HashSet<Object>();
            String cursor = null;
            int pages = 0;
            do {
                var query = new LinkedHashMap<String, String>();
                query.put("view", "listings");
                query.put("scope", "merchant");
                query.put("merchantId", shop);
                if (cursor != null) {
                    query.put("cursor", cursor);
                }
                var resp = api.get("/api/query", query, sellerToken);
                assertEquals(200, resp.status(), resp::bodyText);
                var data = resp.dataMap(f.json);
                @SuppressWarnings("unchecked")
                var items = (List<Map<String, Object>>) data.get("items");
                items.forEach(item -> allIds.add(item.get("id")));
                cursor = (String) data.get("nextCursor");
                pages++;
            } while (cursor != null && pages < 5);
            assertEquals(2, pages);
            assertEquals(107, allIds.size());

            // 4. 非法 scene 返回 422
            var badScene = api.get("/api/query",
                    Map.of("view", "listings", "scope", "merchant", "merchantId", shop, "scene", "BAD_SCENE"),
                    sellerToken);
            assertEquals(422, badScene.status());
        }
    }

    @Test
    void appointmentReplyEnforcesLotAndTimeValidityAndEnrichmentPreservesTitleAndExcludesStaleDashboardCount() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shop = f.merchant.id();

            var lotActive = f.lot("PIECE", 4);
            var lotSuspended = f.lot("PIECE", 4);
            var lotSoldOut = f.lot("TAKE_ALL", 2);
            var lotTimePass = f.lot("PIECE", 4);

            var aptActive = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lotActive.id(), f.time.instant().plusSeconds(3600), "有效预约"));
            var aptSuspended = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lotSuspended.id(), f.time.instant().plusSeconds(3600), "即将下架"));
            var aptSoldOut = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lotSoldOut.id(), f.time.instant().plusSeconds(3600), "即将售罄"));
            var aptExpiredTime = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreateRequestDTO(lotTimePass.id(), f.time.instant().plusSeconds(30), "即将超时"));

            assertEquals(4L, f.query.dashboard(SELLER, "merchant", shop, "7d").get("pendingAppointments"));

            // 制造 3 类失效：下架批次、整批售罄、预约时间已过
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(lotSuspended.id(), "下架"));
            var takeAllOrder = f.order(lotSoldOut.id(), 1);
            f.paid(takeAllOrder);
            f.time.add(60);

            // 仅剩 1 条有效待处理看货预约
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", shop, "7d").get("pendingAppointments"));

            // accept=true 分别被精确拦截
            assertCode(CatalogErrorCode.LISTING_NOT_PUBLISHED, () -> f.appointments.appointmentReply(
                    SELLER, f.key(), new AppointmentReplyRequestDTO(aptSuspended.id(), "同意", true)));
            assertCode(CatalogErrorCode.LOT_ALREADY_SOLD, () -> f.appointments.appointmentReply(
                    SELLER, f.key(), new AppointmentReplyRequestDTO(aptSoldOut.id(), "同意", true)));
            assertCode(OperationsErrorCode.INVALID_APPOINTMENT_TIME, () -> f.appointments.appointmentReply(
                    SELLER, f.key(), new AppointmentReplyRequestDTO(aptExpiredTime.id(), "同意", true)));

            // #444: enrich=true 回填 _lotTitle（含已下架批次原名）及 _effectiveState/_actionable/_invalidReason
            var buyerApts = queryRowsById(f, api, BUYER,
                    Map.of("view", "appointments", "scope", "buyer", "enrich", "true"));

            assertEquals(lotActive.title(), buyerApts.get(aptActive.id()).get("_lotTitle"));
            assertEquals("REQUESTED", buyerApts.get(aptActive.id()).get("_effectiveState"));
            assertEquals(Boolean.TRUE, buyerApts.get(aptActive.id()).get("_actionable"));
            assertNull(buyerApts.get(aptActive.id()).get("_invalidReason"));

            assertEquals(lotSuspended.title(), buyerApts.get(aptSuspended.id()).get("_lotTitle"));
            assertEquals("INVALIDATED", buyerApts.get(aptSuspended.id()).get("_effectiveState"));
            assertEquals("LOT_UNAVAILABLE", buyerApts.get(aptSuspended.id()).get("_invalidReason"));
            assertEquals(Boolean.FALSE, buyerApts.get(aptSuspended.id()).get("_actionable"));

            assertEquals(lotSoldOut.title(), buyerApts.get(aptSoldOut.id()).get("_lotTitle"));
            assertEquals("INVALIDATED", buyerApts.get(aptSoldOut.id()).get("_effectiveState"));
            assertEquals("OUT_OF_STOCK", buyerApts.get(aptSoldOut.id()).get("_invalidReason"));
            assertEquals(Boolean.FALSE, buyerApts.get(aptSoldOut.id()).get("_actionable"));

            assertEquals(lotTimePass.title(), buyerApts.get(aptExpiredTime.id()).get("_lotTitle"));
            assertEquals("EXPIRED", buyerApts.get(aptExpiredTime.id()).get("_effectiveState"));
            assertEquals(Boolean.TRUE, buyerApts.get(aptExpiredTime.id()).get("_expired"));
            assertEquals("EXPIRED", buyerApts.get(aptExpiredTime.id()).get("_invalidReason"));
            assertEquals(Boolean.FALSE, buyerApts.get(aptExpiredTime.id()).get("_actionable"));

            // 婉拒失效预约（accept=false）仍允许收口，且有效预约同意接待成功
            assertEquals("DECLINED", f.appointments.appointmentReply(
                    SELLER, f.key(), new AppointmentReplyRequestDTO(aptSuspended.id(), "已下架暂不接待", false))
                    .state());
            assertEquals("ACCEPTED", f.appointments.appointmentReply(
                    SELLER, f.key(), new AppointmentReplyRequestDTO(aptActive.id(), "准时到仓", true)).state());
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", shop, "7d").get("pendingAppointments"));
        }
    }

    @Test
    void quotationEnforcesLotExpiryCapAndStockAwareValidityProjectionAndDashboardCount() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String shop = f.merchant.id();
            var img = f.proof(SELLER, "PRODUCT");
            Instant lotDeadline = f.time.instant().plusSeconds(48 * 3600L);
            var shortLot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    shop, "48h临期整批", "EQUIPMENT", "TAKE_ALL",
                    List.of(new ClearanceLot.AssetLine("AST-439-1", "设备", 1, "批")),
                    50000L, true,
                    new Disclosure("USED_EQUIPMENT", "轻微划痕", 2024, "杭州", List.of(img.id()),
                            "自提", "不退", "v1"),
                    Set.of(DeliveryMethod.SHIP), 0L, lotDeadline));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(shortLot.id(), shortLot.version(), true, "上架"));

            var qIssued = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(shortLot.id(), 1, "报价单1"));
            var qPending = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(shortLot.id(), 1, "待报价单2"));

            // #439: 报价有效期超过批次截止日（72h > 48h）必须拒绝；恰好等于 lot.expiresAt 允许
            assertCode(QuotationErrorCode.INVALID_QUOTE_EXPIRY, () -> f.quotations.issueQuote(
                    SELLER, f.key(),
                    new QuoteIssueRequestDTO(qIssued.id(), 45000L, f.time.instant().plusSeconds(72 * 3600L))));
            var issued = f.quotations.issueQuote(
                    SELLER, f.key(), new QuoteIssueRequestDTO(qIssued.id(), 45000L, lotDeadline));
            assertEquals(lotDeadline, issued.expiresAt());

            // 库存充足时：pendingQuotes = 1，issued _actionable = true
            assertEquals(1L, f.query.dashboard(SELLER, "merchant", shop, "7d").get("pendingQuotes"));
            var beforeQuotes = queryRowsById(f, api, BUYER,
                    Map.of("view", "quotes", "scope", "buyer", "enrich", "true"));
            assertEquals(Boolean.TRUE, beforeQuotes.get(issued.id()).get("_actionable"));
            assertNull(beforeQuotes.get(issued.id()).get("_invalidReason"));

            // #438: 他人下单抢订使 available = 0 -> 在途议价单判定 OUT_OF_STOCK / _actionable=false 且退出 pendingQuotes
            f.order(shortLot.id(), 1);
            assertEquals(0L, f.query.dashboard(SELLER, "merchant", shop, "7d").get("pendingQuotes"));
            var afterQuotes = queryRowsById(f, api, BUYER,
                    Map.of("view", "quotes", "scope", "buyer", "enrich", "true"));
            assertEquals("INVALIDATED", afterQuotes.get(issued.id()).get("_effectiveState"));
            assertEquals("OUT_OF_STOCK", afterQuotes.get(issued.id()).get("_invalidReason"));
            assertEquals(Boolean.FALSE, afterQuotes.get(issued.id()).get("_actionable"));
            assertEquals("INVALIDATED", afterQuotes.get(qPending.id()).get("_effectiveState"));
            assertEquals("OUT_OF_STOCK", afterQuotes.get(qPending.id()).get("_invalidReason"));
            assertEquals(Boolean.FALSE, afterQuotes.get(qPending.id()).get("_actionable"));
        }
    }

    @Test
    void merchantDashboardUnifiesLowStock330RulesAndGrantsPendingShipmentsToPickupVerifyStaff() {
        try (var f = new MarketTestWorld()) {
            String shop = f.merchant.id();
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "微瑕", 2024, "杭州", List.of(img.id()),
                    "物流", "售后", "v1");

            // #483: 8 类商品验证精确 #330 口径（仅 PUBLISHED、排除 TAKE_ALL 与已过期清仓，批发按 max(5, minOrderQty)）
            // 1) TAKE_ALL 清仓（stock=1, PUBLISHED）-> 不计入
            f.lot("TAKE_ALL", 1);
            // 2) PIECE 清仓（stock=3 <= 5, PUBLISHED, 未过期）-> 计入 (+1)
            f.lot("PIECE", 3);
            // 3) PIECE 清仓（stock=3 <= 5, PUBLISHED, 已过期）-> 不计入
            var expLot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    shop, "短效清仓", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-483-EXP", "设备", 3, "台")), 2000L, false, disclosure,
                    Set.of(DeliveryMethod.SHIP), 0L, f.time.instant().plusSeconds(10)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(expLot.id(), expLot.version(), true, "ok"));
            // 4) 高起批批发（minOrderQty=10, stock=8 < 10, PUBLISHED）-> 计入 (+1)
            f.offer(10, 1, 8);
            // 5) 恰好等于起批量批发（minOrderQty=10, stock=10 <= 10, PUBLISHED）-> 计入 (+1)
            f.offer(10, 1, 10);
            // 6) 充足高起批批发（minOrderQty=10, stock=11 > 10, PUBLISHED）-> 不计入
            var sufficientOffer = f.offer(10, 1, 20);
            // 7) 已下架低库存批发（minOrderQty=2, stock=2, SUSPENDED）-> 不计入
            var suspendedOffer = f.offer(2, 1, 2);
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(suspendedOffer.id(), "下架"));
            // 8) 待审核低库存批发（minOrderQty=2, stock=2, PENDING_REVIEW）-> 不计入
            f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    shop, "spu-483-pend", "sku-483-pend", "待审低库存", "GENERAL", "件", 2, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                    "desc", List.of(img.id()), 2));

            f.time.add(20); // 使 expLot 过期

            var sellerDash = f.query.dashboard(SELLER, "merchant", shop, "7d");
            assertEquals(3L, sellerDash.get("lowStockItems"));

            // #484: 仅持 merchant.pickup.verify 员工获得准确 pendingShipments（排除售后冻结单），且不泄露订单/财务指标
            var normalOrder = f.order(sufficientOffer.id(), 10);
            f.paid(normalOrder);
            var frozenOrder = f.order(sufficientOffer.id(), 10);
            f.paid(frozenOrder);
            f.refund(frozenOrder, 10); // 售后冻结，不计入 pendingShipments

            var pickupStaff = registerActor(f, "w1a_pickup_only");
            var pickupAuth = overrideMerchantPermissions(
                    f.s, pickupStaff.userId(), shop, Set.of(PermissionCatalog.MERCHANT_PICKUP_VERIFY));
            var pickupDash = new DashboardQueryService(pickupAuth, f.s).dashboard(pickupStaff, "merchant", shop, "7d");
            assertEquals(1L, pickupDash.get("pendingShipments"));
            assertFalse(pickupDash.containsKey("ordersCreated"));
            assertFalse(pickupDash.containsKey("paidGmvCents"));
        }
    }

    @Test
    void invoiceProfileEnforcesStrictEmailValidation() {
        Instant now = Instant.parse("2026-12-11T00:00:00Z");

        // 合法邮箱与空字符串均通过
        for (String valid : List.of("", "user@example.com", "a.b+tag@sub.example.co.cn", "person@example.test")) {
            var profile = new InvoiceProfile(
                    "invp-ok", 0, "buyer-1", "NORMAL", "PERSONAL", "测试抬头", "", valid,
                    "", "", "", "", "ACTIVE", now);
            assertEquals(valid, profile.email());
        }

        // 明显非法格式与超长邮箱均拒绝 INVALID_INVOICE_EMAIL
        List<String> invalidEmails = List.of(
                "@.",
                "a.b@c",
                "a@b.",
                "a@.b",
                "a@b..c",
                "a@b@c.com",
                "a b@c.com",
                "a\tb@c.com",
                "@example.com",
                "user@",
                "a".repeat(115) + "@b.com");
        for (String invalid : invalidEmails) {
            assertCode(InvoiceErrorCode.INVALID_INVOICE_EMAIL, () -> new InvoiceProfile(
                    "invp-bad", 0, "buyer-1", "NORMAL", "PERSONAL", "测试抬头", "", invalid,
                    "", "", "", "", "ACTIVE", now));
        }
    }

    @Test
    void wechatAbnormalRefundOfflineResolutionRemainsAvailableWhenWechatChannelDisabled() {
        try (var f = new MarketTestWorld()) {
            f.bindBuyerWechatOpenId();
            var enabledPort = new FakeWechatPayPort();
            var payCases = new PaymentCases(f.s, enabledPort, TransactionalPaymentReservationRepository::new);
            var enabledWechatCases = new WechatPaymentCases(f.s, payCases, f.after, enabledPort);

            var offer = f.offer(1, 1, 4);
            var order = f.order(offer.id(), 1);
            var payment = payCases.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "WECHAT"));
            enabledPort.fact = f.wechatPaymentFact(payment);
            enabledWechatCases.query(BUYER, payment.id());
            var after = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(after.id(), true, "同意"));
            var refund = f.after.requestRefund(FINANCE, f.key(), new AfterSalesIdRequestDTO(after.id()));

            // 模拟历史微信退款进入 ABNORMAL 态
            enabledPort.refund = new WechatPayPort.RefundFact(
                    payment.merchantId(), payment.payeeRef(),
                    f.s.security.hash(payment.id()).substring(0, 32),
                    f.s.security.hash(refund.id()).substring(0, 32),
                    enabledPort.fact.transactionId(), "WXREF-453-ABN",
                    payment.amountCents(), refund.amountCents(), "CNY", "ABNORMAL");
            assertEquals("ABNORMAL", enabledWechatCases.executeRefund(FINANCE_CHECKER, refund.id()).state());

            // 随后平台关闭在线微信支付通道（enabled() == false）
            var disabledPort = new DisabledWechatPayPort();
            var disabledWechatCases = new WechatPaymentCases(f.s, payCases, f.after, disabledPort);
            assertFalse(disabledWechatCases.enabled());
            var apiWithDisabledWechat = MockMvcApiDriver.builder(f)
                    .withPayments(payCases)
                    .withWechat(disabledWechatCases)
                    .build();

            String checkerToken = tokenFor(f, FINANCE_CHECKER);
            String buyerToken = tokenFor(f, BUYER);

            // 在线微信接口仍返回 503 WECHAT_PAY_NOT_CONFIGURED
            var prepayRes = apiWithDisabledWechat.post("/api/wechat/prepay",
                    Map.of("authorization", "Bearer " + buyerToken),
                    f.json.encode(Map.of("paymentId", payment.id())));
            assertEquals(503, prepayRes.status());
            assertEquals("WECHAT_PAY_NOT_CONFIGURED", prepayRes.code(f.json));

            // 线下收口接口不受在线通道开关阻断，正常完成独立财务双人复核收口
            String resolveBody = f.json.encode(new AbnormalRefundResolutionRequestDTO(
                    refund.id(), "OFFLINE-453-BANK-001", refund.amountCents(), f.time.instant()));
            var resolveRes = apiWithDisabledWechat.post("/api/wechat/refund-abnormal-resolve",
                    Map.of("authorization", "Bearer " + checkerToken, "idempotency-key", f.key()),
                    resolveBody);
            assertEquals(200, resolveRes.status(), resolveRes::bodyText);
            var resolvedMap = resolveRes.dataMap(f.json);
            assertEquals("SUCCEEDED", resolvedMap.get("state"));
            assertEquals("BANK", resolvedMap.get("settlementChannel"));
            assertEquals("OFFLINE-453-BANK-001", resolvedMap.get("providerRefundNo"));
            assertEquals("REFUNDED", f.get(AfterSalesCase.class, after.id()).state());
        }
    }

    private static Actor registerActor(MarketTestWorld f, String login) {
        return new Actor(f.identity.register(login, "W1aTestPass#1234").userId());
    }

    private static String tokenFor(MarketTestWorld f, Actor actor) {
        String token = f.s.security.token();
        f.db.transact(tx -> {
            f.s.userSessionStore().insert(new Session(
                    f.s.security.hash(token), 0, actor.userId(), f.time.instant().plusSeconds(3600), false));
            return null;
        });
        return token;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Map<String, Object>> queryRowsById(
            MarketTestWorld f, MockMvcApiDriver api, Actor actor, Map<String, String> query) {
        var resp = api.get("/api/query", query, tokenFor(f, actor));
        assertEquals(200, resp.status(), resp::bodyText);
        var page = resp.dataMap(f.json);
        var byId = new LinkedHashMap<String, Map<String, Object>>();
        for (var item : (List<Object>) page.get("items")) {
            var map = (Map<String, Object>) item;
            byId.put((String) map.get("id"), map);
        }
        return byId;
    }

    private static void assertCode(ErrorCode expected, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expected.code(), ex.code());
    }

    private static void assertCode(String expectedCode, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, ex.code());
    }

    private static ActorAuthorization overridePlatformPermissions(
            ActorAuthorization delegate, String actorId, Set<String> permissions) {
        return new DelegatingActorAuth(delegate) {
            @Override
            public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
                if (actor != null && actorId.equals(actor.userId())) {
                    delegate.user(tx, actor);
                    return permissions;
                }
                return delegate.platformPermissions(tx, actor);
            }

            @Override
            public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
                return platformPermissions(tx, actor).contains(permission);
            }

            @Override
            public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> candidates) {
                var granted = platformPermissions(tx, actor);
                return candidates.stream().anyMatch(granted::contains);
            }

            @Override
            public void platform(ReadRepository tx, Actor actor, String permission) {
                BusinessException.require(hasPlatformPermission(tx, actor, permission), CommonErrorCode.FORBIDDEN);
            }

            @Override
            public void platformAny(ReadRepository tx, Actor actor, Set<String> candidates) {
                BusinessException.require(hasPlatformAny(tx, actor, candidates), CommonErrorCode.FORBIDDEN);
            }

            @Override
            public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> candidates) {
                platformAny(tx, actor, candidates);
            }
        };
    }

    private static ActorAuthorization overrideMerchantPermissions(
            ActorAuthorization delegate, String actorId, String merchantId, Set<String> permissions) {
        return new DelegatingActorAuth(delegate) {
            @Override
            public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
                if (actor != null && actorId.equals(actor.userId())) {
                    delegate.user(tx, actor);
                    tx.get(Merchant.class, id);
                    return merchantId.equals(id) ? permissions : Set.of();
                }
                return delegate.merchantPermissions(tx, actor, id);
            }

            @Override
            public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
                return merchantPermissions(tx, actor, id).contains(permission);
            }

            @Override
            public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> candidates) {
                var granted = merchantPermissions(tx, actor, id);
                return candidates.stream().anyMatch(granted::contains);
            }

            @Override
            public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
                var m = tx.get(Merchant.class, id);
                BusinessException.require(hasMerchantPermission(tx, actor, id, permission), CommonErrorCode.FORBIDDEN);
                return m;
            }

            @Override
            public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> candidates) {
                var m = tx.get(Merchant.class, id);
                BusinessException.require(hasMerchantAny(tx, actor, id, candidates), CommonErrorCode.FORBIDDEN);
                return m;
            }

            @Override
            public AccessContext accessContext(ReadRepository tx, Actor actor) {
                AccessContext base = delegate.accessContext(tx, actor);
                if (actor != null && actorId.equals(actor.userId())) {
                    var m = tx.get(Merchant.class, merchantId);
                    var scope = new MerchantScope(
                            m.id(),
                            m.legalName(),
                            m.state(),
                            m.sellerType(),
                            false,
                            Set.of(),
                            permissions,
                            0L);
                    return new AccessContext(
                            base.userId(),
                            base.login(),
                            base.phone(),
                            base.admin(),
                            base.platformRoles(),
                            base.platformPermissions(),
                            base.platformRevision(),
                            Map.of(merchantId, scope),
                            base.suppliers());
                }
                return base;
            }
        };
    }

    private static class DelegatingActorAuth implements ActorAuthorization {
        private final ActorAuthorization delegate;

        DelegatingActorAuth(ActorAuthorization delegate) {
            this.delegate = delegate;
        }

        @Override
        public UserAccount user(ReadRepository tx, Actor actor) {
            return delegate.user(tx, actor);
        }

        @Override
        public UserAccount lockActiveUser(Repository tx, Actor actor) {
            return delegate.lockActiveUser(tx, actor);
        }

        @Override
        public void role(ReadRepository tx, Actor actor, String role) {
            delegate.role(tx, actor, role);
        }

        @Override
        public void platform(ReadRepository tx, Actor actor, String permission) {
            delegate.platform(tx, actor, permission);
        }

        @Override
        public void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
            delegate.platformAny(tx, actor, permissions);
        }

        @Override
        public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
            delegate.requirePlatformAnyForPublication(tx, actor, permissions);
        }

        @Override
        public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
            return delegate.hasPlatformPermission(tx, actor, permission);
        }

        @Override
        public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
            return delegate.hasPlatformAny(tx, actor, permissions);
        }

        @Override
        public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
            return delegate.platformPermissions(tx, actor);
        }

        @Override
        public Set<String> platformRoles(ReadRepository tx, Actor actor) {
            return delegate.platformRoles(tx, actor);
        }

        @Override
        public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
            return delegate.platformRolesForUser(tx, userId);
        }

        @Override
        public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
            return delegate.merchant(tx, actor, id, permission);
        }

        @Override
        public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            return delegate.merchantAny(tx, actor, id, permissions);
        }

        @Override
        public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
            return delegate.hasMerchantPermission(tx, actor, id, permission);
        }

        @Override
        public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            return delegate.hasMerchantAny(tx, actor, id, permissions);
        }

        @Override
        public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
            return delegate.merchantPermissions(tx, actor, id);
        }

        @Override
        public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
            return delegate.merchantRoles(tx, actor, id);
        }

        @Override
        public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
            return delegate.merchantRolesForUser(tx, userId, id);
        }

        @Override
        public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
            return delegate.isMerchantMember(tx, actor, id);
        }

        @Override
        public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
            return delegate.permissionRevision(tx, scopeType, scopeId);
        }

        @Override
        public AccessContext accessContext(ReadRepository tx, Actor actor) {
            return delegate.accessContext(tx, actor);
        }

        @Override
        public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
            return delegate.supplier(tx, actor, supplierId);
        }

        @Override
        public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
            return delegate.isActiveSupplierMember(tx, actor, supplierId);
        }

        @Override
        public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
            return delegate.activeSupplierIds(tx, actor);
        }

        @Override
        public void owner(Actor actor, Aggregate value) {
            delegate.owner(actor, value);
        }
    }

    private static ObjectStorageAccessPort inMemoryStorage(MarketTestWorld f) {
        return new ObjectStorageAccessPort() {
            @Override
            public String putObject(StorageVisibility visibility, String logicalKey, byte[] b, String contentType) {
                String key = (visibility.isPublic() ? "public/media/" : "private/sensitive/") + logicalKey;
                f.files.put(key, b.clone());
                return key;
            }

            @Override
            public byte[] getObject(StorageVisibility visibility, String key) {
                return f.files.get(key).clone();
            }

            @Override
            public void deleteObjectIfExists(StorageVisibility visibility, String key) {
                f.files.remove(key);
            }

            @Override
            public PresignedDownloadUrl presignDownload(
                    StorageVisibility visibility, String objectKey, Duration ttl) {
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
        };
    }

    private static final class DisabledWechatPayPort implements WechatPayPort {
        @Override
        public boolean enabled() {
            return false;
        }

        @Override
        public boolean configured(String merchantId, String payeeRef) {
            return false;
        }

        @Override
        public Prepay prepay(PayRequest request) {
            throw new UnsupportedOperationException("disabled");
        }

        @Override
        public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
            throw new UnsupportedOperationException("disabled");
        }

        @Override
        public void close(String merchantId, String payeeRef, String outTradeNo) {
            throw new UnsupportedOperationException("disabled");
        }

        @Override
        public RefundFact refund(RefundRequest request) {
            throw new UnsupportedOperationException("disabled");
        }

        @Override
        public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
            throw new UnsupportedOperationException("disabled");
        }

        @Override
        public Notification notification(String accountKey, Map<String, String> headers, String body) {
            throw new UnsupportedOperationException("disabled");
        }
    }
}
