import { useState } from "react";
import { Button, Space, Tag } from "antd";
import {
  CUSTOM_UNIT_INPUT_HINT,
  EXTENDED_INDUSTRY_UNITS,
  readRecentCustomUnits,
  saveRecentCustomUnit,
} from "../../../domain/unitDictionary";

/**
 * 批发与清仓通用的「计价单位」快捷选择与自定义引导辅助条（Ant Design v6 Tag）：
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
  const extraUnits = EXTENDED_INDUSTRY_UNITS.filter(
    (item) => !builtInSet.has(item),
  );

  const pickUnit = (nextUnit: string) => {
    if (disabled && lockedValue !== nextUnit) return;
    setRecentUnits(saveRecentCustomUnit(nextUnit, storageScope, builtInUnits));
    onSelectUnit(nextUnit);
  };

  return (
    <div className="mt-1.5 space-y-1.5">
      <Space size={[6, 6]} wrap>
        {builtInUnits.map((pill) => {
          const isLockedOut = disabled && lockedValue !== pill;
          return (
            <Tag
              key={pill}
              color={value === pill ? "orange" : "default"}
              className={[
                "m-0 select-none",
                isLockedOut ? "cursor-not-allowed opacity-50" : "cursor-pointer",
              ].join(" ")}
              onClick={() => pickUnit(pill)}
            >
              {pill}
            </Tag>
          );
        })}
        {!disabled && (
          <Button
            type="link"
            size="small"
            className="h-auto p-0 text-caption"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "收起行业单位" : "更多行业单位"}
          </Button>
        )}
      </Space>

      {!disabled && recentUnits.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          aria-label="最近使用的自定义单位"
        >
          <span className="text-caption text-ink-muted">最近使用：</span>
          {recentUnits.map((unitItem) => (
            <Tag
              key={`recent-${unitItem}`}
              color={value === unitItem ? "orange" : "default"}
              className="m-0 cursor-pointer select-none"
              onClick={() => pickUnit(unitItem)}
            >
              {unitItem}
            </Tag>
          ))}
        </div>
      )}

      {!disabled && expanded && (
        <div
          className="flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-canvas-subtle p-2"
          aria-label="行业常用计价单位字典"
        >
          {extraUnits.map((unitItem) => (
            <Tag
              key={`industry-${unitItem}`}
              color={value === unitItem ? "orange" : "default"}
              className="m-0 cursor-pointer select-none"
              onClick={() => pickUnit(unitItem)}
            >
              {unitItem}
            </Tag>
          ))}
        </div>
      )}

      <div className="text-caption text-ink-muted">
        {extraHint || CUSTOM_UNIT_INPUT_HINT}
      </div>
    </div>
  );
}
