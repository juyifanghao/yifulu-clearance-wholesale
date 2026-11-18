package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.util.*;
import java.util.function.Function;
/** 真实事务快照的单进程测试实现。不是生产数据库，也不冒充 MySQL 测试。 */
public class MemoryUnitOfWork implements UnitOfWork {
    protected Map<String,Aggregate> data=new HashMap<>();protected Map<String,String> claims=new HashMap<>();
    protected void commit(Map<String,Aggregate> next,Map<String,String> nextClaims){data=next;claims=nextClaims;}
    @Override public synchronized <T>T transact(Function<Repository,T> work){
        var next=new HashMap<>(data);var unique=new HashMap<>(claims);T result=work.apply(new Tx(next,unique));commit(next,unique);return result;
    }
    protected static final class Tx implements Repository {
        final Map<String,Aggregate> data;final Map<String,String> claims;
        Tx(Map<String,Aggregate>d,Map<String,String>c){data=d;claims=c;}
        String key(Class<?>type,String id){return AggregateTypes.name(type)+":"+id;}
        public <T extends Aggregate>Optional<T> find(Class<T>type,String id){return Optional.ofNullable(type.cast(data.get(key(type,id))));}
        public <T extends Aggregate>List<T> query(Class<T>type,Query q){return data.values().stream().filter(type::isInstance).map(type::cast).filter(a->q.ownerId()==null||a.ownerId().equals(q.ownerId())).filter(a->q.merchantId()==null||a.merchantId().equals(q.merchantId())).filter(a->q.state()==null||a.state().equals(q.state())).filter(a->q.afterId()==null||a.id().compareTo(q.afterId())>0).sorted(Comparator.comparing(Aggregate::id)).limit(q.limit()).toList();}
        public void save(Aggregate a,long expected){
            String key=key(a.getClass(),a.id());Aggregate old=data.get(key);
            if(expected==-1){BusinessException.require(old==null&&a.version()==0,"DUPLICATE_OR_BAD_INSERT");}
            else BusinessException.require(old!=null&&old.version()==expected&&a.version()>expected,"VERSION_CONFLICT");
            data.put(key,a);
        }
        public Optional<String>claimOwner(String ns,String key){return Optional.ofNullable(claims.get(ns+":"+key));}
        public void claim(String ns,String key,String owner){String existing=claims.putIfAbsent(ns+":"+key,owner);BusinessException.require(existing==null||existing.equals(owner),"UNIQUE_CLAIM_CONFLICT");}
    }
}
