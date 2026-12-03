package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** 订单保存交付地址与自提网点快照，后续网点修改或停用不影响历史订单。具体收货地址不返回公开商品目录。 */
public record Delivery(
        DeliveryMethod method,
        String receiver,
        String phone,
        String address,
        String pickupPointId,
        String pickupPointName,
        String pickupPointPhone,
        String pickupPointHours) {
    public Delivery {
        require(method != null, CommonErrorCode.INVALID_DELIVERY);
        receiver = Checks.text(receiver, "RECEIVER", 80);
        phone = Checks.text(phone, "PHONE", 40);
        pickupPointId = optionalText(pickupPointId, "PICKUP_POINT_ID", 80);
        pickupPointName = optionalText(pickupPointName, "PICKUP_POINT_NAME", 80);
        pickupPointPhone = optionalText(pickupPointPhone, "PICKUP_POINT_PHONE", 40);
        pickupPointHours = optionalText(pickupPointHours, "PICKUP_POINT_HOURS", 120);
        if (method == DeliveryMethod.SHIP) {
            require(pickupPointId.isEmpty() && pickupPointName.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
            address = Checks.text(address, "ADDRESS", 500);
        } else {
            address = optionalText(address, "ADDRESS", 500);
        }
    }

    public Delivery(String method, String receiver, String phone, String address,
            String pickupPointId, String pickupPointName, String pickupPointPhone, String pickupPointHours) {
        this(DeliveryMethod.parse(method), receiver, phone, address, pickupPointId, pickupPointName, pickupPointPhone,
                pickupPointHours);
    }

    public Delivery(DeliveryMethod method, String receiver, String phone, String address) {
        this(method, receiver, phone, address, "", "", "", "");
    }

    public Delivery(String method, String receiver, String phone, String address) {
        this(DeliveryMethod.parse(method), receiver, phone, address, "", "", "", "");
    }

    public Delivery(DeliveryMethod method, String receiver, String phone, String address, String pickupPointId) {
        this(method, receiver, phone, address, pickupPointId, "", "", "");
    }

    public Delivery(String method, String receiver, String phone, String address, String pickupPointId) {
        this(DeliveryMethod.parse(method), receiver, phone, address, pickupPointId, "", "", "");
    }

    private static String optionalText(String value, String field, int max) {
        if (value == null || value.isBlank()) {
            return "";
        }
        return Checks.text(value, field, max);
    }
}
