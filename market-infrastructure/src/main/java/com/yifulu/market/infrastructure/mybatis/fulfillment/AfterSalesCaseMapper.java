package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 售后工单主表（{@code after_sales_case}）与商品行子表（{@code after_sales_line}）受控 MyBatis Mapper。 */
public interface AfterSalesCaseMapper {

    /** 按售后单主键点查（命中 PRIMARY）。 */
    AfterSalesCaseRow selectById(@Param("id") String id);

    /** 按售后单主键悲观当前读锁定（命中 PRIMARY）。 */
    AfterSalesCaseRow selectByIdForUpdate(@Param("id") String id);

    /** 按售后单主键与所属商家联合点查（命中 PRIMARY）。 */
    AfterSalesCaseRow selectByIdAndMerchantId(@Param("id") String id, @Param("merchantId") String merchantId);

    /** 按售后单主键与买方用户联合点查（命中 PRIMARY）。 */
    AfterSalesCaseRow selectByIdAndOwnerId(@Param("id") String id, @Param("ownerId") String ownerId);

    /** 按订单 ID 查询全部关联售后工单（命中 ix_after_sales_order）。 */
    List<AfterSalesCaseRow> selectByOrderId(@Param("orderId") String orderId);

    /** 商家视角指定状态首页查询（命中 ix_after_sales_merchant_state_created）。 */
    List<AfterSalesCaseRow> selectByMerchantAndStateFirstPage(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 商家视角指定状态游标翻页（命中 ix_after_sales_merchant_state_created）。 */
    List<AfterSalesCaseRow> selectByMerchantAndStateAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 商家视角全状态首页查询（命中 ix_after_sales_merchant_state_created 前缀）。 */
    List<AfterSalesCaseRow> selectByMerchantAllStatesFirstPage(
            @Param("merchantId") String merchantId, @Param("limit") int limit);

    /** 商家视角全状态游标翻页（命中 ix_after_sales_merchant_state_created 前缀）。 */
    List<AfterSalesCaseRow> selectByMerchantAllStatesAfterCursor(
            @Param("merchantId") String merchantId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角指定状态首页查询（命中 ix_after_sales_owner_state_created）。 */
    List<AfterSalesCaseRow> selectByOwnerAndStateFirstPage(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("limit") int limit);

    /** 买家视角指定状态游标翻页（命中 ix_after_sales_owner_state_created）。 */
    List<AfterSalesCaseRow> selectByOwnerAndStateAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("state") String state,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 买家视角全状态首页查询（命中 ix_after_sales_owner_state_created 前缀）。 */
    List<AfterSalesCaseRow> selectByOwnerAllStatesFirstPage(
            @Param("ownerId") String ownerId, @Param("limit") int limit);

    /** 买家视角全状态游标翻页（命中 ix_after_sales_owner_state_created 前缀）。 */
    List<AfterSalesCaseRow> selectByOwnerAllStatesAfterCursor(
            @Param("ownerId") String ownerId,
            @Param("cursorCreatedAt") LocalDateTime cursorCreatedAt,
            @Param("cursorId") String cursorId,
            @Param("limit") int limit);

    /** 严格小于当前时间的超时售后工单扫描（命中 ix_after_sales_state_deadline）。 */
    List<AfterSalesCaseRow> selectDueForTimeout(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);

    /** P1-5：仅查已达超时截止线的售后单主键（覆盖命中 ix_after_sales_state_deadline，支持 keyset 游标防饥饿）。 */
    List<String> selectDueTimeoutIds(
            @Param("state") String state,
            @Param("now") LocalDateTime now,
            @Param("afterTime") LocalDateTime afterTime,
            @Param("afterId") String afterId,
            @Param("limit") int limit);

    /** 查询售后商品行明细（命中 PRIMARY）。 */
    List<AfterSalesLineRow> selectLinesByCaseId(@Param("caseId") String caseId);

    /** 悲观当前读锁定售后商品行明细（命中 PRIMARY）。 */
    List<AfterSalesLineRow> selectLinesByCaseIdForUpdate(@Param("caseId") String caseId);

    /** 批量查询售后商品行明细，消除 N+1（命中 PRIMARY）。 */
    List<AfterSalesLineRow> selectLinesByCaseIds(@Param("caseIds") List<String> caseIds);

    /** 写入售后工单主表记录。 */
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
            @Param("evidenceIdsJson") String evidenceIdsJson,
            @Param("timelineJson") String timelineJson,
            @Param("state") String state,
            @Param("decisionReason") String decisionReason,
            @Param("returnCarrier") String returnCarrier,
            @Param("returnTracking") String returnTracking,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("reviewDeadline") LocalDateTime reviewDeadline,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("resolutionMode") String resolutionMode,
            @Param("counterAmountsJson") String counterAmountsJson,
            @Param("assetClaimsJson") String assetClaimsJson);

    /** 写入售后商品行明细。 */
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

    /** 基于主键、所属商家与显式版本号执行乐观锁更新（命中 PRIMARY）。 */
    int updateCaseOptimistic(
            @Param("id") String id,
            @Param("merchantId") String merchantId,
            @Param("totalRefundCents") long totalRefundCents,
            @Param("evidenceIdsJson") String evidenceIdsJson,
            @Param("timelineJson") String timelineJson,
            @Param("state") String state,
            @Param("decisionReason") String decisionReason,
            @Param("returnCarrier") String returnCarrier,
            @Param("returnTracking") String returnTracking,
            @Param("reviewDeadline") LocalDateTime reviewDeadline,
            @Param("counterAmountsJson") String counterAmountsJson,
            @Param("assetClaimsJson") String assetClaimsJson,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键增量更新单条售后商品行（命中 PRIMARY (case_id, line_id)）。 */
    int updateLine(
            @Param("caseId") String caseId,
            @Param("lineId") String lineId,
            @Param("quantity") int quantity,
            @Param("amountCents") long amountCents,
            @Param("unshippedQty") int unshippedQty,
            @Param("postReceiptQty") int postReceiptQty,
            @Param("inTransitQty") int inTransitQty,
            @Param("targetShipmentId") String targetShipmentId,
            @Param("settledUnshippedQty") int settledUnshippedQty);

    /** 按复合主键删除单条被移除的售后商品行（命中 PRIMARY (case_id, line_id)）。 */
    int deleteLine(@Param("caseId") String caseId, @Param("lineId") String lineId);
}
