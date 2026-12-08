import { ModalDialog } from "../../components/Overlays";
import { Icon } from "../../components/ui";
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
  onClose: () => void;
  onSave: (product: Product) => void;
}

/** 平台/演示商品发布分步编辑器（瘦入口协调组件） */
export function ProductEditor({
  mode,
  merchantId,
  onClose,
  onSave,
}: ProductEditorProps) {
  const {
    state,
    priceCents,
    fieldError,
    isDirty,
    isLive,
    nextStep,
    prevStep,
    setField,
    setSaleMode,
    setImageFile,
    submit,
  } = useProductEditorForm({ mode, merchantId, onSave });

  return (
    <ModalDialog
      open
      width="lg"
      title={mode === "clearance" ? "发布清仓商品" : "发布批发商品"}
      dirty={isDirty}
      busy={state.busy}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={state.busy}
            onClick={state.step === 1 ? onClose : prevStep}
          >
            {state.step === 1 ? "取消" : "上一步"}
          </button>
          <div className="footer-right">
            {state.step < 3 ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={nextStep}
              >
                下一步 <Icon name="arrow" size={15} />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void submit()}
                disabled={!!fieldError || state.busy}
              >
                {isLive
                  ? state.busy
                    ? "提交中…"
                    : "提交审核"
                  : state.saved
                    ? "已提交"
                    : "提交审核"}
              </button>
            )}
          </div>
        </>
      }
    >
      <div>
        <div className="stepper">
          <div className={state.step >= 1 ? "step active" : "step"}>
            <i>1</i>
            <span>基本信息</span>
          </div>
          <div className="step-line" />
          <div className={state.step >= 2 ? "step active" : "step"}>
            <i>2</i>
            <span>{mode === "clearance" ? "资产与交付" : "规格与价格"}</span>
          </div>
          <div className="step-line" />
          <div className={state.step >= 3 ? "step active" : "step"}>
            <i>3</i>
            <span>预览提交</span>
          </div>
        </div>
        <div className="editor-body">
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
    </ModalDialog>
  );
}
