package com.yifulu.market.infrastructure.adapter.port.logistics;

import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.Codec;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;

/** 沙箱模拟电子面单取号与热敏面单预览适配器（LIVE_MODE=true 严格禁止启动）。 */
final class SimulatedWaybillAdapter implements WaybillPort {
    private final Codec codec;
    private final AtomicLong seq = new AtomicLong(1000L);

    SimulatedWaybillAdapter(Codec codec) {
        this.codec = codec;
    }

    @Override
    public String providerName() {
        return "SIMULATOR";
    }

    @Override
    public boolean configured() {
        return true;
    }

    @Override
    public WaybillResult create(WaybillRequest request) {
        String rawCode = request.carrierCode() == null || request.carrierCode().isBlank()
                ? "ZTO"
                : request.carrierCode().strip().toUpperCase(Locale.ROOT);
        String prefix = switch (rawCode) {
            case "SF" -> "SF1688";
            case "ZTO" -> "ZTO753";
            case "YTO" -> "YT882";
            case "STO" -> "STO773";
            case "YD" -> "YD431";
            case "JD" -> "JDVA9";
            case "JTSD" -> "JT520";
            case "DBL" -> "DPK36";
            case "EMS" -> "EMS11";
            default -> "SIM88";
        };
        long sequence = seq.incrementAndGet();
        int hash = Math.abs(Objects.hash(request.orderId(), rawCode, sequence)) % 900000 + 100000;
        String trackingNo = prefix + hash + (sequence % 100);
        String waybillId = "wb_sim_" + rawCode.toLowerCase(Locale.ROOT) + "_" + hash + "_" + sequence;
        String dest = SimulatedLogisticsFormat.extractCityOrRegion(request.receiverAddress());
        String routingCode = Math.abs(dest.hashCode() % 899 + 100) + "-" + rawCode + "-0" + ((sequence % 8) + 1);

        var label = new LinkedHashMap<String, Object>();
        label.put("sandbox", true);
        label.put("watermark", "模拟电子面单 · 仅供沙箱联调（非真实快递凭证）");
        label.put("carrierCode", rawCode);
        label.put("carrierName", SimulatedLogisticsFormat.carrierDisplayName(rawCode));
        label.put("trackingNo", trackingNo);
        label.put("routingCode", routingCode);
        label.put("senderName", request.senderName() == null ? "" : request.senderName());
        label.put("senderPhone", request.senderPhone() == null ? "" : request.senderPhone());
        label.put("senderAddress", request.senderAddress() == null ? "" : request.senderAddress());
        label.put("receiverName", request.receiverName() == null ? "" : request.receiverName());
        label.put("receiverPhone", request.receiverPhone() == null ? "" : request.receiverPhone());
        label.put("receiverAddress", request.receiverAddress() == null ? "" : request.receiverAddress());
        label.put("itemSummary", request.itemSummary() == null ? "" : request.itemSummary());
        return new WaybillResult("SIMULATOR", waybillId, rawCode, trackingNo, codec.encode(label));
    }

    @Override
    public void cancel(String waybillId, String reason) {
        Checks.text(waybillId, "WAYBILL_ID", 100);
    }
}
