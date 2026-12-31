package com.yifulu.market.infrastructure.mybatis.operations.query;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 财务窗口对账读侧受控 MyBatis Mapper（全量通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}）。
 */
public interface ReconciliationQueryMapper {

    /** 窗口对账预筛：按可选商家与支付时间区间返回成功支付单 ID（命中商家或平台支付覆盖索引）。 */
    List<String> selectSucceededPaymentIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd);

    /** 窗口对账预筛：按可选商家与退款生效时间区间返回成功退款单 ID（命中商家或平台退款覆盖索引）。 */
    List<String> selectSucceededRefundIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd);

    /** 窗口对账预筛：按未结异常订单集合补充截至期末前的成功冲正退款单 ID（命中 ix_refund_order_order_id）。 */
    List<String> selectSucceededRefundIdsByOrders(
            @Param("merchantId") String merchantId,
            @Param("periodEnd") LocalDateTime periodEnd,
            @Param("orderIds") List<String> orderIds);

    /** 窗口对账零 PII 投影：按订单主键集合筛选异常支付状态订单 ID（不读取收货人 PII 与订单行）。 */
    List<String> selectExceptionalOrderIds(
            @Param("orderIds") List<String> orderIds,
            @Param("historical") boolean historical);

    /** 供应商代发对账时间窗下推：按可选商家/供应商与创建时间半开区间筛选代发派单 ID。 */
    List<String> selectDispatchIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("supplierId") String supplierId,
            @Param("fromTime") LocalDateTime fromTime,
            @Param("toTime") LocalDateTime toTime);
}
