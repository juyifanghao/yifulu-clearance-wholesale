package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 清仓议价报价单受控原生 MyBatis Mapper（对应 quotation）。 */
public interface QuotationMapper {

    /** 按主键 ID 点查议价单（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE id = #{id}
            """)
    QuotationRow selectById(@Param("id") String id);

    /** 按主键与商家 ID 联合点查，显式防止跨商家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    QuotationRow selectByIdAndMerchantId(
            @Param("id") String id,
            @Param("merchantId") String merchantId);

    /** 按主键与买家 ID 联合点查，显式防止跨买家越权（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    QuotationRow selectByIdAndOwnerId(
            @Param("id") String id,
            @Param("ownerId") String ownerId);

    /** 写入议价单。 */
    @Insert("""
            INSERT INTO quotation (
                id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                created_at, updated_at
            ) VALUES (
                #{row.id}, #{row.version}, #{row.ownerId}, #{row.merchantId}, #{row.lotId},
                #{row.lotVersion}, #{row.saleMode}, #{row.quantity}, #{row.goodsTotalCents},
                #{row.messageEnc}, #{row.state}, #{row.expiresAt}, #{row.orderId},
                #{row.createdAt}, #{row.updatedAt}
            )
            """)
    int insert(@Param("row") QuotationRow row);

    /** 常规状态流转乐观锁更新：附加未消费守卫禁止覆写已消费议价单（命中 PRIMARY）。 */
    @Update("""
            UPDATE quotation
            SET version = version + 1,
                goods_total_cents = #{goodsTotalCents},
                message_enc = #{messageEnc},
                state = #{state},
                expires_at = #{expiresAt},
                order_id = #{orderId},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
              AND state <> 'CONSUMED'
              AND order_id IS NULL
            """)
    int updateOptimistic(
            @Param("id") String id,
            @Param("goodsTotalCents") long goodsTotalCents,
            @Param("messageEnc") String messageEnc,
            @Param("state") String state,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("orderId") String orderId,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 议价单消费转单乐观锁更新：附加 ACCEPTED 原态与 order_id IS NULL 双重封堵并发重复消费（命中 PRIMARY）。 */
    @Update("""
            UPDATE quotation
            SET version = version + 1,
                goods_total_cents = #{goodsTotalCents},
                message_enc = #{messageEnc},
                state = #{state},
                expires_at = #{expiresAt},
                order_id = #{orderId},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
              AND state = 'ACCEPTED'
              AND order_id IS NULL
            """)
    int consumeOptimistic(
            @Param("id") String id,
            @Param("goodsTotalCents") long goodsTotalCents,
            @Param("messageEnc") String messageEnc,
            @Param("state") String state,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("orderId") String orderId,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按买家与状态倒序列表查询（命中 ix_quotation_owner_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<QuotationRow> selectByOwnerAndState(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按买家倒序列表查询全部状态（命中 ix_quotation_owner_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<QuotationRow> selectByOwner(
            @Param("ownerId") String ownerId,
            @Param("limit") int limit);

    /** 按商家与状态倒序列表查询（命中 ix_quotation_merchant_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<QuotationRow> selectByMerchantAndState(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按商家倒序列表查询全部状态（命中 ix_quotation_merchant_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<QuotationRow> selectByMerchant(
            @Param("merchantId") String merchantId,
            @Param("limit") int limit);

    /** 按批次与状态查询（命中 ix_quotation_lot_state）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE lot_id = #{lotId}
              AND state = #{state}
            ORDER BY id DESC
            LIMIT #{limit}
            """)
    List<QuotationRow> selectByLotAndState(
            @Param("lotId") String lotId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 按批次查询全部状态（命中 ix_quotation_lot_state 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                   quantity, goods_total_cents, message_enc, state, expires_at, order_id,
                   created_at, updated_at
            FROM quotation
            WHERE lot_id = #{lotId}
            ORDER BY id DESC
            LIMIT #{limit}
            """)
    List<QuotationRow> selectByLot(
            @Param("lotId") String lotId,
            @Param("limit") int limit);
}
