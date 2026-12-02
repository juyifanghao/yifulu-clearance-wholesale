import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ModalDialog } from "../../components/Overlays";
import { Icon, StatusBadge } from "../../components/ui";
import { api } from "../../services/api";
import type { CategoryOption, MarketScene, ToastMessage } from "../../types";
import {
  DEMO_CATEGORY_PRESETS,
  validateCategoryDraft,
  type CategoryPreset,
} from "./productHelpers";

export interface CategoryDictionaryModalProps {
  onClose: () => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function CategoryDictionaryModal({
  onClose,
  onNotify,
}: CategoryDictionaryModalProps) {
  const [items, setItems] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [parentCode, setParentCode] = useState("");
  const [scenes, setScenes] = useState<MarketScene[]>(["CLEARANCE", "WHOLESALE"]);
  const [sortOrder, setSortOrder] = useState("20");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isCategoryDirty = Boolean(code.trim() || name.trim());

  const loadCategories = async () => {
    if (!api.isLive()) {
      setItems([
        {
          code: "GENERAL",
          name: "日用百货",
          parentCode: "",
          scenes: ["CLEARANCE", "WHOLESALE"],
          sortOrder: 10,
          enabled: true,
        },
        {
          code: "EQUIPMENT",
          name: "商用设备",
          parentCode: "",
          scenes: ["CLEARANCE"],
          sortOrder: 20,
          enabled: true,
        },
        {
          code: "PACKAGING",
          name: "包装耗材",
          parentCode: "",
          scenes: ["WHOLESALE"],
          sortOrder: 30,
          enabled: true,
        },
      ]);
      return;
    }
    setLoading(true);
    try {
      const list = await api.loadAllPlatformCategories();
      setItems(list);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "读取类目列表失败",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCategories();
  }, []);

  const rootCategories = useMemo(
    () =>
      items.filter(
        (item) =>
          !item.parentCode && item.code !== code.trim().toUpperCase(),
      ),
    [items, code],
  );

  const categoryNameByCode = useMemo(
    () => new Map(items.map((item) => [item.code, item.name])),
    [items],
  );

  const toggleScene = (scene: MarketScene) => {
    setScenes((prev) =>
      prev.includes(scene)
        ? prev.filter((item) => item !== scene)
        : [...prev, scene],
    );
  };

  const applyPreset = (preset: CategoryPreset) => {
    setError("");
    setCode(preset.code);
    setName(preset.name);
    setParentCode("");
    setScenes([...preset.scenes]);
    setSortOrder(String(preset.sortOrder));
    setEnabled(true);
  };

  const selectForEdit = (item: CategoryOption) => {
    setError("");
    setCode(item.code);
    setName(item.name);
    setParentCode(item.parentCode ?? "");
    setScenes(
      item.scenes && item.scenes.length > 0
        ? item.scenes
        : ["CLEARANCE", "WHOLESALE"],
    );
    setSortOrder(String(item.sortOrder ?? 10));
    setEnabled(item.enabled !== false);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const validated = validateCategoryDraft({
      code,
      name,
      parentCode,
      scenes,
      sortOrder,
      enabled,
    });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }
    const { payload } = validated;
    setSaving(true);
    setError("");
    try {
      if (api.isLive()) {
        await api.saveCategory(payload);
        await loadCategories();
      } else {
        setItems((prev) => [
          ...prev.filter((item) => item.code !== payload.code),
          payload,
        ]);
      }
      onNotify?.(`类目「${payload.name}」已保存生效`, "success");
      setCode("");
      setName("");
      setParentCode("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "类目保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      open
      width="lg"
      title="平台商品类目管理"
      dirty={isCategoryDirty}
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <span />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={saving}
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
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：五金工具"
                />
              </label>
              <label className="form-field">
                <span>
                  类目编码 <em>*</em>
                </span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="大写英文标识，如 HARDWARE"
                />
              </label>
              <label className="form-field">
                <span>上级类目</span>
                <select
                  value={parentCode}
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
                  value={sortOrder}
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
                      checked={scenes.includes("CLEARANCE")}
                      onChange={() => toggleScene("CLEARANCE")}
                    />
                    企业清仓
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={scenes.includes("WHOLESALE")}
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
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                    />
                    启用该类目
                  </label>
                </div>
              </div>
            </div>
            {error && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{error}</span>
              </div>
            )}
            <div className="category-form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving}
              >
                {saving ? "保存中…" : "保存类目"}
              </button>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => {
                  setCode("");
                  setName("");
                  setParentCode("");
                  setScenes(["CLEARANCE", "WHOLESALE"]);
                  setSortOrder("20");
                  setEnabled(true);
                  setError("");
                }}
              >
                清空重填
              </button>
            </div>
          </form>

          <div className="form-section-title row-title">
            <span>已配置类目（{items.length}）</span>
            <button
              type="button"
              className="link-button"
              disabled={loading}
              onClick={() => void loadCategories()}
            >
              {loading ? "加载中…" : "刷新列表"}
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
            {items.map((item) => (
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
            {items.length === 0 && (
              <div className="empty-inline compact-empty">暂无类目记录</div>
            )}
          </div>
      </div>
    </ModalDialog>
  );
}
