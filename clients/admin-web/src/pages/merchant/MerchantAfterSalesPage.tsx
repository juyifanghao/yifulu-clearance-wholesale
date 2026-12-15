import { useEffect, useMemo, useState } from "react";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { CopyId } from "../../components/primitives";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { formatShanghaiDateTime } from "../../domain/dateTime";
import { formatMoneyFromCents } from "../../domain/money";
import {
  flattenInfinitePages,
  useMerchantAfterSalesCasesQuery,
  useMerchantStorefrontQuery,
  type MerchantAfterSalesDetail,
} from "../../queries/merchantQueries";
import type { ToastMessage } from "../../types";
import { classifyQueryError } from "../../utils/queryError";
import { AfterSalesCaseDrawer } from "./after-sales/AfterSalesCaseDrawer";
import {
  computeAfterSalesCounts,
  filterAfterSalesCases,
  getAfterSalesRowActionMeta,
  resolveAfterSalesStateMeta,
  type AfterSalesTab,
} from "./after-sales/afterSalesModel";

const TONE_TAG_COLOR: Readonly<
  Record<string, "warning" | "processing" | "success" | "error" | "default">
> = {
  orange: "warning",
  blue: "processing",
  green: "success",
  red: "error",
  gray: "default",
};

export interface MerchantAfterSalesPageProps {
  liveUserId?: string;
  merchantId?: string;
  merchantState?: string;
  access?: AccessContext;
  onRefreshAfterSales?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 商家工作台售后服务处理主页面（ConsoleTableCard + Antd v6 Table/Tabs/Drawer/Image.PreviewGroup/Timeline/Form + merchantQueries） */
export function MerchantAfterSalesPage({
  liveUserId,
  merchantId,
  merchantState,
  access = ANONYMOUS_ACCESS,
  onRefreshAfterSales,
  onNotify,
}: MerchantAfterSalesPageProps) {
  const effectiveMerchantId = merchantId || "m-001";
  const canReadAfterSales = canReadWorkspaceResource(access, "afterSales");
  const canReview = hasPermission(access, "merchant.aftersales.review");
  const canRefundRequest = hasPermission(access, "merchant.refund.request");

  const [tab, setTab] = useState<AfterSalesTab>("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedId(null);
  }, [effectiveMerchantId]);

  const casesQuery = useMerchantAfterSalesCasesQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(effectiveMerchantId && canReadAfterSales),
  );

  const storefrontQuery = useMerchantStorefrontQuery(
    liveUserId,
    effectiveMerchantId,
    {
      merchantState,
      enabled: Boolean(effectiveMerchantId),
    },
  );

  const cases = useMemo(
    () => flattenInfinitePages(casesQuery.data?.pages),
    [casesQuery.data?.pages],
  );

  const loadError = useMemo(
    () =>
      casesQuery.error
        ? classifyQueryError(
            casesQuery.error,
            "读取售后工单失败，请检查网络后重试",
          )
        : null,
    [casesQuery.error],
  );

  const counts = useMemo(() => computeAfterSalesCounts(cases), [cases]);
  const filtered = useMemo(
    () => filterAfterSalesCases(cases, tab, query),
    [cases, tab, query],
  );

  const selectedCase = selectedId
    ? (cases.find((item) => item.id === selectedId) ?? null)
    : null;

  const columns: TableProps<MerchantAfterSalesDetail>["columns"] = [
    {
      title: "售后单 / 关联订单",
      key: "id",
      width: 148,
      render: (_, item) => (
        <div className="space-y-0.5">
          <CopyId id={item.id} />
          <div className="text-caption text-ink-muted">
            订单 <CopyId id={item.orderId} />
          </div>
        </div>
      ),
    },
    {
      title: "售后类型",
      key: "type",
      width: 86,
      render: (_, item) => (
        <Tag
          color={item.type === "RETURN_REFUND" ? "blue" : "default"}
          className="m-0"
        >
          {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
        </Tag>
      ),
    },
    {
      title: "涉及商品与原因",
      key: "reason",
      width: 210,
      render: (_, item) => (
        <div className="max-w-52 space-y-0.5">
          <div className="truncate text-dense font-semibold text-ink-primary">
            {item.orderLinesSummary}
          </div>
          <div className="truncate text-caption text-ink-muted">
            {item.reason}
          </div>
        </div>
      ),
    },
    {
      title: "申请退款金额",
      key: "amount",
      width: 106,
      render: (_, item) => (
        <strong className="text-console font-semibold text-ink-primary">
          {formatMoneyFromCents(item.totalRefundCents)}
        </strong>
      ),
    },
    {
      title: "状态",
      key: "state",
      width: 104,
      render: (_, item) => {
        const meta = resolveAfterSalesStateMeta(item.state);
        return (
          <Tag color={TONE_TAG_COLOR[meta.tone] ?? "default"} className="m-0">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: "申请时间",
      key: "createdAt",
      width: 130,
      render: (_, item) => (
        <span className="text-caption text-ink-muted">
          {formatShanghaiDateTime(item.createdAt) || "—"}
        </span>
      ),
    },
    {
      title: "操作",
      key: "action",
      width: 96,
      fixed: "right",
      render: (_, item) => {
        const actionMeta = getAfterSalesRowActionMeta(item.state);
        return (
          <Button
            size="small"
            type={actionMeta.isPrimary ? "primary" : "default"}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedId(item.id);
            }}
          >
            {actionMeta.label}
          </Button>
        );
      },
    },
  ];

  const kpis: Array<{
    key: AfterSalesTab;
    label: string;
    value: string | number;
    highlight?: boolean;
  }> = [
    {
      key: "PENDING",
      label: "待商家初审",
      value: loadError ? "—" : counts.PENDING,
      highlight: !loadError && counts.PENDING > 0,
    },
    {
      key: "RETURN",
      label: "退货待收 / 待验货",
      value: loadError ? "—" : counts.RETURN,
      highlight: !loadError && counts.RETURN > 0,
    },
    {
      key: "APPROVED",
      label: "待发起退款",
      value: loadError ? "—" : counts.APPROVED,
      highlight: !loadError && counts.APPROVED > 0,
    },
    {
      key: "DISPUTE",
      label: "申诉 / 平台仲裁",
      value: loadError ? "—" : counts.DISPUTE,
      highlight: !loadError && counts.DISPUTE > 0,
    },
    {
      key: "REFUND",
      label: "退款执行中",
      value: loadError ? "—" : counts.REFUND,
    },
    {
      key: "DONE",
      label: "已完结",
      value: loadError ? "—" : counts.DONE,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-semibold text-ink-primary">
            售后服务与退货验货
          </h1>
          <p className="mt-0.5 mb-0 text-dense text-ink-muted">
            审核买家退款与退货退款申请、查看举证图集、登记退货拆箱验收结果并发起平台财务打款
          </p>
        </div>

        <Button
          icon={<ReloadOutlined />}
          loading={casesQuery.isFetching}
          onClick={() => void casesQuery.refetch()}
        >
          刷新工单
        </Button>
      </div>

      <Row gutter={[12, 12]}>
        {kpis.map((item) => (
          <Col xs={12} sm={8} lg={4} xl={4} key={item.key} className="flex-1">
            <Card
              size="small"
              hoverable
              onClick={() => setTab(item.key)}
              className={
                tab === item.key
                  ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                  : "border-line bg-surface shadow-card"
              }
            >
              <Statistic
                title={
                  <span className="text-caption text-ink-secondary">
                    {item.label}
                  </span>
                }
                value={item.value}
                styles={{
                  content: {
                    color: item.highlight ? "#ff5000" : undefined,
                    fontSize: 22,
                    fontWeight: 700,
                  },
                }}
              />
            </Card>
          </Col>
        ))}
      </Row>

      <ConsoleTableCard<MerchantAfterSalesDetail>
        header={
          <Tabs
            activeKey={tab}
            onChange={(key) => setTab(key as AfterSalesTab)}
            className="mb-0"
            items={[
              { key: "ALL", label: `全部 (${counts.ALL})` },
              { key: "PENDING", label: `待初审 (${counts.PENDING})` },
              {
                key: "WAITING_BUYER",
                label: `待买家确认 (${counts.WAITING_BUYER})`,
              },
              { key: "RETURN", label: `退货验货 (${counts.RETURN})` },
              { key: "APPROVED", label: `待发起退款 (${counts.APPROVED})` },
              { key: "DISPUTE", label: `申诉 / 仲裁 (${counts.DISPUTE})` },
              { key: "REFUND", label: `退款中 (${counts.REFUND})` },
              { key: "DONE", label: `已完结 (${counts.DONE})` },
            ]}
          />
        }
        toolbar={
          <>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索售后单号 / 订单号 / 买家 / 商品 / 原因"
              aria-label="搜索售后工单"
              className="w-80"
            />
            {query && (
              <Button size="small" onClick={() => setQuery("")}>
                清空搜索
              </Button>
            )}
          </>
        }
        banner={
          loadError ? (
            <Alert
              type="error"
              showIcon
              title="读取售后工单失败"
              description={loadError.message}
              action={
                <Button size="small" onClick={() => void casesQuery.refetch()}>
                  重试
                </Button>
              }
            />
          ) : undefined
        }
        columns={columns}
        dataSource={loadError ? [] : filtered}
        rowKey="id"
        loading={casesQuery.isLoading && cases.length === 0}
        hasMore={Boolean(casesQuery.hasNextPage)}
        loadingMore={casesQuery.isFetchingNextPage}
        onLoadMore={() => void casesQuery.fetchNextPage()}
        loadedSummary={`已加载 ${cases.length} 条售后工单（当前筛选 ${filtered.length} 条）`}
        loadMoreText="加载更多"
        emptyTitle="当前没有匹配的售后工单"
        emptyDescription="买家提交退款或退货申请后会实时展示在此列表中"
      />

      {selectedCase && (
        <AfterSalesCaseDrawer
          key={`${selectedCase.id}-${selectedCase.state}-${selectedCase.version}`}
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          detail={selectedCase}
          storefront={storefrontQuery.data}
          canReview={canReview}
          canRefundRequest={canRefundRequest}
          onChanged={async () => {
            await casesQuery.refetch();
            await onRefreshAfterSales?.();
          }}
          onNotify={onNotify}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}
