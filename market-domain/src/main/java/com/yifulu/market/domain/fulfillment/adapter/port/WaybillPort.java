package com.yifulu.market.domain.fulfillment.adapter.port;

/** 电子面单打单/取消适配端口（默认未配置 fail-closed；后续接入快递100/快递鸟/顺丰/云打印时实现）。 */
public interface WaybillPort {
    String providerName();

    boolean configured();

    WaybillResult create(WaybillRequest request);

    default WaybillResult create(WaybillRequest request, String requestReference) {
        return create(request);
    }

    void cancel(String waybillId, String reason);

    record WaybillRequest(
            String merchantId,
            String orderId,
            String carrierCode,
            String senderName,
            String senderPhone,
            String senderAddress,
            String receiverName,
            String receiverPhone,
            String receiverAddress,
            String itemSummary) {}

    record WaybillResult(String provider, String waybillId, String carrierCode, String trackingNo,
            String printPayload) {}
}
