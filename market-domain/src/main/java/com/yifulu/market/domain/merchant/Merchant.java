package com.yifulu.market.domain.merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.PermissionCatalog;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/**
 * 经营主体，不是强制的企业买家身份。members 仅保留旧快照迁移，运行时授权统一来自 RoleBinding。
 * sellerType 为卖家身份与公开徽标类型（SELF_OPERATED 自营、FACTORY 工厂、MERCHANT 普通商家），仅由平台审核员设定；
 * 它不同于 vNext 按商品/Offer 划分的库存与履约经营模式（SELF_OPERATED / THIRD_PARTY_MANAGED / THIRD_PARTY_DIRECT），
 * 也不单独构成真实收款通道启用依据。selfOperated 为兼容旧快照保留并始终由 sellerType 派生。
 */
public record Merchant(String id,long version,String ownerId,String legalName,String qualificationRef,
                       Set<String> categories,Map<String,Set<String>> members,String state,String reason,
                       String payeeRef,boolean selfOperated,String sellerType) implements Aggregate {
    public static final Set<String> SELLER_TYPES=Set.of("SELF_OPERATED","FACTORY","MERCHANT");
    public Merchant{
        Checks.text(id,"ID",80);Checks.text(ownerId,"OWNER",80);Checks.text(legalName,"NAME",120);
        Checks.text(qualificationRef,"QUALIFICATION",160);categories=Set.copyOf(categories);
        var copy=new TreeMap<String,Set<String>>();members.forEach((k,v)->copy.put(k,Set.copyOf(v)));members=Collections.unmodifiableMap(copy);
        require(Set.of("APPLIED","ACTIVE","REJECTED","SUSPENDED").contains(state),"INVALID_MERCHANT_STATE");
        sellerType=sellerType==null||sellerType.isBlank()?(selfOperated?"SELF_OPERATED":"MERCHANT"):sellerType.strip();
        require(SELLER_TYPES.contains(sellerType),"INVALID_SELLER_TYPE");
        selfOperated="SELF_OPERATED".equals(sellerType);
    }
    public Merchant(String id,long version,String ownerId,String legalName,String qualificationRef,
                    Set<String> categories,Map<String,Set<String>> members,String state,String reason,
                    String payeeRef,boolean selfOperated){
        this(id,version,ownerId,legalName,qualificationRef,categories,members,state,reason,payeeRef,selfOperated,null);
    }
    @Override public String merchantId(){return id;}
    @Deprecated public boolean permitted(String userId,String permission){return ownerId.equals(userId)||PermissionCatalog.merchantAllows(members.getOrDefault(userId,Set.of()),permission);}
    @Deprecated public Set<String> permissions(String userId){return PermissionCatalog.merchant(members.getOrDefault(userId,Set.of()),ownerId.equals(userId));}
    public void sell(String category){require(state.equals("ACTIVE"),"MERCHANT_NOT_ACTIVE");require(categories.contains(category),"CATEGORY_NOT_ALLOWED");}
    public Merchant review(boolean approved,String note,String receivingRef,String approvedSellerType){
        require(state.equals("APPLIED"),"INVALID_MERCHANT_STATE");Checks.text(note,"REVIEW_REASON",500);
        if(approvedSellerType!=null&&!approvedSellerType.isBlank())require(SELLER_TYPES.contains(approvedSellerType.strip()),"INVALID_SELLER_TYPE");
        String nextType=!approved?"MERCHANT":(approvedSellerType==null||approvedSellerType.isBlank()?"MERCHANT":approvedSellerType.strip());
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,approved?"ACTIVE":"REJECTED",note,receivingRef,"SELF_OPERATED".equals(nextType),nextType);
    }
    public Merchant review(boolean approved,String note,String receivingRef){return review(approved,note,receivingRef,null);}
    public Merchant changeSellerType(String nextSellerType,String note){
        require(state.equals("ACTIVE"),"MERCHANT_NOT_ACTIVE");Checks.text(note,"REASON",500);
        String normalized=Checks.text(nextSellerType,"SELLER_TYPE",40);
        require(SELLER_TYPES.contains(normalized),"INVALID_SELLER_TYPE");
        require(!normalized.equals(sellerType),"SELLER_TYPE_UNCHANGED");
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,state,note,payeeRef,"SELF_OPERATED".equals(normalized),normalized);
    }
    public Merchant resubmit(String qualifiedRef,Set<String> requestedCategories){
        require(state.equals("REJECTED"),"INVALID_MERCHANT_STATE");
        return new Merchant(id,version+1,ownerId,legalName,qualifiedRef,requestedCategories,members,"APPLIED","",payeeRef,false,"MERCHANT");
    }
    public Merchant suspend(String note){require(state.equals("ACTIVE"),"INVALID_MERCHANT_STATE");Checks.text(note,"REASON",500);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,"SUSPENDED",note,payeeRef,selfOperated,sellerType);}
    public Merchant restore(String note){require(state.equals("SUSPENDED"),"INVALID_MERCHANT_STATE");Checks.text(note,"REASON",500);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,"ACTIVE",note,payeeRef,selfOperated,sellerType);}
    @Deprecated public Merchant member(String userId,Set<String> roles){
        require(Set.of("CATALOG","FULFILLMENT","AFTERSALES").containsAll(roles),"INVALID_MERCHANT_ROLE");
        var map=new TreeMap<>(members);if(roles.isEmpty())map.remove(userId);else map.put(userId,roles);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,map,state,reason,payeeRef,selfOperated,sellerType);
    }
}
