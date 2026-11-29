package com.yifulu.market.domain.fulfillment.adapter.port;

import java.time.Instant;

/**
 * 微信小程序发货信息录入端口（wxa/sec/order/upload_shipping_info）。
 * 仅在真实微信支付 + 配置小程序凭证且显式开启开关时执行外呼；未配置时必须 fail-closed。
 */
public interface WechatShippingPort {
    boolean configured();

    default boolean simulator() {
        return false;
    }

    UploadResult upload(UploadCommand command);

    record UploadCommand(
            String orderId,
            String shipmentId,
            String transactionId,
            String payerOpenId,
            int logisticsType,
            String expressCompany,
            String trackingNo,
            String itemDesc,
            String receiverContact,
            boolean allDelivered,
            boolean splitDelivery,
            Instant uploadTime) {
        public UploadCommand(
                String orderId,
                String shipmentId,
                String transactionId,
                String payerOpenId,
                int logisticsType,
                String expressCompany,
                String trackingNo,
                String itemDesc,
                String receiverContact,
                boolean allDelivered,
                Instant uploadTime) {
            this(orderId, shipmentId, transactionId, payerOpenId, logisticsType, expressCompany, trackingNo, itemDesc,
                    receiverContact, allDelivered, !allDelivered, uploadTime);
        }
    }

    record UploadResult(boolean accepted, int errCode, String errMsg, String providerTraceId) {}
}
