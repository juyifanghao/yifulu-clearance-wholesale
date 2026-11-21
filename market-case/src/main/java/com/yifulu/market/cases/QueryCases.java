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
    public Map<String,Object> me(Actor a){return s.uow.readOnly(tx->{
        var ctx=s.accessContext(tx,a);var merchants=new ArrayList<Map<String,Object>>();
        ctx.merchants().values().forEach(m->merchants.add(Map.of("id",m.merchantId(),"name",m.merchantName(),"state",m.merchantState(),"owner",m.owner(),"roles",m.roles(),"permissions",m.permissions(),"revision",m.revision())));
        var workspaces=ctx.availableWorkspaces().stream().map(Enum::name).sorted().toList();
        var buyerOrgs=new ArrayList<Map<String,Object>>();
        for(var org:s.accessibleBuyerOrganizations(tx,a)){
            buyerOrgs.add(Map.of("id",org.id(),"name",org.legalName(),"subjectType",org.subjectType(),
                "verificationStatus",org.verificationStatus(),"owner",org.ownerId().equals(a.userId()),
                "roles",s.buyerOrgRoles(tx,a,org.id()),"permissions",s.buyerOrgPermissions(tx,a,org.id()),
                "revision",s.permissionRevision(tx,"BUYER_ORG",org.id())));
        }
        return Map.of("id",ctx.userId(),"login",ctx.login(),"workspaces",workspaces,"platformRoles",ctx.platformRoles(),
            "permissions",ctx.platformPermissions(),"platformRevision",ctx.platformRevision(),"merchants",merchants,
            "buyerOrganizations",buyerOrgs);
    });}
    public List<Category> categories(String scene){return s.uow.readOnly(tx->{
        var map=new LinkedHashMap<String,Category>();var defaults=new ArrayList<>(s.settings.categories());Collections.sort(defaults);
        for(int i=0;i<defaults.size();i++)map.put(defaults.get(i),Category.builtin(defaults.get(i),i));
        String cursor=null;do{var page=tx.query(Category.class,new Repository.Query(null,null,null,cursor,100));for(var c:page)map.put(c.code(),c);cursor=page.size()==100?page.get(page.size()-1).id():null;}while(cursor!=null);
        return map.values().stream().filter(c->scene==null||scene.isBlank()?c.enabled():c.supportsScene(scene)).sorted(Comparator.comparingInt(Category::sortOrder).thenComparing(Category::code)).toList();
    });}
    public Map<String,Object> shop(String merchantId){return s.uow.readOnly(tx->{
        var m=tx.get(Merchant.class,merchantId);require(m.state().equals("ACTIVE"),"NOT_FOUND");
        var sf=tx.find(Storefront.class,m.id());
        return Map.of("merchantId",m.id(),"shopName",sf.map(Storefront::shopName).orElse(m.legalName()),"logoRef",sf.map(Storefront::logoRef).orElse(""),"intro",sf.map(Storefront::intro).orElse(""),"servicePhone",sf.map(Storefront::servicePhone).orElse(""),"pickupAddress",sf.map(Storefront::pickupAddress).orElse(""),"categories",m.categories());
    });}
    public Page catalog(String scene,String search,String merchant,String cursor){return catalog(scene,null,null,null,search,merchant,cursor);}
    public Page catalog(String scene,String category,String saleMode,String spuId,String search,String merchant,String cursor){return s.uow.readOnly(tx->{
        var ids=tx.searchCatalogIds(new Repository.CatalogQuery(blank(scene),blank(category),blank(merchant),blank(spuId),blank(saleMode),blank(search),s.now(),blank(cursor),100));
        var rows=new ArrayList<Object>(ids.size());
        for(String id:ids){var view=publicView(tx,tx.get(Listing.class,id));if(view!=null)rows.add(view);}
        return new Page(rows,ids.size()==100?ids.get(ids.size()-1):null);
    });}
    public Map<String,Object> detail(String id){return s.uow.readOnly(tx->{
        var listing=tx.get(Listing.class,id);listing.purchasable();require(tx.get(Merchant.class,listing.merchantId()).state().equals("ACTIVE"),"NOT_FOUND");
        var result=publicView(tx,listing);require(result!=null,"NOT_FOUND");
        if(listing.scene().equals("WHOLESALE")){
            String spuId=(String)result.get("spuId");
            var siblingIds=tx.searchCatalogIds(new Repository.CatalogQuery("WHOLESALE",null,listing.merchantId(),spuId,null,null,s.now(),null,100));
            var siblings=new ArrayList<Map<String,Object>>();
            for(String sid:siblingIds){
                var sl=tx.get(Listing.class,sid);var so=tx.get(WholesaleOffer.class,sl.targetId());var ss=tx.get(InventoryItem.class,sl.targetId());
                var row=new LinkedHashMap<String,Object>();
                row.put("listingId",sl.id());row.put("offerId",so.id());row.put("skuCode",so.skuCode());row.put("title",so.title());row.put("specs",so.specs());row.put("unit",so.unit());row.put("minOrderQty",so.minOrderQty());row.put("purchaseStep",so.purchaseStep());row.put("tiers",so.tiers());row.put("priceCents",so.tiers().get(0).unitPriceCents());row.put("mixedGroupId",so.mixedGroupId());row.put("available",ss.available());row.put("availability",ss.available()>0?"AVAILABLE":ss.reserved()>0?"RESERVED":"SOLD_OUT");
                siblings.add(row);
            }
            siblings.sort(Comparator.comparing((Map<String,Object> r)->(String)r.get("skuCode")).thenComparing(r->(String)r.get("listingId")));
            result.put("siblingSkus",siblings);
        }
        return result;
    });}
    private Map<String,Object> publicView(Repository tx,Listing l){
        var stock=tx.get(InventoryItem.class,l.targetId());var out=new LinkedHashMap<String,Object>();out.put("id",l.id());out.put("scene",l.scene());out.put("merchantId",l.merchantId());
        String displayName=tx.find(Storefront.class,l.merchantId()).map(Storefront::shopName).orElseGet(()->tx.get(Merchant.class,l.merchantId()).legalName());
        out.put("merchantName",displayName);out.put("listingVersion",l.version());out.put("available",stock.available());out.put("availability",stock.available()>0?"AVAILABLE":stock.reserved()>0?"RESERVED":"SOLD_OUT");
        if(l.scene().equals("CLEARANCE")){var lot=tx.get(ClearanceLot.class,l.targetId());if(!s.now().isBefore(lot.expiresAt()))return null;out.put("title",lot.title());out.put("category",lot.category());out.put("saleMode",lot.saleMode());out.put("priceCents",lot.unitOrLotPriceCents());out.put("negotiable",lot.negotiable());out.put("disclosure",lot.disclosure());out.put("assets",lot.assets().stream().map(x->Map.of("name",x.name(),"quantity",x.quantity(),"unit",x.unit())).toList());out.put("deliveryMethods",lot.deliveryMethods());out.put("deliveryFeeCents",lot.deliveryFeeCents());out.put("contentVersion",lot.version());out.put("expiresAt",lot.expiresAt());}
        else{var o=tx.get(WholesaleOffer.class,l.targetId());out.put("title",o.title());out.put("category",o.category());out.put("spuId",o.spuId());out.put("skuCode",o.skuCode());out.put("specs",o.specs());out.put("unit",o.unit());out.put("minOrderQty",o.minOrderQty());out.put("purchaseStep",o.purchaseStep());out.put("tiers",o.tiers());out.put("priceCents",o.tiers().get(0).unitPriceCents());out.put("mixedGroupId",o.mixedGroupId());if(!o.mixedGroupId().isBlank())out.put("mixedPolicy",tx.get(MixedBatchPolicy.class,o.mixedGroupId()));out.put("description",o.description());out.put("images",o.images());out.put("deliveryMethods",o.deliveryMethods());out.put("deliveryFeeCents",o.deliveryFeeCents());out.put("contentVersion",o.version());}return out;
    }
    public Cart cart(Actor a){return s.uow.readOnly(tx->{s.user(tx,a);return tx.find(Cart.class,a.userId()).orElse(new Cart(a.userId(),-1,a.userId(),List.of()));});}
    public Map<String,Object> cartView(Actor a){return s.uow.readOnly(tx->{
        s.user(tx,a);
        var cart=tx.find(Cart.class,a.userId()).orElse(new Cart(a.userId(),-1,a.userId(),List.of()));
        var byMerchant=new LinkedHashMap<String,List<Cart.Item>>();
        for(var item:cart.items())byMerchant.computeIfAbsent(item.merchantId(),k->new ArrayList<>()).add(item);
        var groups=new ArrayList<Map<String,Object>>();
        for(var entry:byMerchant.entrySet()){
            String mid=entry.getKey();
            var mOpt=tx.find(Merchant.class,mid);
            boolean mActive=mOpt.isPresent()&&mOpt.get().state().equals("ACTIVE");
            String mName=tx.find(Storefront.class,mid).map(Storefront::shopName).orElseGet(()->mOpt.map(Merchant::legalName).orElse(mid));
            var selectedGroupOffers=new LinkedHashMap<String,List<WholesaleOffer>>();
            var selectedQty=new HashMap<String,Integer>();
            for(var item:entry.getValue()){
                if(!Boolean.TRUE.equals(item.selected()))continue;
                var oOpt=tx.find(WholesaleOffer.class,item.offerId());
                var lOpt=tx.find(Listing.class,item.offerId());
                if(mActive&&oOpt.isPresent()&&lOpt.isPresent()&&lOpt.get().state().equals("PUBLISHED")){
                    selectedQty.put(oOpt.get().id(),item.quantity());
                    if(!oOpt.get().mixedGroupId().isBlank())selectedGroupOffers.computeIfAbsent(oOpt.get().mixedGroupId(),k->new ArrayList<>()).add(oOpt.get());
                }
            }
            var mixedProgress=new ArrayList<Map<String,Object>>();
            var satisfiedPolicies=new HashMap<String,MixedBatchPolicy>();
            for(var g:selectedGroupOffers.entrySet()){
                var polOpt=tx.find(MixedBatchPolicy.class,g.getKey());
                if(polOpt.isEmpty()||!polOpt.get().enabled())continue;
                var pol=polOpt.get();
                long current=0;boolean unitConflict=false;
                for(var off:g.getValue()){
                    int q=selectedQty.getOrDefault(off.id(),0);
                    if(pol.thresholdType().equals("QUANTITY")){
                        if(!pol.quantityUnit().equals(off.unit()))unitConflict=true;
                        else current=Math.addExact(current,q);
                    }else current=Math.addExact(current,Math.multiplyExact(off.tierPrice(q),q));
                }
                boolean satisfied=!unitConflict&&current>=pol.minimum();
                if(satisfied)satisfiedPolicies.put(pol.id(),pol);
                var pm=new LinkedHashMap<String,Object>();
                pm.put("mixedGroupId",pol.id());pm.put("thresholdType",pol.thresholdType());pm.put("minimum",pol.minimum());pm.put("current",current);
                pm.put("shortfall",satisfied?0L:Math.max(0L,pol.minimum()-current));pm.put("satisfied",satisfied);
                pm.put("waiveSkuMinimum",pol.waiveSkuMinimum());pm.put("quantityUnit",pol.quantityUnit());pm.put("unitConflict",unitConflict);
                mixedProgress.add(pm);
            }
            var lines=new ArrayList<Map<String,Object>>();
            int selectedCount=0;long selectedGoodsCents=0;boolean allSelectedValid=true;
            for(var item:entry.getValue()){
                var oOpt=tx.find(WholesaleOffer.class,item.offerId());
                var lOpt=tx.find(Listing.class,item.offerId());
                var invOpt=tx.find(InventoryItem.class,item.offerId());
                var row=new LinkedHashMap<String,Object>();
                row.put("offerId",item.offerId());row.put("merchantId",mid);row.put("quantity",item.quantity());row.put("seenVersion",item.seenVersion());row.put("selected",item.selected());
                if(oOpt.isEmpty()||lOpt.isEmpty()||invOpt.isEmpty()){
                    row.put("title","已失效商品");row.put("purchasable",false);row.put("statusCode","UNPUBLISHED");
                    if(Boolean.TRUE.equals(item.selected()))allSelectedValid=false;
                    lines.add(row);continue;
                }
                var off=oOpt.get();var l=lOpt.get();var inv=invOpt.get();
                boolean pub=mActive&&l.state().equals("PUBLISHED")&&mOpt.get().categories().contains(off.category());
                long unitCents=off.tierPrice(item.quantity());long subtotal=Math.multiplyExact(unitCents,item.quantity());
                boolean waive=!off.mixedGroupId().isBlank()&&satisfiedPolicies.containsKey(off.mixedGroupId())&&satisfiedPolicies.get(off.mixedGroupId()).waiveSkuMinimum();
                String status="OK";
                if(!mActive)status="MERCHANT_INACTIVE";
                else if(!pub)status="UNPUBLISHED";
                else if(inv.available()<item.quantity())status="OUT_OF_STOCK";
                else if(!off.mixedGroupId().isBlank()&&Boolean.TRUE.equals(item.selected())&&!satisfiedPolicies.containsKey(off.mixedGroupId()))status="MIXED_THRESHOLD_NOT_MET";
                else if(!waive&&item.quantity()<off.minOrderQty())status="BELOW_MINIMUM";
                else if((waive?item.quantity()%off.purchaseStep():(item.quantity()-off.minOrderQty())%off.purchaseStep())!=0)status="INVALID_PURCHASE_STEP";
                row.put("title",off.title());row.put("skuCode",off.skuCode());row.put("spuId",off.spuId());row.put("specs",off.specs());row.put("unit",off.unit());
                row.put("minOrderQty",off.minOrderQty());row.put("purchaseStep",off.purchaseStep());row.put("matchedTierThreshold",off.matchedTier(item.quantity()).threshold());
                row.put("unitPriceCents",unitCents);row.put("lineSubtotalCents",subtotal);row.put("available",inv.available());
                row.put("mixedGroupId",off.mixedGroupId());row.put("purchasable",pub&&inv.available()>=item.quantity());
                row.put("versionChanged",off.version()!=item.seenVersion());row.put("statusCode",status);
                if(Boolean.TRUE.equals(item.selected())){
                    selectedCount++;selectedGoodsCents=Math.addExact(selectedGoodsCents,subtotal);
                    if(!status.equals("OK"))allSelectedValid=false;
                }
                lines.add(row);
            }
            var gOut=new LinkedHashMap<String,Object>();
            gOut.put("merchantId",mid);gOut.put("merchantName",mName);gOut.put("merchantActive",mActive);
            gOut.put("lines",lines);gOut.put("mixedProgress",mixedProgress);
            gOut.put("selectedCount",selectedCount);gOut.put("selectedGoodsCents",selectedGoodsCents);
            gOut.put("canCheckout",selectedCount>0&&allSelectedValid);
            groups.add(gOut);
        }
        var out=new LinkedHashMap<String,Object>();
        out.put("id",cart.id());out.put("version",cart.version());out.put("ownerId",cart.ownerId());
        out.put("items",cart.items());out.put("merchantGroups",groups);
        return out;
    });}
    private <T extends Aggregate> List<T> scanAll(Repository tx,Class<T> type,String merchantId,String state){
        var all=new ArrayList<T>();String cursor=null;
        do{var page=tx.query(type,new Repository.Query(null,merchantId,state,cursor,200));all.addAll(page);cursor=page.size()==200?page.get(page.size()-1).id():null;}while(cursor!=null);
        return all;
    }
    public Map<String,Object> dashboard(Actor a,String scope,String merchantId,String window){return s.uow.readOnly(tx->{
        s.user(tx,a);
        String sc=scope==null||scope.isBlank()?"platform":scope;
        require(Set.of("platform","merchant").contains(sc),"INVALID_DASHBOARD_SCOPE");
        String win=window==null||window.isBlank()?"7d":window;
        java.time.Instant now=s.now();
        java.time.Instant windowStart=switch(win){
            case "24h"->now.minusSeconds(86400);
            case "7d"->now.minusSeconds(7L*86400);
            case "30d"->now.minusSeconds(30L*86400);
            case "all"->java.time.Instant.EPOCH;
            default->throw new BusinessException("INVALID_DASHBOARD_WINDOW");
        };
        String mFilter=null;
        if(sc.equals("platform")){require(!s.platformPermissions(tx,a).isEmpty(),"FORBIDDEN");}
        else{mFilter=Checks.text(merchantId,"MERCHANT",80);require(!s.merchantPermissions(tx,a,mFilter).isEmpty(),"FORBIDDEN");}
        var orders=scanAll(tx,TradeOrder.class,mFilter,null);
        var paidPayments=scanAll(tx,PaymentOrder.class,mFilter,"SUCCEEDED");
        var refunds=scanAll(tx,RefundOrder.class,mFilter,null);
        var listings=scanAll(tx,Listing.class,mFilter,null);
        var afterSales=scanAll(tx,AfterSalesCase.class,mFilter,null);
        long ordersCreated=orders.stream().filter(o->!o.createdAt().isBefore(windowStart)).count();
        long paidOrders=paidPayments.stream().filter(p->p.paidAt()!=null&&!p.paidAt().isBefore(windowStart)).count();
        long paidGmvCents=paidPayments.stream().filter(p->p.paidAt()!=null&&!p.paidAt().isBefore(windowStart)).mapToLong(PaymentOrder::amountCents).reduce(0,Math::addExact);
        long refundedCents=refunds.stream().filter(r->r.state().equals("SUCCEEDED")&&r.confirmedAt()!=null&&!r.confirmedAt().isBefore(windowStart)).mapToLong(RefundOrder::amountCents).reduce(0,Math::addExact);
        var out=new LinkedHashMap<String,Object>();
        out.put("scope",sc);out.put("merchantId",mFilter==null?"":mFilter);out.put("window",win);
        out.put("windowStart",windowStart);out.put("generatedAt",now);
        out.put("ordersCreated",ordersCreated);out.put("paidOrders",paidOrders);
        out.put("paidGmvCents",paidGmvCents);out.put("refundedCents",refundedCents);
        out.put("metricDefinitions",Map.of(
            "ordersCreated","统计窗口内创建的交易订单笔数",
            "paidOrders","统计窗口内已验证到账事实(PaymentOrder=SUCCEEDED)的支付单笔数",
            "paidGmvCents","统计窗口内已验证到账事实的实收总额(分)，不含未付意向单或仅上传水单",
            "refundedCents","统计窗口内已确认外部回执(RefundOrder=SUCCEEDED)的退款总额(分)"
        ));
        if(sc.equals("platform")){
            var merchants=scanAll(tx,Merchant.class,null,null);
            var vouchers=scanAll(tx,PaymentVoucher.class,null,"SUBMITTED");
            var recons=scanAll(tx,Reconciliation.class,null,null);
            out.put("pendingMerchantReviews",merchants.stream().filter(m->m.state().equals("APPLIED")).count());
            out.put("activeMerchants",merchants.stream().filter(m->m.state().equals("ACTIVE")).count());
            out.put("suspendedMerchants",merchants.stream().filter(m->m.state().equals("SUSPENDED")).count());
            out.put("pendingListingReviews",listings.stream().filter(l->l.state().equals("PENDING_REVIEW")).count());
            out.put("pendingClearanceReviews",listings.stream().filter(l->l.state().equals("PENDING_REVIEW")&&l.scene().equals("CLEARANCE")).count());
            out.put("pendingWholesaleReviews",listings.stream().filter(l->l.state().equals("PENDING_REVIEW")&&l.scene().equals("WHOLESALE")).count());
            out.put("publishedClearanceListings",listings.stream().filter(l->l.state().equals("PUBLISHED")&&l.scene().equals("CLEARANCE")).count());
            out.put("publishedWholesaleListings",listings.stream().filter(l->l.state().equals("PUBLISHED")&&l.scene().equals("WHOLESALE")).count());
            out.put("suspendedListings",listings.stream().filter(l->l.state().equals("SUSPENDED")).count());
            out.put("pendingBankVouchers",vouchers.size());
            out.put("closingOrders",orders.stream().filter(o->o.state().equals("CLOSING")).count());
            out.put("paymentExceptions",orders.stream().filter(o->o.state().equals("PAYMENT_EXCEPTION")).count());
            out.put("disputedAfterSales",afterSales.stream().filter(x->x.state().equals("DISPUTED")).count());
            out.put("pendingRefunds",refunds.stream().filter(r->r.state().equals("REQUESTED")||r.state().equals("UNKNOWN")).count());
            out.put("reconciliationMismatches",recons.stream().filter(r->!r.mismatches().isEmpty()).count());
        }else{
            var invs=scanAll(tx,InventoryItem.class,mFilter,null);
            var quotes=scanAll(tx,Quotation.class,mFilter,"REQUESTED");
            var appts=scanAll(tx,Appointment.class,mFilter,"REQUESTED");
            out.put("publishedListings",listings.stream().filter(l->l.state().equals("PUBLISHED")).count());
            out.put("pendingListings",listings.stream().filter(l->l.state().equals("PENDING_REVIEW")).count());
            out.put("lowStockItems",invs.stream().filter(i->i.available()<=5).count());
            out.put("pendingShipments",orders.stream().filter(o->o.state().equals("ACTIVE")&&!o.fulfillmentState().equals("RECEIVED")&&o.refundBudget().held()==0).count());
            out.put("pendingQuotes",quotes.size());
            out.put("pendingAppointments",appts.size());
            out.put("pendingAfterSales",afterSales.stream().filter(x->x.state().equals("APPLIED")||x.state().equals("RETURN_IN_TRANSIT")).count());
        }
        return out;
    });}
    private static String maskPhone(String p){if(p==null||p.length()<7)return "***";return p.substring(0,3)+"****"+p.substring(p.length()-4);}
    private TradeOrder maskOrder(TradeOrder o){var d=o.delivery();return new TradeOrder(o.id(),o.version(),o.ownerId(),o.merchantId(),o.scene(),o.lines(),o.goodsCents(),o.freightCents(),o.totalCents(),new Delivery(d.method(),d.receiver(),maskPhone(d.phone()),d.address()),o.payeeRef(),o.state(),o.paymentState(),o.shipped(),o.received(),o.refundBudget(),o.createdAt(),o.expiresAt());}
    public Aggregate resource(Actor a,String kind,String id){return s.uow.readOnly(tx->{
        s.user(tx,a);Class<? extends Aggregate> type=resourceType(kind);Aggregate target=tx.get(type,id);
        if(kind.equals("buyerOrganizations")){
            var org=(BuyerOrganization)target;
            require(org.enabled()&&(org.ownerId().equals(a.userId())||!s.buyerOrgPermissions(tx,a,org.id()).isEmpty()),"NOT_FOUND");
        }else authorize(tx,a,target,kind);
        if(target instanceof TradeOrder o&&!o.ownerId().equals(a.userId())&&!s.hasMerchantAny(tx,a,o.merchantId(),Set.of("merchant.order.read","merchant.order.ship","merchant.pickup.verify")))return maskOrder(o);
        return target;
    });}
    public Page list(Actor a,String view,String scope,String merchantId,String cursor,String state){return s.uow.readOnly(tx->{
        s.user(tx,a);Class<? extends Aggregate>type=resourceType(view);String owner=null,merchant=null;
        if(view.equals("inbox")){owner=a.userId();}
        else if(view.equals("vouchers")&&"merchant".equals(scope)){throw new BusinessException("FORBIDDEN");}
        else if(view.equals("merchants")){s.platform(tx,a,"platform.merchant.review");}
        else if(view.equals("roles")||view.equals("roleBindings")){
            if("buyerOrg".equals(scope)){
                String orgId=Checks.text(merchantId,"BUYER_ORG_ID",80);
                s.buyerOrganization(tx,a,orgId,view.equals("roles")?"buyer.role.manage":"buyer.member.manage");
                // 只在授权组织内返回角色/绑定；原 Repository.Query 不具有 buyerOrgId 索引。
                var scan=tx.query(type,new Repository.Query(null,null,null,blank(cursor),100));
                var filtered=scan.stream().filter(row->{
                    if(row instanceof RoleDefinition role)return role.scopeType().equals("BUYER_ORG")&&role.scopeId().equals(orgId);
                    var binding=(RoleBinding)row;
                    return binding.scopeType().equals("BUYER_ORG")&&binding.scopeId().equals(orgId);
                }).toList();
                return new Page(filtered,scan.size()==100?scan.get(scan.size()-1).id():null);
            }
            if("platform".equals(scope)){merchant="";s.platform(tx,a,"platform.role.manage");}
            else if("merchant".equals(scope)){merchant=Checks.text(merchantId,"MERCHANT",80);s.merchant(tx,a,merchant,"merchant.staff.manage");}
            else throw new BusinessException("FORBIDDEN");
        }
        else if(view.equals("audit")){s.platform(tx,a,"platform.audit.read");}
        else if(view.equals("categories")){s.platform(tx,a,"platform.catalog.manage");}
        else if(view.equals("outbox")){s.role(tx,a,"ADMIN");}
        else if(view.equals("reconciliation")){s.platform(tx,a,"platform.reconciliation.read");}
        else if("platform".equals(scope)){platformRead(tx,a,view);}
        else if("merchant".equals(scope)){merchant=Checks.text(merchantId,"MERCHANT",80);s.merchantAny(tx,a,merchant,merchantReadPermissions(view));}
        else{require(!Set.of("listings","inventory","offers","lots","mixed","reviews","storefronts","categories").contains(view),"FORBIDDEN");owner=a.userId();}
        var rows=tx.query(type,new Repository.Query(owner,merchant,blank(state),blank(cursor),100));
        List<?> filtered=rows;
        if((view.equals("roles")||view.equals("roleBindings"))&&"platform".equals(scope)){
            filtered=rows.stream().filter(x-> x instanceof RoleDefinition role
                ? role.scopeType().equals("PLATFORM")
                : ((RoleBinding)x).scopeType().equals("PLATFORM")).toList();
        }
        if(view.equals("listings")&&"platform".equals(scope)&&!s.hasPlatformPermission(tx,a,"platform.catalog.manage")){
            boolean canClearance=s.hasPlatformPermission(tx,a,"platform.clearance.review"),canWholesale=s.hasPlatformPermission(tx,a,"platform.wholesale.review");
            filtered=rows.stream().filter(x->{var l=(Listing)x;return l.scene().equals("CLEARANCE")?canClearance:canWholesale;}).toList();
        }
        if(view.equals("orders")&&"platform".equals(scope))filtered=filtered.stream().map(x->maskOrder((TradeOrder)x)).toList();
        return new Page(filtered,rows.size()==100?rows.get(rows.size()-1).id():null);
    });}
    private void authorize(Repository tx,Actor a,Aggregate target,String kind){
        if(target.ownerId().equals(a.userId()))return;
        var user=s.user(tx,a);
        // 平台全局管理员不能隐式获得采购企业角色管理权限，避免跨组织授权数据泄露。
        if(kind.equals("roles")&&target instanceof RoleDefinition role&&role.scopeType().equals("BUYER_ORG")){
            require(s.buyerOrgPermissions(tx,a,role.scopeId()).contains("buyer.role.manage"),"NOT_FOUND");
            return;
        }
        if(kind.equals("roleBindings")&&target instanceof RoleBinding binding&&binding.scopeType().equals("BUYER_ORG")){
            require(s.buyerOrgPermissions(tx,a,binding.scopeId()).contains("buyer.member.manage"),"NOT_FOUND");
            return;
        }
        if(user.has("ADMIN"))return;
        if(Set.of("roles","roleBindings").contains(kind)){
            if(target instanceof RoleDefinition role&&role.scopeType().equals("BUYER_ORG")){
                if(s.buyerOrgPermissions(tx,a,role.scopeId()).contains("buyer.role.manage"))return;
                throw new BusinessException("NOT_FOUND");
            }
            if(target instanceof RoleBinding binding&&binding.scopeType().equals("BUYER_ORG")){
                if(s.buyerOrgPermissions(tx,a,binding.scopeId()).contains("buyer.role.manage"))return;
                throw new BusinessException("NOT_FOUND");
            }
            if(target.merchantId().isBlank()?s.hasPlatformPermission(tx,a,"platform.role.manage"):s.hasMerchantPermission(tx,a,target.merchantId(),"merchant.staff.manage"))return;
            throw new BusinessException("NOT_FOUND");
        }
        if(kind.equals("audit")&&s.hasPlatformPermission(tx,a,"platform.audit.read"))return;
        if(kind.equals("categories")&&s.hasPlatformPermission(tx,a,"platform.catalog.manage"))return;
        if(kind.equals("reviews")&&s.hasPlatformAny(tx,a,Set.of("platform.merchant.review","platform.clearance.review","platform.wholesale.review","platform.audit.read")))return;
        if(kind.equals("storefronts")&&s.hasPlatformPermission(tx,a,"platform.merchant.review"))return;
        if(kind.equals("merchants")&&s.hasPlatformPermission(tx,a,"platform.merchant.review"))return;
        if(kind.equals("lots")&&s.hasPlatformAny(tx,a,Set.of("platform.clearance.review","platform.catalog.manage")))return;
        if(Set.of("offers","mixed").contains(kind)&&s.hasPlatformAny(tx,a,Set.of("platform.wholesale.review","platform.catalog.manage")))return;
        if(kind.equals("listings")){
            String scenePerm=((Listing)target).scene().equals("CLEARANCE")?"platform.clearance.review":"platform.wholesale.review";
            if(s.hasPlatformAny(tx,a,Set.of(scenePerm,"platform.catalog.manage")))return;
        }
        if(Set.of("payments","vouchers","refunds").contains(kind)&&s.hasPlatformAny(tx,a,Set.of("platform.payment.verify","platform.reconciliation.read")))return;
        if(kind.equals("reconciliation")&&s.hasPlatformPermission(tx,a,"platform.reconciliation.read"))return;
        if(kind.equals("orders")&&s.hasPlatformAny(tx,a,Set.of("platform.order.read","platform.aftersales.decide","platform.payment.verify")))return;
        if(kind.equals("shipments")&&s.hasPlatformPermission(tx,a,"platform.order.read"))return;
        if(kind.equals("aftersales")&&s.hasPlatformPermission(tx,a,"platform.aftersales.decide"))return;
        if(!target.merchantId().isBlank()&&!Set.of("vouchers","reconciliation","inbox","audit","outbox").contains(kind)){
            if(kind.equals("merchants")&&!s.merchantPermissions(tx,a,target.merchantId()).isEmpty())return;
            if(kind.equals("listings")){
                var perms=((Listing)target).scene().equals("CLEARANCE")?Set.of("merchant.clearance.create","merchant.clearance.edit","merchant.inventory.read"):Set.of("merchant.wholesale.create","merchant.wholesale.edit","merchant.inventory.read");
                if(s.hasMerchantAny(tx,a,target.merchantId(),perms))return;
            }else if(!kind.equals("merchants")&&s.hasMerchantAny(tx,a,target.merchantId(),merchantReadPermissions(kind)))return;
        }
        throw new BusinessException("NOT_FOUND");
    }
    private void platformRead(Repository tx,Actor a,String view){
        switch(view){
            case "merchants","storefronts"->s.platform(tx,a,"platform.merchant.review");
            case "reviews"->s.platformAny(tx,a,Set.of("platform.merchant.review","platform.clearance.review","platform.wholesale.review","platform.audit.read"));
            case "lots"->s.platformAny(tx,a,Set.of("platform.clearance.review","platform.catalog.manage"));
            case "offers","mixed"->s.platformAny(tx,a,Set.of("platform.wholesale.review","platform.catalog.manage"));
            case "listings"->s.platformAny(tx,a,Set.of("platform.clearance.review","platform.wholesale.review","platform.catalog.manage"));
            case "payments","vouchers","refunds"->s.platformAny(tx,a,Set.of("platform.payment.verify","platform.reconciliation.read"));
            case "reconciliation"->s.platform(tx,a,"platform.reconciliation.read");
            case "aftersales"->s.platform(tx,a,"platform.aftersales.decide");
            case "orders","shipments"->s.platformAny(tx,a,Set.of("platform.order.read","platform.aftersales.decide"));
            default->throw new BusinessException("FORBIDDEN");
        }
    }
    private Set<String> merchantReadPermissions(String kind){
        return switch(kind){
            case "lots"->Set.of("merchant.clearance.create","merchant.clearance.edit","merchant.inventory.read");
            case "offers","mixed"->Set.of("merchant.wholesale.create","merchant.wholesale.edit","merchant.inventory.read");
            case "listings"->Set.of("merchant.clearance.create","merchant.clearance.edit","merchant.wholesale.create","merchant.wholesale.edit","merchant.inventory.read");
            case "inventory"->Set.of("merchant.inventory.read","merchant.inventory.adjust");
            case "quotes","appointments"->Set.of("merchant.quote.read","merchant.quote.reply");
            case "roles","roleBindings"->Set.of("merchant.staff.manage");
            case "storefronts"->Set.of("merchant.shop.edit","merchant.staff.manage");
            case "reviews"->Set.of("merchant.clearance.create","merchant.clearance.edit","merchant.wholesale.create","merchant.wholesale.edit","merchant.shop.edit","merchant.staff.manage");
            case "aftersales","payments","refunds"->Set.of("merchant.aftersales.read","merchant.aftersales.review","merchant.refund.request");
            case "orders","shipments"->Set.of("merchant.order.read","merchant.order.ship","merchant.pickup.verify");
            default->throw new BusinessException("FORBIDDEN");
        };
    }
    private Class<? extends Aggregate>resourceType(String kind){return switch(kind){case "orders"->TradeOrder.class;case "buyerOrganizations"->BuyerOrganization.class;case "merchants"->Merchant.class;case "storefronts"->Storefront.class;case "categories"->Category.class;case "reviews"->ReviewRecord.class;case "roles"->RoleDefinition.class;case "roleBindings"->RoleBinding.class;case "listings"->Listing.class;case "lots"->ClearanceLot.class;case "offers"->WholesaleOffer.class;case "mixed"->MixedBatchPolicy.class;case "inventory"->InventoryItem.class;case "quotes"->Quotation.class;case "appointments"->Appointment.class;case "payments"->PaymentOrder.class;case "vouchers"->PaymentVoucher.class;case "refunds"->RefundOrder.class;case "shipments"->Shipment.class;case "aftersales"->AfterSalesCase.class;case "reconciliation"->Reconciliation.class;case "inbox"->InboxEntry.class;case "audit"->AuditEntry.class;case "outbox"->OutboxEvent.class;default->throw new BusinessException("NOT_FOUND");};}
    private static String blank(String value){return value==null||value.isBlank()?null:value;}
}
