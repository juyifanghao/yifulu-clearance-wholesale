import { productStatusLabel } from "../../constants/domainLabels";
import type { ProductStatus, SellerType, ToastMessage } from "../../types";

/** 卖家主体简短标签映射 */
export const sellerTypeLabel: Record<SellerType, string> = {
  SELF_OPERATED: "自营",
  FACTORY: "工厂",
  MERCHANT: "商家",
};

/** 卖家主体完整说明映射 */
export const sellerTypeFullLabel: Record<SellerType, string> = {
  SELF_OPERATED: "平台自营",
  FACTORY: "源头工厂",
  MERCHANT: "认证商家",
};

/** 卖家身份类型徽标 */
export function SellerTypeBadge({
  sellerType,
}: {
  sellerType?: SellerType | string | null;
}) {
  if (
    sellerType !== "SELF_OPERATED" &&
    sellerType !== "FACTORY" &&
    sellerType !== "MERCHANT"
  ) {
    return null;
  }
  const cls =
    sellerType === "SELF_OPERATED"
      ? "seller-self"
      : sellerType === "FACTORY"
        ? "seller-factory"
        : "seller-merchant";
  return (
    <span
      className={`seller-badge ${cls}`}
      title={sellerTypeFullLabel[sellerType]}
    >
      {sellerTypeLabel[sellerType]}
    </span>
  );
}

/** 状态徽标语义色系 */
export type BadgeTone = "blue" | "green" | "orange" | "red" | "gray";

/** 根据状态文案或后端枚举推导状态徽标语义色 */
export function inferStatusBadgeTone(
  status: string,
  tone?: BadgeTone,
): BadgeTone {
  if (tone) return tone;
  if (status.includes("已退回")) {
    return "green";
  }
  if (
    status.includes("异常") ||
    status.includes("售后") ||
    status.includes("驳回") ||
    status.includes("暂停") ||
    status.includes("差异") ||
    status.includes("失败") ||
    status.includes("耗尽") ||
    status.includes("停用") ||
    status === "REJECTED" ||
    status === "SUSPENDED" ||
    status === "PAYMENT_EXCEPTION" ||
    status === "SHIPPING_EXCEPTION" ||
    status === "CAPTURED_EXCEPTION" ||
    status === "ABNORMAL"
  ) {
    return "red";
  }
  if (
    status.includes("待") ||
    status.includes("介入") ||
    status.includes("处理中") ||
    status.includes("执行中") ||
    status.includes("退款中") ||
    status.includes("核实中") ||
    status.includes("核对中") ||
    status === "PENDING_REVIEW" ||
    status === "REQUESTED" ||
    status === "EXECUTING" ||
    status === "PENDING" ||
    status === "CLOSING"
  ) {
    return "orange";
  }
  if (
    status.includes("完成") ||
    status.includes("经营中") ||
    status.includes("营业中") ||
    status.includes("在售") ||
    status.includes("一致") ||
    status.includes("已到账") ||
    status.includes("已退款") ||
    status.includes("已核验") ||
    status.includes("已开票") ||
    status.includes("已同步") ||
    status.includes("正常合作") ||
    status.includes("启用") ||
    status === "PUBLISHED" ||
    status === "ACTIVE" ||
    status === "SUCCEEDED" ||
    status === "VERIFIED"
  ) {
    return "green";
  }
  if (
    status.includes("部分发货") ||
    status.includes("已发货") ||
    status.includes("配送中")
  ) {
    return "blue";
  }
  return "gray";
}

/** 通用状态徽标组件 */
export function StatusBadge({
  status,
  tone,
}: {
  status: string;
  tone?: BadgeTone;
}) {
  const inferred = inferStatusBadgeTone(status, tone);
  const text = productStatusLabel[status as ProductStatus] || status;
  return (
    <span className={`status status-${inferred}`}>
      <i />
      {text}
    </span>
  );
}

/** 首字头像徽章 */
export function Avatar({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return <span className={`avatar ${className}`}>{text.slice(0, 1)}</span>;
}

/** 全局轻提示消息堆叠容器 */
export function Toasts({ messages }: { messages: ToastMessage[] }) {
  return (
    <div className="toast-stack">
      {messages.map((message) => (
        <div key={message.id} className={`toast toast-${message.tone}`}>
          <span className="toast-dot" />
          {message.text}
        </div>
      ))}
    </div>
  );
}
