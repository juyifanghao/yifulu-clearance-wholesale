import type {
  PlatformDashboardViewModel,
  PlatformStatCardVM,
  PlatformTodoItemVM,
} from "../../domain/platformDashboardModel";
import type { PlatformSection } from "../../types";
import { Icon, Panel, StatCard } from "../../components/ui";

export interface PlatformStatCardsGridProps {
  statCards: PlatformStatCardVM[];
  onNavigate: (section: PlatformSection) => void;
}

/** 平台经营看板顶部 KPI 卡片网格（按有权限卡片数量动态调整列数）。 */
export function PlatformStatCardsGrid({
  statCards,
  onNavigate,
}: PlatformStatCardsGridProps) {
  if (statCards.length === 0) return null;
  const statGridClass =
    statCards.length >= 1 && statCards.length <= 3
      ? `stat-grid stat-grid-cols-${statCards.length}`
      : "stat-grid";

  return (
    <div className={statGridClass}>
      {statCards.map((card) => {
        const target = card.targetSection;
        return (
          <StatCard
            key={card.key}
            label={card.label}
            value={card.value}
            delta={card.delta}
            icon={card.icon}
            tone={card.tone}
            disabled={card.disabled}
            title={card.title}
            onClick={target ? () => onNavigate(target) : undefined}
          />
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
    <Panel
      title="待办工作"
      action={
        todoHeaderAction ? (
          <button
            className="link-button"
            onClick={() => onNavigate(todoHeaderAction.section)}
          >
            {todoHeaderAction.label} <Icon name="arrow" size={14} />
          </button>
        ) : null
      }
    >
      {todoItems.length > 0 ? (
        <div className="todo-list">
          {todoItems.map((item) => (
            <button
              key={item.key}
              onClick={() => onNavigate(item.targetSection)}
            >
              <span className={`todo-icon ${item.tone}`}>
                <Icon name={item.icon} size={17} />
              </span>
              <span>
                <b>{item.title}</b>
                <small>{item.subtitle}</small>
              </span>
              <strong>{item.countLabel}</strong>
              <Icon name="chevron" size={15} />
            </button>
          ))}
        </div>
      ) : (
        <div className="empty-inline">当前岗位暂无待办审核事项</div>
      )}
    </Panel>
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
    <Panel
      title="双板块与热门类目分布"
      action={
        catalogPanel.canNavigateProducts ? (
          <button
            className="link-button"
            onClick={() => onNavigate("products")}
          >
            管理类目与商品 <Icon name="arrow" size={14} />
          </button>
        ) : null
      }
    >
      {catalogPanel.authorized ? (
        <>
          {catalogPanel.pills.length > 0 && (
            <div className="board-split-pills">
              {catalogPanel.pills.map((pill) => (
                <div
                  key={pill.key}
                  className={`board-pill ${pill.className}`}
                >
                  <span>{pill.label}</span>
                  <b>{pill.count} 款</b>
                </div>
              ))}
            </div>
          )}
          {catalogPanel.categories.length > 0 ? (
            <div className="mini-bars">
              {catalogPanel.categories.map((cat) => (
                <div className="bar-row" key={cat.label}>
                  <span>{cat.label}</span>
                  <progress
                    className="mini-progress"
                    value={cat.total}
                    max={catalogPanel.maxCategoryTotal}
                  />
                  <b>{cat.total} 款</b>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-inline">
              {catalogPanel.emptyCategoriesMessage}
            </div>
          )}
        </>
      ) : (
        <div className="empty-inline">{catalogPanel.unauthorizedMessage}</div>
      )}
    </Panel>
  );
}
