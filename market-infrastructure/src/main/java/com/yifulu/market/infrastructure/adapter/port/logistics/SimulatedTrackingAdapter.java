package com.yifulu.market.infrastructure.adapter.port.logistics;

import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;

/** 沙箱模拟物流轨迹适配器（明确返回 provider=SIMULATOR，LIVE_MODE=true 严格禁止启动）。 */
final class SimulatedTrackingAdapter implements LogisticsTrackingPort {
    private final Clock clock;

    SimulatedTrackingAdapter(Clock clock) {
        this.clock = clock != null ? clock : Clock.systemUTC();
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
    public TrackingResult query(String carrierCode, String trackingNo, String receiverPhoneTail) {
        return queryShipment(carrierCode, trackingNo, receiverPhoneTail, "收货城市", null, false);
    }

    @Override
    public TrackingResult queryShipment(
            String carrierCode,
            String trackingNo,
            String receiverPhoneTail,
            String receiverAddress,
            Instant shippedAt,
            boolean received) {
        Instant now = clock.instant();
        Instant collectedAt = shippedAt != null && shippedAt.isBefore(now)
                ? shippedAt
                : now.minus(Duration.ofHours(6));
        Instant dispatchedAt = collectedAt.plus(Duration.ofMinutes(25)).isBefore(now)
                ? collectedAt.plus(Duration.ofMinutes(25))
                : now.minus(Duration.ofMinutes(15));
        Instant sortedAt = collectedAt.plus(Duration.ofMinutes(95)).isBefore(now)
                ? collectedAt.plus(Duration.ofMinutes(95))
                : now.minus(Duration.ofMinutes(8));
        Instant deliveringAt = now.minus(Duration.ofMinutes(3));

        String carrierName = SimulatedLogisticsFormat.carrierDisplayName(carrierCode);
        String dest = SimulatedLogisticsFormat.extractCityOrRegion(receiverAddress);
        String tail = (receiverPhoneTail == null || receiverPhoneTail.isBlank()) ? "****" : receiverPhoneTail;

        var events = new ArrayList<TrackingEvent>();
        if (received) {
            events.add(new TrackingEvent(
                    now,
                    "DELIVERED",
                    "[模拟沙箱] 快件已由收货人签收完成（感谢使用" + carrierName + "沙箱联调通道，非真实快递网点记录）",
                    dest + "签收台"));
        }
        events.add(new TrackingEvent(
                deliveringAt,
                "OUT_FOR_DELIVERY",
                "[模拟沙箱] 【" + dest + "营业部】模拟派件员正在派送中（收件手机尾号 " + tail + "，沙箱联调轨迹）",
                dest + "营业部"));
        events.add(new TrackingEvent(
                sortedAt,
                "IN_TRANSIT",
                "[模拟沙箱] 快件已到达【" + dest + "智能分拨中心】，完成自动化矩阵分拣扫描",
                dest + "分拨中心"));
        events.add(new TrackingEvent(
                dispatchedAt,
                "IN_TRANSIT",
                "[模拟沙箱] 快件已从产业带集散枢纽装车发出，正发往【" + dest + "】方向",
                "华东产业带集散中心"));
        events.add(new TrackingEvent(
                collectedAt,
                "COLLECTED",
                "[模拟沙箱] " + carrierName + "已揽收快件（单号 " + (trackingNo == null ? "" : trackingNo) + "）",
                "源头仓揽收点"));

        String normalizedCode = carrierCode == null || carrierCode.isBlank() ? "SIM" : carrierCode.strip();
        return new TrackingResult(
                "SIMULATOR",
                normalizedCode,
                trackingNo == null ? "" : trackingNo,
                received ? "DELIVERED" : "OUT_FOR_DELIVERY",
                events,
                now);
    }
}
