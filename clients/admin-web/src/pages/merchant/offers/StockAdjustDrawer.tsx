import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  InputNumber,
  Row,
  Segmented,
  Space,
  Statistic,
  Tag,
} from "antd";
import { MAX_INVENTORY_ON_HAND } from "../../../domain/managementConsole";
import {
  formatMerchantClientError,
  useAdjustMerchantInventoryMutation,
  useMerchantInventoryItemQuery,
  type MerchantInventorySnapshot,
} from "../../../queries/merchantQueries";
import type { Product } from "../../../types";
import { OfferDrawer } from "./OfferDrawer";
import {
  STOCK_ADJUST_REASON_MAX_LENGTH,
  STOCK_DELTA_PILLS,
  STOCK_REASON_PILLS,
} from "./offerHelpers";

const DEFAULT_STOCK_QUANTITY = 50;
const DEFAULT_STOCK_REASON = "新批次到货入库";

export function StockAdjustDrawer({
  liveUserId,
  product,
  canAdjust,
  readOnlyReason,
  onClose,
  onAdjusted,
}: {
  liveUserId?: string;
  product: Product;
  canAdjust: boolean;
  readOnlyReason?: string;
  onClose: () => void;
  onAdjusted: (snapshot: MerchantInventorySnapshot) => Promise<void> | void;
}) {
  const stockId = product.stockId || product.offerId || product.id;
  const [direction, setDirection] = useState<"ADD" | "SUB">("ADD");
  const [quantity, setQuantity] = useState<number | null>(DEFAULT_STOCK_QUANTITY);
  const [reason, setReason] = useState(DEFAULT_STOCK_REASON);
  const [error, setError] = useState("");

  const inventoryQuery = useMerchantInventoryItemQuery(
    liveUserId,
    product.merchantId,
    stockId,
    Boolean(stockId),
  );
  const adjustMutation = useAdjustMerchantInventoryMutation(
    liveUserId,
    product.merchantId,
  );

  const fallbackReserved = product.reserved ?? 0;
  const snapshot: MerchantInventorySnapshot = inventoryQuery.data ?? {
    id: stockId,
    version: product.inventoryVersion ?? 0,
    merchantId: product.merchantId,
    onHand: product.onHand ?? product.stock + fallbackReserved,
    reserved: fallbackReserved,
    sold: product.sold ?? 0,
    refundRestockQuota: product.refundRestockQuota ?? 0,
    replenishable: product.replenishable ?? product.mode !== "clearance",
  };

  const available = Math.max(0, snapshot.onHand - snapshot.reserved);
  const nextAvailable =
    quantity != null && Number.isInteger(quantity) && quantity > 0
      ? Math.max(
          0,
          snapshot.onHand +
            (direction === "ADD" ? quantity : -quantity) -
            snapshot.reserved,
        )
      : null;

  const submit = async () => {
    if (!canAdjust) {
      setError(readOnlyReason || "当前账号没有库存调整权限");
      return;
    }
    const num = Number(quantity);
    if (!Number.isInteger(num) || num <= 0) {
      setError("调整数量必须为正整数");
      return;
    }
    const delta = direction === "ADD" ? num : -num;
    if (direction === "ADD" && !snapshot.replenishable) {
      setError("该库存项不支持补货增加");
      return;
    }
    if (
      direction === "ADD" &&
      (num > MAX_INVENTORY_ON_HAND ||
        snapshot.onHand + num > MAX_INVENTORY_ON_HAND)
    ) {
      setError("调整后实物在库总量不能超过 1,000,000");
      return;
    }
    if (snapshot.onHand + delta < snapshot.reserved) {
      setError(
        `扣减后实物在库（${snapshot.onHand + delta}）不能低于买家已锁定的待发库存（${snapshot.reserved}）`,
      );
      return;
    }
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError("请选择或填写库存变动原因");
      return;
    }
    if (trimmedReason.length > STOCK_ADJUST_REASON_MAX_LENGTH) {
      setError(`库存变动原因不能超过 ${STOCK_ADJUST_REASON_MAX_LENGTH} 个字符`);
      return;
    }

    setError("");
    try {
      const outcome = await adjustMutation.submitAsync({
        stockId: snapshot.id,
        expectedVersion: snapshot.version,
        delta,
        reason: reason.trim(),
      });
      if (!outcome.executed) return;
      await onAdjusted(outcome.data);
    } catch (cause) {
      setError(formatMerchantClientError(cause, "库存调整失败"));
    }
  };

  const queryErrText = inventoryQuery.error
    ? formatMerchantClientError(inventoryQuery.error, "读取实时库存失败")
    : "";

  const isDirty =
    canAdjust &&
    (direction !== "ADD" ||
      quantity !== DEFAULT_STOCK_QUANTITY ||
      reason !== DEFAULT_STOCK_REASON);

  return (
    <OfferDrawer
      open
      size="default"
      title={`快捷调整库存 · ${product.title}`}
      dirty={isDirty}
      busy={adjustMutation.isPending}
      error={error || queryErrText}
      onClose={onClose}
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button disabled={adjustMutation.isPending} onClick={requestClose}>
            取消
          </Button>
          <Button
            type="primary"
            disabled={!canAdjust || inventoryQuery.isLoading}
            loading={adjustMutation.isPending}
            onClick={() => void submit()}
          >
            确认更新库存
          </Button>
        </div>
      )}
    >
      <div className="space-y-4">
        {!canAdjust && (
          <Alert
            type="warning"
            showIcon
            title={readOnlyReason || "当前账号无库存调整权限，仅支持只读查看"}
          />
        )}
        <Row gutter={[10, 10]}>
          <Col span={12}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">实物在库</span>}
                value={inventoryQuery.isPending ? "…" : snapshot.onHand}
              />
            </Card>
          </Col>
          <Col span={12}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">锁定待发</span>}
                value={inventoryQuery.isPending ? "…" : snapshot.reserved}
              />
            </Card>
          </Col>
          <Col span={12}>
            <Card size="small" className="border-line bg-canvas-subtle">
              <Statistic
                title={<span className="text-caption text-ink-muted">当前可售</span>}
                value={inventoryQuery.isPending ? "…" : available}
              />
            </Card>
          </Col>
          <Col span={12}>
            <Card size="small" className="border-brand-merchant-border bg-brand-merchant-soft">
              <Statistic
                title={<span className="text-caption text-ink-secondary">调整后可售</span>}
                value={
                  nextAvailable != null
                    ? `${nextAvailable.toLocaleString()} ${product.unit ?? "件"}`
                    : "—"
                }
              />
            </Card>
          </Col>
        </Row>

        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-dense font-medium text-ink-secondary">
              一键选择变动原因
            </div>
            <Space size={[6, 6]} wrap>
              {STOCK_REASON_PILLS.map((item) => {
                const active = reason === item.text && direction === item.dir;
                return (
                  <Tag
                    key={item.label}
                    color={active ? "orange" : "default"}
                    className={[
                      "m-0 select-none",
                      canAdjust ? "cursor-pointer" : "cursor-not-allowed opacity-60",
                    ].join(" ")}
                    onClick={() => {
                      if (!canAdjust) return;
                      setError("");
                      setDirection(item.dir);
                      setReason(item.text);
                    }}
                  >
                    {item.dir === "ADD"
                      ? `+ ${item.label}`
                      : `- ${item.label}`}
                  </Tag>
                );
              })}
            </Space>
          </div>

          <Segmented<"ADD" | "SUB">
            block
            disabled={!canAdjust}
            value={direction}
            options={[
              { label: "增加入库（+）", value: "ADD" },
              { label: "盘亏核减（-）", value: "SUB" },
            ]}
            onChange={(val) => {
              setError("");
              setDirection(val);
            }}
          />

          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              本次{direction === "ADD" ? "入库补货" : "盘亏核减"}数量{" "}
              <span className="text-status-danger">*</span>
            </div>
            <InputNumber
              min={1}
              max={MAX_INVENTORY_ON_HAND}
              step={1}
              precision={0}
              disabled={!canAdjust}
              value={quantity}
              onChange={(val) => {
                setError("");
                setQuantity(val);
              }}
              aria-label="本次调整数量"
              suffix={product.unit ?? "件"}
              className="w-full"
            />
            <Space size={[6, 6]} wrap className="mt-2">
              {STOCK_DELTA_PILLS.map((deltaVal) => (
                <Tag
                  key={deltaVal}
                  color={quantity === deltaVal ? "orange" : "default"}
                  className={[
                    "m-0 select-none",
                    canAdjust ? "cursor-pointer" : "cursor-not-allowed opacity-60",
                  ].join(" ")}
                  onClick={() => {
                    if (!canAdjust) return;
                    setError("");
                    setQuantity(deltaVal);
                  }}
                >
                  {direction === "ADD" ? `+${deltaVal}` : `-${deltaVal}`}
                </Tag>
              ))}
            </Space>
          </div>

          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              变动备注 <span className="text-status-danger">*</span>
            </div>
            <Input
              value={reason}
              disabled={!canAdjust}
              maxLength={STOCK_ADJUST_REASON_MAX_LENGTH}
              onChange={(e) => {
                setError("");
                setReason(e.target.value);
              }}
              placeholder="例如：新批次到货入库 / 仓库盘点核减"
              aria-label="库存调整原因"
            />
          </div>
        </div>
      </div>
    </OfferDrawer>
  );
}
