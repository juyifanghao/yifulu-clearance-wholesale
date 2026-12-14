import type { RefObject } from "react";
import { CheckCircleOutlined, QrcodeOutlined, ShopOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Input, Space, Tag } from "antd";
import { CopyId } from "../../../components/primitives";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import type { PickupStationState } from "./shippingPageModel";

export function PickupVerificationStation({
  stationRef,
  readyPickupCount,
  readyPickupOrderCount,
  hasMore = false,
  loadError = false,
  canVerifyPickup,
  station,
  onCodeChange,
  onLookup,
  onResetPreview,
  onConfirmHandover,
}: {
  stationRef: RefObject<HTMLDivElement | null>;
  readyPickupCount: number;
  readyPickupOrderCount?: number;
  hasMore?: boolean;
  loadError?: boolean;
  canVerifyPickup: boolean;
  station: PickupStationState;
  onCodeChange: (value: string) => void;
  onLookup: () => void;
  onResetPreview: () => void;
  onConfirmHandover: () => Promise<void> | void;
}) {
  const { code, lookupBusy, verifyBusy, preview, error } = station;
  const suffix = hasMore ? "+" : "";

  return (
    <div ref={stationRef} aria-label="到店自提核销台">
      <Card
        size="small"
        className="border-brand-merchant-border bg-brand-merchant-soft/50 shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-merchant text-white">
              <ShopOutlined className="text-base" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <strong className="text-console font-semibold text-ink-primary">
                  到店自提核销台
                </strong>
                {loadError ? (
                  <Tag color="default" variant="filled" className="m-0">
                    待自提 —
                  </Tag>
                ) : (
                  readyPickupCount > 0 && (
                    <Tag color="orange" variant="filled" className="m-0">
                      {readyPickupOrderCount !== undefined &&
                      readyPickupOrderCount !== readyPickupCount
                        ? `待自提 ${readyPickupCount}${suffix} 笔（${readyPickupOrderCount}${suffix} 单）`
                        : `待自提 ${readyPickupCount}${suffix} 笔`}
                    </Tag>
                  )
                )}
              </div>
              <div className="text-caption text-ink-muted">
                {!loadError && readyPickupCount > 0
                  ? "买家出示 8 位数字提货码后，先核对交付明细再确认当面交接"
                  : "支持扫码枪录入或手动输入 8 位数字自提核销码"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              prefix={<QrcodeOutlined className="text-ink-placeholder" />}
              value={code}
              maxLength={10}
              inputMode="numeric"
              disabled={!canVerifyPickup || lookupBusy || verifyBusy}
              onChange={(e) => onCodeChange(e.target.value)}
              onPressEnter={(e) => {
                e.preventDefault();
                onLookup();
              }}
              placeholder="输入或扫码 8 位提货码（回车核查）"
              aria-label="自提核销台提货码"
              className="w-64"
            />
            <Button
              type="primary"
              loading={lookupBusy}
              disabled={!canVerifyPickup || verifyBusy}
              title={canVerifyPickup ? undefined : "当前岗位无自提核销权限"}
              onClick={onLookup}
            >
              {lookupBusy ? "核查中…" : "核查提货单"}
            </Button>
          </div>
        </div>

        {error && (
          <div className="mt-3">
            <Alert type="error" showIcon title={error} />
          </div>
        )}

        {preview && (
          <div
            role="region"
            aria-label="待交付商品核对卡片"
            className="mt-3 space-y-3 rounded-lg border border-line bg-surface p-3.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-dense text-ink-muted">
                  <span>关联订单</span>
                  <CopyId id={preview.orderId} />
                </div>
                <div className="text-console font-semibold text-ink-primary">
                  提货人：{preview.receiver || "自提客户"}
                  {preview.phone && preview.phone !== "—"
                    ? ` · ${preview.phone}`
                    : ""}
                </div>
                <div className="text-caption text-ink-muted">
                  自提点：{preview.pickupLocation || "门店自提处"}
                  {preview.pickupExpiresAt
                    ? ` · 有效期至 ${formatShanghaiDateTime(preview.pickupExpiresAt)}`
                    : ""}
                </div>
              </div>
              <Tag
                color={preview.willCompleteOrder ? "success" : "processing"}
                variant="filled"
                className="m-0"
              >
                {preview.willCompleteOrder
                  ? "核销后整单完结"
                  : "分批提货 · 本次核销后订单仍有未结明细"}
              </Tag>
            </div>

            <div className="divide-y divide-line rounded-md border border-line bg-canvas-subtle px-3 py-1">
              {preview.lines.map((line) => (
                <div
                  key={line.lineId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-dense"
                >
                  <strong className="text-ink-primary">{line.title}</strong>
                  <span className="text-ink-secondary">
                    本次交付{" "}
                    <strong className="text-brand-merchant">
                      {line.shipmentQty}
                    </strong>{" "}
                    件 / 订购总件数 {line.orderedQty} 件
                    {line.receivedQty > 0
                      ? `（此前已交接 ${line.receivedQty} 件）`
                      : ""}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <Space>
                <Button disabled={verifyBusy} onClick={onResetPreview}>
                  重新输入
                </Button>
                <Button
                  type="primary"
                  icon={<CheckCircleOutlined />}
                  loading={verifyBusy}
                  disabled={!canVerifyPickup}
                  onClick={() => void onConfirmHandover()}
                >
                  {verifyBusy ? "核销交接中…" : "确认当面交付并核销"}
                </Button>
              </Space>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
