package com.yifulu.market.infrastructure.adapter.port.logistics;

import java.util.Locale;

/** 沙箱物流轨迹与电子面单共用的承运商名称及收货城市格式化辅助。 */
final class SimulatedLogisticsFormat {
    private SimulatedLogisticsFormat() {
    }

    static String carrierDisplayName(String code) {
        if (code == null || code.isBlank())
            return "标准快运";
        return switch (code.strip().toUpperCase(Locale.ROOT)) {
            case "SF" -> "顺丰速运";
            case "ZTO" -> "中通快递";
            case "YTO" -> "圆通速递";
            case "STO" -> "申通快递";
            case "YD" -> "韵达快递";
            case "JTSD" -> "极兔速递";
            case "JD" -> "京东物流";
            case "DBL" -> "德邦快递";
            case "EMS" -> "中国邮政EMS";
            case "KYE" -> "跨越速运";
            case "ANE" -> "安能物流";
            default -> code.strip();
        };
    }

    static String extractCityOrRegion(String address) {
        if (address == null || address.isBlank())
            return "目的城市";
        String clean = address.strip();
        int cityIndex = clean.indexOf('市');
        if (cityIndex > 0 && cityIndex <= 12)
            return clean.substring(0, cityIndex + 1);
        return clean.length() > 8 ? clean.substring(0, 8) : clean;
    }
}
