import { useState } from "react";
import {
  CUSTOM_UNIT_INPUT_HINT,
  EXTENDED_INDUSTRY_UNITS,
  readRecentCustomUnits,
  saveRecentCustomUnit,
} from "../../../domain/unitDictionary";

/**
 * 批发与清仓通用的「计价单位」快捷选择与自定义引导辅助条（Issue #325）：
 * 保留基础快捷标签、支持展开行业常用单位字典、记忆最近输入的自定义单位并提示写法一致性。
 */
export function UnitFieldAssist({
  value,
  builtInUnits,
  storageScope,
  disabled = false,
  lockedValue = null,
  onSelectUnit,
  extraHint,
}: {
  value: string;
  builtInUnits: readonly string[];
  storageScope: string;
  disabled?: boolean;
  lockedValue?: string | null;
  onSelectUnit: (unit: string) => void;
  extraHint?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [recentUnits, setRecentUnits] = useState<string[]>(() =>
    readRecentCustomUnits(storageScope, builtInUnits),
  );

  const builtInSet = new Set(builtInUnits);
  const extraUnits = EXTENDED_INDUSTRY_UNITS.filter((item) => !builtInSet.has(item));

  const pickUnit = (nextUnit: string) => {
    setRecentUnits(saveRecentCustomUnit(nextUnit, storageScope, builtInUnits));
    onSelectUnit(nextUnit);
  };

  return (
    <>
      <div className="quick-pill-bar">
        {builtInUnits.map((pill) => (
          <button
            type="button"
            key={pill}
            disabled={disabled && lockedValue !== pill}
            className={`quick-pill ${value === pill ? "is-active" : ""}`}
            onClick={() => pickUnit(pill)}
          >
            {pill}
          </button>
        ))}
        {!disabled && (
          <button
            type="button"
            className={`quick-pill ${expanded ? "is-active" : ""}`}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "收起行业单位" : "更多行业单位"}
          </button>
        )}
      </div>

      {!disabled && recentUnits.length > 0 && (
        <div className="quick-pill-bar" aria-label="最近使用的自定义单位">
          <small>最近使用：</small>
          {recentUnits.map((unitItem) => (
            <button
              type="button"
              key={`recent-${unitItem}`}
              className={`quick-pill ${value === unitItem ? "is-active" : ""}`}
              onClick={() => pickUnit(unitItem)}
            >
              {unitItem}
            </button>
          ))}
        </div>
      )}

      {!disabled && expanded && (
        <div className="quick-pill-bar" aria-label="行业常用计价单位字典">
          {extraUnits.map((unitItem) => (
            <button
              type="button"
              key={`industry-${unitItem}`}
              className={`quick-pill ${value === unitItem ? "is-active" : ""}`}
              onClick={() => pickUnit(unitItem)}
            >
              {unitItem}
            </button>
          ))}
        </div>
      )}

      <small>{extraHint || CUSTOM_UNIT_INPUT_HINT}</small>
    </>
  );
}
