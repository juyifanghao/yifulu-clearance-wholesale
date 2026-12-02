package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Instant;

/** 用例运行期基础设施能力（ID、时钟、工作单元、编解码、安全、配置、前置校验与诊断日志）。 */
public interface CaseRuntime {
    String id(String prefix);

    Instant now();

    UnitOfWork uow();

    Codec codec();

    SecurityPort security();

    Clock clock();

    Settings settings();

    CommandValidation validation();

    DiagnosticLogPort log();
}
