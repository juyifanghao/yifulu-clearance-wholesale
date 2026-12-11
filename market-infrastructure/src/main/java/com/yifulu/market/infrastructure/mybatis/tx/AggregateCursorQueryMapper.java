package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.infrastructure.mybatis.operations.query.KeyTimestampRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.SelectProvider;

/**
 * 通用聚合游标分页与主键排他行锁受控 MyBatis Mapper。
 *
 * <p>全部语句直查 V1 透明基线关系表索引，并通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}。
 */
public interface AggregateCursorQueryMapper {

    /** 通用条件筛选并按主键升序分页返回聚合 ID（命中主键或二级索引）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectAggregateIdsByFilter")
    List<String> selectAggregateIdsByFilter(
            @Param("table") RelationalAggregateTable table,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 通用条件筛选并按最新时间戳倒序、主键升序返回游标分页行。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectAggregateNewestKeysByFilter")
    List<KeyTimestampRow> selectAggregateNewestKeysByFilter(
            @Param("table") RelationalAggregateTable table,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键解析单条聚合的排序时间戳（供裸 ID 游标转换，命中 PRIMARY）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectAggregateSortTimeById")
    LocalDateTime selectAggregateSortTimeById(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state);

    /** 按关联订单 ID 下推筛选并按最新时间戳倒序、主键升序返回游标分页行（命中 order_id 索引）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectAggregateNewestKeysByOrderId")
    List<KeyTimestampRow> selectAggregateNewestKeysByOrderId(
            @Param("table") RelationalAggregateTable table,
            @Param("orderId") String orderId,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键与关联订单 ID 解析单条聚合的排序时间戳（供裸 ID 游标转换，命中 PRIMARY）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectAggregateSortTimeByIdAndOrderId")
    LocalDateTime selectAggregateSortTimeByIdAndOrderId(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id,
            @Param("orderId") String orderId,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("state") String state);

    /** 按代发供应商集合下推查询代发包裹最新倒序游标分页键（命中 ix_shipment_supplier_mode_*）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectSupplierShipmentNewestKeys")
    List<KeyTimestampRow> selectSupplierShipmentNewestKeys(
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键解析单条代发包裹的排序时间戳（命中 PRIMARY）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectSupplierShipmentSortTimeById")
    LocalDateTime selectSupplierShipmentSortTimeById(
            @Param("id") String id,
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state);

    /** 按代发供应商集合下推查询代发派单最新倒序游标分页键（命中 ix_dispatch_supplier_*）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectSupplierDispatchNewestKeys")
    List<KeyTimestampRow> selectSupplierDispatchNewestKeys(
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state,
            @Param("hasCursor") boolean hasCursor,
            @Param("cursorTime") LocalDateTime cursorTime,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 按主键解析单条代发派单的排序时间戳（命中 PRIMARY）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "selectSupplierDispatchSortTimeById")
    LocalDateTime selectSupplierDispatchSortTimeById(
            @Param("id") String id,
            @Param("supplierIds") List<String> supplierIds,
            @Param("orderId") String orderId,
            @Param("state") String state);

    /** 对任意受控关系表按主键执行排他行锁（SELECT ... FOR UPDATE，命中 PRIMARY）。 */
    @SelectProvider(type = AggregateCursorSqlProvider.class, method = "lockRowById")
    String lockRowById(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id);
}
