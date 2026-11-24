import { useEffect, type ReactNode } from "react";
import { EmptyState, Icon } from "../../components/ui";
import type { Product } from "../../types";

export const price = (value: number) =>
  `¥${value.toLocaleString("zh-CN", {
    minimumFractionDigits: value < 10 && value % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;

export const priceRange = (product: Product) => {
  if (!product.tiers?.length) return price(product.price);
  const values = product.tiers.map((tier) => tier.unitPrice);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  return minVal === maxVal
    ? price(minVal)
    : `${price(minVal)} - ${price(maxVal)}`;
};

export async function copyTextToClipboard(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "true");
    area.className = "sr-copy-buffer";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function SupplierPageHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="supplier-page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="supplier-page-heading-actions">{action}</div>}
    </div>
  );
}

export function SupplierKpiStrip({
  items,
  className = "",
}: {
  items: Array<{
    label: string;
    value: string | number;
    helper?: string;
    dot?: "green" | "gray" | "orange" | "red" | "blue";
    active?: boolean;
    onClick?: () => void;
  }>;
  className?: string;
}) {
  return (
    <div className={`supplier-kpi-strip ${className}`.trim()}>
      {items.map((item) => {
        const classes = [
          item.onClick ? "is-clickable" : "",
          item.active ? "is-active" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            type="button"
            key={item.label}
            className={classes}
            onClick={item.onClick}
            disabled={!item.onClick}
          >
            <span className="supplier-kpi-label">
              {item.dot && <i className={`kpi-dot kpi-dot-${item.dot}`} />}
              {item.label}
            </span>
            <b>{item.value}</b>
            {item.helper && <small>{item.helper}</small>}
          </button>
        );
      })}
    </div>
  );
}

export function SupplierTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="supplier-tabs" role="tablist">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={item.value === value}
          className={item.value === value ? "is-active" : ""}
          onClick={() => onChange(item.value)}
        >
          {item.label}
          {typeof item.count === "number" && <em>({item.count})</em>}
        </button>
      ))}
    </div>
  );
}

export function SupplierDrawer({
  title,
  subtitle,
  onClose,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <>
      <div
        className="supplier-drawer-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`supplier-drawer ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="supplier-drawer-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            type="button"
            className="supplier-drawer-close"
            onClick={onClose}
            aria-label="关闭抽屉"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}

export function SupplierEmpty({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return <EmptyState title={title} desc={description} />;
}

export function SupplierTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="supplier-table-skeleton" aria-label="数据加载中">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index}>
          <i />
          <span />
          <span />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}

export const formatDateTimeInput = (date: Date) => {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000)
    .toISOString()
    .slice(0, 16);
};
