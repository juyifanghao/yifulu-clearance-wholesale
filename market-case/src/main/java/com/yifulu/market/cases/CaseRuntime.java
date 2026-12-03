package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.UnitOfWork;
import java.util.function.Function;

/** 写用例与后台任务运行期能力：在只读能力基础上额外提供 ID 生成与写事务工作单元。 */
public interface CaseRuntime extends ReadOnlyCaseRuntime {
    String id(String prefix);

    UnitOfWork uow();

    @Override
    default <T> T readOnly(Function<ReadRepository, T> work) {
        return uow().readOnly(work);
    }
}
