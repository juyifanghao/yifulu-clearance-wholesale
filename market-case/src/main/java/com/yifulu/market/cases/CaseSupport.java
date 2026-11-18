package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.types.*;
import java.time.*;
import java.util.*;
import java.util.function.*;
import static com.yifulu.market.types.BusinessException.require;
/** 用例工作单元：授权复核 -> 幂等回执 -> 领域操作 -> 审计/事件 -> 一次提交。 */
public final class CaseSupport {
    public final UnitOfWork uow;public final Codec codec;public final SecurityPort security;public final Clock clock;public final Settings settings;
    public CaseSupport(UnitOfWork uow,Codec codec,SecurityPort security,Clock clock,Settings settings){this.uow=uow;this.codec=codec;this.security=security;this.clock=clock;this.settings=settings;}
    public String id(String prefix){return prefix+"_"+UUID.randomUUID().toString().replace("-","");}
    public Instant now(){return clock.instant();}
    public UserAccount user(Repository tx,Actor actor){var user=tx.get(UserAccount.class,actor.userId());require(user.enabled(),"ACCOUNT_DISABLED");return user;}
    public void role(Repository tx,Actor actor,String role){require(user(tx,actor).has(role),"FORBIDDEN");}
    public Merchant merchant(Repository tx,Actor actor,String id,String permission){var merchant=tx.get(Merchant.class,id);require(hasMerchantPermission(tx,actor,id,permission),"FORBIDDEN");return merchant;}
    public boolean hasMerchantPermission(Repository tx,Actor actor,String id,String permission){user(tx,actor);var merchant=tx.get(Merchant.class,id);return merchant.permitted(actor.userId(),permission)||dynamicMerchantPermission(tx,actor,id,permission);}
    public boolean isMerchantMember(Repository tx,Actor actor,String id){
        user(tx,actor);var merchant=tx.get(Merchant.class,id);if(merchant.ownerId().equals(actor.userId())||merchant.members().containsKey(actor.userId()))return true;
        return tx.query(RoleBinding.class,new Repository.Query(actor.userId(),id,"ACTIVE",null,100)).stream().findAny().isPresent();
    }
    private boolean dynamicMerchantPermission(Repository tx,Actor actor,String merchantId,String permission){
        for(var binding:tx.query(RoleBinding.class,new Repository.Query(actor.userId(),merchantId,"ACTIVE",null,100))){
            var role=tx.find(RoleDefinition.class,binding.roleId());
            if(role.isPresent()&&role.get().enabled()&&role.get().scopeType().equals("MERCHANT")&&role.get().permissions().contains(permission))return true;
        }
        return false;
    }
    public void owner(Actor actor,Aggregate value){require(value.ownerId().equals(actor.userId()),"NOT_FOUND");}
    public <T extends Aggregate>T write(Actor actor,String command,String key,Object payload,Class<T>type,Consumer<Repository>guard,Function<Repository,T>action){
        Checks.text(key,"IDEMPOTENCY_KEY",100);String fingerprint=security.hash(codec.encode(payload));String receiptId=security.hash(actor.userId()+"\n"+command+"\n"+key);
        return uow.transact(tx->{
            user(tx,actor);guard.accept(tx);
            var prior=tx.find(CommandReceipt.class,receiptId);
            if(prior.isPresent()){require(prior.get().fingerprint().equals(fingerprint),"IDEMPOTENCY_CONFLICT");require(prior.get().resultType().equals(type.getSimpleName()),"IDEMPOTENCY_TYPE_CONFLICT");return codec.decode(prior.get().resultJson(),type);}
            T result=action.apply(tx);
            tx.save(new CommandReceipt(receiptId,0,actor.userId(),command,fingerprint,type.getSimpleName(),codec.encode(result),now()),-1);
            tx.save(new AuditEntry(id("audit"),0,actor.userId(),result.merchantId(),command,type.getSimpleName(),result.id(),security.hash(key),now()),-1);
            return result;
        });
    }
    public void emit(Repository tx,Actor actor,String eventType,Aggregate aggregate){
        tx.save(new OutboxEvent(id("evt"),0,aggregate.merchantId(),eventType,aggregate.getClass().getSimpleName(),aggregate.id(),aggregate.version(),actor.userId(),now(),Map.of("ownerId",aggregate.ownerId()),"NEW",0,now()),-1);
    }
    public void evidence(Repository tx,Actor actor,List<String> ids){require(ids!=null&&!ids.isEmpty()&&ids.size()<=8,"EVIDENCE_REQUIRED");for(String id:ids)owner(actor,tx.get(Evidence.class,id));}
    public static Repository.Query owned(String id){return new Repository.Query(id,null,null,null,100);}
    public static Repository.Query byMerchant(String id){return new Repository.Query(null,id,null,null,100);}
}
