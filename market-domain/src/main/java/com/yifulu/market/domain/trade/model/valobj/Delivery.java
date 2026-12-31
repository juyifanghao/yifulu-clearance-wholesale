package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.types.Checks;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 订单保存交付地址与自提网点快照，后续网点修改或停用不影响历史订单。具体收货地址不返回公开商品目录。 */
public final class Delivery {
    private static final int MIN_PHONE_DIGITS = 7;

    private final DeliveryMethod method;
    private final String receiver;
    private final String phone;
    private final String address;
    private final String pickupPointId;
    private final String pickupPointName;
    private final String pickupPointPhone;
    private final String pickupPointHours;

    public Delivery(
            DeliveryMethod method,
            String receiver,
            String phone,
            String address,
            String pickupPointId,
            String pickupPointName,
            String pickupPointPhone,
            String pickupPointHours) {
        this(method, receiver, phone, address, pickupPointId, pickupPointName, pickupPointPhone, pickupPointHours,
                false);
    }

    private Delivery(
            DeliveryMethod method,
            String receiver,
            String phone,
            String address,
            String pickupPointId,
            String pickupPointName,
            String pickupPointPhone,
            String pickupPointHours,
            boolean masked) {
        require(method != null, CommonErrorCode.INVALID_DELIVERY);
        String normalizedReceiver = Checks.text(receiver, "RECEIVER", 80);
        String normalizedPhone = Checks.text(phone, "PHONE", 40);
        if (!masked) {
            require(isValidContactPhone(normalizedPhone), CommonErrorCode.INVALID_PHONE);
        }
        String normalizedPickupPointId = optionalText(pickupPointId, "PICKUP_POINT_ID", 80);
        String normalizedPickupPointName = optionalText(pickupPointName, "PICKUP_POINT_NAME", 80);
        String normalizedPickupPointPhone = optionalText(pickupPointPhone, "PICKUP_POINT_PHONE", 40);
        String normalizedPickupPointHours = optionalText(pickupPointHours, "PICKUP_POINT_HOURS", 120);
        String normalizedAddress;
        if (method == DeliveryMethod.SHIP) {
            require(normalizedPickupPointId.isEmpty() && normalizedPickupPointName.isEmpty(),
                    CommonErrorCode.INVALID_DELIVERY);
            normalizedAddress = Checks.text(address, "ADDRESS", 500);
        } else {
            normalizedAddress = optionalText(address, "ADDRESS", 500);
        }
        this.method = method;
        this.receiver = normalizedReceiver;
        this.phone = normalizedPhone;
        this.address = normalizedAddress;
        this.pickupPointId = normalizedPickupPointId;
        this.pickupPointName = normalizedPickupPointName;
        this.pickupPointPhone = normalizedPickupPointPhone;
        this.pickupPointHours = normalizedPickupPointHours;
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

    public DeliveryMethod method() {
        return method;
    }

    public String receiver() {
        return receiver;
    }

    public String phone() {
        return phone;
    }

    public String address() {
        return address;
    }

    public String pickupPointId() {
        return pickupPointId;
    }

    public String pickupPointName() {
        return pickupPointName;
    }

    public String pickupPointPhone() {
        return pickupPointPhone;
    }

    public String pickupPointHours() {
        return pickupPointHours;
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
        return new Delivery(
                method,
                maskedReceiver,
                maskedPhone,
                maskedAddress,
                pickupPointId,
                pickupPointName,
                pickupPointPhone,
                pickupPointHours,
                true);
    }

    private static String optionalText(String value, String field, int max) {
        if (value == null || value.isBlank()) {
            return "";
        }
        return Checks.text(value, field, max);
    }

    @Override
    public boolean equals(Object obj) {
        if (this == obj) {
            return true;
        }
        if (!(obj instanceof Delivery other)) {
            return false;
        }
        return method == other.method
                && Objects.equals(receiver, other.receiver)
                && Objects.equals(phone, other.phone)
                && Objects.equals(address, other.address)
                && Objects.equals(pickupPointId, other.pickupPointId)
                && Objects.equals(pickupPointName, other.pickupPointName)
                && Objects.equals(pickupPointPhone, other.pickupPointPhone)
                && Objects.equals(pickupPointHours, other.pickupPointHours);
    }

    @Override
    public int hashCode() {
        return Objects.hash(
                method,
                receiver,
                phone,
                address,
                pickupPointId,
                pickupPointName,
                pickupPointPhone,
                pickupPointHours);
    }

    @Override
    public String toString() {
        return "Delivery["
                + "method=" + method
                + ", receiver=" + receiver
                + ", phone=" + phone
                + ", address=" + address
                + ", pickupPointId=" + pickupPointId
                + ", pickupPointName=" + pickupPointName
                + ", pickupPointPhone=" + pickupPointPhone
                + ", pickupPointHours=" + pickupPointHours
                + ']';
    }
}
