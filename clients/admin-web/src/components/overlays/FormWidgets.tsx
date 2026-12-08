import { useRef, useState, type DragEvent } from "react";
import type { SellerType } from "../../types";
import { Icon, PERMISSION_LABELS } from "../primitives";

/** 电子发票 PDF 拖拽上传卡片 */
export function PdfUploadCard({
  file,
  required = false,
  hint = "支持标准电子发票 PDF，单个文件不超过 2MB",
  onSelect,
}: {
  file: File | null;
  required?: boolean;
  hint?: string;
  onSelect: (next: File | null) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (dropped) onSelect(dropped);
  };

  return (
    <div
      className={`pdf-upload-card ${dragging ? "is-dragging" : ""} ${file ? "has-file" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        required={required && !file}
        className="sr-only-input"
        onChange={(event) => {
          const picked = event.target.files?.[0] ?? null;
          onSelect(picked);
          event.target.value = "";
        }}
      />
      {file ? (
        <div className="pdf-file-summary">
          <span className="pdf-badge">PDF</span>
          <div className="pdf-file-meta">
            <b>{file.name}</b>
            <small>{(file.size / 1024).toFixed(1)} KB · 已就绪待上传</small>
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="link-button"
              onClick={() => inputRef.current?.click()}
            >
              更换文件
            </button>
            <button
              type="button"
              className="link-button link-red"
              onClick={() => onSelect(null)}
            >
              移除
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="pdf-drop-trigger"
          onClick={() => inputRef.current?.click()}
        >
          <span className="pdf-upload-icon">
            <Icon name="download" size={20} />
          </span>
          <b>点击选择或拖拽电子发票 PDF 到此处</b>
          <small>{hint}</small>
        </button>
      )}
    </div>
  );
}

const SELLER_TYPE_OPTIONS: Array<{
  value: SellerType;
  title: string;
  desc: string;
  icon: string;
}> = [
  {
    value: "MERCHANT",
    title: "认证商家",
    desc: "标准实名商贸企业主体，支持清仓与批发双板块经营",
    icon: "shop",
  },
  {
    value: "FACTORY",
    title: "源头工厂",
    desc: "自有产线与大宗供货能力，前台展示源头工厂认证标识",
    icon: "warehouse",
  },
  {
    value: "SELF_OPERATED",
    title: "平台自营",
    desc: "平台直营仓店体系，买家订单支持在系统内申请电子发票",
    icon: "shield",
  },
];

/** 卖家主体身份类型单选卡片组 */
export function SellerTypeRadioGroup({
  value,
  currentValue,
  allowedTypes,
  onChange,
}: {
  value: SellerType;
  currentValue?: SellerType;
  allowedTypes?: SellerType[];
  onChange: (next: SellerType) => void;
}) {
  const visibleOptions =
    allowedTypes && allowedTypes.length > 0
      ? SELLER_TYPE_OPTIONS.filter((card) => allowedTypes.includes(card.value))
      : SELLER_TYPE_OPTIONS;
  return (
    <div className="seller-radio-grid">
      {visibleOptions.map((card) => {
        const selected = value === card.value;
        const isCurrent = currentValue === card.value;
        return (
          <button
            key={card.value}
            type="button"
            className={`seller-radio-card ${selected ? "is-selected" : ""}`}
            onClick={() => onChange(card.value)}
          >
            <span className="seller-radio-head">
              <span className="seller-radio-icon">
                <Icon name={card.icon} size={16} />
              </span>
              <b>
                {card.title}
                {isCurrent ? "（当前）" : ""}
              </b>
              <i className="seller-radio-check">{selected ? "✓" : ""}</i>
            </span>
            <small>{card.desc}</small>
          </button>
        );
      })}
    </div>
  );
}

/** 已知成员账号快捷填入选项条 */
export function AccountQuickPickBar({
  accounts,
  value,
  onSelect,
  label = "已知账号快捷填入：",
}: {
  accounts: Array<[string, string]>;
  value: string;
  onSelect: (userId: string) => void;
  label?: string;
}) {
  if (accounts.length === 0) return null;
  return (
    <div className="preset-reason-wrap">
      <span className="preset-reason-label">{label}</span>
      <div className="quick-pill-bar">
        {accounts.map(([uid, name]) => (
          <button
            key={uid}
            type="button"
            className={`quick-pill ${value === uid ? "is-active" : ""}`}
            onClick={() => onSelect(uid)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 分组权限码勾选矩阵 */
export function PermissionMatrix({
  groups,
  selected,
  onToggleCode,
  onToggleGroup,
}: {
  groups: ReadonlyArray<{ title: string; codes: readonly string[] }>;
  selected: string[];
  onToggleCode: (code: string) => void;
  onToggleGroup: (codes: readonly string[]) => void;
}) {
  return (
    <div className="perm-matrix-wrap mt-14">
      {groups.map((group) => {
        const checkedCount = group.codes.filter((c) =>
          selected.includes(c),
        ).length;
        const allChecked = checkedCount === group.codes.length;
        return (
          <div className="perm-matrix-group" key={group.title}>
            <div className="perm-matrix-head">
              <b>
                {group.title}
                <small>
                  （{checkedCount}/{group.codes.length}）
                </small>
              </b>
              <button
                type="button"
                className="link-button"
                onClick={() => onToggleGroup(group.codes)}
              >
                {allChecked ? "清空本组" : "全选本组"}
              </button>
            </div>
            <div className="permission-code-grid">
              {group.codes.map((permission) => (
                <label key={permission} className="live-category-chip">
                  <input
                    type="checkbox"
                    checked={selected.includes(permission)}
                    onChange={() => onToggleCode(permission)}
                  />
                  <span>{PERMISSION_LABELS[permission] ?? permission}</span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
