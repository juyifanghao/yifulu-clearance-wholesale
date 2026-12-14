import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Space,
  Tag,
  Timeline,
} from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { resolveWechatSyncPresentation } from "../../../constants/domainLabels";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import type { MerchantShipment } from "../../../queries/merchantQueries";
import type { WechatShippingSyncItem } from "../../../types";
import { shortCode } from "../../../utils/format";
import {
  CARRIER_PILLS,
  type PickupExtensionState,
  type PickupVerifyState,
  type ShipmentTrackingState,
  type TrackingCorrectionState,
} from "./orderDrawerModel";

export const SHIPMENT_STATE_META: Record<
  MerchantShipment["state"],
  { color: string; label: string }
> = {
  READY: { color: "warning", label: "待自提" },
  SHIPPED: { color: "processing", label: "运输中" },
  PARTIALLY_RECEIVED: { color: "cyan", label: "部分签收" },
  RECEIVED: { color: "success", label: "已交接" },
  CANCELLED: { color: "default", label: "已取消 / 已过期" },
  REFUNDED: { color: "default", label: "已退款" },
};

export function resolveShipmentStateMeta(state: string): {
  color: string;
  label: string;
} {
  if (Object.prototype.hasOwnProperty.call(SHIPMENT_STATE_META, state)) {
    return SHIPMENT_STATE_META[state as MerchantShipment["state"]];
  }
  return { color: "default", label: state || "未知状态" };
}

export function OrderShipmentList({
  orderShipments,
  wechatSyncByShipment,
  canShip,
  canVerifyPickup,
  afterSalesBlocked = false,
  busy,
  trackingMap,
  extension,
  correction,
  pickupVerify,
  onLoadTracking,
  onExtensionChange,
  onConfirmExtension,
  onStartCorrection,
  onCorrectionChange,
  onCancelCorrection,
  onSubmitCorrection,
  onPickupCodeChange,
  onVerifyPickup,
}: {
  orderShipments: ReadonlyArray<MerchantShipment>;
  wechatSyncByShipment?: ReadonlyMap<string, WechatShippingSyncItem>;
  canShip: boolean;
  canVerifyPickup: boolean;
  afterSalesBlocked?: boolean;
  busy: boolean;
  trackingMap: Record<string, ShipmentTrackingState>;
  extension: PickupExtensionState;
  correction: TrackingCorrectionState;
  pickupVerify: PickupVerifyState;
  onLoadTracking: (shipmentId: string) => void;
  onExtensionChange: (patch: Partial<PickupExtensionState>) => void;
  onConfirmExtension: (shipment: MerchantShipment) => void;
  onStartCorrection: (shipment: MerchantShipment) => void;
  onCorrectionChange: (patch: Partial<TrackingCorrectionState>) => void;
  onCancelCorrection: () => void;
  onSubmitCorrection: (shipment: MerchantShipment) => void;
  onPickupCodeChange: (shipmentId: string, code: string) => void;
  onVerifyPickup: (shipment: MerchantShipment) => void;
}) {
  if (orderShipments.length === 0) return null;

  const correctingShipment = correction.shipmentId
    ? (orderShipments.find((item) => item.id === correction.shipmentId) ?? null)
    : null;

  return (
    <div className="space-y-3">
      <div className="text-console font-semibold text-ink-primary">
        包裹与自提记录
      </div>

      {orderShipments.map((shipment) => {
        const isReadyPickup =
          shipment.method === "PICKUP" && shipment.state === "READY";
        const canCorrectExpress =
          shipment.method === "SHIP" &&
          shipment.state === "SHIPPED" &&
          (shipment.trackingCorrectionCount ?? 0) < 1 &&
          canShip;
        const tracking = trackingMap[shipment.id];
        const wxSync = wechatSyncByShipment?.get(shipment.id);
        const wxPresentation = wxSync
          ? resolveWechatSyncPresentation(wxSync)
          : null;
        const stateMeta = resolveShipmentStateMeta(shipment.state);
        const verifyError = pickupVerify.errors[shipment.id];
        const verifyDisabled = !canVerifyPickup || afterSalesBlocked;
        const verifyDisabledTitle = !canVerifyPickup
          ? "当前岗位无自提核销权限"
          : afterSalesBlocked
            ? "订单存在处理中的售后申请，暂不可核销提货"
            : undefined;

        return (
          <Card
            size="small"
            key={shipment.id}
            className="border-line bg-surface shadow-card"
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-console font-semibold text-ink-primary">
                  {shipment.method === "PICKUP"
                    ? `门店自提单 #${shortCode(shipment.id)}`
                    : `${shipment.carrier} · ${shipment.trackingNo}`}
                </strong>

                <Space size={6} wrap>
                  {wxPresentation && (
                    <ConsoleStatusTag
                      domain="wechatShipping"
                      code={wxPresentation.statusCode}
                    />
                  )}
                  {shipment.method === "SHIP" && (
                    <Button
                      size="small"
                      loading={Boolean(tracking?.loading)}
                      onClick={() => onLoadTracking(shipment.id)}
                    >
                      {tracking?.loading
                        ? "查询中…"
                        : tracking
                          ? "刷新轨迹"
                          : "查看物流轨迹"}
                    </Button>
                  )}
                  {canCorrectExpress && (
                    <Button
                      size="small"
                      onClick={() => onStartCorrection(shipment)}
                    >
                      更正单号
                    </Button>
                  )}
                  <Tag color={stateMeta.color} className="m-0">
                    {stateMeta.label}
                  </Tag>
                </Space>
              </div>

              {shipment.previousTrackingNo && (
                <div className="text-caption text-ink-muted">
                  更正前原单号：{shipment.previousCarrier}{" "}
                  {shipment.previousTrackingNo}
                </div>
              )}

              {wxPresentation &&
                wxPresentation.showCardAlert &&
                wxPresentation.message && (
                  <Alert
                    type={
                      wxPresentation.severity === "error" ? "error" : "warning"
                    }
                    showIcon
                    title={`${wxPresentation.prefix}${wxPresentation.message}`}
                  />
                )}

              {wxPresentation &&
                !wxPresentation.showCardAlert &&
                wxPresentation.message && (
                  <div className="text-caption text-ink-muted">
                    {wxPresentation.prefix}
                    {wxPresentation.message}
                  </div>
                )}

              {shipment.method === "SHIP" && tracking && (
                <div className="rounded-md border border-line bg-canvas-subtle p-3">
                  {tracking.loading ? (
                    <span className="text-caption text-ink-muted">
                      正在查询物流轨迹节点…
                    </span>
                  ) : tracking.error ? (
                    <span className="text-caption text-status-warning">
                      {tracking.error}
                    </span>
                  ) : (
                    <div className="space-y-2.5">
                      {tracking.provider === "SIMULATOR" && (
                        <Alert
                          type="info"
                          showIcon
                          title="模拟物流沙箱轨迹（SIMULATOR）· 非真实快递数据"
                        />
                      )}
                      {(tracking.events ?? []).length > 0 ? (
                        <Timeline
                          items={(tracking.events ?? []).map((ev, idx) => ({
                            key: String(idx),
                            color: idx === 0 ? "green" : "gray",
                            content: (
                              <div className="space-y-0.5 text-dense">
                                <div className="font-medium text-ink-primary">
                                  {ev.description || "轨迹更新"}
                                </div>
                                <div className="text-caption text-ink-muted">
                                  {formatShanghaiDateTime(ev.time)}
                                  {ev.location ? ` · ${ev.location}` : ""}
                                </div>
                              </div>
                            ),
                          }))}
                        />
                      ) : (
                        <span className="text-caption text-ink-muted">
                          暂无最新物流揽收轨迹
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {shipment.method === "PICKUP" && (
                <div className="text-caption text-ink-secondary">
                  自提门店：{shipment.pickupLocation || "门店自提处"} · 有效期至{" "}
                  {formatShanghaiDateTime(shipment.pickupExpiresAt) || "—"}
                </div>
              )}

              {canShip && isReadyPickup && (
                <div>
                  {extension.shipmentId !== shipment.id ? (
                    <Button
                      size="small"
                      onClick={() =>
                        onExtensionChange({
                          shipmentId: shipment.id,
                          expiresAt: "",
                          reason: "",
                        })
                      }
                    >
                      延长自提期限
                    </Button>
                  ) : (
                    <div className="mt-2 space-y-2.5 rounded-md border border-line bg-canvas-subtle p-3">
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <div className="mb-1 text-caption text-ink-secondary">
                            新截止时间
                          </div>
                          <Input
                            type="datetime-local"
                            value={extension.expiresAt}
                            onChange={(e) =>
                              onExtensionChange({ expiresAt: e.target.value })
                            }
                            aria-label="新截止时间"
                          />
                        </div>
                        <div>
                          <div className="mb-1 text-caption text-ink-secondary">
                            延期原因
                          </div>
                          <Input
                            value={extension.reason}
                            maxLength={500}
                            onChange={(e) =>
                              onExtensionChange({ reason: e.target.value })
                            }
                            placeholder="填写买家协商顺延说明"
                            aria-label="延期原因"
                          />
                        </div>
                      </div>
                      <Space size={6}>
                        <Button
                          size="small"
                          onClick={() =>
                            onExtensionChange({
                              shipmentId: "",
                              expiresAt: "",
                              reason: "",
                            })
                          }
                        >
                          取消
                        </Button>
                        <Button
                          size="small"
                          type="primary"
                          loading={busy}
                          disabled={
                            !extension.reason.trim() || !extension.expiresAt
                          }
                          onClick={() => onConfirmExtension(shipment)}
                        >
                          确认延期
                        </Button>
                      </Space>
                    </div>
                  )}
                </div>
              )}

              {isReadyPickup && (
                <div className="space-y-2 rounded-md border border-line bg-canvas-subtle p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={pickupVerify.codes[shipment.id] ?? ""}
                      maxLength={10}
                      inputMode="numeric"
                      disabled={
                        verifyDisabled ||
                        pickupVerify.verifyingShipmentId === shipment.id
                      }
                      title={verifyDisabledTitle}
                      onChange={(e) =>
                        onPickupCodeChange(shipment.id, e.target.value)
                      }
                      onPressEnter={(e) => {
                        e.preventDefault();
                        if (verifyDisabled) return;
                        onVerifyPickup(shipment);
                      }}
                      placeholder="输入买家 8 位自提核销码"
                      aria-label="抽屉内提货码核查"
                      className="w-56"
                    />
                    <Button
                      type="primary"
                      size="small"
                      loading={
                        pickupVerify.verifyingShipmentId === shipment.id
                      }
                      disabled={verifyDisabled}
                      title={verifyDisabledTitle}
                      onClick={() => {
                        if (verifyDisabled) return;
                        onVerifyPickup(shipment);
                      }}
                    >
                      核查并转至核销台
                    </Button>
                  </div>
                  {afterSalesBlocked && (
                    <div className="text-caption text-status-warning">
                      订单存在处理中的售后申请，暂不可核销提货
                    </div>
                  )}
                  {verifyError && (
                    <Alert type="error" showIcon title={verifyError} />
                  )}
                </div>
              )}
            </div>
          </Card>
        );
      })}

      <Modal
        open={Boolean(correctingShipment)}
        width={520}
        destroyOnHidden
        mask={{ closable: !correction.busy }}
        closable={!correction.busy}
        keyboard={!correction.busy}
        title="更正快递物流运单号"
        onCancel={() => !correction.busy && onCancelCorrection()}
        footer={
          <Space>
            <Button disabled={correction.busy} onClick={onCancelCorrection}>
              取消
            </Button>
            <Button
              type="primary"
              loading={correction.busy}
              onClick={() =>
                correctingShipment && onSubmitCorrection(correctingShipment)
              }
            >
              确认保存新单号
            </Button>
          </Space>
        }
      >
        {correctingShipment && (
          <Form layout="vertical" component="div" className="space-y-3 pt-1">
            <Alert
              type="info"
              showIcon
              title="每个已发包裹仅允许在买家签收前更正 1 次运单号，更正后将同步刷新微信发货信息。"
            />
            <Space size={[6, 6]} wrap>
              {CARRIER_PILLS.map((pill) => (
                <Tag
                  key={pill}
                  color={correction.carrier === pill ? "orange" : "default"}
                  className="m-0 cursor-pointer select-none"
                  onClick={() => onCorrectionChange({ carrier: pill })}
                >
                  {pill}
                </Tag>
              ))}
            </Space>
            <Form.Item label="快递公司" required className="mb-0">
              <Input
                value={correction.carrier}
                maxLength={80}
                onChange={(e) =>
                  onCorrectionChange({ carrier: e.target.value })
                }
                aria-label="更正快递公司"
              />
            </Form.Item>
            <Form.Item label="新物流单号" required className="mb-0">
              <Input
                value={correction.trackingNo}
                maxLength={100}
                onChange={(e) =>
                  onCorrectionChange({ trackingNo: e.target.value })
                }
                aria-label="新物流单号"
              />
            </Form.Item>
            <Form.Item label="更正原因" required className="mb-0">
              <Input
                value={correction.reason}
                maxLength={500}
                onChange={(e) => onCorrectionChange({ reason: e.target.value })}
                placeholder="例如：重打面单更换运单号"
                aria-label="更正原因"
              />
            </Form.Item>
            {correction.error && (
              <Alert type="error" showIcon title={correction.error} />
            )}
          </Form>
        )}
      </Modal>
    </div>
  );
}
