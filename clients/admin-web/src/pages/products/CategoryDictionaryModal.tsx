import { ModalDialog } from "../../components/Overlays";
import { Icon, StatusBadge } from "../../components/ui";
import type { ToastMessage } from "../../types";
import { useCategoryDictionaryForm } from "./editor/useCategoryDictionaryForm";
import { DEMO_CATEGORY_PRESETS } from "./productHelpers";

export interface CategoryDictionaryModalProps {
  onClose: () => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 平台商品类目字典管理弹窗（瘦入口视图组件） */
export function CategoryDictionaryModal({
  onClose,
  onNotify,
}: CategoryDictionaryModalProps) {
  const {
    state,
    isDirty,
    rootCategories,
    categoryNameByCode,
    loadCategories,
    setCode,
    setName,
    setParentCode,
    setSortOrder,
    setEnabled,
    toggleScene,
    applyPreset,
    selectForEdit,
    resetDraft,
    handleSubmit,
  } = useCategoryDictionaryForm({ onNotify });

  return (
    <ModalDialog
      open
      width="lg"
      title="平台商品类目管理"
      dirty={isDirty}
      busy={state.saving}
      onClose={onClose}
      footer={
        <>
          <span />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={state.saving}
            onClick={onClose}
          >
            关闭
          </button>
        </>
      }
    >
      <div>
        <div className="preset-bar">
          <span>常用类目快捷填入：</span>
          {DEMO_CATEGORY_PRESETS.map((preset) => (
            <button
              key={preset.code}
              type="button"
              className="preset-chip"
              onClick={() => applyPreset(preset)}
            >
              + {preset.name}
            </button>
          ))}
        </div>

        <form className="category-save-form" onSubmit={handleSubmit}>
          <div className="form-grid">
            <label className="form-field">
              <span>
                类目名称 <em>*</em>
              </span>
              <input
                value={state.name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：五金工具"
              />
            </label>
            <label className="form-field">
              <span>
                类目编码 <em>*</em>
              </span>
              <input
                value={state.code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="大写英文标识，如 HARDWARE"
              />
            </label>
            <label className="form-field">
              <span>上级类目</span>
              <select
                value={state.parentCode}
                onChange={(e) => setParentCode(e.target.value)}
              >
                <option value="">顶级类目（无上级）</option>
                {rootCategories.map((cat) => (
                  <option key={cat.code} value={cat.code}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <span>展示排序权重</span>
              <input
                type="number"
                min={0}
                max={100000}
                value={state.sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
              />
            </label>
            <div className="form-field">
              <span>
                适用板块 <em>*</em>
              </span>
              <div className="check-group">
                <label>
                  <input
                    type="checkbox"
                    checked={state.scenes.includes("CLEARANCE")}
                    onChange={() => toggleScene("CLEARANCE")}
                  />
                  企业清仓
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={state.scenes.includes("WHOLESALE")}
                    onChange={() => toggleScene("WHOLESALE")}
                  />
                  批发市场
                </label>
              </div>
            </div>
            <div className="form-field">
              <span>启用状态</span>
              <div className="check-group">
                <label>
                  <input
                    type="checkbox"
                    checked={state.enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  启用该类目
                </label>
              </div>
            </div>
          </div>
          {state.error && (
            <div className="form-error">
              <Icon name="alert" size={15} />
              <span>{state.error}</span>
            </div>
          )}
          <div className="category-form-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={state.saving}
            >
              {state.saving ? "保存中…" : "保存类目"}
            </button>
            <button
              type="button"
              className="btn btn-light"
              onClick={resetDraft}
            >
              清空重填
            </button>
          </div>
        </form>

        <div className="form-section-title row-title">
          <span>已配置类目（{state.items.length}）</span>
          <button
            type="button"
            className="link-button"
            disabled={state.loading}
            onClick={() => void loadCategories()}
          >
            {state.loading ? "加载中…" : "刷新列表"}
          </button>
        </div>
        <div className="tier-table category-dict-table">
          <div className="tier-row tier-head category-dict-row">
            <span>类目名称</span>
            <span>编码标识</span>
            <span>适用板块</span>
            <span>排序</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {state.items.map((item) => (
            <div className="tier-row category-dict-row" key={item.code}>
              <b>
                {item.name}
                {item.parentCode
                  ? `（上级：${categoryNameByCode.get(item.parentCode) ?? item.parentCode}）`
                  : ""}
              </b>
              <span className="muted-text">{item.code}</span>
              <span>
                {(item.scenes ?? [])
                  .map((s) => (s === "CLEARANCE" ? "清仓" : "批发"))
                  .join(" / ") || "—"}
              </span>
              <span>{item.sortOrder ?? 0}</span>
              <span>
                <StatusBadge
                  status={item.enabled === false ? "已停用" : "启用中"}
                />
              </span>
              <span>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => selectForEdit(item)}
                >
                  编辑
                </button>
              </span>
            </div>
          ))}
          {state.items.length === 0 && (
            <div className="empty-inline compact-empty">暂无类目记录</div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
