import {
  AppstoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { Alert, Button, Card, Col, Row, Space, Statistic } from "antd";
import type { QuoteTab } from "./offerHelpers";

export interface OffersKpiCardItem {
  tab: QuoteTab;
  label: string;
  value: number | string;
}

export interface OffersToolbarAndKpiProps {
  isRefreshing: boolean;
  canCreate: boolean;
  canCreateEffective: boolean;
  isMerchantActive: boolean;
  mixedPoliciesCount: number;
  kpiCards: ReadonlyArray<OffersKpiCardItem>;
  activeTab: QuoteTab;
  hasMore: boolean;
  hasError: boolean;
  totalLoadedCount: number;
  isFetchingNextPage: boolean;
  onRefresh: () => void;
  onOpenMixed: () => void;
  onOpenBulkImport: () => void;
  onOpenCreate: () => void;
  onSelectTab: (tab: QuoteTab) => void;
  onLoadMore: () => void;
}

export function OffersToolbarAndKpi({
  isRefreshing,
  canCreate,
  canCreateEffective,
  isMerchantActive,
  mixedPoliciesCount,
  kpiCards,
  activeTab,
  hasMore,
  hasError,
  totalLoadedCount,
  isFetchingNextPage,
  onRefresh,
  onOpenMixed,
  onOpenBulkImport,
  onOpenCreate,
  onSelectTab,
  onLoadMore,
}: OffersToolbarAndKpiProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-bold text-ink-primary">商品与报价</h1>
        </div>
        <Space size={8} wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={isRefreshing}
            onClick={onRefresh}
          >
            刷新
          </Button>
          <Button
            icon={<AppstoreOutlined />}
            title={
              !canCreate
                ? "当前岗位无新增混批规则权限，仅支持只读查看"
                : !isMerchantActive
                  ? "当前店铺非营业状态，混批规则仅支持只读查看"
                  : undefined
            }
            onClick={onOpenMixed}
          >
            {canCreateEffective ? "混批规则设置" : "混批规则（只读）"}
            {mixedPoliciesCount > 0 ? ` (${mixedPoliciesCount})` : ""}
          </Button>
          <Button
            icon={<UploadOutlined />}
            disabled={!canCreateEffective}
            title={
              !canCreate
                ? "当前岗位无批量导入批发商品权限"
                : !isMerchantActive
                  ? "店铺审核通过并处于营业状态后即可批量导入商品"
                  : undefined
            }
            onClick={onOpenBulkImport}
          >
            批量导入
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!canCreateEffective}
            title={
              !canCreate
                ? "当前岗位无发布批发商品权限"
                : !isMerchantActive
                  ? "店铺审核通过并处于营业状态后即可发布商品"
                  : undefined
            }
            onClick={onOpenCreate}
          >
            发布批发商品
          </Button>
        </Space>
      </div>

      {!isMerchantActive && (
        <Alert
          type="warning"
          showIcon
          title="当前店铺非营业状态，商品发布、改价、调库存与重新提审已锁定；仍可对在售商品执行下架或只读查看。"
        />
      )}

      <Row gutter={[12, 12]}>
        {kpiCards.map((card) => {
          const active = activeTab === card.tab;
          return (
            <Col xs={12} sm={8} lg={4} xl={4} key={card.tab}>
              <Card
                size="small"
                hoverable
                onClick={() => onSelectTab(card.tab)}
                className={[
                  "cursor-pointer border transition",
                  active
                    ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                    : "border-line shadow-2xs",
                ].join(" ")}
              >
                <Statistic
                  title={
                    <span className="text-caption font-medium text-ink-muted">
                      {card.label}
                    </span>
                  }
                  value={card.value}
                  suffix={
                    hasMore && !hasError ? (
                      <span className="text-base font-semibold">+</span>
                    ) : undefined
                  }
                />
                {hasMore && !hasError && (
                  <div className="mt-0.5 text-2xs text-ink-muted">
                    仅统计已加载
                  </div>
                )}
              </Card>
            </Col>
          );
        })}
      </Row>

      {hasMore && !hasError && (
        <Alert
          type="info"
          showIcon
          title={`当前仅统计已加载的 ${totalLoadedCount}+ 款批发商品，仍有更多商品未加载。`}
          action={
            <Button
              size="small"
              loading={isFetchingNextPage}
              onClick={onLoadMore}
            >
              点击加载更多
            </Button>
          }
        />
      )}
    </>
  );
}
