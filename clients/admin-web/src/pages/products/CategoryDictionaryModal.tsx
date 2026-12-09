import { ReloadOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  type TableProps,
} from "antd";
import type { CategoryOption, ToastMessage } from "../../types";
import { useCategoryDictionaryForm } from "./editor/useCategoryDictionaryForm";
import { DEMO_CATEGORY_PRESETS } from "./productHelpers";

export interface CategoryDictionaryModalProps {
  liveUserId?: string;
  onClose: () => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 平台商品类目字典管理弹窗（Ant Design v6 Modal + Table + TanStack Query） */
export function CategoryDictionaryModal({
  liveUserId,
  onClose,
  onNotify,
}: CategoryDictionaryModalProps) {
  const {
    state,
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
  } = useCategoryDictionaryForm({ liveUserId, onNotify });

  const columns: TableProps<CategoryOption>["columns"] = [
    {
      title: "类目名称",
      key: "name",
      render: (_, item) => (
        <strong className="text-ink-primary">
          {item.name}
          {item.parentCode
            ? `（上级：${categoryNameByCode.get(item.parentCode) ?? item.parentCode}）`
            : ""}
        </strong>
      ),
    },
    {
      title: "编码标识",
      dataIndex: "code",
      key: "code",
      render: (code: string) => (
        <span className="font-mono text-dense text-ink-muted">{code}</span>
      ),
    },
    {
      title: "适用板块",
      key: "scenes",
      render: (_, item) => (
        <span>
          {(item.scenes ?? [])
            .map((s) => (s === "CLEARANCE" ? "清仓" : "批发"))
            .join(" / ") || "—"}
        </span>
      ),
    },
    {
      title: "排序",
      dataIndex: "sortOrder",
      key: "sortOrder",
      align: "right",
      render: (sortOrder?: number) => sortOrder ?? 0,
    },
    {
      title: "状态",
      key: "enabled",
      render: (_, item) => (
        <Tag
          color={item.enabled === false ? "default" : "success"}
          className="m-0"
        >
          {item.enabled === false ? "已停用" : "启用中"}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, item) => (
        <Button type="link" size="small" onClick={() => selectForEdit(item)}>
          编辑
        </Button>
      ),
    },
  ];

  return (
    <Modal
      open
      width={780}
      title="平台商品类目管理"
      onCancel={() => !state.saving && onClose()}
      footer={
        <div className="flex justify-end">
          <Button disabled={state.saving} onClick={onClose}>
            关闭
          </Button>
        </div>
      }
      destroyOnHidden
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-canvas-subtle px-3 py-2">
          <span className="text-dense text-ink-muted">常用类目快捷填入：</span>
          {DEMO_CATEGORY_PRESETS.map((preset) => (
            <Tag
              key={preset.code}
              color="blue"
              className="m-0 cursor-pointer"
              onClick={() => applyPreset(preset)}
            >
              + {preset.name}
            </Tag>
          ))}
        </div>

        <form className="space-y-3" onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                类目名称 <span className="text-status-danger">*</span>
              </div>
              <Input
                value={state.name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：五金工具"
              />
            </div>

            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                类目编码 <span className="text-status-danger">*</span>
              </div>
              <Input
                value={state.code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="大写英文标识，如 HARDWARE"
              />
            </div>

            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                上级类目
              </div>
              <Select
                value={state.parentCode}
                onChange={setParentCode}
                className="w-full"
                options={[
                  { label: "顶级类目（无上级）", value: "" },
                  ...rootCategories.map((cat) => ({
                    label: cat.name,
                    value: cat.code,
                  })),
                ]}
              />
            </div>

            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                展示排序权重
              </div>
              <InputNumber
                min={0}
                max={100000}
                precision={0}
                value={state.sortOrder !== "" ? Number(state.sortOrder) : null}
                onChange={(val) =>
                  setSortOrder(val == null ? "" : String(val))
                }
                className="w-full"
              />
            </div>

            <div>
              <div className="mb-1.5 text-console font-medium text-ink-primary">
                适用板块 <span className="text-status-danger">*</span>
              </div>
              <Space size={12}>
                <Checkbox
                  checked={state.scenes.includes("CLEARANCE")}
                  onChange={() => toggleScene("CLEARANCE")}
                >
                  企业清仓
                </Checkbox>
                <Checkbox
                  checked={state.scenes.includes("WHOLESALE")}
                  onChange={() => toggleScene("WHOLESALE")}
                >
                  批发市场
                </Checkbox>
              </Space>
            </div>

            <div>
              <div className="mb-1.5 text-console font-medium text-ink-primary">
                启用状态
              </div>
              <Space size={8}>
                <Switch checked={state.enabled} onChange={setEnabled} />
                <span className="text-console text-ink-secondary">
                  {state.enabled ? "启用该类目" : "已停用该类目"}
                </span>
              </Space>
            </div>
          </div>

          {state.error && <Alert type="error" showIcon title={state.error} />}

          <Space size={8}>
            <Button type="primary" htmlType="submit" loading={state.saving}>
              保存类目
            </Button>
            <Button disabled={state.saving} onClick={resetDraft}>
              清空重填
            </Button>
          </Space>
        </form>

        <div className="space-y-2 border-t border-line pt-3">
          <div className="flex items-center justify-between">
            <strong className="text-console font-semibold text-ink-primary">
              已配置类目（{state.items.length}）
            </strong>
            <Button
              type="link"
              size="small"
              icon={<ReloadOutlined />}
              loading={state.loading}
              onClick={() => void loadCategories()}
            >
              刷新列表
            </Button>
          </div>

          <Table<CategoryOption>
            columns={columns}
            dataSource={state.items}
            rowKey="code"
            size="small"
            loading={state.loading}
            pagination={false}
            scroll={{ x: "max-content", y: 260 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="暂无类目记录"
                />
              ),
            }}
          />
        </div>
      </div>
    </Modal>
  );
}
