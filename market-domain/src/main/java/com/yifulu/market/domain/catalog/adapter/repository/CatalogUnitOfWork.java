package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.UnitOfWork;
import java.util.function.Function;

public interface CatalogUnitOfWork extends UnitOfWork {
    <T> T readCatalog(Function<CatalogReadRepository, T> work);

    @Override
    default <T> T readOnly(Function<ReadRepository, T> work) {
        return readCatalog(work::apply);
    }
}
