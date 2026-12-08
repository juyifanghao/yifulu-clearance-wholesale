package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 售后工单主表（{@code after_sales_case}）及三张子表受控 MyBatis Mapper。 */
public interface AfterSalesCaseMapper {

    /** 按售后单主键点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case
            WHERE id = #{id}
            """)
    AfterSalesCaseRow selectById(@Param("id") String id);

    /** 按售后单主键悲观当前读锁定（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case
            WHERE id = #{id}
            FOR UPDATE
            """)
    AfterSalesCaseRow selectByIdForUpdate(@Param("id") String id);

    /** 按售后单主键与所属商家联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
            """)
    AfterSalesCaseRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按售后单主键与买方用户联合点查（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case
            WHERE id = #{id}
              AND owner_id = #{ownerId}
            """)
    AfterSalesCaseRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按订单 ID 查询全部关联售后工单（命中 ix_after_sales_order）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_order)
            WHERE order_id = #{orderId}
            ORDER BY created_at DESC, id DESC
            """)
    List<AfterSalesCaseRow> selectByOrderId(@Param("orderId") String orderId);

    /** 商家视角指定状态首页查询（命中 ix_after_sales_merchant_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_after_sales_merchant_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_after_sales_merchant_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_merchant_state_created)
            WHERE merchant_id = #{merchantId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId, @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_after_sales_merchant_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_merchant_state_created)
            WHERE merchant_id = #{merchantId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角指定状态首页查询（命中 ix_after_sales_owner_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_owner_state_created)
            WHERE owner_id = #{ownerId}
              AND state = #{state}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角指定状态游标翻页（命中 ix_after_sales_owner_state_created）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_owner_state_created)
            WHERE owner_id = #{ownerId}
              AND state = #{state}
              AND created_at <= #{cursorCreatedAt}
              AND (created_at < #{cursorCreatedAt} OR id < #{cursorId})
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角全状态首页查询（命中 ix_after_sales_owner_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_owner_state_created)
            WHERE owner_id = #{ownerId}
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByOwnerAllStatesFirstPage(
            @Param("ownerId") String ownerId, @Param("limit") int limit);

    /** 买家视角全状态游标翻页（命中 ix_after_sales_owner_state_created 前缀）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_owner_state_created)
            WHERE owner_id = #{ownerId}
              AND (created_at < #{cursorCreatedAt} OR (created_at = #{cursorCreatedAt} AND id < #{cursorId}))
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectByOwnerAllStatesAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 严格小于当前时间的超时售后工单扫描（命中 ix_after_sales_state_deadline）。 */
    @Select("""
            SELECT id, version, owner_id, merchant_id, order_id, type,
                   freight_cents, total_refund_cents, reason, state, decision_reason,
                   return_carrier, return_tracking, created_at, review_deadline, updated_at
            FROM after_sales_case USE INDEX (ix_after_sales_state_deadline)
            WHERE state = #{state}
              AND review_deadline IS NOT NULL
              AND review_deadline < #{now}
            ORDER BY review_deadline ASC, id ASC
            LIMIT #{limit}
            """)
    List<AfterSalesCaseRow> selectDueForTimeout(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** 查询售后商品行明细（命中 PRIMARY）。 */
    @Select("""
            SELECT case_id, line_id, quantity, amount_cents, unshipped_qty,
                   post_receipt_qty, in_transit_qty, target_shipment_id, settled_unshipped_qty
            FROM after_sales_line
            WHERE case_id = #{caseId}
            ORDER BY line_id ASC
            """)
    List<AfterSalesLineRow> selectLinesByCaseId(@Param("caseId") String caseId);

    /** 悲观当前读锁定售后商品行明细（命中 PRIMARY）。 */
    @Select("""
            SELECT case_id, line_id, quantity, amount_cents, unshipped_qty,
                   post_receipt_qty, in_transit_qty, target_shipment_id, settled_unshipped_qty
            FROM after_sales_line
            WHERE case_id = #{caseId}
            ORDER BY line_id ASC
            FOR UPDATE
            """)
    List<AfterSalesLineRow> selectLinesByCaseIdForUpdate(@Param("caseId") String caseId);

    /** 批量查询售后商品行明细，消除 N+1（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT case_id, line_id, quantity, amount_cents, unshipped_qty,
                   post_receipt_qty, in_transit_qty, target_shipment_id, settled_unshipped_qty
            FROM after_sales_line
            WHERE case_id IN
            <foreach collection="caseIds" item="cid" open="(" separator="," close=")">
                #{cid}
            </foreach>
            ORDER BY case_id ASC, line_id ASC
            </script>
            """)
    List<AfterSalesLineRow> selectLinesByCaseIds(@Param("caseIds") List<String> caseIds);

    /** 查询售后凭证附件列表（命中 PRIMARY）。 */
    @Select("""
            SELECT case_id, seq_no, evidence_id
            FROM after_sales_evidence
            WHERE case_id = #{caseId}
            ORDER BY seq_no ASC
            """)
    List<AfterSalesEvidenceRow> selectEvidencesByCaseId(@Param("caseId") String caseId);

    /** 悲观当前读锁定售后凭证附件列表（命中 PRIMARY）。 */
    @Select("""
            SELECT case_id, seq_no, evidence_id
            FROM after_sales_evidence
            WHERE case_id = #{caseId}
            ORDER BY seq_no ASC
            FOR UPDATE
            """)
    List<AfterSalesEvidenceRow> selectEvidencesByCaseIdForUpdate(@Param("caseId") String caseId);

    /** 批量查询售后凭证附件列表，消除 N+1（命中 PRIMARY）。 */
    @Select("""
            <script>
            SELECT case_id, seq_no, evidence_id
            FROM after_sales_evidence
            WHERE case_id IN
            <foreach collection="caseIds" item="cid" open="(" separator="," close=")">
                #{cid}
            </foreach>
            ORDER BY case_id ASC, seq_no ASC
            </script>
            """)
    List<AfterSalesEvidenceRow> selectEvidencesByCaseIds(@Param("caseIds") List<String> caseIds);

    /** 查询售后有序时间线（命中 uk_after_sales_timeline_seq）。 */
    @Select("""
            SELECT id, case_id, seq_no, occurred_at, actor_id, actor_role, action, target_state, note
            FROM after_sales_timeline USE INDEX (uk_after_sales_timeline_seq)
            WHERE case_id = #{caseId}
            ORDER BY seq_no ASC
            """)
    List<AfterSalesTimelineRow> selectTimelineByCaseId(@Param("caseId") String caseId);

    /** 悲观当前读锁定售后有序时间线（命中 uk_after_sales_timeline_seq）。 */
    @Select("""
            SELECT id, case_id, seq_no, occurred_at, actor_id, actor_role, action, target_state, note
            FROM after_sales_timeline USE INDEX (uk_after_sales_timeline_seq)
            WHERE case_id = #{caseId}
            ORDER BY seq_no ASC
            FOR UPDATE
            """)
    List<AfterSalesTimelineRow> selectTimelineByCaseIdForUpdate(@Param("caseId") String caseId);

    /** 批量查询售后有序时间线，消除 N+1（命中 uk_after_sales_timeline_seq）。 */
    @Select("""
            <script>
            SELECT id, case_id, seq_no, occurred_at, actor_id, actor_role, action, target_state, note
            FROM after_sales_timeline USE INDEX (uk_after_sales_timeline_seq)
            WHERE case_id IN
            <foreach collection="caseIds" item="cid" open="(" separator="," close=")">
                #{cid}
            </foreach>
            ORDER BY case_id ASC, seq_no ASC
            </script>
            """)
    List<AfterSalesTimelineRow> selectTimelineByCaseIds(@Param("caseIds") List<String> caseIds);

    /** 写入售后工单主表记录。 */
    @Insert("""
            INSERT INTO after_sales_case (
                id, version, owner_id, merchant_id, order_id, type,
                freight_cents, total_refund_cents, reason, state, decision_reason,
                return_carrier, return_tracking, created_at, review_deadline, updated_at
            ) VALUES (
                #{id}, #{version}, #{ownerId}, #{merchantId}, #{orderId}, #{type},
                #{freightCents}, #{totalRefundCents}, #{reason}, #{state}, #{decisionReason},
                #{returnCarrier}, #{returnTracking}, #{createdAt}, #{reviewDeadline}, #{updatedAt}
            )
            """)
    int insertCase(
            @Param("id") String id,
            @Param("version") long version,
            @Param("ownerId") String ownerId,
            @Param("merchantId") String merchantId,
            @Param("orderId") String orderId,
            @Param("type") String type,
            @Param("freightCents") long freightCents,
            @Param("totalRefundCents") long totalRefundCents,
            @Param("reason") String reason,
            @Param("state") String state,
            @Param("decisionReason") String decisionReason,
            @Param("returnCarrier") String returnCarrier,
            @Param("returnTracking") String returnTracking,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("reviewDeadline") LocalDateTime reviewDeadline,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 写入售后商品行与多池来源记录。 */
    @Insert("""
            INSERT INTO after_sales_line (
                case_id, line_id, quantity, amount_cents, unshipped_qty,
                post_receipt_qty, in_transit_qty, target_shipment_id, settled_unshipped_qty
            ) VALUES (
                #{caseId}, #{lineId}, #{quantity}, #{amountCents}, #{unshippedQty},
                #{postReceiptQty}, #{inTransitQty}, #{targetShipmentId}, #{settledUnshippedQty}
            )
            """)
    int insertLine(
            @Param("caseId") String caseId,
            @Param("lineId") String lineId,
            @Param("quantity") int quantity,
            @Param("amountCents") long amountCents,
            @Param("unshippedQty") int unshippedQty,
            @Param("postReceiptQty") int postReceiptQty,
            @Param("inTransitQty") int inTransitQty,
            @Param("targetShipmentId") String targetShipmentId,
            @Param("settledUnshippedQty") int settledUnshippedQty);

    /** 写入单条售后凭证附件。 */
    @Insert("""
            INSERT INTO after_sales_evidence (case_id, seq_no, evidence_id)
            VALUES (#{caseId}, #{seqNo}, #{evidenceId})
            """)
    int insertEvidence(
            @Param("caseId") String caseId,
            @Param("seqNo") int seqNo,
            @Param("evidenceId") String evidenceId);

    /** 写入单条售后流转时间线。 */
    @Insert("""
            INSERT INTO after_sales_timeline (
                case_id, seq_no, occurred_at, actor_id, actor_role, action, target_state, note
            ) VALUES (
                #{caseId}, #{seqNo}, #{occurredAt}, #{actorId}, #{actorRole}, #{action}, #{targetState}, #{note}
            )
            """)
    int insertTimeline(
            @Param("caseId") String caseId,
            @Param("seqNo") int seqNo,
            @Param("occurredAt") LocalDateTime occurredAt,
            @Param("actorId") String actorId,
            @Param("actorRole") String actorRole,
            @Param("action") String action,
            @Param("targetState") String targetState,
            @Param("note") String note);

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    @Update("""
            UPDATE after_sales_case
            SET version = version + 1,
                state = #{state},
                decision_reason = #{decisionReason},
                return_carrier = #{returnCarrier},
                return_tracking = #{returnTracking},
                review_deadline = #{reviewDeadline},
                updated_at = UTC_TIMESTAMP(3)
            WHERE id = #{id}
              AND merchant_id = #{merchantId}
              AND version = #{expectedVersion}
            """)
    int updateCaseOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("decisionReason") String decisionReason,
            @Param("returnCarrier") String returnCarrier,
            @Param("returnTracking") String returnTracking,
            @Param("reviewDeadline") LocalDateTime reviewDeadline,
            @Param("expectedVersion") long expectedVersion);

    /** 清理指定售后单的全部商品行（命中 PRIMARY）。 */
    @Delete("""
            DELETE FROM after_sales_line
            WHERE case_id = #{caseId}
            """)
    int deleteLinesByCaseId(@Param("caseId") String caseId);

    /** 清理指定售后单的全部凭证关联（命中 PRIMARY）。 */
    @Delete("""
            DELETE FROM after_sales_evidence
            WHERE case_id = #{caseId}
            """)
    int deleteEvidencesByCaseId(@Param("caseId") String caseId);

    /** 清理指定售后单的全部时间线记录（命中 uk_after_sales_timeline_seq）。 */
    @Delete("""
            DELETE FROM after_sales_timeline
            WHERE case_id = #{caseId}
            """)
    int deleteTimelineByCaseId(@Param("caseId") String caseId);
}
