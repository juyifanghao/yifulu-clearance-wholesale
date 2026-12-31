package com.yifulu.market.infrastructure.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisClearanceLotRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ClearanceLotMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisAfterSalesCaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisFulfillmentDispatchRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisShipmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.trade.CartItemRow;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartRow;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCartRelationalRepository;
import java.lang.reflect.Proxy;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;

/**
 * 6 大子表关系型仓储真实 Diff 增量更新单元测试：
 * <ul>
 *   <li>{@code cart_item}（{@link MyBatisCartRelationalRepository}）</li>
 *   <li>{@code clearance_lot_asset}（{@link MyBatisClearanceLotRelationalRepository}）</li>
 *   <li>{@code supplier_member}（{@link MyBatisSupplierRelationalRepository}）</li>
 *   <li>{@code after_sales_line}（{@link MyBatisAfterSalesCaseRelationalRepository}）</li>
 *   <li>{@code fulfillment_dispatch_line}（{@link MyBatisFulfillmentDispatchRelationalRepository}）</li>
 *   <li>{@code shipment_line}（{@link MyBatisShipmentRelationalRepository}）</li>
 * </ul>
 * 验证未变动子表行 0 删除 0 重插，且增/改/删混合及唯一索引重排后回读 100% 一致。
 */
class ChildTableDiffUpdateUnitTest {
    private static final String AES_KEY_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";
    private static final Instant FIXED_NOW = Instant.parse("2026-12-11T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    @Test
    void cartItemDiffUpdatePreservesUnchangedRowsAndAppliesMinimalDelta() {
        var ops = new ArrayList<String>();
        var headers = new LinkedHashMap<String, CartRow>();
        var items = new LinkedHashMap<String, CartItemRow>();

        CartMapper mapper = proxyMapper(CartMapper.class, (method, args) -> switch (method.getName()) {
            case "insertCart" -> {
                CartRow row = (CartRow) args[0];
                headers.put(row.id(), row);
                yield 1;
            }
            case "selectCartById" -> headers.get((String) args[0]);
            case "selectItemsByCartId" -> items.values().stream()
                    .filter(r -> r.cartId().equals(args[0]))
                    .sorted(Comparator.comparingInt(CartItemRow::sortOrder).thenComparing(CartItemRow::listingId))
                    .toList();
            case "insertItems" -> {
                @SuppressWarnings("unchecked")
                List<CartItemRow> batch = (List<CartItemRow>) args[0];
                for (CartItemRow row : batch) {
                    ops.add("INSERT:" + row.listingId());
                    items.put(row.listingId(), row);
                }
                yield batch.size();
            }
            case "updateCartOptimistic" -> {
                CartRow cur = headers.get((String) args[0]);
                if (cur == null || cur.version() != (Long) args[2]) {
                    yield 0;
                }
                headers.put(cur.id(), new CartRow(cur.id(), cur.version() + 1, cur.ownerId(), (LocalDateTime) args[1]));
                yield 1;
            }
            case "updateItemsBatch" -> {
                @SuppressWarnings("unchecked")
                List<CartItemRow> batch = (List<CartItemRow>) args[1];
                for (CartItemRow row : batch) {
                    ops.add("UPDATE:" + row.listingId());
                    items.put(row.listingId(), row);
                }
                yield batch.size();
            }
            case "deleteItemsByListingIds" -> {
                @SuppressWarnings("unchecked")
                List<String> listingIds = (List<String>) args[1];
                int removed = 0;
                for (String listingId : listingIds) {
                    ops.add("DELETE:" + listingId);
                    if (items.remove(listingId) != null) {
                        removed++;
                    }
                }
                yield removed;
            }
            default -> throw new UnsupportedOperationException(method.getName());
        });

        var repo = new MyBatisCartRelationalRepository(stubTx(Map.of(CartMapper.class, mapper)), FIXED_CLOCK);
        Cart initial = new Cart("cart_1", 0L, "u_1", List.of(
                new Cart.Item("lst_keep", "m_1", 5, 1L, true),
                new Cart.Item("lst_edit", "m_1", 2, 1L, true),
                new Cart.Item("lst_drop", "m_2", 3, 2L, false)));
        repo.insert(initial);
        ops.clear();

        // lst_keep 未变（sortOrder=0），lst_edit 改数量（sortOrder=1），lst_drop 删除，lst_add 新增（sortOrder=2）
        Cart mixed = new Cart("cart_1", 1L, "u_1", List.of(
                new Cart.Item("lst_keep", "m_1", 5, 1L, true),
                new Cart.Item("lst_edit", "m_1", 9, 2L, false),
                new Cart.Item("lst_add", "m_3", 4, 1L, true)));
        repo.updateWithOptimisticLock(mixed, 0L);

        assertEquals(List.of("DELETE:lst_drop", "UPDATE:lst_edit", "INSERT:lst_add"), ops);
        assertEquals(mixed, repo.findById("cart_1").orElseThrow());

        // 无子表变更更新：0 DELETE / 0 UPDATE / 0 INSERT
        ops.clear();
        Cart noopChild = new Cart("cart_1", 2L, "u_1", mixed.items());
        repo.updateWithOptimisticLock(noopChild, 1L);
        assertTrue(ops.isEmpty(), "未变动子表行时不得产生任何子表写 SQL: " + ops);
        assertEquals(noopChild, repo.findById("cart_1").orElseThrow());
    }

    @Test
    void clearanceLotAssetDiffUpdateHandlesUnchangedEditAppendShiftAndSwapWithoutUniqueConflicts() {
        var ops = new ArrayList<String>();
        var headers = new LinkedHashMap<String, ClearanceLotRow>();
        var assetsBySeq = new TreeMap<Integer, ClearanceLotAssetRow>();

        ClearanceLotMapper mapper = proxyMapper(ClearanceLotMapper.class, (method, args) -> switch (method.getName()) {
            case "insertLot" -> {
                headers.put((String) args[0], buildLotRow(args, false));
                yield 1;
            }
            case "selectById" -> headers.get((String) args[0]);
            case "selectAssetsByLotId" -> List.copyOf(assetsBySeq.values());
            case "updateLotOptimistic" -> {
                ClearanceLotRow cur = headers.get((String) args[0]);
                long expected = (Long) args[31];
                if (cur == null || cur.version() != expected) {
                    yield 0;
                }
                headers.put(cur.id(), buildLotRow(args, true));
                yield 1;
            }
            case "insertAssets" -> {
                @SuppressWarnings("unchecked")
                List<ClearanceLotAssetRow> batch = (List<ClearanceLotAssetRow>) args[0];
                for (ClearanceLotAssetRow row : batch) {
                    assertNoDuplicateAssetRef(assetsBySeq, row.seqNo(), row.assetRefNorm());
                    if (assetsBySeq.containsKey(row.seqNo())) {
                        throw new RuntimeException(new SQLException("Duplicate PRIMARY seq_no=" + row.seqNo()));
                    }
                    ops.add("INSERT:" + row.seqNo() + ":" + row.assetRefNorm());
                    assetsBySeq.put(row.seqNo(), row);
                }
                yield batch.size();
            }
            case "updateAsset" -> {
                ClearanceLotAssetRow row = (ClearanceLotAssetRow) args[0];
                assertNoDuplicateAssetRef(assetsBySeq, row.seqNo(), row.assetRefNorm());
                ops.add("UPDATE:" + row.seqNo() + ":" + row.assetRefNorm());
                assetsBySeq.put(row.seqNo(), row);
                yield 1;
            }
            case "deleteAsset" -> {
                int seqNo = (Integer) args[1];
                ClearanceLotAssetRow removed = assetsBySeq.remove(seqNo);
                ops.add("DELETE:" + seqNo + ":" + (removed == null ? "" : removed.assetRefNorm()));
                yield removed != null ? 1 : 0;
            }
            default -> throw new UnsupportedOperationException(method.getName());
        });

        SqlSession session = proxySession(Map.of(ClearanceLotMapper.class, mapper));
        var repo = new MyBatisClearanceLotRelationalRepository(session);
        ClearanceLot v0 = sampleLot("lot_1", 0L, List.of(
                new ClearanceLot.AssetLine("REF-A", "设备A", 1, "台"),
                new ClearanceLot.AssetLine("REF-B", "设备B", 2, "台")));
        repo.insert(v0);
        ops.clear();

        // 1) seq_no=1 未变，seq_no=2 改数量，seq_no=3 新增 -> seq_no=1 零写操作
        ClearanceLot v1 = sampleLot("lot_1", 1L, List.of(
                new ClearanceLot.AssetLine("REF-A", "设备A", 1, "台"),
                new ClearanceLot.AssetLine("REF-B", "设备B", 5, "台"),
                new ClearanceLot.AssetLine("REF-C", "设备C", 3, "台")));
        repo.updateWithOptimisticLock(v1, 0L);
        assertEquals(List.of("UPDATE:2:REF-B", "INSERT:3:REF-C"), ops);
        assertEquals(v1.assets(), repo.findById("lot_1").orElseThrow().assets());

        // 2) 删除队首 REF-A -> [REF-B, REF-C]（所有行 seq_no 前移，不能触发 uk_clearance_lot_asset_ref 冲突）
        ops.clear();
        ClearanceLot v2 = sampleLot("lot_1", 2L, List.of(
                new ClearanceLot.AssetLine("REF-B", "设备B", 5, "台"),
                new ClearanceLot.AssetLine("REF-C", "设备C", 3, "台")));
        repo.updateWithOptimisticLock(v2, 1L);
        assertEquals(v2.assets(), repo.findById("lot_1").orElseThrow().assets());

        // 3) 互换前两项且保持第 3 项 REF-D 不动：[REF-B, REF-C, REF-D] -> [REF-C, REF-B, REF-D]
        ClearanceLot v3 = sampleLot("lot_1", 3L, List.of(
                new ClearanceLot.AssetLine("REF-B", "设备B", 5, "台"),
                new ClearanceLot.AssetLine("REF-C", "设备C", 3, "台"),
                new ClearanceLot.AssetLine("REF-D", "设备D", 4, "台")));
        repo.updateWithOptimisticLock(v3, 2L);
        ops.clear();
        ClearanceLot v4 = sampleLot("lot_1", 4L, List.of(
                new ClearanceLot.AssetLine("REF-C", "设备C", 3, "台"),
                new ClearanceLot.AssetLine("REF-B", "设备B", 5, "台"),
                new ClearanceLot.AssetLine("REF-D", "设备D", 4, "台")));
        repo.updateWithOptimisticLock(v4, 3L);
        assertTrue(ops.stream().noneMatch(op -> op.contains(":3:")),
                "未变动的 seq_no=3 不得被删除或重插: " + ops);
        assertEquals(v4.assets(), repo.findById("lot_1").orElseThrow().assets());

        // 4) 资产未变更（仅改主表版本号）：0 子表写 SQL
        ops.clear();
        ClearanceLot v5 = sampleLot("lot_1", 5L, v4.assets());
        repo.updateWithOptimisticLock(v5, 4L);
        assertTrue(ops.isEmpty(), "资产列表未变时不得写 clearance_lot_asset: " + ops);
    }

    @Test
    void supplierMemberDiffUpdateOnlyDeletesRemovedAndInsertsAddedUsers() {
        var ops = new ArrayList<String>();
        var headers = new LinkedHashMap<String, SupplierRow>();
        var members = new TreeSet<String>();

        SupplierMapper mapper = proxyMapper(SupplierMapper.class, (method, args) -> switch (method.getName()) {
            case "insertSupplier" -> {
                headers.put((String) args[0], new SupplierRow(
                        (String) args[0], (Long) args[1], (String) args[2], (String) args[3],
                        (String) args[4], (String) args[5], (String) args[6],
                        (String) args[7], (String) args[8], (String) args[9]));
                yield 1;
            }
            case "selectById" -> headers.get((String) args[0]);
            case "selectMemberUserIdsBySupplierId" -> List.copyOf(members);
            case "updateSupplierOptimistic" -> {
                SupplierRow cur = headers.get((String) args[0]);
                if (cur == null || cur.version() != (Long) args[9]) {
                    yield 0;
                }
                headers.put(cur.id(), new SupplierRow(
                        cur.id(), cur.version() + 1, cur.merchantId(), (String) args[2],
                        (String) args[3], (String) args[4], (String) args[5],
                        (String) args[6], (String) args[7], (String) args[8]));
                yield 1;
            }
            case "insertMembers" -> {
                @SuppressWarnings("unchecked")
                List<String> userIds = (List<String>) args[1];
                for (String userId : userIds) {
                    ops.add("INSERT:" + userId);
                    members.add(userId);
                }
                yield userIds.size();
            }
            case "deleteMembers" -> {
                @SuppressWarnings("unchecked")
                List<String> userIds = (List<String>) args[1];
                int removed = 0;
                for (String userId : userIds) {
                    ops.add("DELETE:" + userId);
                    if (members.remove(userId)) {
                        removed++;
                    }
                }
                yield removed;
            }
            default -> throw new UnsupportedOperationException(method.getName());
        });

        var repo = new MyBatisSupplierRelationalRepository(stubTx(Map.of(SupplierMapper.class, mapper)));
        Supplier v0 = new Supplier("sup_1", 0L, "m_1", "代发厂", "张三", "13800001111",
                SupplierState.ACTIVE.name(), Set.of("u_keep", "u_drop"), "", "", "");
        repo.insert(v0);
        ops.clear();

        Supplier v1 = v0.withMembers(Set.of("u_keep", "u_add"));
        repo.updateWithOptimisticLock(v1, 0L);
        assertEquals(List.of("DELETE:u_drop", "INSERT:u_add"), ops);
        assertEquals(Set.of("u_keep", "u_add"), repo.findById("sup_1").orElseThrow().memberUserIds());

        ops.clear();
        Supplier v2 = v1.update("代发厂改名", "李四", "13900002222", "备注");
        repo.updateWithOptimisticLock(v2, 1L);
        assertTrue(ops.isEmpty(), "成员未变更时不得操作 supplier_member: " + ops);
        assertEquals(Set.of("u_keep", "u_add"), repo.findById("sup_1").orElseThrow().memberUserIds());
    }

    @Test
    void afterSalesLineDiffUpdatePreservesUnchangedLinesAndAppliesMinimalDelta() {
        var ops = new ArrayList<String>();
        var headers = new LinkedHashMap<String, AfterSalesCaseRow>();
        var lines = new TreeMap<String, AfterSalesLineRow>();

        AfterSalesCaseMapper mapper = proxyMapper(AfterSalesCaseMapper.class,
                (method, args) -> switch (method.getName()) {
                    case "insertCase" -> {
                        headers.put((String) args[0], new AfterSalesCaseRow(
                                (String) args[0], (Long) args[1], (String) args[2], (String) args[3], (String) args[4],
                                (String) args[5], (Long) args[6], (Long) args[7], (String) args[8], (String) args[9],
                                (String) args[10], (String) args[11], (String) args[12], (String) args[13],
                                (String) args[14],
                                (LocalDateTime) args[15], (LocalDateTime) args[16], (LocalDateTime) args[17],
                                (String) args[18], (String) args[19], (String) args[20]));
                        yield 1;
                    }
                    case "selectById" -> headers.get((String) args[0]);
                    case "selectLinesByCaseId" -> List.copyOf(lines.values());
                    case "updateCaseOptimistic" -> {
                        AfterSalesCaseRow cur = headers.get((String) args[0]);
                        if (cur == null || cur.version() != (Long) args[12]) {
                            yield 0;
                        }
                        headers.put(cur.id(), new AfterSalesCaseRow(
                                cur.id(), cur.version() + 1, cur.ownerId(), cur.merchantId(), cur.orderId(),
                                cur.type(), cur.freightCents(), (Long) args[2], cur.reason(), (String) args[3],
                                (String) args[4], (String) args[5], (String) args[6], (String) args[7],
                                (String) args[8],
                                cur.createdAt(), (LocalDateTime) args[9], cur.updatedAt(),
                                cur.resolutionMode(), (String) args[10], (String) args[11]));
                        yield 1;
                    }
                    case "insertLines" -> {
                        @SuppressWarnings("unchecked")
                        List<AfterSalesLineRow> batch = (List<AfterSalesLineRow>) args[0];
                        for (AfterSalesLineRow row : batch) {
                            ops.add("INSERT:" + row.lineId());
                            lines.put(row.lineId(), row);
                        }
                        yield batch.size();
                    }
                    case "updateLinesBatch" -> {
                        @SuppressWarnings("unchecked")
                        List<AfterSalesLineRow> batch = (List<AfterSalesLineRow>) args[1];
                        for (AfterSalesLineRow row : batch) {
                            ops.add("UPDATE:" + row.lineId());
                            lines.put(row.lineId(), row);
                        }
                        yield batch.size();
                    }
                    case "deleteLinesByIds" -> {
                        @SuppressWarnings("unchecked")
                        List<String> lineIds = (List<String>) args[1];
                        int removed = 0;
                        for (String lineId : lineIds) {
                            ops.add("DELETE:" + lineId);
                            if (lines.remove(lineId) != null) {
                                removed++;
                            }
                        }
                        yield removed;
                    }
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        var repo = new MyBatisAfterSalesCaseRelationalRepository(stubTx(Map.of(AfterSalesCaseMapper.class, mapper)));
        AfterSalesCase v0 = new AfterSalesCase(
                "as_1", 0L, "u_1", "m_1", "ord_1", AfterSalesType.REFUND_ONLY.name(),
                new RefundBudget.Allocation(
                        Map.of("ln_1", 2, "ln_2", 3, "ln_3", 1),
                        Map.of("ln_1", 2000L, "ln_2", 3000L, "ln_3", 1000L),
                        0L),
                "质量问题", List.of("ev_1"), AfterSalesState.APPLIED.name(), "", null, null,
                FIXED_NOW, FIXED_NOW.plusSeconds(3600), List.of(),
                new AfterSalesCase.RefundTarget(Map.of("ln_1", 2, "ln_2", 3, "ln_3", 1), Map.of(), Map.of(), Map.of()),
                Map.of());
        repo.insert(v0);
        ops.clear();

        // ln_1 未变，ln_2 更新 settledUnshippedQty，ln_3 删除，ln_4 新增
        AfterSalesCase v1 = new AfterSalesCase(
                "as_1", 1L, "u_1", "m_1", "ord_1", AfterSalesType.REFUND_ONLY.name(),
                new RefundBudget.Allocation(
                        Map.of("ln_1", 2, "ln_2", 3, "ln_4", 1),
                        Map.of("ln_1", 2000L, "ln_2", 3000L, "ln_4", 1000L),
                        0L),
                "质量问题", List.of("ev_1"), AfterSalesState.APPROVED.name(), "同意", null, null,
                FIXED_NOW, FIXED_NOW.plusSeconds(3600), List.of(),
                new AfterSalesCase.RefundTarget(Map.of("ln_1", 2, "ln_2", 3, "ln_4", 1), Map.of(), Map.of(), Map.of()),
                Map.of("ln_2", 2));
        repo.updateWithOptimisticLock(v1, 0L);

        assertEquals(List.of("DELETE:ln_3", "UPDATE:ln_2", "INSERT:ln_4"), ops);
        assertEquals(v1, repo.findById("as_1").orElseThrow());

        ops.clear();
        AfterSalesCase v2 = new AfterSalesCase(
                "as_1", 2L, "u_1", "m_1", "ord_1", AfterSalesType.REFUND_ONLY.name(),
                v1.allocation(), "质量问题", List.of("ev_1"), AfterSalesState.CLOSED.name(), "完成", null, null,
                FIXED_NOW, FIXED_NOW.plusSeconds(3600), List.of(), v1.refundTarget(), v1.settledUnshippedByLine());
        repo.updateWithOptimisticLock(v2, 1L);
        assertTrue(ops.isEmpty(), "行未变更时不得操作 after_sales_line: " + ops);
    }

    @Test
    void fulfillmentDispatchLineDiffUpdatePreservesUnchangedLinesAndAppliesMinimalDelta() {
        var ops = new ArrayList<String>();
        var headers = new LinkedHashMap<String, FulfillmentDispatchRow>();
        var lines = new TreeMap<String, FulfillmentDispatchLineRow>();

        FulfillmentDispatchMapper mapper = proxyMapper(FulfillmentDispatchMapper.class,
                (method, args) -> switch (method.getName()) {
                    case "insertDispatch" -> {
                        headers.put((String) args[0], new FulfillmentDispatchRow(
                                (String) args[0], (Long) args[1], (String) args[2], (String) args[3], (String) args[4],
                                (String) args[5], (String) args[6], (String) args[7], (String) args[8],
                                (String) args[9], (LocalDateTime) args[10], (LocalDateTime) args[11]));
                        yield 1;
                    }
                    case "selectById" -> headers.get((String) args[0]);
                    case "selectLinesByDispatchId" -> List.copyOf(lines.values());
                    case "updateDispatchOptimistic" -> {
                        FulfillmentDispatchRow cur = headers.get((String) args[0]);
                        if (cur == null || cur.version() != (Long) args[6]) {
                            yield 0;
                        }
                        headers.put(cur.id(), new FulfillmentDispatchRow(
                                cur.id(), cur.version() + 1, cur.merchantId(), cur.orderId(), cur.supplierId(),
                                cur.scene(), (String) args[2], (String) args[3], (String) args[4],
                                (String) args[5], cur.createdAt(), cur.updatedAt()));
                        yield 1;
                    }
                    case "insertDispatchLines" -> {
                        @SuppressWarnings("unchecked")
                        List<FulfillmentDispatchLineRow> batch = (List<FulfillmentDispatchLineRow>) args[0];
                        for (FulfillmentDispatchLineRow row : batch) {
                            ops.add("INSERT:" + row.lineId());
                            lines.put(row.lineId(), row);
                        }
                        yield batch.size();
                    }
                    case "updateDispatchLinesBatch" -> {
                        @SuppressWarnings("unchecked")
                        List<FulfillmentDispatchLineRow> batch = (List<FulfillmentDispatchLineRow>) args[1];
                        for (FulfillmentDispatchLineRow row : batch) {
                            ops.add("UPDATE:" + row.lineId());
                            lines.put(row.lineId(), row);
                        }
                        yield batch.size();
                    }
                    case "deleteDispatchLinesByIds" -> {
                        @SuppressWarnings("unchecked")
                        List<String> lineIds = (List<String>) args[1];
                        int removed = 0;
                        for (String lineId : lineIds) {
                            ops.add("DELETE:" + lineId);
                            if (lines.remove(lineId) != null) {
                                removed++;
                            }
                        }
                        yield removed;
                    }
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        var repo = new MyBatisFulfillmentDispatchRelationalRepository(
                stubTx(Map.of(FulfillmentDispatchMapper.class, mapper)), newCryptoSupport());
        FulfillmentDispatch v0 = new FulfillmentDispatch(
                "disp_1", 0L, "m_1", "ord_1", "sup_1", MarketScene.WHOLESALE.name(),
                List.of(
                        new FulfillmentDispatch.DispatchLine("ln_1", "lst_1", "商品1", "SKU1", 5, 500L),
                        new FulfillmentDispatch.DispatchLine("ln_2", "lst_2", "商品2", "SKU2", 4, 600L),
                        new FulfillmentDispatch.DispatchLine("ln_3", "lst_3", "商品3", "SKU3", 2, 300L)),
                "张三", "13800138000", "杭州市", Map.of(), FulfillmentDispatchState.PENDING.name(), FIXED_NOW, Map.of());
        repo.insert(v0);
        ops.clear();

        // ln_1 未变，ln_2 推进 shippedQty，ln_3 删除，ln_4 新增
        FulfillmentDispatch v1 = new FulfillmentDispatch(
                "disp_1", 1L, "m_1", "ord_1", "sup_1", MarketScene.WHOLESALE.name(),
                List.of(
                        new FulfillmentDispatch.DispatchLine("ln_1", "lst_1", "商品1", "SKU1", 5, 500L),
                        new FulfillmentDispatch.DispatchLine("ln_2", "lst_2", "商品2", "SKU2", 4, 600L),
                        new FulfillmentDispatch.DispatchLine("ln_4", "lst_4", "商品4", "SKU4", 3, 400L)),
                "张三", "13800138000", "杭州市", Map.of("ln_2", 2),
                FulfillmentDispatchState.PARTIALLY_SHIPPED.name(), FIXED_NOW, Map.of());
        repo.updateWithOptimisticLock(v1, 0L);

        assertEquals(List.of("DELETE:ln_3", "UPDATE:ln_2", "INSERT:ln_4"), ops);
        assertEquals(v1, repo.findById("disp_1").orElseThrow());

        ops.clear();
        FulfillmentDispatch v2 = new FulfillmentDispatch(
                "disp_1", 2L, "m_1", "ord_1", "sup_1", MarketScene.WHOLESALE.name(),
                v1.lines(), "张三", "13800138000", "杭州市滨江区", v1.shipped(),
                FulfillmentDispatchState.PARTIALLY_SHIPPED.name(), FIXED_NOW, v1.refunded());
        repo.updateWithOptimisticLock(v2, 1L);
        assertTrue(ops.isEmpty(), "行未变更时不得操作 fulfillment_dispatch_line: " + ops);
    }

    @Test
    void shipmentLineDiffUpdatePreservesUnchangedLinesAndAppliesMinimalDelta() {
        var ops = new ArrayList<String>();
        var headers = new LinkedHashMap<String, ShipmentRow>();
        var lines = new TreeMap<String, ShipmentLineRow>();

        ShipmentMapper mapper = proxyMapper(ShipmentMapper.class, (method, args) -> switch (method.getName()) {
            case "insertShipment" -> {
                headers.put((String) args[0], new ShipmentRow(
                        (String) args[0], (Long) args[1], (String) args[2], (String) args[3], (String) args[4],
                        (String) args[5], (String) args[6], (String) args[7], (String) args[8],
                        (LocalDateTime) args[9], (String) args[10], (String) args[11], (String) args[12],
                        (String) args[13], (String) args[14], (String) args[15], (String) args[16],
                        (String) args[17], (String) args[18], (Integer) args[19], (String) args[20],
                        (String) args[21], (LocalDateTime) args[22], (LocalDateTime) args[22]));
                yield 1;
            }
            case "selectById" -> headers.get((String) args[0]);
            case "selectLinesByShipmentId" -> List.copyOf(lines.values());
            case "updateShipmentOptimistic" -> {
                ShipmentRow cur = headers.get((String) args[0]);
                if (cur == null || cur.version() != (Long) args[14]) {
                    yield 0;
                }
                headers.put(cur.id(), new ShipmentRow(
                        cur.id(), cur.version() + 1, cur.ownerId(), cur.merchantId(), cur.orderId(),
                        cur.method(), (String) args[2], (String) args[3], (String) args[4],
                        (LocalDateTime) args[5], (String) args[6], (String) args[7], (String) args[8],
                        cur.fulfillmentMode(), cur.supplierId(), cur.dispatchId(), cur.trackingSource(),
                        (String) args[9], (String) args[10], (Integer) args[11], (String) args[12],
                        (String) args[13], cur.createdAt(), cur.updatedAt()));
                yield 1;
            }
            case "insertShipmentLines" -> {
                @SuppressWarnings("unchecked")
                List<ShipmentLineRow> batch = (List<ShipmentLineRow>) args[0];
                for (ShipmentLineRow row : batch) {
                    ops.add("INSERT:" + row.lineId());
                    lines.put(row.lineId(), row);
                }
                yield batch.size();
            }
            case "updateShipmentLinesBatch" -> {
                @SuppressWarnings("unchecked")
                List<ShipmentLineRow> batch = (List<ShipmentLineRow>) args[1];
                for (ShipmentLineRow row : batch) {
                    ops.add("UPDATE:" + row.lineId());
                    lines.put(row.lineId(), row);
                }
                yield batch.size();
            }
            case "deleteShipmentLinesByIds" -> {
                @SuppressWarnings("unchecked")
                List<String> lineIds = (List<String>) args[1];
                int removed = 0;
                for (String lineId : lineIds) {
                    ops.add("DELETE:" + lineId);
                    if (lines.remove(lineId) != null) {
                        removed++;
                    }
                }
                yield removed;
            }
            default -> throw new UnsupportedOperationException(method.getName());
        });

        var repo = new MyBatisShipmentRelationalRepository(
                stubTx(Map.of(ShipmentMapper.class, mapper)), newCryptoSupport());
        Shipment v0 = new Shipment(
                "shp_1", 0L, "u_1", "m_1", "ord_1", DeliveryMethod.SHIP,
                Map.of("ln_1", 4, "ln_2", 5, "ln_3", 2), Map.of(),
                "顺丰", "SF1001", null, null, "", ShipmentState.SHIPPED.name(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "SF", "", 0, "", "",
                Map.of(), Set.of(), FIXED_NOW, "");
        repo.insert(v0);
        ops.clear();

        // ln_1 未变，ln_2 推进签收数，ln_3 删除，ln_4 新增
        Shipment v1 = new Shipment(
                "shp_1", 1L, "u_1", "m_1", "ord_1", DeliveryMethod.SHIP,
                Map.of("ln_1", 4, "ln_2", 5, "ln_4", 3), Map.of("ln_2", 3),
                "顺丰", "SF1001", null, null, "", ShipmentState.PARTIALLY_RECEIVED.name(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "SF", "", 0, "", "",
                Map.of(), Set.of(), FIXED_NOW, "");
        repo.updateWithOptimisticLock(v1, 0L);

        assertEquals(List.of("DELETE:ln_3", "UPDATE:ln_2", "INSERT:ln_4"), ops);
        assertEquals(v1, repo.findById("shp_1").orElseThrow());

        ops.clear();
        Shipment v2 = new Shipment(
                "shp_1", 2L, "u_1", "m_1", "ord_1", DeliveryMethod.SHIP,
                v1.quantities(), v1.received(),
                "中通", "ZT2002", null, null, "", ShipmentState.PARTIALLY_RECEIVED.name(),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "ZTO", "", 1, "顺丰", "SF1001",
                Map.of(), Set.of(), FIXED_NOW, "");
        repo.updateWithOptimisticLock(v2, 1L);
        assertTrue(ops.isEmpty(), "包裹明细未变时不得操作 shipment_line: " + ops);
    }

    private static void assertNoDuplicateAssetRef(
            Map<Integer, ClearanceLotAssetRow> existingBySeq, int targetSeq, String assetRefNorm) {
        for (Map.Entry<Integer, ClearanceLotAssetRow> entry : existingBySeq.entrySet()) {
            if (entry.getKey() != targetSeq && entry.getValue().assetRefNorm().equals(assetRefNorm)) {
                throw new RuntimeException(new SQLException(
                        "Duplicate entry for key 'clearance_lot_asset.uk_clearance_lot_asset_ref': " + assetRefNorm,
                        "23000", 1062));
            }
        }
    }

    private static ClearanceLot sampleLot(String id, long version, List<ClearanceLot.AssetLine> assets) {
        return new ClearanceLot(
                id,
                version,
                "m_1",
                "清仓测试",
                "CAT_1",
                "TAKE_ALL",
                assets,
                10_000L,
                true,
                new Disclosure("NEW_OVERSTOCK", "无明显瑕疵", 2025, "宁波", List.of("img1"), "48h", "售后", "v1", "自有"),
                Set.of(DeliveryMethod.SHIP),
                500L,
                FIXED_NOW.plusSeconds(86400),
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null,
                "PUBLISHED",
                "",
                FIXED_NOW,
                "stk_1");
    }

    private static ClearanceLotRow buildLotRow(Object[] args, boolean isUpdate) {
        long version = isUpdate ? ((Long) args[31]) + 1 : (Long) args[1];
        String merchantId = isUpdate ? "m_1" : (String) args[2];
        int shift = isUpdate ? 0 : 2;
        return new ClearanceLotRow(
                (String) args[0],
                version,
                merchantId,
                (String) args[1 + shift],
                (String) args[2 + shift],
                (String) args[3 + shift],
                (String) args[4 + shift],
                (Long) args[5 + shift],
                ((Integer) args[6 + shift]) != 0,
                (String) args[7 + shift],
                (String) args[8 + shift],
                (Integer) args[9 + shift],
                (String) args[10 + shift],
                (String) args[11 + shift],
                (String) args[12 + shift],
                (String) args[13 + shift],
                (String) args[14 + shift],
                (String) args[15 + shift],
                (String) args[16 + shift],
                ((Integer) args[17 + shift]) != 0,
                ((Integer) args[18 + shift]) != 0,
                (Long) args[19 + shift],
                (LocalDateTime) args[20 + shift],
                (String) args[21 + shift],
                (String) args[22 + shift],
                (String) args[23 + shift],
                (Long) args[24 + shift],
                (String) args[25 + shift],
                (String) args[26 + shift],
                (LocalDateTime) args[27 + shift],
                (String) args[28 + shift],
                (Integer) args[29 + shift],
                (String) args[30 + shift]);
    }

    private static FieldCryptoSupport newCryptoSupport() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new FieldCryptoSupport(cipher, hasher);
    }

    private static SpringMyBatisTx stubTx(Map<Class<?>, Object> mappers) {
        DataSource dummyDataSource = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "DiffTestStubDataSource";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    throw new UnsupportedOperationException("DataSource." + method.getName());
                });
        Configuration config = new Configuration(
                new Environment("diff-unit-test", new SpringManagedTransactionFactory(), dummyDataSource));
        MyBatisConfigurationGuard.enforceDefaults(config);
        SqlSessionFactory stubFactory = (SqlSessionFactory) Proxy.newProxyInstance(
                SqlSessionFactory.class.getClassLoader(),
                new Class<?>[]{SqlSessionFactory.class},
                (proxy, method, args) -> {
                    if ("getConfiguration".equals(method.getName())) {
                        return config;
                    }
                    throw new UnsupportedOperationException("SqlSessionFactory." + method.getName());
                });
        SqlSessionTemplate template = new SqlSessionTemplate(stubFactory) {
            @Override
            @SuppressWarnings("unchecked")
            public <T> T getMapper(Class<T> type) {
                Object mapper = mappers.get(type);
                if (mapper == null) {
                    throw new IllegalStateException("Unstubbed mapper: " + type.getName());
                }
                return (T) mapper;
            }
        };
        var noopTxManager = new AbstractPlatformTransactionManager() {
            @Override
            protected Object doGetTransaction() {
                return new Object();
            }

            @Override
            protected void doBegin(Object transaction, TransactionDefinition definition) {
            }

            @Override
            protected void doCommit(DefaultTransactionStatus status) {
            }

            @Override
            protected void doRollback(DefaultTransactionStatus status) {
            }
        };
        return new SpringMyBatisTx(template, noopTxManager);
    }

    private static SqlSession proxySession(Map<Class<?>, Object> mappers) {
        return (SqlSession) Proxy.newProxyInstance(
                SqlSession.class.getClassLoader(),
                new Class<?>[]{SqlSession.class},
                (proxy, method, args) -> {
                    if ("getMapper".equals(method.getName())) {
                        Object mapper = mappers.get(args[0]);
                        if (mapper == null) {
                            throw new IllegalStateException("Unstubbed mapper: " + args[0]);
                        }
                        return mapper;
                    }
                    throw new UnsupportedOperationException("SqlSession." + method.getName());
                });
    }

    @FunctionalInterface
    private interface MapperHandler {
        Object invoke(java.lang.reflect.Method method, Object[] args);
    }

    @SuppressWarnings("unchecked")
    private static <M> M proxyMapper(Class<M> mapperType, MapperHandler handler) {
        return (M) Proxy.newProxyInstance(
                mapperType.getClassLoader(),
                new Class<?>[]{mapperType},
                (proxy, method, args) -> handler.invoke(method, args));
    }
}
