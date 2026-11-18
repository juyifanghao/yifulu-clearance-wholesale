package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.catalog.Category;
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
    public void platform(Repository tx,Actor actor,String permission){require(hasPlatformPermission(tx,actor,permission),"FORBIDDEN");}
    public void platformAny(Repository tx,Actor actor,Set<String> permissions){require(hasPlatformAny(tx,actor,permissions),"FORBIDDEN");}
    public boolean hasPlatformPermission(Repository tx,Actor actor,String permission){return platformPermissions(tx,actor).contains(permission);}
    public boolean hasPlatformAny(Repository tx,Actor actor,Set<String> permissions){var granted=platformPermissions(tx,actor);return permissions.stream().anyMatch(granted::contains);}
    public Set<String> platformPermissions(Repository tx,Actor actor){
        var u=user(tx,actor);if(u.has("ADMIN"))return PermissionCatalog.ALL;
        var out=new TreeSet<>(u.permissions());out.addAll(dynamicPermissions(tx,actor.userId(),"PLATFORM",""));return Collections.unmodifiableSet(out);
    }
    public Set<String> platformRoles(Repository tx,Actor actor){
        var u=user(tx,actor);var out=new TreeSet<>(u.platformRoles());out.addAll(dynamicRoleCodes(tx,actor.userId(),"PLATFORM",""));return Collections.unmodifiableSet(out);
    }
    public Merchant merchant(Repository tx,Actor actor,String id,String permission){var merchant=tx.get(Merchant.class,id);require(hasMerchantPermission(tx,actor,id,permission),"FORBIDDEN");return merchant;}
    public Merchant merchantAny(Repository tx,Actor actor,String id,Set<String> permissions){var merchant=tx.get(Merchant.class,id);require(hasMerchantAny(tx,actor,id,permissions),"FORBIDDEN");return merchant;}
    public boolean hasMerchantPermission(Repository tx,Actor actor,String id,String permission){return merchantPermissions(tx,actor,id).contains(permission);}
    public boolean hasMerchantAny(Repository tx,Actor actor,String id,Set<String> permissions){var granted=merchantPermissions(tx,actor,id);return permissions.stream().anyMatch(granted::contains);}
    public Set<String> merchantPermissions(Repository tx,Actor actor,String id){
        user(tx,actor);var merchant=tx.get(Merchant.class,id);
        var out=new TreeSet<>(merchant.permissions(actor.userId()));out.addAll(dynamicPermissions(tx,actor.userId(),"MERCHANT",id));return Collections.unmodifiableSet(out);
    }
    public Set<String> merchantRoles(Repository tx,Actor actor,String id){
        user(tx,actor);var merchant=tx.get(Merchant.class,id);
        var out=new TreeSet<>(merchant.members().getOrDefault(actor.userId(),Set.of()));out.addAll(dynamicRoleCodes(tx,actor.userId(),"MERCHANT",id));return Collections.unmodifiableSet(out);
    }
    public boolean isMerchantMember(Repository tx,Actor actor,String id){
        user(tx,actor);var merchant=tx.get(Merchant.class,id);if(merchant.ownerId().equals(actor.userId())||merchant.members().containsKey(actor.userId()))return true;
        return !activeBindings(tx,actor.userId(),"MERCHANT",id).isEmpty();
    }
    public long permissionRevision(Repository tx,String scopeType,String scopeId){
        return tx.find(PermissionRevision.class,PermissionRevision.keyOf(scopeType,scopeId)).map(PermissionRevision::revision).orElse(0L);
    }
    public PermissionRevision bumpPermissionRevision(Repository tx,String scopeType,String scopeId){
        String key=PermissionRevision.keyOf(scopeType,scopeId);
        var old=tx.find(PermissionRevision.class,key);
        var next=old.isPresent()?old.get().next(now()):new PermissionRevision(key,0,scopeType,scopeType.equals("MERCHANT")?scopeId:"",1,now());
        tx.save(next,old.map(PermissionRevision::version).orElse(-1L));
        return next;
    }
    public AccessContext accessContext(Repository tx,Actor actor){
        var u=user(tx,actor);
        var scopes=new LinkedHashMap<String,MerchantScope>();String cursor=null;
        do{var page=tx.query(Merchant.class,new Repository.Query(null,null,null,cursor,100));
            for(var m:page){boolean isOwner=m.ownerId().equals(actor.userId());var roles=merchantRoles(tx,actor,m.id());
                if(isOwner||!roles.isEmpty())scopes.put(m.id(),new MerchantScope(m.id(),m.legalName(),m.state(),isOwner,roles,merchantPermissions(tx,actor,m.id()),permissionRevision(tx,"MERCHANT",m.id())));}
            cursor=page.size()==100?page.get(page.size()-1).id():null;
        }while(cursor!=null);
        return new AccessContext(u.id(),u.login(),u.has("ADMIN"),platformRoles(tx,actor),platformPermissions(tx,actor),permissionRevision(tx,"PLATFORM",""),scopes);
    }
    private List<RoleBinding> activeBindings(Repository tx,String userId,String scopeType,String scopeId){
        String target=scopeType.equals("MERCHANT")?scopeId:"";var out=new ArrayList<RoleBinding>();String cursor=null;
        do{var page=tx.query(RoleBinding.class,new Repository.Query(userId,target,"ACTIVE",cursor,100));
            for(var b:page)if(b.scopeType().equals(scopeType)&&b.scopeId().equals(target))out.add(b);
            cursor=page.size()==100?page.get(page.size()-1).id():null;
        }while(cursor!=null);
        return out;
    }
    private Set<String> dynamicPermissions(Repository tx,String userId,String scopeType,String scopeId){
        var out=new TreeSet<String>();String prefix=scopeType.equals("PLATFORM")?"platform.":"merchant.";
        for(var binding:activeBindings(tx,userId,scopeType,scopeId)){
            var role=tx.find(RoleDefinition.class,binding.roleId());
            if(role.isPresent()&&role.get().enabled()&&role.get().scopeType().equals(scopeType)&&role.get().scopeId().equals(binding.scopeId()))
                for(String p:role.get().permissions())if(PermissionCatalog.ALL.contains(p)&&p.startsWith(prefix))out.add(p);
        }
        return out;
    }
    private Set<String> dynamicRoleCodes(Repository tx,String userId,String scopeType,String scopeId){
        var out=new TreeSet<String>();
        for(var binding:activeBindings(tx,userId,scopeType,scopeId)){
            var role=tx.find(RoleDefinition.class,binding.roleId());
            if(role.isPresent()&&role.get().enabled()&&role.get().scopeType().equals(scopeType)&&role.get().scopeId().equals(binding.scopeId()))out.add(role.get().code());
        }
        return out;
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
    public void recordReview(Repository tx,Actor reviewer,String merchantId,String targetType,String targetId,long targetVersion,String decision,String reason,Object snapshot){
        tx.save(new ReviewRecord(id("rev"),0,reviewer.userId(),merchantId,targetType,targetId,targetVersion,decision,reason,codec.encode(snapshot),now()),-1);
    }
    public boolean categoryAllowed(Repository tx,String code,String scene){
        if(code==null||code.isBlank())return false;
        var persisted=tx.find(Category.class,code);
        if(persisted.isPresent())return scene==null?persisted.get().enabled():persisted.get().supportsScene(scene);
        return settings.categories().contains(code);
    }
    public void requireCategory(Repository tx,String code,String scene){require(categoryAllowed(tx,code,scene),"CATEGORY_NOT_ALLOWED");}
    public void evidence(Repository tx,Actor actor,List<String> ids){require(ids!=null&&!ids.isEmpty()&&ids.size()<=8,"EVIDENCE_REQUIRED");for(String id:ids)owner(actor,tx.get(Evidence.class,id));}
    public static Repository.Query owned(String id){return new Repository.Query(id,null,null,null,100);}
    public static Repository.Query byMerchant(String id){return new Repository.Query(null,id,null,null,100);}
}
