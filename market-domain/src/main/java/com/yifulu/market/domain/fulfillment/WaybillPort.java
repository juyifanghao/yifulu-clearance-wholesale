package com.yifulu.market.domain.fulfillment;

/** 公司仓电子面单下单端口；待确定快递与面单账户后在基础设施层实现。 */
public interface WaybillPort {
    record WaybillRequest(String orderId, String senderName, String senderPhone, String senderAddress,
                          String receiverName, String receiverPhone, String receiverAddress,
                          String carrierCode, String itemSummary) {}
    record WaybillResult(String carrier, String carrierCode, String trackingNo, String labelReference) {}
    WaybillResult createWaybill(WaybillRequest request);
}
