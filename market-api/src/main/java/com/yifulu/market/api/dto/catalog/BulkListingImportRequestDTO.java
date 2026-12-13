package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;
import java.util.List;

/** 商品与清仓资产清单批量导入命令请求（单次上限 1..50 行；支持 dryRun=true 行级预检）。 */
public record BulkListingImportRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String scene,
        boolean dryRun,
        List<WholesaleImportRowDTO> wholesaleRows,
        List<ClearanceImportRowDTO> clearanceRows) {}
