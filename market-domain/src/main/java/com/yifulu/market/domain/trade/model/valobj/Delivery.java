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
    private static final int MIN_PHONE_DIGITS = 7;
    private static final ThreadLocal<Boolean> MASKED_READ_CONSTRUCTION = new ThreadLocal<>();

    public Delivery {
        require(method != null, CommonErrorCode.INVALID_DELIVERY);
        receiver = Checks.text(receiver, "RECEIVER", 80);
        phone = Checks.text(phone, "PHONE", 40);
        if (!Boolean.TRUE.equals(MASKED_READ_CONSTRUCTION.get())) {
            require(isValidContactPhone(phone), CommonErrorCode.INVALID_PHONE);
        }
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

    /** 统一联系电话格式校验（对齐 #474 / #554）：仅允许 ASCII 数字、+、-、(、) 与空格，且至少 7 位数字。 */
    public static boolean isValidContactPhone(String phone) {
        if (phone == null || phone.length() < MIN_PHONE_DIGITS || phone.length() > 40) {
            return false;
        }
        int digits = 0;
        for (int i = 0; i < phone.length(); i++) {
            char ch = phone.charAt(i);
            if (ch >= '0' && ch <= '9') {
                digits++;
            } else if (ch != '+' && ch != '-' && ch != '(' && ch != ')' && ch != ' ') {
                return false;
            }
        }
        return digits >= MIN_PHONE_DIGITS;
    }

    /** 构造读侧 PII 脱敏副本（供脱敏视图携带 {@code 138****5678} / {@code ***}，不放宽外部下单手机号格式校验）。 */
    public Delivery withMaskedPii(String maskedReceiver, String maskedPhone, String maskedAddress) {
        Boolean previous = MASKED_READ_CONSTRUCTION.get();
        MASKED_READ_CONSTRUCTION.set(Boolean.TRUE);
        try {
            return new Delivery(
                    method,
                    maskedReceiver,
                    maskedPhone,
                    maskedAddress,
                    pickupPointId,
                    pickupPointName,
                    pickupPointPhone,
                    pickupPointHours);
        } finally {
            if (previous == null) {
                MASKED_READ_CONSTRUCTION.remove();
            } else {
                MASKED_READ_CONSTRUCTION.set(previous);
            }
        }
    }

    private static String optionalText(String value, String field, int max) {
        if (value == null || value.isBlank()) {
            return "";
        }
        return Checks.text(value, field, max);
    }
}
