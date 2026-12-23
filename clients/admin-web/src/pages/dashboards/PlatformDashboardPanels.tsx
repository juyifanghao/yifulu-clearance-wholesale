import { ArrowRightOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Card, Empty, Progress, Statistic, Tag } from "antd";
import { Icon } from "../../components/primitives";
import type {
  PlatformDashboardViewModel,
  PlatformStatCardVM,
  PlatformTodoItemVM,
} from "../../domain/platformDashboardModel";
import type { PlatformSection } from "../../types";

export interface PlatformStatCardsGridProps {
  statCards: PlatformStatCardVM[];
  onNavigate: (section: PlatformSection) => void;
}

const STAT_ICON_STYLE: Readonly<Record<PlatformStatCardVM["tone"], string>> = {
  blue: "bg-brand-platform-soft text-brand-platform",
  purple: "bg-indigo-50 text-status-purple",
  orange: "bg-status-warning-soft text-status-warning",
  green: "bg-status-success-soft text-status-success",
};

const TODO_ICON_STYLE: Readonly<Record<PlatformTodoItemVM["tone"], string>> = {
  "todo-orange": "bg-status-warning-soft text-status-warning",
  "todo-blue": "bg-brand-platform-soft text-brand-platform",
  "todo-red": "bg-status-danger-soft text-status-danger",
  "todo-green": "bg-status-success-soft text-status-success",
};

/** 平台经营看板顶部 KPI 卡片网格（按有权限卡片数量动态调整列数）。 */
export function PlatformStatCardsGrid({
  statCards,
  onNavigate,
}: PlatformStatCardsGridProps) {
  if (statCards.length === 0) return null;

  const gridCols =
    statCards.length === 1
      ? "grid-cols-1"
      : statCards.length === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : statCards.length === 3
          ? "grid-cols-1 sm:grid-cols-3"
          : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4";

  return (
    <div className={`grid gap-3.5 ${gridCols}`}>
      {statCards.map((card) => {
        const target = card.targetSection;
        const interactive = Boolean(target && !card.disabled);
        return (
          <Card
            key={card.key}
            size="small"
            hoverable={interactive}
            title={undefined}
            className={[
              "border-line shadow-card transition",
              interactive ? "cursor-pointer" : "",
              card.disabled ? "opacity-80" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={interactive && target ? () => onNavigate(target) : undefined}
          >
            <div title={card.title}>
              <div className="flex items-start justify-between gap-2">
                <Statistic
                  title={
                    <span className="text-dense font-medium text-ink-muted">
                      {card.label}
                    </span>
                  }
                  value={card.value}
                />
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${STAT_ICON_STYLE[card.tone]}`}
                >
                  <Icon name={card.icon} size={18} />
                </span>
              </div>
              {card.delta && (
                <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-caption text-ink-muted">
                  <span>{card.delta}</span>
                  {interactive && <ArrowRightOutlined className="text-2xs" />}
                </div>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

export interface PlatformTodoPanelProps {
  todoHeaderAction: PlatformDashboardViewModel["todoHeaderAction"];
  todoItems: PlatformTodoItemVM[];
  onNavigate: (section: PlatformSection) => void;
}

/** 平台经营看板“待办工作”面板（严格保留权限裁剪与诚实空态）。 */
export function PlatformTodoPanel({
  todoHeaderAction,
  todoItems,
  onNavigate,
}: PlatformTodoPanelProps) {
  return (
    <Card
      title="待办工作"
      className="border-line shadow-card"
      extra={
        todoHeaderAction ? (
          <Button
            type="link"
            size="small"
            onClick={() => onNavigate(todoHeaderAction.section)}
          >
            {todoHeaderAction.label} <ArrowRightOutlined />
          </Button>
        ) : null
      }
    >
      {todoItems.length > 0 ? (
        <div className="space-y-2.5">
          {todoItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.targetSection)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-line bg-canvas-subtle px-3 py-2.5 text-left transition hover:border-brand-platform-border hover:bg-brand-platform-soft"
            >
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${TODO_ICON_STYLE[item.tone]}`}
              >
                <Icon name={item.icon} size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-console font-semibold text-ink-primary">
                  {item.title}
                </span>
                <span className="block truncate text-caption text-ink-muted">
                  {item.subtitle}
                </span>
              </span>
              <strong className="text-base font-bold text-ink-primary">
                {item.countLabel}
              </strong>
              <RightOutlined className="text-2xs text-ink-muted" />
            </button>
          ))}
        </div>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="当前岗位暂无待办审核事项"
        />
      )}
    </Card>
  );
}

export interface PlatformCatalogPanelProps {
  catalogPanel: PlatformDashboardViewModel["catalogPanel"];
  onNavigate: (section: PlatformSection) => void;
}

/** 平台经营看板“双板块与热门类目分布”面板。 */
export function PlatformCatalogPanel({
  catalogPanel,
  onNavigate,
}: PlatformCatalogPanelProps) {
  return (
    <Card
      title={catalogPanel.title}
      className="border-line shadow-card"
      extra={
        catalogPanel.canNavigateProducts ? (
          <Button
            type="link"
            size="small"
            onClick={() => onNavigate("products")}
          >
            管理类目与商品 <ArrowRightOutlined />
          </Button>
        ) : null
      }
    >
      {catalogPanel.authorized ? (
        <div className="space-y-4">
          {catalogPanel.pills.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
              {catalogPanel.pills.map((pill) => (
                <div
                  key={pill.key}
                  className={[
                    "flex items-center justify-between gap-2 rounded-lg border px-3 py-2",
                    pill.key === "clearance"
                      ? "border-brand-merchant-border bg-brand-merchant-soft"
                      : pill.key === "wholesale"
                        ? "border-brand-platform-border bg-brand-platform-soft"
                        : "border-line bg-canvas-subtle",
                  ].join(" ")}
                >
                  <span className="whitespace-nowrap text-caption text-ink-secondary">
                    {pill.label}
                  </span>
                  <Tag
                    color={
                      pill.key === "clearance"
                        ? "orange"
                        : pill.key === "wholesale"
                          ? "blue"
                          : "default"
                    }
                    className="m-0 shrink-0 whitespace-nowrap font-semibold"
                  >
                    {pill.count} 款
                  </Tag>
                </div>
              ))}
            </div>
          )}

          {catalogPanel.categories.length > 0 ? (
            <div className="space-y-2.5">
              {catalogPanel.categories.map((cat) => {
                const percent = Math.round(
                  (cat.total / Math.max(1, catalogPanel.maxCategoryTotal)) * 100,
                );
                return (
                  <div key={cat.label} className="space-y-1">
                    <div className="flex items-center justify-between text-dense">
                      <span className="font-medium text-ink-secondary">
                        {cat.label}
                      </span>
                      <span className="font-semibold text-ink-primary">
                        {cat.total} 款
                      </span>
                    </div>
                    <Progress
                      percent={percent}
                      showInfo={false}
                      size="small"
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={catalogPanel.emptyCategoriesMessage}
            />
          )}
        </div>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={catalogPanel.unauthorizedMessage}
        />
      )}
    </Card>
  );
}
