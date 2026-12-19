package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;

/** 买家云端收货地址值对象（手机号仅在领域内存与响应边界明文呈现，落库必须使用 AES-256-GCM + AAD 密文）。 */
public record BuyerAddress(
        String id,
        long version,
        String ownerId,
        String receiver,
        String phone,
        String address,
        boolean isDefault,
        Instant createdAt,
        Instant updatedAt) {

    public static final int MAX_ADDRESSES_PER_BUYER = 12;

    public BuyerAddress {
        id = Checks.text(id, "ADDRESS_ID", 80);
        ownerId = Checks.text(ownerId, "OWNER_ID", 80);
        receiver = Checks.text(receiver, "RECEIVER", 80);
        phone = Checks.text(phone, "PHONE", 40);
        require(Delivery.isValidContactPhone(phone), CommonErrorCode.INVALID_PHONE);
        address = Checks.text(address, "ADDRESS", 500);
        if (version < 0) {
            throw new IllegalArgumentException("version must be >= 0");
        }
    }
}
