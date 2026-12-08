/** 商家经营看板加载态骨架屏。 */
export function DashboardSkeleton() {
  return (
    <div className="dashboard-skeleton" aria-label="工作台数据加载中">
      <div className="dashboard-skeleton-stats">
        {Array.from({ length: 4 }, (_, index) => (
          <span key={index} />
        ))}
      </div>
      <div className="dashboard-skeleton-main">
        <span />
        <span />
      </div>
      <div className="dashboard-skeleton-bottom">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
