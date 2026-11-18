package com.yifulu.market.domain.trade;
import com.yifulu.market.domain.shared.*;
import java.time.Instant;
import java.util.*;
/** 已持久化的短期结算快照。不是锁货，提交时必须复核所有绑定版本。 */
public record CheckoutQuote(String id,long version,String ownerId,String merchantId,String scene,List<OrderLine> lines,
                            Delivery delivery,long goodsCents,long freightCents,long totalCents,
                            Map<String,Long> boundVersions,String payeeRef,Instant expiresAt) implements Aggregate {
    public CheckoutQuote{lines=List.copyOf(lines);boundVersions=Collections.unmodifiableMap(new TreeMap<>(boundVersions));}
}
