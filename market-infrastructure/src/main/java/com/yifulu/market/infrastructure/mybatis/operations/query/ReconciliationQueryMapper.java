package com.yifulu.market.infrastructure.mybatis.operations.query;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 财务窗口对账读侧受控 MyBatis Mapper（全量通过 {@code MyBatisExplainGate} 验证零 {@code ALL}、零 {@code index}）。
 */
public interface ReconciliationQueryMapper {

    /** 窗口对账预筛：按商家与支付时间区间返回成功支付单 ID（覆盖索引 ix_payment_order_merchant_state_paid）。 */
    @Select("""
            SELECT id
            FROM payment_order
            WHERE merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND paid_at BETWEEN #{periodStart} AND #{periodEnd}
            ORDER BY id ASC
            """)
    List<String> selectSucceededPaymentIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd);

    /** 窗口对账预筛：按商家与退款生效时间区间返回成功退款单 ID（命中 ix_refund_order_merchant_state_confirmed）。 */
    @Select("""
            SELECT id
            FROM refund_order
            WHERE merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND COALESCE(provider_refunded_at, confirmed_at) BETWEEN #{periodStart} AND #{periodEnd}
            ORDER BY id ASC
            """)
    List<String> selectSucceededRefundIdsInWindow(
            @Param("merchantId") String merchantId,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("periodEnd") LocalDateTime periodEnd);

    /** 窗口对账预筛：按未结异常订单集合补充截至期末前的成功冲正退款单 ID（命中 ix_refund_order_order_id）。 */
    @Select("""
            <script>
            SELECT id
            FROM refund_order
            WHERE order_id IN
            <foreach collection="orderIds" item="orderId" open="(" separator="," close=")">
                #{orderId}
            </foreach>
              AND merchant_id = #{merchantId}
              AND state = 'SUCCEEDED'
              AND COALESCE(provider_refunded_at, confirmed_at) &lt;= #{periodEnd}
            ORDER BY id ASC
            </script>
            """)
    List<String> selectSucceededRefundIdsByOrders(
            @Param("merchantId") String merchantId,
            @Param("periodEnd") LocalDateTime periodEnd,
            @Param("orderIds") List<String> orderIds);
}
