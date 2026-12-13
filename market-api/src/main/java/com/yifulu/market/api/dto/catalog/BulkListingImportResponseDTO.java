package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;

/** 商品批量导入响应（包含预检报告或正式入库待审商品 ID 清单）。 */
public record BulkListingImportResponseDTO(
        String batchId,
        String merchantId,
        String scene,
        boolean dryRun,
        int totalRows,
        int validRows,
        int createdCount,
        List<String> createdListingIds,
        List<BulkListingImportRowResultDTO> results) implements HttpData {}
