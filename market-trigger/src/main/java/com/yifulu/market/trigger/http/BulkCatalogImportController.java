package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.catalog.BulkListingImportRequestDTO;
import com.yifulu.market.api.dto.catalog.BulkListingImportResponseDTO;
import com.yifulu.market.cases.catalog.BulkCatalogImportCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 商品与清仓资产清单批量导入写命令控制器（POST /api/commands/listing.batchImport）。 */
@RestController
@RequestMapping("/api/commands")
public class BulkCatalogImportController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final BulkCatalogImportCases bulkImportCases;

    public BulkCatalogImportController(BulkCatalogImportCases bulkImportCases) {
        this.bulkImportCases = Objects.requireNonNull(bulkImportCases, "bulkImportCases");
    }

    @CommandEndpoint("listing.batchImport")
    @PostMapping("/listing.batchImport")
    public BulkListingImportResponseDTO batchImport(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody BulkListingImportRequestDTO request) {
        var result = bulkImportCases.batchImport(actor, idempotencyKey, request);
        return new BulkListingImportResponseDTO(
                result.id(),
                result.merchantId(),
                result.scene(),
                result.dryRun(),
                result.totalRows(),
                result.validRows(),
                result.createdCount(),
                result.createdListingIds(),
                result.results());
    }
}
