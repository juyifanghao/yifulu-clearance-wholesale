package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.Optional;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;

/** 统一写命令执行、幂等回执与只读事务入口。 */
public interface CommandKernel {
    default <T extends Aggregate> T write(
            Actor actor,
            String command,
            String key,
            Object payload,
            Class<T> type,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action) {
        return write(actor, command, key, payload, type, guard, action, null);
    }

    <T extends Aggregate> T write(
            Actor actor,
            String command,
            String key,
            Object payload,
            Class<T> type,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard);

    <T extends Aggregate> T writeWithIdentity(
            Actor actor,
            String command,
            CaseSupport.ReceiptIdentity receipt,
            Class<T> type,
            Consumer<ReadRepository> authenticate,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard,
            String auditKey);

    CaseSupport.ReceiptIdentity receiptIdentity(Actor actor, String command, String key, Object payload);

    <T extends Aggregate> Optional<T> priorResult(
            ReadRepository tx, CaseSupport.ReceiptIdentity receipt, Class<T> type);

    <T extends Aggregate> T executeWithReceipt(
            Repository tx,
            Actor actor,
            String command,
            String key,
            CaseSupport.ReceiptIdentity receipt,
            Class<T> type,
            Function<Repository, T> action);

    void recordCommandOutcome(CaseSupport.CommandExecutionOutcome outcome);

    <T> T readOnly(Function<ReadRepository, T> work);
}
