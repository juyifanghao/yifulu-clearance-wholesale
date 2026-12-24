package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;

/** 清仓实拍瑕疵坐标点位传输对象（整数百分比 0..100，零浮点）。 */
public record FlawHotspotDTO(
        @NotBlank String id,
        @Min(0) @Max(100) int xPct,
        @Min(0) @Max(100) int yPct,
        @NotBlank String grade,
        @NotBlank String part,
        @NotBlank String note,
        String evidenceId) implements HttpData {}
