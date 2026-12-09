import { ArrowRightOutlined } from "@ant-design/icons";
import { Button, Modal, Steps } from "antd";
import type { Product, ProductMode } from "../../types";
import { ProductEditorPreviewCard } from "./editor/ProductEditorPreviewCard";
import {
  ProductEditorBasicStep,
  ProductEditorClearanceStep,
  ProductEditorWholesaleStep,
} from "./editor/ProductEditorStepSections";
import { useProductEditorForm } from "./editor/useProductEditorForm";

export interface ProductEditorProps {
  mode: ProductMode;
  merchantId?: string;
  liveUserId?: string;
  onClose: () => void;
  onSave: (product: Product) => void;
}

/** 平台/演示商品发布分步编辑器（Ant Design v6 Modal + Steps） */
export function ProductEditor({
  mode,
  merchantId,
  liveUserId,
  onClose,
  onSave,
}: ProductEditorProps) {
  const {
    state,
    priceCents,
    fieldError,
    nextStep,
    prevStep,
    setField,
    setSaleMode,
    setImageFile,
    submit,
  } = useProductEditorForm({ mode, merchantId, liveUserId, onSave });

  return (
    <Modal
      open
      width={780}
      title={mode === "clearance" ? "发布清仓商品" : "发布批发商品"}
      onCancel={() => !state.busy && onClose()}
      footer={
        <div className="flex items-center justify-between">
          <Button
            disabled={state.busy}
            onClick={state.step === 1 ? onClose : prevStep}
          >
            {state.step === 1 ? "取消" : "上一步"}
          </Button>
          {state.step < 3 ? (
            <Button type="primary" onClick={nextStep}>
              下一步 <ArrowRightOutlined />
            </Button>
          ) : (
            <Button
              type="primary"
              loading={state.busy}
              disabled={Boolean(fieldError)}
              onClick={() => void submit()}
            >
              提交审核
            </Button>
          )}
        </div>
      }
      destroyOnHidden
    >
      <div className="space-y-5 pt-2">
        <Steps
          size="small"
          current={state.step - 1}
          items={[
            { title: "基本信息" },
            { title: mode === "clearance" ? "资产与交付" : "规格与价格" },
            { title: "预览提交" },
          ]}
        />

        <div>
          {state.step === 1 && (
            <ProductEditorBasicStep
              mode={mode}
              state={state}
              onFieldChange={setField}
              onImageFileChange={setImageFile}
            />
          )}
          {state.step === 2 && mode === "clearance" && (
            <ProductEditorClearanceStep
              state={state}
              onSaleModeChange={setSaleMode}
              onFieldChange={setField}
            />
          )}
          {state.step === 2 && mode === "wholesale" && (
            <ProductEditorWholesaleStep
              state={state}
              priceCents={priceCents}
              onFieldChange={setField}
            />
          )}
          {state.step === 3 && (
            <ProductEditorPreviewCard
              mode={mode}
              state={state}
              fieldError={fieldError}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
