package com.yifulu.market.domain.aftersales;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.trade.RefundBudget;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public record AfterSalesCase(String id,long version,String ownerId,String merchantId,String orderId,String type,
                             RefundBudget.Allocation allocation,String reason,List<String> evidenceIds,
                             String state,String decisionReason,String returnCarrier,String returnTracking,
                             Instant createdAt,Instant reviewDeadline) implements Aggregate {
    public AfterSalesCase{require(Set.of("REFUND_ONLY","RETURN_REFUND").contains(type),"INVALID_AFTERSALES_TYPE");Checks.text(reason,"AFTERSALES_REASON",1000);evidenceIds=List.copyOf(evidenceIds);require(!evidenceIds.isEmpty()&&evidenceIds.size()<=8,"EVIDENCE_REQUIRED");}
    private AfterSalesCase copy(String status,String note,String carrier,String tracking){return new AfterSalesCase(id,version+1,ownerId,merchantId,orderId,type,allocation,reason,evidenceIds,status,note,carrier,tracking,createdAt,reviewDeadline);}
    public AfterSalesCase review(boolean approved,String note,Instant appealDeadline){require(state.equals("APPLIED")||state.equals("DISPUTED"),"INVALID_AFTERSALES_STATE");Checks.text(note,"DECISION_REASON",1000);return new AfterSalesCase(id,version+1,ownerId,merchantId,orderId,type,allocation,reason,evidenceIds,approved?(type.equals("RETURN_REFUND")?"RETURN_REQUIRED":"APPROVED"):"REJECTED",note,returnCarrier,returnTracking,createdAt,approved?reviewDeadline:appealDeadline);}
    public AfterSalesCase dispute(String note){require(state.equals("REJECTED"),"INVALID_AFTERSALES_STATE");Checks.text(note,"DISPUTE_REASON",1000);return copy("DISPUTED",note,returnCarrier,returnTracking);}
    public AfterSalesCase returnGoods(String carrier,String tracking){require(state.equals("RETURN_REQUIRED"),"INVALID_AFTERSALES_STATE");Checks.text(carrier,"CARRIER",80);Checks.text(tracking,"TRACKING",100);return copy("RETURN_IN_TRANSIT",decisionReason,carrier,tracking);}
    public AfterSalesCase inspectReturn(String note){require(state.equals("RETURN_IN_TRANSIT"),"INVALID_AFTERSALES_STATE");Checks.text(note,"INSPECTION",1000);return copy("APPROVED",note,returnCarrier,returnTracking);}
    public AfterSalesCase refundRequested(){require(state.equals("APPROVED"),"AFTERSALES_NOT_APPROVED");return copy("REFUNDING",decisionReason,returnCarrier,returnTracking);}
    public AfterSalesCase refunded(){require(state.equals("REFUNDING"),"INVALID_AFTERSALES_STATE");return copy("REFUNDED",decisionReason,returnCarrier,returnTracking);}
    public AfterSalesCase withdraw(){require(Set.of("APPLIED","REJECTED","DISPUTED").contains(state),"AFTERSALES_CANNOT_WITHDRAW");return copy("CLOSED",decisionReason,returnCarrier,returnTracking);}
}
