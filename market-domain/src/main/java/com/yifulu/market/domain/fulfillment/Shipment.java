package com.yifulu.market.domain.fulfillment;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public record Shipment(String id,long version,String ownerId,String merchantId,String orderId,String method,
                        Map<String,Integer> quantities,Map<String,Integer> received,String carrier,String trackingNo,
                        String pickupLocation,Instant pickupExpiresAt,String pickupHash,String state) implements Aggregate {
    public record Receipt(Shipment shipment,Map<String,Integer> delta){}
    public Shipment{quantities=Map.copyOf(quantities);received=Map.copyOf(received);require(!quantities.isEmpty(),"EMPTY_SHIPMENT");quantities.values().forEach(Checks::qty);}
    /** 接口使用累计值而非增量。重复同值是无变化，减少累计值拒绝。 */
    public Receipt receive(Map<String,Integer> cumulative){
        require(method.equals("SHIP"),"PICKUP_REQUIRES_HANDOVER");require(!cumulative.isEmpty(),"EMPTY_RECEIPT");var next=new TreeMap<>(received);var delta=new TreeMap<String,Integer>();
        cumulative.forEach((line,qty)->{require(quantities.containsKey(line),"INVALID_SHIPMENT_LINE");int old=received.getOrDefault(line,0);require(qty>=old&&qty<=quantities.get(line),"INVALID_RECEIPT_QUANTITY");next.put(line,qty);delta.put(line,qty-old);});
        if(delta.values().stream().allMatch(x->x==0))return new Receipt(this,delta);
        boolean done=quantities.entrySet().stream().allMatch(e->next.getOrDefault(e.getKey(),0).equals(e.getValue()));
        return new Receipt(new Shipment(id,version+1,ownerId,merchantId,orderId,method,quantities,next,carrier,trackingNo,pickupLocation,pickupExpiresAt,pickupHash,done?"RECEIVED":"PARTIALLY_RECEIVED"),delta);
    }
    public Shipment handover(String hash,Instant now){
        require(method.equals("PICKUP")&&state.equals("READY"),"PICKUP_ALREADY_USED_OR_UNAVAILABLE");require(now.isBefore(pickupExpiresAt),"PICKUP_CODE_EXPIRED");
        require(java.security.MessageDigest.isEqual(pickupHash.getBytes(java.nio.charset.StandardCharsets.UTF_8),hash.getBytes(java.nio.charset.StandardCharsets.UTF_8)),"INVALID_PICKUP_CODE");
        return new Shipment(id,version+1,ownerId,merchantId,orderId,method,quantities,quantities,carrier,trackingNo,pickupLocation,pickupExpiresAt,pickupHash,"RECEIVED");
    }
}
