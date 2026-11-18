package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.sql.*;
import java.util.*;
import java.util.function.*;
/** MySQL 8 实现：聚合快照 + 筛选索引 + 唯一认领。测试库必须预先执行迁移。 */
public final class JdbcUnitOfWork implements UnitOfWork {
    @FunctionalInterface public interface ConnectionFactory{Connection open()throws SQLException;}
    private final ConnectionFactory factory;private final Codec codec;
    public JdbcUnitOfWork(ConnectionFactory factory,Codec codec){this.factory=factory;this.codec=codec;}
    public JdbcUnitOfWork(String url,String username,String password,Codec codec){this(()->DriverManager.getConnection(url,username,password),codec);}
    @Override public <T>T transact(Function<Repository,T> work){try(var connection=factory.open()){
        connection.setAutoCommit(false);connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
        try{T result=work.apply(new Tx(connection));connection.commit();return result;}
        catch(RuntimeException|Error e){try{connection.rollback();}catch(SQLException rollback){e.addSuppressed(rollback);}throw e;}
    }catch(SQLException e){throw sqlError(e);}}
    private RuntimeException sqlError(SQLException e){if(e.getSQLState()!=null&&e.getSQLState().startsWith("23"))return new BusinessException("DATABASE_CONSTRAINT_CONFLICT");if(e.getErrorCode()==1213||e.getErrorCode()==1205)return new BusinessException("DATABASE_RETRYABLE_CONFLICT");return new IllegalStateException("Database operation failed; check server-side SQLState "+e.getSQLState(),e);}
    private final class Tx implements Repository {
        final Connection c;Tx(Connection c){this.c=c;}
        public <T extends Aggregate>Optional<T> find(Class<T>type,String id){try(var p=c.prepareStatement("SELECT payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=? FOR UPDATE")){p.setString(1,AggregateTypes.name(type));p.setString(2,id);try(var r=p.executeQuery()){return r.next()?Optional.of(codec.decode(r.getString(1),type)):Optional.empty();}}catch(SQLException e){throw sqlError(e);}}
        public <T extends Aggregate>List<T> query(Class<T>type,Query q){
            StringBuilder sql=new StringBuilder("SELECT payload FROM aggregate_snapshot WHERE aggregate_type=?");var args=new ArrayList<String>();args.add(AggregateTypes.name(type));
            if(q.ownerId()!=null){sql.append(" AND owner_id=?");args.add(q.ownerId());}if(q.merchantId()!=null){sql.append(" AND merchant_id=?");args.add(q.merchantId());}if(q.state()!=null){sql.append(" AND aggregate_state=?");args.add(q.state());}if(q.afterId()!=null){sql.append(" AND aggregate_id>?");args.add(q.afterId());}sql.append(" ORDER BY aggregate_id LIMIT ? FOR UPDATE");
            try(var p=c.prepareStatement(sql.toString())){for(int i=0;i<args.size();i++)p.setString(i+1,args.get(i));p.setInt(args.size()+1,q.limit());try(var r=p.executeQuery()){var out=new ArrayList<T>();while(r.next())out.add(codec.decode(r.getString(1),type));return out;}}catch(SQLException e){throw sqlError(e);}
        }
        public void save(Aggregate a,long expected){
            BusinessException.require(expected==-1?a.version()==0:a.version()>expected,"INVALID_AGGREGATE_VERSION");
            String sql=expected==-1?"INSERT INTO aggregate_snapshot(owner_id,merchant_id,aggregate_state,version,payload,aggregate_type,aggregate_id) VALUES(?,?,?,?,?,?,?)":"UPDATE aggregate_snapshot SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=? WHERE aggregate_type=? AND aggregate_id=? AND version=?";
            try(var p=c.prepareStatement(sql)){p.setString(1,a.ownerId());p.setString(2,a.merchantId());p.setString(3,a.state());p.setLong(4,a.version());p.setString(5,codec.encode(a));p.setString(6,AggregateTypes.name(a.getClass()));p.setString(7,a.id());if(expected!=-1)p.setLong(8,expected);BusinessException.require(p.executeUpdate()==1,"VERSION_CONFLICT");}catch(SQLException e){throw sqlError(e);}
        }
        public Optional<String>claimOwner(String ns,String key){try(var p=c.prepareStatement("SELECT owner_id FROM unique_claim WHERE claim_namespace=? AND claim_key=? FOR UPDATE")){p.setString(1,ns);p.setString(2,key);try(var r=p.executeQuery()){return r.next()?Optional.of(r.getString(1)):Optional.empty();}}catch(SQLException e){throw sqlError(e);}}
        public void claim(String ns,String key,String owner){Optional<String>old=claimOwner(ns,key);if(old.isPresent()){BusinessException.require(old.get().equals(owner),"UNIQUE_CLAIM_CONFLICT");return;}try(var p=c.prepareStatement("INSERT INTO unique_claim(claim_namespace,claim_key,owner_id) VALUES(?,?,?)")){p.setString(1,ns);p.setString(2,key);p.setString(3,owner);p.executeUpdate();}catch(SQLException e){throw sqlError(e);}}
    }
}
