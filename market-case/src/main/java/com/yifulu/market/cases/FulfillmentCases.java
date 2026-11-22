package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.fulfillment.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class FulfillmentCases {
    private final CaseSupport s;public FulfillmentCases(CaseSupport s){this.s=s;}
    public Shipment ship(Actor a,String key,Commands.Ship c){return s.write(a,"CreateShipment",key,c,Shipment.class,tx->s.merchant(tx,a,tx.get(TradeOrder.class,c.orderId()).merchantId(),"merchant.order.ship"),tx->{
        var order=tx.get(TradeOrder.class,c.orderId());var next=order.ship(c.quantities());String id=s.id("ship"),method=order.delivery().method();String hash="";
        String carrier=c.carrier(),trackingNo=c.trackingNo(),pickupLocation=c.pickupLocation();
        if(method.equals("SHIP")){carrier=Checks.text(carrier,"CARRIER",80);trackingNo=Checks.text(trackingNo,"TRACKING",100);}
        else{
            String requestedLocation=pickupLocation==null?"":pickupLocation.strip();
            boolean useSnapped=requestedLocation.isEmpty()||(requestedLocation.equals("默认仓 · 自提区")&&!order.delivery().pickupPointId().isBlank());
            if(useSnapped){
                String snapped=!order.delivery().pickupPointName().isBlank()?order.delivery().pickupPointName()+" · "+order.delivery().address():order.delivery().address();
                pickupLocation=Checks.text(snapped,"PICKUP_LOCATION",500);
            }else pickupLocation=Checks.text(requestedLocation,"PICKUP_LOCATION",500);
            require(c.pickupExpiresAt()!=null&&c.pickupExpiresAt().isAfter(s.now()),"INVALID_PICKUP_EXPIRY");
            hash=s.security.hash(s.security.pickupCode(id));
        }
        var shipment=new Shipment(id,0,order.ownerId(),order.merchantId(),order.id(),method,c.quantities(),Map.of(),carrier,trackingNo,pickupLocation,c.pickupExpiresAt(),hash,method.equals("SHIP")?"SHIPPED":"READY");
        tx.save(shipment,-1);tx.save(next,order.version());s.emit(tx,a,method.equals("SHIP")?"GoodsShipped":"PickupPrepared",shipment);return shipment;
    });}
    public Shipment receive(Actor a,String key,Commands.Receive c){return s.write(a,"ConfirmGoodsReceipt",key,c,Shipment.class,tx->s.owner(a,tx.get(Shipment.class,c.shipmentId())),tx->{var old=tx.get(Shipment.class,c.shipmentId());var result=old.receive(c.cumulative());if(result.shipment()==old)return old;var order=tx.get(TradeOrder.class,old.orderId());var next=order.receiveDelta(result.delta());tx.save(next,order.version());tx.save(result.shipment(),old.version());s.emit(tx,a,"GoodsReceived",result.shipment());return result.shipment();});}
    public String pickupCode(Actor a,String shipmentId){return s.uow.readOnly(tx->{s.user(tx,a);var shipment=tx.get(Shipment.class,shipmentId);s.owner(a,shipment);require(shipment.method().equals("PICKUP")&&shipment.state().equals("READY")&&s.now().isBefore(shipment.pickupExpiresAt()),"PICKUP_CODE_UNAVAILABLE");return s.security.pickupCode(shipment.id());});}
    public Shipment pickup(Actor a,String key,Commands.Pickup c){return s.write(a,"VerifyPickupCode",key,new Commands.Pickup(c.shipmentId(),s.security.hash(c.code())),Shipment.class,tx->s.merchant(tx,a,tx.get(Shipment.class,c.shipmentId()).merchantId(),"merchant.pickup.verify"),tx->{var old=tx.get(Shipment.class,c.shipmentId());var order=tx.get(TradeOrder.class,old.orderId());require(order.refundBudget().held()==0,"AFTERSALES_BLOCKS_HANDOVER");var next=old.handover(s.security.hash(c.code()),s.now());var completed=order.receiveDelta(old.quantities());tx.save(next,old.version());tx.save(completed,order.version());s.emit(tx,a,"GoodsHandedOver",next);s.emit(tx,a,"GoodsReceived",next);return next;});}
}
