package com.yifulu.market.domain.catalog.model.valobj;

import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 清仓实拍瑕疵坐标点位值对象（不可变 record，零浮点）。
 *
 * <p>坐标 {@code xPct}、{@code yPct} 采用整数百分比 {@code [0, 100]} 表达，最多允许 12 个点位。
 */
public record FlawHotspot(
        String id,
        int xPct,
        int yPct,
        String grade,
        String part,
        String note,
        String evidenceId) {
    public static final int MAX_COUNT = 12;

    public FlawHotspot {
        id = Checks.text(id, "FLAW_HOTSPOT_ID", 80);
        require(xPct >= 0 && xPct <= 100, CommonErrorCode.INVALID_ARGUMENT);
        require(yPct >= 0 && yPct <= 100, CommonErrorCode.INVALID_ARGUMENT);
        grade = Checks.text(grade, "FLAW_HOTSPOT_GRADE", 40);
        part = Checks.text(part, "FLAW_HOTSPOT_PART", 120);
        note = Checks.text(note, "FLAW_HOTSPOT_NOTE", 500);
        evidenceId = evidenceId == null ? "" : evidenceId.strip();
        if (!evidenceId.isEmpty()) {
            evidenceId = Checks.text(evidenceId, "FLAW_HOTSPOT_EVIDENCE_ID", 200);
        }
    }
}
