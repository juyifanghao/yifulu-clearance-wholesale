package com.yifulu.market.domain.merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.PermissionCatalog;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 经营主体，不是强制的企业买家身份。members 仅保留旧快照迁移，运行时授权统一来自 RoleBinding。 */
public record Merchant(String id,long version,String ownerId,String legalName,String qualificationRef,
                       Set<String> categories,Map<String,Set<String>> members,String state,String reason,
                       String payeeRef,boolean selfOperated) implements Aggregate {
    public Merchant{
        Checks.text(id,"ID",80);Checks.text(ownerId,"OWNER",80);Checks.text(legalName,"NAME",120);
        Checks.text(qualificationRef,"QUALIFICATION",160);categories=Set.copyOf(categories);
        var copy=new TreeMap<String,Set<String>>();members.forEach((k,v)->copy.put(k,Set.copyOf(v)));members=Collections.unmodifiableMap(copy);
        require(Set.of("APPLIED","ACTIVE","REJECTED","SUSPENDED").contains(state),"INVALID_MERCHANT_STATE");
    }
    @Override public String merchantId(){return id;}
    @Deprecated public boolean permitted(String userId,String permission){return ownerId.equals(userId)||PermissionCatalog.merchantAllows(members.getOrDefault(userId,Set.of()),permission);}
    @Deprecated public Set<String> permissions(String userId){return PermissionCatalog.merchant(members.getOrDefault(userId,Set.of()),ownerId.equals(userId));}
    public void sell(String category){require(state.equals("ACTIVE"),"MERCHANT_NOT_ACTIVE");require(categories.contains(category),"CATEGORY_NOT_ALLOWED");}
    public Merchant review(boolean approved,String note,String receivingRef){
        require(state.equals("APPLIED"),"INVALID_MERCHANT_STATE");Checks.text(note,"REVIEW_REASON",500);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,approved?"ACTIVE":"REJECTED",note,receivingRef,selfOperated);
    }
    public Merchant resubmit(String qualifiedRef,Set<String> requestedCategories){
        require(state.equals("REJECTED"),"INVALID_MERCHANT_STATE");
        return new Merchant(id,version+1,ownerId,legalName,qualifiedRef,requestedCategories,members,"APPLIED","",payeeRef,selfOperated);
    }
    public Merchant suspend(String note){require(state.equals("ACTIVE"),"INVALID_MERCHANT_STATE");Checks.text(note,"REASON",500);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,"SUSPENDED",note,payeeRef,selfOperated);}
    public Merchant restore(String note){require(state.equals("SUSPENDED"),"INVALID_MERCHANT_STATE");Checks.text(note,"REASON",500);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,members,"ACTIVE",note,payeeRef,selfOperated);}
    @Deprecated public Merchant member(String userId,Set<String> roles){
        require(Set.of("CATALOG","FULFILLMENT","AFTERSALES").containsAll(roles),"INVALID_MERCHANT_ROLE");
        var map=new TreeMap<>(members);if(roles.isEmpty())map.remove(userId);else map.put(userId,roles);
        return new Merchant(id,version+1,ownerId,legalName,qualificationRef,categories,map,state,reason,payeeRef,selfOperated);
    }
}
