package com.yifulu.market.cases.shared;

import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Instant;
import java.util.function.Function;

/** 只读查询运行期能力：提供只读事务、时钟、编解码、哈希、配置、前置只读校验与日志，类型层面不暴露写事务。 */
public interface ReadOnlyCaseRuntime {
    Instant now();

    Codec codec();

    SecurityPort security();

    Clock clock();

    Settings settings();

    CommandValidation validation();

    DiagnosticLogPort log();

    <T> T readOnly(Function<ReadRepository, T> work);
}
