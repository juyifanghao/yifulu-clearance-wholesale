package com.yifulu.market.cases.shared;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.Objects;
import java.util.Optional;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;

/** 统一写命令执行、幂等回执与只读事务入口。 */
public interface CommandKernel {
    default <T extends Aggregate> T write(
            Actor actor,
            CommandId command,
            String key,
            Object payload,
            Class<T> type,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action) {
        return write(actor, Objects.requireNonNull(command, "command").receiptAction(), key, payload, type, guard,
                action, null);
    }

    default <T extends Aggregate> T write(
            Actor actor,
            CommandId command,
            String key,
            Object payload,
            Class<T> type,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        return write(actor, Objects.requireNonNull(command, "command").receiptAction(), key, payload, type, guard,
                action, receiptGuard);
    }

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

    default <T> T write(
            Actor actor,
            CommandId command,
            String key,
            Object payload,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        return write(
                actor,
                Objects.requireNonNull(command, "command").receiptAction(),
                key,
                payload,
                type,
                idExtractor,
                merchantIdExtractor,
                guard,
                action,
                receiptGuard);
    }

    default <T> T write(
            Actor actor,
            String command,
            String key,
            Object payload,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard) {
        throw new UnsupportedOperationException("Non-aggregate write not supported");
    }

    default <T extends Aggregate> T writeWithIdentity(
            Actor actor,
            CommandId command,
            ReceiptIdentity receipt,
            Class<T> type,
            Consumer<ReadRepository> authenticate,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard,
            String auditKey) {
        return writeWithIdentity(actor, Objects.requireNonNull(command, "command").receiptAction(), receipt, type,
                authenticate, guard, action, receiptGuard, auditKey);
    }

    <T extends Aggregate> T writeWithIdentity(
            Actor actor,
            String command,
            ReceiptIdentity receipt,
            Class<T> type,
            Consumer<ReadRepository> authenticate,
            Consumer<ReadRepository> guard,
            Function<Repository, T> action,
            BiConsumer<ReadRepository, T> receiptGuard,
            String auditKey);

    default ReceiptIdentity receiptIdentity(Actor actor, CommandId command, String key, Object payload) {
        return receiptIdentity(actor, Objects.requireNonNull(command, "command").receiptAction(), key, payload);
    }

    ReceiptIdentity receiptIdentity(Actor actor, String command, String key, Object payload);

    <T> Optional<T> priorResult(ReadRepository tx, ReceiptIdentity receipt, Class<T> type);

    default <T extends Aggregate> T executeWithReceipt(
            Repository tx,
            Actor actor,
            CommandId command,
            String key,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<Repository, T> action) {
        return executeWithReceipt(tx, actor, Objects.requireNonNull(command, "command").receiptAction(), key, receipt,
                type, action);
    }

    <T extends Aggregate> T executeWithReceipt(
            Repository tx,
            Actor actor,
            String command,
            String key,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<Repository, T> action);

    default <T> T executeWithReceipt(
            Repository tx,
            Actor actor,
            CommandId command,
            String key,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Function<Repository, T> action) {
        return executeWithReceipt(
                tx,
                actor,
                Objects.requireNonNull(command, "command").receiptAction(),
                key,
                receipt,
                type,
                idExtractor,
                merchantIdExtractor,
                action);
    }

    default <T> T executeWithReceipt(
            Repository tx,
            Actor actor,
            String command,
            String key,
            ReceiptIdentity receipt,
            Class<T> type,
            Function<T, String> idExtractor,
            Function<T, String> merchantIdExtractor,
            Function<Repository, T> action) {
        return action.apply(tx);
    }

    void recordCommandOutcome(CommandExecutionOutcome outcome);

    <T> T readOnly(Function<ReadRepository, T> work);
}
