import type { FormEvent } from "react";
import { Alert, Button, Input, Modal, Space } from "antd";
import { shortCode } from "../../components/ui";
import { CARRIER_PRESETS, type CorrectModalState } from "./supplierPortalModel";

export function SupplierCorrectTrackingModal({
  correctState,
  correctDirty,
  busy,
  modalError,
  onPatch,
  onRequestClose,
  onDiscardClose,
  onSubmit,
}: {
  correctState: CorrectModalState;
  correctDirty: boolean;
  busy: boolean;
  modalError: string;
  onPatch: (patch: Partial<CorrectModalState>) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const correctModal = correctState.item;

  return (
    <Modal
      open={Boolean(correctModal)}
      width={560}
      destroyOnHidden
      mask={{ closable: !busy }}
      closable={!busy}
      keyboard={!busy}
      onCancel={onRequestClose}
      title={
        correctModal ? (
          <div>
            <div className="text-base font-semibold text-ink-primary">
              更正物流单号 · #{shortCode(correctModal.id)}
            </div>
            <div className="text-dense font-normal text-ink-muted">签收前可更正 1 次</div>
          </div>
        ) : null
      }
      footer={
        <div className="space-y-2.5">
          {correctDirty && correctState.dirtyConfirm && (
            <div
              role="alertdialog"
              aria-label="未保存修改关闭确认"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning bg-status-warning-soft px-3 py-2 text-left"
            >
              <span className="text-console font-medium text-ink-primary">
                单号更正信息尚未保存，确认放弃已填写内容吗？
              </span>
              <Space size={6}>
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() => onPatch({ dirtyConfirm: false })}
                >
                  继续填写
                </Button>
                <Button
                  size="small"
                  danger
                  type="primary"
                  disabled={busy}
                  onClick={onDiscardClose}
                >
                  放弃关闭
                </Button>
              </Space>
            </div>
          )}
          <div className="flex justify-end">
            <Space>
              <Button disabled={busy} onClick={onRequestClose}>取消</Button>
              <Button
                type="primary"
                htmlType="submit"
                form="supplier-correct-tracking-form"
                loading={busy}
              >
                {busy ? "提交中…" : "确认更正单号"}
              </Button>
            </Space>
          </div>
        </div>
      }
    >
      {correctModal && (
        <form
          id="supplier-correct-tracking-form"
          noValidate
          onSubmit={onSubmit}
          className="space-y-3.5 pt-1"
        >

          <div className="flex flex-wrap gap-1.5">
            {CARRIER_PRESETS.map((item) => (
              <Button
                key={item}
                size="small"
                type={correctState.carrier === item ? "primary" : "default"}
                onClick={() => onPatch({ carrier: item })}
              >
                {item}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                快递物流公司 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={correctState.carrier}
                onChange={(e) => onPatch({ carrier: e.target.value })}
                aria-label="更正快递物流公司"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                新运单号 <em className="not-italic text-status-danger">*</em>
              </span>
              <Input
                value={correctState.trackingNo}
                onChange={(e) => onPatch({ trackingNo: e.target.value })}
                aria-label="新运单号"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              更正说明 <em className="not-italic text-status-danger">*</em>
            </span>
            <Input.TextArea
              rows={2}
              value={correctState.reason}
              onChange={(e) => onPatch({ reason: e.target.value })}
              placeholder="例如：面单重打更换运单号"
              aria-label="更正说明"
            />
          </label>

          {modalError && <Alert type="error" showIcon title={modalError} />}
        </form>
      )}
    </Modal>
  );
}
