package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.wholesale.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.cart.*;
import com.yifulu.market.domain.quotation.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.fulfillment.*;
import com.yifulu.market.domain.aftersales.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 页面读模型不作为下单的可信写入事实。分页 cursor 必须继续，不伪称一次返回全量。 */
public final class QueryCases {
    public record Page(List<?> items,String nextCursor){public Page{items=List.copyOf(items);}}
    private final CaseSupport s;public QueryCases(CaseSupport s){this.s=s;}
    public Map<String,Object> me(Actor a){return s.uow.transact(tx->{var user=s.user(tx,a);var merchants=new ArrayList<Map<String,Object>>();String cursor=null;do{var page=tx.query(Merchant.class,new Repository.Query(null,null,null,cursor,100));for(var m:page)if(m.ownerId().equals(a.userId())||m.members().containsKey(a.userId()))merchants.add(Map.of("id",m.id(),"name",m.legalName(),"state",m.state(),"owner",m.ownerId().equals(a.userId()),"roles",m.members().getOrDefault(a.userId(),Set.of()),"permissions",m.permissions(a.userId())));cursor=page.size()==100?page.get(page.size()-1).id():null;}while(cursor!=null);return Map.of("id",user.id(),"login",user.login(),"platformRoles",user.platformRoles(),"permissions",user.permissions(),"merchants",merchants);});}
    public Page catalog(String scene,String search,String merchant,String cursor){return s.uow.transact(tx->{var page=tx.query(Listing.class,new Repository.Query(null,blank(merchant),"PUBLISHED",blank(cursor),100));var rows=new ArrayList<Object>();for(var l:page){if(scene!=null&&!scene.isBlank()&&!l.scene().equals(scene))continue;var m=tx.get(Merchant.class,l.merchantId());if(!m.state().equals("ACTIVE"))continue;var view=publicView(tx,l);if(view==null)continue;if(search!=null&&!search.isBlank()&&!view.get("title").toString().toLowerCase(Locale.ROOT).contains(search.toLowerCase(Locale.ROOT)))continue;rows.add(view);}return new Page(rows,page.size()==100?page.get(page.size()-1).id():null);});}
    public Map<String,Object> detail(String id){return s.uow.transact(tx->{var listing=tx.get(Listing.class,id);listing.purchasable();require(tx.get(Merchant.class,listing.merchantId()).state().equals("ACTIVE"),"NOT_FOUND");var result=publicView(tx,listing);require(result!=null,"NOT_FOUND");return result;});}
    private Map<String,Object> publicView(Repository tx,Listing l){
        var stock=tx.get(InventoryItem.class,l.targetId());var out=new LinkedHashMap<String,Object>();out.put("id",l.id());out.put("scene",l.scene());out.put("merchantId",l.merchantId());out.put("merchantName",tx.get(Merchant.class,l.merchantId()).legalName());out.put("listingVersion",l.version());out.put("available",stock.available());out.put("availability",stock.available()>0?"AVAILABLE":stock.reserved()>0?"RESERVED":"SOLD_OUT");
        if(l.scene().equals("CLEARANCE")){var lot=tx.get(ClearanceLot.class,l.targetId());if(!s.now().isBefore(lot.expiresAt()))return null;out.put("title",lot.title());out.put("category",lot.category());out.put("saleMode",lot.saleMode());out.put("priceCents",lot.unitOrLotPriceCents());out.put("negotiable",lot.negotiable());out.put("disclosure",lot.disclosure());out.put("assets",lot.assets().stream().map(x->Map.of("name",x.name(),"quantity",x.quantity(),"unit",x.unit())).toList());out.put("deliveryMethods",lot.deliveryMethods());out.put("deliveryFeeCents",lot.deliveryFeeCents());out.put("contentVersion",lot.version());out.put("expiresAt",lot.expiresAt());}
        else{var o=tx.get(WholesaleOffer.class,l.targetId());out.put("title",o.title());out.put("category",o.category());out.put("spuId",o.spuId());out.put("skuCode",o.skuCode());out.put("unit",o.unit());out.put("minOrderQty",o.minOrderQty());out.put("purchaseStep",o.purchaseStep());out.put("tiers",o.tiers());out.put("priceCents",o.tiers().get(0).unitPriceCents());out.put("mixedGroupId",o.mixedGroupId());if(!o.mixedGroupId().isBlank())out.put("mixedPolicy",tx.get(MixedBatchPolicy.class,o.mixedGroupId()));out.put("description",o.description());out.put("images",o.images());out.put("deliveryMethods",o.deliveryMethods());out.put("deliveryFeeCents",o.deliveryFeeCents());out.put("contentVersion",o.version());}return out;
    }
    public Cart cart(Actor a){return s.uow.transact(tx->{s.user(tx,a);return tx.find(Cart.class,a.userId()).orElse(new Cart(a.userId(),-1,a.userId(),List.of()));});}
    public Aggregate resource(Actor a,String kind,String id){return s.uow.transact(tx->{s.user(tx,a);Class<? extends Aggregate> type=resourceType(kind);Aggregate target=tx.get(type,id);authorize(tx,a,target,kind);return target;});}
    public Page list(Actor a,String view,String scope,String merchantId,String cursor,String state){return s.uow.transact(tx->{
        s.user(tx,a);Class<? extends Aggregate>type=resourceType(view);String owner=null,merchant=null;
        if(view.equals("inbox")){owner=a.userId();}
        else if(view.equals("vouchers")&&"merchant".equals(scope)){throw new BusinessException("FORBIDDEN");}
        else if(view.equals("merchants")){s.role(tx,a,"REVIEWER");}
        else if(view.equals("roles")||view.equals("roleBindings")){if("platform".equals(scope))s.role(tx,a,"ADMIN");else{merchant=Checks.text(merchantId,"MERCHANT",80);s.merchant(tx,a,merchant,"merchant.staff.manage");}}
        else if(view.equals("audit")||view.equals("outbox")){s.role(tx,a,"ADMIN");}
        else if(view.equals("reconciliation")){s.role(tx,a,"FINANCE");}
        else if("platform".equals(scope)){platformRead(tx,a,view);}
        else if("merchant".equals(scope)){merchant=Checks.text(merchantId,"MERCHANT",80);s.merchant(tx,a,merchant,permission(view));}
        else{require(!Set.of("listings","inventory","offers","lots","mixed").contains(view),"FORBIDDEN");owner=a.userId();}
        var rows=tx.query(type,new Repository.Query(owner,merchant,blank(state),blank(cursor),100));return new Page(rows,rows.size()==100?rows.get(rows.size()-1).id():null);
    });}
    private void authorize(Repository tx,Actor a,Aggregate target,String kind){
        if(target.ownerId().equals(a.userId()))return;
        var user=s.user(tx,a);if(user.has("ADMIN"))return;
        if(Set.of("listings","offers","lots","mixed","merchants").contains(kind)&&user.has("REVIEWER"))return;
        if(Set.of("roles","roleBindings").contains(kind)&&(user.has("ADMIN")||(!target.merchantId().isBlank()&&s.hasMerchantPermission(tx,a,target.merchantId(),"merchant.staff.manage"))))return;
        if(Set.of("orders","payments","vouchers","refunds","reconciliation").contains(kind)&&user.has("FINANCE"))return;
        if(Set.of("orders","shipments","aftersales").contains(kind)&&user.has("SUPPORT"))return;
        if(!target.merchantId().isBlank()&&!Set.of("vouchers","reconciliation","inbox","audit","outbox").contains(kind)&&s.hasMerchantPermission(tx,a,target.merchantId(),permission(kind)))return;
        throw new BusinessException("NOT_FOUND");
    }
    private void platformRead(Repository tx,Actor a,String view){if(Set.of("listings","offers","lots","mixed","merchants").contains(view))s.role(tx,a,"REVIEWER");else if(Set.of("payments","vouchers","refunds","reconciliation").contains(view))s.role(tx,a,"FINANCE");else s.role(tx,a,"SUPPORT");}
    private String permission(String kind){return switch(kind){case "listings","offers","lots","mixed","inventory","quotes","appointments"->"CATALOG";case "roles","roleBindings"->"merchant.staff.manage";case "aftersales","payments","refunds"->"AFTERSALES";default->"FULFILLMENT";};}
    private Class<? extends Aggregate>resourceType(String kind){return switch(kind){case "orders"->TradeOrder.class;case "merchants"->Merchant.class;case "roles"->RoleDefinition.class;case "roleBindings"->RoleBinding.class;case "listings"->Listing.class;case "lots"->ClearanceLot.class;case "offers"->WholesaleOffer.class;case "mixed"->MixedBatchPolicy.class;case "inventory"->InventoryItem.class;case "quotes"->Quotation.class;case "appointments"->Appointment.class;case "payments"->PaymentOrder.class;case "vouchers"->PaymentVoucher.class;case "refunds"->RefundOrder.class;case "shipments"->Shipment.class;case "aftersales"->AfterSalesCase.class;case "reconciliation"->Reconciliation.class;case "inbox"->InboxEntry.class;case "audit"->AuditEntry.class;case "outbox"->OutboxEvent.class;default->throw new BusinessException("NOT_FOUND");};}
    private static String blank(String value){return value==null||value.isBlank()?null:value;}
}
