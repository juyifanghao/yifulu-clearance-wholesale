import { useCallback, useEffect, useMemo, useRef, useState, type Key } from "react";
import {
  DownloadOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
  UploadOutlined,
  WechatOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { BatchWaybillImportModal } from "../../components/console/BatchWaybillImportModal";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../components/console/ConsoleTableCard";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { CopyId } from "../../components/primitives";
import { resolveCarrierCode } from "../../constants/trackingSources";
import { useSearchSeedAutoPageLoad } from "../../hooks/useSearchSeedAutoPageLoad";
import { httpClient } from "../../services/httpClient";
import { printMergedPickingSheet } from "../../utils/printSheets";
import {
  isWechatShippingAbnormal,
  pickOrderPrimaryWechatSync,
  resolveWechatSyncPresentation,
} from "../../constants/domainLabels";
import {
  ANONYMOUS_ACCESS,
  canReadWorkspaceResource,
  hasPermission,
  type AccessContext,
} from "../../domain/accessControl";
import { formatMoneyFromCents, formatMoneyYuan } from "../../domain/money";
import {
  isOrderAwaitingFreight,
  isOrderCompleted,
} from "../../domain/orderModel";
import {
  flattenInfinitePages,
  formatMerchantClientError,
  lookupPickupCode,
  useMerchantOrdersQuery,
  useMerchantReadyPickupShipmentsQuery,
  useMerchantRuntimeHealthQuery,
  useMerchantShipmentsQuery,
  useMerchantWechatShippingQuery,
  useShipMerchantOrderMutation,
  useVerifyMerchantPickupMutation,
  type MerchantShipment,
} from "../../queries/merchantQueries";
import type { Order, Product, SearchSeed, ToastMessage } from "../../types";
import { classifyQueryError } from "../../utils/queryError";
import { OrderDrawer } from "./shipping/OrderDrawer";
import { PickupVerificationStation } from "./shipping/PickupVerificationStation";
import { WechatShippingSyncModal } from "./shipping/WechatShippingSyncModal";
import {
  availableToShip,
  deliveryDisplayLabel,
  exportOrders,
  orderVisualProduct,
  quantityToShip,
  resolveShippingOrderStatusDisplay,
  shouldApplyAutoTabAfterRefresh,
  tabForOrder,
  warehouseLines,
  type ShippingTab,
} from "./shipping/shippingHelpers";
import {
  INITIAL_DRAWER_STATE,
  INITIAL_FILTER_STATE,
  INITIAL_QUICK_STATE,
  INITIAL_STATION_STATE,
  buildShipmentsByOrderMap,
  buildWechatSyncMaps,
  computeShippingCounts,
  filterShippingOrders,
  isShippingOrderAfterSalesBlocked,
  matchesShippingOrderQuery,
  mergeActiveWarehouseOrders,
  resolveQuickPickupFallbackLocation,
  type PickupLookupScope,
  type PickupStationState,
  type ShippingDrawerState,
  type ShippingFilterState,
  type ShippingQuickState,
} from "./shipping/shippingPageModel";
import { useShippingAutoTab } from "./shipping/useShippingAutoTab";

export interface ShippingPageProps {
  liveUserId?: string;
  merchantId?: string;
  merchantName?: string;
  orders?: Order[];
  products?: Product[];
  searchSeed?: SearchSeed | null;
  access?: AccessContext;
  loading?: boolean;
  onOrderChange?: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ShippingPage({
  liveUserId,
  merchantId,
  merchantName,
  orders: propOrders,
  products: propProducts,
  searchSeed,
  access = ANONYMOUS_ACCESS,
  loading: propLoading = false,
  onOrderChange,
  onNotify,
}: ShippingPageProps) {
  const products = useMemo(() => propProducts ?? [], [propProducts]);
  const initialOrders = useMemo(() => propOrders ?? [], [propOrders]);

  const effectiveMerchantId =
    merchantId || initialOrders[0]?.merchantId || products[0]?.merchantId || "";
  const canReadOrders = canReadWorkspaceResource(access, "orders");
  const canShip = hasPermission(access, "merchant.order.ship");
  const canQuoteFreight =
    canShip || hasPermission(access, "merchant.quote.reply");
  const canVerifyPickup = hasPermission(access, "merchant.pickup.verify");

  const [filters, setFilters] =
    useState<ShippingFilterState>(INITIAL_FILTER_STATE);
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([]);
  const [drawer, setDrawer] =
    useState<ShippingDrawerState>(INITIAL_DRAWER_STATE);
  const [quick, setQuick] = useState<ShippingQuickState>(INITIAL_QUICK_STATE);
  const [station, setStation] =
    useState<PickupStationState>(INITIAL_STATION_STATE);
  const [wechatModalOpen, setWechatModalOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [localUpdatedOrders, setLocalUpdatedOrders] = useState<
    Array<{
      order: Order;
      queryData: unknown;
      queryUpdatedAt: number;
    }>
  >([]);

  const hasManualTabRef = useRef(false);
  const tabEpochRef = useRef(0);
  const prevMerchantIdRef = useRef(effectiveMerchantId);
  const appliedSeedTabSeqRef = useRef<number | null>(null);
  const stationRef = useRef<HTMLDivElement | null>(null);
  const stationLookupBusyRef = useRef(false);

  useEffect(() => {
    if (searchSeed?.section === "orders" && searchSeed.keyword) {
      setSelectedKeys([]);
      setFilters({ ...INITIAL_FILTER_STATE, query: searchSeed.keyword });
    }
  }, [searchSeed]);

  useEffect(() => {
    if (prevMerchantIdRef.current === effectiveMerchantId) {
      return;
    }
    prevMerchantIdRef.current = effectiveMerchantId;
    tabEpochRef.current += 1;
    hasManualTabRef.current = false;
    appliedSeedTabSeqRef.current = null;
    setFilters(INITIAL_FILTER_STATE);
    setDrawer(INITIAL_DRAWER_STATE);
    setQuick(INITIAL_QUICK_STATE);
    setStation(INITIAL_STATION_STATE);
    setSelectedKeys([]);
    setLocalUpdatedOrders([]);
  }, [effectiveMerchantId]);

  const selectTabManually = useCallback((nextTab: ShippingTab) => {
    hasManualTabRef.current = true;
    tabEpochRef.current += 1;
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, tab: nextTab }));
  }, []);

  const applyAutoTab = useCallback((nextTab: ShippingTab) => {
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, tab: nextTab }));
  }, []);

  const patchFilters = useCallback((patch: Partial<ShippingFilterState>) => {
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const clearDrawerSelection = useCallback(
    () => setDrawer((prev) => ({ ...prev, selectedId: null })),
    [],
  );

  const [batchImportOpen, setBatchImportOpen] = useState(false);

  const trimmedQuery = filters.query.trim();
  const serverPhoneFilter = /^1[3-9]\d{9}$/.test(trimmedQuery)
    ? trimmedQuery
    : undefined;

  const ordersQuery = useMerchantOrdersQuery(
    liveUserId,
    effectiveMerchantId,
    {
      merchantName: merchantName || initialOrders[0]?.merchant,
      phone: serverPhoneFilter,
      enabled: Boolean(effectiveMerchantId && canReadOrders),
    },
  );
  const shipmentsQuery = useMerchantShipmentsQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(effectiveMerchantId && canReadOrders),
  );
  const readyPickupShipmentsQuery = useMerchantReadyPickupShipmentsQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(
      effectiveMerchantId && canReadOrders && shipmentsQuery.hasNextPage,
    ),
  );
  const wechatShippingQuery = useMerchantWechatShippingQuery(
    liveUserId,
    effectiveMerchantId,
    Boolean(effectiveMerchantId && canReadOrders),
  );
  const healthQuery = useMerchantRuntimeHealthQuery(liveUserId, true);

  const quickShipMutation = useShipMerchantOrderMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const verifyPickupMutation = useVerifyMerchantPickupMutation(
    liveUserId,
    effectiveMerchantId,
  );

  const queriedOrders = useMemo(
    () => flattenInfinitePages(ordersQuery.data?.pages),
    [ordersQuery.data?.pages],
  );
  const shipments = useMemo(
    () => flattenInfinitePages(shipmentsQuery.data?.pages),
    [shipmentsQuery.data?.pages],
  );
  const readyPickupExtraShipments = useMemo(
    () => flattenInfinitePages(readyPickupShipmentsQuery.data?.pages),
    [readyPickupShipmentsQuery.data?.pages],
  );
  const allShipments = useMemo(() => {
    if (readyPickupExtraShipments.length === 0) return shipments;
    const byId = new Map<string, MerchantShipment>();
    for (const s of shipments) {
      byId.set(s.id, s);
    }
    for (const s of readyPickupExtraShipments) {
      if (!byId.has(s.id)) {
        byId.set(s.id, s);
      }
    }
    return Array.from(byId.values());
  }, [shipments, readyPickupExtraShipments]);
  const wechatSyncItems = useMemo(
    () => flattenInfinitePages(wechatShippingQuery.data?.pages),
    [wechatShippingQuery.data?.pages],
  );

  const ordersQuerySnapshotRef = useRef<{
    data: unknown;
    dataUpdatedAt: number;
  }>({
    data: ordersQuery.data,
    dataUpdatedAt: ordersQuery.dataUpdatedAt,
  });

  useEffect(() => {
    ordersQuerySnapshotRef.current = {
      data: ordersQuery.data,
      dataUpdatedAt: ordersQuery.dataUpdatedAt,
    };
  }, [ordersQuery.data, ordersQuery.dataUpdatedAt]);

  useEffect(() => {
    if (ordersQuery.isError) return;
    setLocalUpdatedOrders((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter(
        (entry) =>
          entry.queryData === ordersQuery.data &&
          entry.queryUpdatedAt === ordersQuery.dataUpdatedAt,
      );
      return next.length === prev.length ? prev : next;
    });
  }, [ordersQuery.data, ordersQuery.dataUpdatedAt, ordersQuery.isError]);

  const activeLocalUpdatedOrders = useMemo(
    () =>
      localUpdatedOrders
        .filter(
          (entry) =>
            entry.queryData === ordersQuery.data &&
            entry.queryUpdatedAt === ordersQuery.dataUpdatedAt,
        )
        .map((entry) => entry.order),
    [localUpdatedOrders, ordersQuery.data, ordersQuery.dataUpdatedAt],
  );

  const mergedOrders = useMemo(() => {
    const base = mergeActiveWarehouseOrders(initialOrders, queriedOrders);
    return activeLocalUpdatedOrders.length > 0
      ? mergeActiveWarehouseOrders(base, activeLocalUpdatedOrders)
      : base;
  }, [initialOrders, queriedOrders, activeLocalUpdatedOrders]);

  const freightPendingOrders = useMemo(() => {
    const byId = new Map<string, Order>();
    for (const ord of initialOrders) {
      if (isOrderAwaitingFreight(ord)) byId.set(ord.id, ord);
    }
    for (const ord of queriedOrders) {
      if (isOrderAwaitingFreight(ord)) byId.set(ord.id, ord);
    }
    for (const ord of activeLocalUpdatedOrders) {
      if (isOrderAwaitingFreight(ord)) byId.set(ord.id, ord);
      else byId.delete(ord.id);
    }
    return Array.from(byId.values());
  }, [initialOrders, queriedOrders, activeLocalUpdatedOrders]);

  const shipmentsByOrder = useMemo(
    () => buildShipmentsByOrderMap(allShipments),
    [allShipments],
  );
  const wechatSyncMaps = useMemo(
    () => buildWechatSyncMaps(wechatSyncItems),
    [wechatSyncItems],
  );

  const mergedOrderById = useMemo(
    () => new Map(mergedOrders.map((order) => [order.id, order])),
    [mergedOrders],
  );
  const readyPickupShipments = useMemo(
    () =>
      allShipments.filter((s) => s.method === "PICKUP" && s.state === "READY"),
    [allShipments],
  );
  const actionableReadyPickupShipments = useMemo(
    () =>
      readyPickupShipments.filter((s) => {
        const ord = mergedOrderById.get(s.orderId);
        return !ord || !isShippingOrderAfterSalesBlocked(ord);
      }),
    [readyPickupShipments, mergedOrderById],
  );
  const readyPickupOrderIds = useMemo(
    () => new Set(actionableReadyPickupShipments.map((s) => s.orderId)),
    [actionableReadyPickupShipments],
  );

  const rawError =
    ordersQuery.error ??
    shipmentsQuery.error ??
    readyPickupShipmentsQuery.error;
  const loadError = useMemo(
    () =>
      rawError
        ? classifyQueryError(
            rawError,
            "读取订单包裹与自提核销状态失败，请重试",
          )
        : null,
    [rawError],
  );
  const wechatShippingError = useMemo(
    () =>
      wechatShippingQuery.error
        ? classifyQueryError(
            wechatShippingQuery.error,
            "读取微信发货同步状态失败，请重试",
          )
        : null,
    [wechatShippingQuery.error],
  );

  const isInitialLoading =
    propLoading ||
    (mergedOrders.length === 0 &&
      (ordersQuery.isLoading || shipmentsQuery.isLoading));

  const counts = useMemo(
    () => computeShippingCounts(mergedOrders, readyPickupOrderIds),
    [mergedOrders, readyPickupOrderIds],
  );

  useShippingAutoTab({
    loading: isInitialLoading,
    loadError,
    hasManualTabRef,
    currentTab: filters.tab,
    waitCount: counts.WAIT,
    partialCount: counts.PARTIAL,
    applyAutoTab,
  });

  useEffect(() => {
    if (
      searchSeed?.section !== "orders" ||
      !searchSeed.keyword ||
      appliedSeedTabSeqRef.current === searchSeed.seq ||
      mergedOrders.length === 0
    ) {
      return;
    }
    const kw = searchSeed.keyword.trim().replace(/^#/, "").toLowerCase();
    const matched =
      mergedOrders.find((order) => order.id.toLowerCase() === kw) ??
      mergedOrders.find((order) =>
        matchesShippingOrderQuery(order, searchSeed.keyword),
      );
    if (!matched) return;
    appliedSeedTabSeqRef.current = searchSeed.seq;
    const nextTab: ShippingTab =
      !isShippingOrderAfterSalesBlocked(matched) &&
      readyPickupOrderIds.has(matched.id)
        ? "PICKUP_WAIT"
        : tabForOrder(matched);
    hasManualTabRef.current = true;
    tabEpochRef.current += 1;
    setSelectedKeys([]);
    setFilters((prev) => ({ ...prev, tab: nextTab, query: searchSeed.keyword }));
  }, [searchSeed, mergedOrders, readyPickupOrderIds]);

  const warehouses = useMemo(
    () =>
      Array.from(
        new Set(mergedOrders.map((o) => o.warehouse).filter(Boolean)),
      ) as string[],
    [mergedOrders],
  );

  const filtered = useMemo(
    () =>
      filterShippingOrders(
        mergedOrders,
        serverPhoneFilter ? { ...filters, query: "" } : filters,
        readyPickupOrderIds,
      ),
    [mergedOrders, filters, readyPickupOrderIds, serverPhoneFilter],
  );

  const visibleFilteredIds = useMemo(
    () => new Set(filtered.map((order) => order.id)),
    [filtered],
  );
  const activeSelectedKeys = useMemo(
    () => selectedKeys.filter((key) => visibleFilteredIds.has(String(key))),
    [selectedKeys, visibleFilteredIds],
  );

  const selectedOrder = drawer.selectedId
    ? (mergedOrders.find((order) => order.id === drawer.selectedId) ??
      freightPendingOrders.find((order) => order.id === drawer.selectedId) ??
      null)
    : null;

  const selectedProduct = useMemo(
    () => (selectedOrder ? orderVisualProduct(selectedOrder, products) : null),
    [selectedOrder, products],
  );

  const { refetch: refetchOrders } = ordersQuery;
  const { refetch: refetchShipments } = shipmentsQuery;
  const { refetch: refetchReadyPickupShipments } = readyPickupShipmentsQuery;
  const { refetch: refetchWechatShipping } = wechatShippingQuery;
  const shouldRefetchReadyPickup = Boolean(shipmentsQuery.hasNextPage);

  const reloadFulfillment = useCallback(async (): Promise<boolean> => {
    try {
      const [ordersRes, shipmentsRes, wechatRes, readyRes] = await Promise.all([
        refetchOrders(),
        refetchShipments(),
        refetchWechatShipping(),
        shouldRefetchReadyPickup
          ? refetchReadyPickupShipments()
          : Promise.resolve(null),
      ]);
      const ordersOk = !ordersRes.isError && !ordersRes.error;
      const shipmentsOk = !shipmentsRes.isError && !shipmentsRes.error;
      const wechatOk = !wechatRes.isError && !wechatRes.error;
      const readyOk = !readyRes || (!readyRes.isError && !readyRes.error);
      if (ordersOk) {
        setLocalUpdatedOrders([]);
      }
      return ordersOk && shipmentsOk && wechatOk && readyOk;
    } catch {
      return false;
    }
  }, [
    refetchOrders,
    refetchShipments,
    refetchWechatShipping,
    refetchReadyPickupShipments,
    shouldRefetchReadyPickup,
  ]);

  const handleManualRefresh = async () => {
    if (
      refreshing ||
      ordersQuery.isFetching ||
      shipmentsQuery.isFetching ||
      readyPickupShipmentsQuery.isFetching ||
      wechatShippingQuery.isFetching
    ) {
      return;
    }
    setRefreshing(true);
    try {
      const ok = await reloadFulfillment();
      if (ok) {
        onNotify("已同步最新发货与自提状态", "info");
      }
    } finally {
      setRefreshing(false);
    }
  };

  const syncUpdatedOrder = useCallback(
    (updated: Order) => {
      const snapshot = ordersQuerySnapshotRef.current;
      const nextEntry = {
        order: updated,
        queryData: snapshot.data,
        queryUpdatedAt: snapshot.dataUpdatedAt,
      };
      setLocalUpdatedOrders((prev) => {
        const exists = prev.some((item) => item.order.id === updated.id);
        return exists
          ? prev.map((item) =>
              item.order.id === updated.id ? nextEntry : item,
            )
          : [nextEntry, ...prev];
      });
      onOrderChange?.(updated);
    },
    [onOrderChange],
  );

  const handleStationLookup = useCallback(
    async (
      rawCode = station.code,
      scope: PickupLookupScope = { kind: "station" },
    ) => {
      const cleanCode = rawCode.replace(/\s+/g, "");
      if (
        !canVerifyPickup ||
        !effectiveMerchantId ||
        !/^\d{8}$/.test(cleanCode)
      ) {
        if (stationLookupBusyRef.current || verifyPickupMutation.isPending) {
          return;
        }
        setStation((prev) => ({
          ...prev,
          preview: null,
          verifiedCode: "",
          code: cleanCode,
          error: !canVerifyPickup
            ? "当前岗位无提货码核销权限"
            : !effectiveMerchantId
              ? "未识别当前店铺身份，请刷新后重试"
              : "请输入买家出示的 8 位数字自提核销码",
        }));
        clearDrawerSelection();
        stationRef.current?.scrollIntoView?.({ block: "start" });
        return;
      }
      if (stationLookupBusyRef.current || verifyPickupMutation.isPending) {
        return;
      }
      stationLookupBusyRef.current = true;
      const capturedMerchant = effectiveMerchantId;
      setStation((prev) => ({
        ...prev,
        preview: null,
        verifiedCode: "",
        code: cleanCode,
        error: "",
        lookupBusy: true,
      }));
      clearDrawerSelection();
      stationRef.current?.scrollIntoView?.({ block: "start" });
      try {
        const preview = await lookupPickupCode(capturedMerchant, cleanCode);
        if (capturedMerchant !== prevMerchantIdRef.current) return;
        if (scope.kind === "order" && preview.orderId !== scope.orderId) {
          setStation((prev) => ({
            ...prev,
            error: "提货码不属于当前订单，请重新核对",
          }));
          return;
        }
        if (
          scope.kind === "shipment" &&
          preview.shipmentId !== scope.shipmentId
        ) {
          setStation((prev) => ({
            ...prev,
            error: "提货码与所选包裹不符，请重新核对",
          }));
          return;
        }
        setStation((prev) => ({
          ...prev,
          preview,
          verifiedCode: cleanCode,
        }));
        if (scope.kind === "order" || scope.kind === "shipment") {
          setQuick((prev) => ({
            ...prev,
            rowPickupCodes: { ...prev.rowPickupCodes, [scope.orderId]: "" },
          }));
        }
      } catch (cause) {
        if (capturedMerchant !== prevMerchantIdRef.current) return;
        const msg = formatMerchantClientError(cause, "核查提货码失败");
        setStation((prev) => ({ ...prev, error: msg }));
        onNotify(msg, "warning");
      } finally {
        stationLookupBusyRef.current = false;
        setStation((prev) => ({ ...prev, lookupBusy: false }));
      }
    },
    [
      canVerifyPickup,
      clearDrawerSelection,
      effectiveMerchantId,
      onNotify,
      station.code,
      verifyPickupMutation.isPending,
    ],
  );

  const handleStationConfirmHandover = async () => {
    const currentPreview = station.preview;
    const currentCode = station.verifiedCode;
    if (!currentPreview || !currentCode) return;
    if (!canVerifyPickup) {
      setStation((prev) => ({ ...prev, error: "当前岗位无提货码核销权限" }));
      return;
    }
    const capturedMerchant = effectiveMerchantId;
    const tabEpochAtHandover = tabEpochRef.current;
    setStation((prev) => ({ ...prev, error: "", verifyBusy: true }));
    try {
      const fallbackOrder = mergedOrders.find(
        (o) => o.id === currentPreview.orderId,
      );
      const outcome = await verifyPickupMutation.submitAsync({
        shipmentId: currentPreview.shipmentId,
        code: currentCode,
        orderId: currentPreview.orderId,
        fallbackOrder,
      });
      if (
        !outcome.executed ||
        capturedMerchant !== prevMerchantIdRef.current
      ) {
        return;
      }
      setStation(INITIAL_STATION_STATE);
      if (outcome.data.order) {
        syncUpdatedOrder(outcome.data.order);
        const completedWhole =
          outcome.data.order.state === "COMPLETED" ||
          isOrderCompleted(outcome.data.order);
        const returnedShipmentStillReady =
          outcome.data.shipment?.method === "PICKUP" &&
          outcome.data.shipment?.state === "READY";
        const hasOtherReadyPickup = allShipments.some(
          (s) =>
            s.orderId === currentPreview.orderId &&
            s.id !== currentPreview.shipmentId &&
            s.method === "PICKUP" &&
            s.state === "READY",
        );
        const stillHasReadyPickup =
          !completedWhole &&
          !isShippingOrderAfterSalesBlocked(outcome.data.order) &&
          (returnedShipmentStillReady || hasOtherReadyPickup);
        if (
          shouldApplyAutoTabAfterRefresh(
            tabEpochAtHandover,
            tabEpochRef.current,
          )
        ) {
          applyAutoTab(
            completedWhole
              ? "DONE"
              : stillHasReadyPickup
                ? "PICKUP_WAIT"
                : tabForOrder(outcome.data.order),
          );
        }
        onNotify(
          completedWhole
            ? "核销成功 · 整单已完成"
            : "本批提货核销成功 · 订单仍有剩余明细待交付",
          "success",
        );
      } else {
        onNotify("自提核销交接已完成", "success");
      }
    } catch (cause) {
      if (capturedMerchant !== prevMerchantIdRef.current) return;
      const msg = formatMerchantClientError(cause, "确认当面交付核销失败");
      setStation((prev) => ({ ...prev, error: msg }));
      onNotify(msg, "warning");
    } finally {
      setStation((prev) => ({ ...prev, verifyBusy: false }));
    }
  };

  const quickReadyPickup = async (order: Order) => {
    if (!canShip) {
      onNotify("当前岗位无发货备货权限", "warning");
      return;
    }
    const active = Object.fromEntries(
      warehouseLines(order)
        .map((line) => [line.id, availableToShip(line)])
        .filter(([, qty]) => Number(qty) > 0),
    );
    if (Object.keys(active).length === 0) {
      onNotify("该订单商品已全部备妥", "info");
      return;
    }
    if (quickShipMutation.isPending) return;
    const fallbackLoc = resolveQuickPickupFallbackLocation(order);
    const expiresIso = new Date(Date.now() + 7 * 86400_000).toISOString();
    const capturedMerchant = effectiveMerchantId;
    const tabEpochAtAction = tabEpochRef.current;
    setQuick((prev) => ({ ...prev, busyOrderId: order.id }));
    try {
      const outcome = await quickShipMutation.submitAsync({
        order,
        quantities: active,
        carrier: "",
        carrierCode: "",
        trackingNo: "",
        pickupLocation: fallbackLoc,
        pickupExpiresAt: expiresIso,
      });
      if (
        !outcome.executed ||
        capturedMerchant !== prevMerchantIdRef.current
      ) {
        return;
      }
      syncUpdatedOrder(outcome.data);
      if (
        shouldApplyAutoTabAfterRefresh(tabEpochAtAction, tabEpochRef.current)
      ) {
        applyAutoTab("PICKUP_WAIT");
      }
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      if (capturedMerchant !== prevMerchantIdRef.current) return;
      onNotify(
        formatMerchantClientError(cause, "自提备货提交失败"),
        "warning",
      );
    } finally {
      setQuick((prev) => ({ ...prev, busyOrderId: null }));
    }
  };

  const hasMoreOrders = Boolean(ordersQuery.hasNextPage);
  const {
    loading: autoSearchingOrders,
    reachedPageLimit: autoSearchLimitReached,
    maxPages: autoSearchMaxPages,
  } = useSearchSeedAutoPageLoad({
    activeSeed:
      !serverPhoneFilter && searchSeed?.section === "orders"
        ? searchSeed
        : null,
    currentQuery: filters.query,
    matchedCount: filtered.length,
    initialLoaded: !ordersQuery.isPending,
    hasNextPage: Boolean(ordersQuery.hasNextPage),
    isFetchingNextPage: ordersQuery.isFetchingNextPage,
    isError: ordersQuery.isError,
    fetchNextPage: ordersQuery.fetchNextPage,
  });
  const hasMoreCursor = Boolean(
    ordersQuery.hasNextPage ||
      shipmentsQuery.hasNextPage ||
      readyPickupShipmentsQuery.hasNextPage,
  );
  const loadingMore = Boolean(
    ordersQuery.isFetchingNextPage ||
      shipmentsQuery.isFetchingNextPage ||
      readyPickupShipmentsQuery.isFetchingNextPage,
  );
  const cursorSuffix = hasMoreCursor ? "+" : "";

  const handleLoadMore = async () => {
    await Promise.all([
      ordersQuery.hasNextPage ? ordersQuery.fetchNextPage() : Promise.resolve(),
      shipmentsQuery.hasNextPage
        ? shipmentsQuery.fetchNextPage()
        : Promise.resolve(),
      readyPickupShipmentsQuery.hasNextPage
        ? readyPickupShipmentsQuery.fetchNextPage()
        : Promise.resolve(),
    ]);
  };

  const openDetail = (id: string) =>
    setDrawer((prev) => ({
      selectedId: id,
      mode: "detail",
      editorKey: prev.editorKey + 1,
    }));
  const openShip = (id: string) =>
    setDrawer((prev) => ({
      selectedId: id,
      mode: "ship",
      editorKey: prev.editorKey + 1,
    }));

  const wechatFailedCount = useMemo(
    () => wechatSyncItems.filter(isWechatShippingAbnormal).length,
    [wechatSyncItems],
  );

  const columns: TableProps<Order>["columns"] = [
    {
      title: "订单与网点",
      key: "order",
      width: 185,
      render: (_, order) => (
        <div className="space-y-0.5">
          <CopyId id={order.id} />
          <div className="text-caption text-ink-muted">
            {deliveryDisplayLabel(order.delivery)}
            {order.deliveryInfo?.pickupPointName
              ? ` · ${order.deliveryInfo.pickupPointName}`
              : order.warehouse
                ? ` · ${order.warehouse}`
                : ""}
          </div>
        </div>
      ),
    },
    {
      title: "收货联系人",
      dataIndex: "buyer",
      key: "buyer",
      width: 110,
      render: (buyer: string) => (
        <span className="text-dense font-medium text-ink-primary">{buyer}</span>
      ),
    },
    {
      title: "商品与发货进度",
      key: "product",
      width: 240,
      render: (_, order) => {
        const lines = warehouseLines(order);
        const total = lines.reduce(
          (sum, line) => sum + quantityToShip(line),
          0,
        );
        const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
        return (
          <div className="flex items-center gap-2.5">
            <MerchantProductVisual
              product={orderVisualProduct(order, products)}
            />
            <div className="min-w-0 space-y-0.5">
              <div className="max-w-[180px] truncate text-dense font-semibold text-ink-primary">
                {lines[0]?.title ?? order.item}
              </div>
              <div className="text-caption text-ink-muted">
                应发 {total.toLocaleString()} · 已发 {shipped.toLocaleString()}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      title: "订单金额",
      key: "amount",
      width: 105,
      render: (_, order) => (
        <strong className="text-console font-semibold text-ink-primary">
          {formatMoneyYuan(order.amount)}
        </strong>
      ),
    },
    {
      title: "履约与微信同步状态",
      key: "status",
      width: 150,
      render: (_, order) => {
        const orderShips = shipmentsByOrder.get(order.id) ?? [];
        const readyPickupShipmentsForOrder = orderShips.filter(
          (s) => s.method === "PICKUP" && s.state === "READY",
        );
        const statusDisplay = resolveShippingOrderStatusDisplay(
          order,
          readyPickupShipmentsForOrder.length > 0,
        );
        const wxRecords = wechatSyncMaps.byOrder.get(order.id) ?? [];
        const primaryWx = pickOrderPrimaryWechatSync(wxRecords);
        const primaryWxPresentation = primaryWx
          ? resolveWechatSyncPresentation(primaryWx)
          : null;
        return (
          <Space orientation="vertical" size={4}>
            <Tag color={statusDisplay.color} className="m-0">
              {statusDisplay.label}
            </Tag>
            {!statusDisplay.afterSalesBlocked &&
              readyPickupShipmentsForOrder.length > 1 && (
                <Tag color="orange" className="m-0">
                  共 {readyPickupShipmentsForOrder.length} 批待自提
                </Tag>
              )}
            {primaryWxPresentation && (
              <ConsoleStatusTag
                domain="wechatShipping"
                code={primaryWxPresentation.statusCode}
              />
            )}
          </Space>
        );
      },
    },
    {
      title: "下单时间",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 140,
      render: (val: string) => (
        <span className="text-caption text-ink-muted">{val}</span>
      ),
    },
    {
      title: "快捷操作",
      key: "actions",
      fixed: "right",
      width: 310,
      render: (_, order) => {
        const lines = warehouseLines(order);
        const orderShips = shipmentsByOrder.get(order.id) ?? [];
        const readyPickupShipmentsForOrder = orderShips.filter(
          (s) => s.method === "PICKUP" && s.state === "READY",
        );
        const hasReadyPickup = readyPickupShipmentsForOrder.length > 0;
        const afterSalesBlocked = isShippingOrderAfterSalesBlocked(order);
        const orderTab = tabForOrder(order);
        const canShipNow =
          canShip &&
          (orderTab === "WAIT" || orderTab === "PARTIAL") &&
          !afterSalesBlocked &&
          lines.some((line) => availableToShip(line) > 0);
        const inlinePickupDisabled =
          !canVerifyPickup ||
          afterSalesBlocked ||
          station.lookupBusy ||
          station.verifyBusy;
        const inlinePickupTitle = !canVerifyPickup
          ? "当前岗位无自提核销权限"
          : afterSalesBlocked
            ? "订单存在处理中的售后申请，暂不可核销提货"
            : undefined;

        return (
          <Space size={6} wrap onClick={(e) => e.stopPropagation()}>
            {canShipNow &&
              (order.delivery === "自提" ? (
                hasReadyPickup ? (
                  <Button size="small" onClick={() => openShip(order.id)}>
                    继续备货
                  </Button>
                ) : (
                  <Button
                    size="small"
                    type="primary"
                    loading={quick.busyOrderId === order.id}
                    disabled={!canShip || Boolean(quick.busyOrderId)}
                    onClick={() => void quickReadyPickup(order)}
                  >
                    {quick.busyOrderId === order.id
                      ? "通知中…"
                      : "备妥通知自提"}
                  </Button>
                )
              ) : order.delivery === "物流" ? (
                <Button
                  size="small"
                  type="primary"
                  disabled={!canShip}
                  onClick={() => openShip(order.id)}
                >
                  {orderTab === "PARTIAL" ? "继续发货" : "去发货"}
                </Button>
              ) : null)}

            {hasReadyPickup && (
              <Space.Compact size="small">
                <Input
                  value={quick.rowPickupCodes[order.id] ?? ""}
                  maxLength={10}
                  inputMode="numeric"
                  disabled={inlinePickupDisabled}
                  title={inlinePickupTitle}
                  onChange={(e) =>
                    setQuick((prev) => ({
                      ...prev,
                      rowPickupCodes: {
                        ...prev.rowPickupCodes,
                        [order.id]: e.target.value,
                      },
                    }))
                  }
                  onPressEnter={(e) => {
                    e.preventDefault();
                    if (!canVerifyPickup || afterSalesBlocked) return;
                    void handleStationLookup(
                      quick.rowPickupCodes[order.id] ?? "",
                      { kind: "order", orderId: order.id },
                    );
                  }}
                  placeholder="提货码"
                  aria-label="列表快捷提货码输入"
                  className="w-24"
                />
                <Button
                  type="primary"
                  disabled={inlinePickupDisabled}
                  title={inlinePickupTitle}
                  onClick={() => {
                    if (!canVerifyPickup || afterSalesBlocked) return;
                    void handleStationLookup(
                      quick.rowPickupCodes[order.id] ?? "",
                      { kind: "order", orderId: order.id },
                    );
                  }}
                >
                  核对交付数量
                </Button>
              </Space.Compact>
            )}

            <Button size="small" onClick={() => openDetail(order.id)}>
              查看详情
            </Button>
          </Space>
        );
      },
    },
  ];

  const kpiCards: Array<{
    key: ShippingTab;
    label: string;
    value: string | number;
    highlight?: boolean;
  }> = [
    {
      key: "WAIT",
      label: "待发货订单",
      value: hasMoreCursor ? `${counts.WAIT}+` : counts.WAIT,
      highlight: counts.WAIT > 0,
    },
    {
      key: "PARTIAL",
      label: "部分发货",
      value: hasMoreCursor ? `${counts.PARTIAL}+` : counts.PARTIAL,
    },
    {
      key: "PICKUP_WAIT",
      label: "待自提核销",
      value: loadError
        ? "—"
        : hasMoreCursor
          ? `${counts.PICKUP_WAIT}+`
          : counts.PICKUP_WAIT,
      highlight: !loadError && counts.PICKUP_WAIT > 0,
    },
    {
      key: "SHIPPED",
      label: "已发 / 运输中",
      value: hasMoreCursor ? `${counts.SHIPPED}+` : counts.SHIPPED,
    },
    {
      key: "DONE",
      label: "已完成",
      value: hasMoreCursor ? `${counts.DONE}+` : counts.DONE,
    },
  ];

  const wechatButtonSuffix = wechatShippingError
    ? " (读取异常)"
    : wechatFailedCount > 0
      ? ` (${wechatFailedCount}${wechatShippingQuery.hasNextPage ? "+" : ""} 异常)`
      : wechatSyncItems.length > 0
        ? ` (${wechatSyncItems.length}${wechatShippingQuery.hasNextPage ? "+" : ""})`
        : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-semibold text-ink-primary">
            订单发货与自提核销
          </h1>
        </div>

        <Space wrap>
          <Button
            icon={<PrinterOutlined />}
            disabled={isInitialLoading || filtered.length === 0}
            onClick={() => {
              const targetList =
                activeSelectedKeys.length > 0
                  ? filtered.filter((o) =>
                      new Set(activeSelectedKeys.map(String)).has(o.id),
                    )
                  : filtered.filter(
                      (o) =>
                        warehouseLines(o).reduce(
                          (sum, line) => sum + availableToShip(line),
                          0,
                        ) > 0,
                    );
              if (targetList.length === 0) {
                onNotify("当前筛选下暂无待发商品可打印拣货单", "info");
                return;
              }
              printMergedPickingSheet(
                `${merchantName || "店铺"} · 合并拣货单`,
                targetList.map((o) => ({
                  refId: o.id,
                  orderId: o.id,
                  receiver: o.deliveryInfo?.receiver || o.buyer,
                  phone: o.deliveryInfo?.phone,
                  address: o.deliveryInfo?.address,
                  lines: warehouseLines(o).map((l) => ({
                    title: l.title,
                    skuCode: l.listingId,
                    qty: quantityToShip(l),
                  })),
                })),
              );
            }}
          >
            打印合并拣货单
          </Button>
          {canShip && (
            <Button
              icon={<UploadOutlined />}
              disabled={isInitialLoading}
              onClick={() => setBatchImportOpen(true)}
            >
              批量导入运单
            </Button>
          )}
          <Button
            danger={Boolean(wechatShippingError || wechatFailedCount > 0)}
            icon={<WechatOutlined className="text-wechat" />}
            onClick={() => setWechatModalOpen(true)}
          >
            微信发货同步状态{wechatButtonSuffix}
          </Button>
          <Button
            icon={<DownloadOutlined />}
            disabled={isInitialLoading || filtered.length === 0}
            onClick={() => {
              exportOrders(filtered, readyPickupOrderIds);
              onNotify("订单发货明细 CSV 已导出", "success");
            }}
          >
            导出订单 CSV
          </Button>
        </Space>
      </div>

      {loadError && (
        <Alert
          type="error"
          showIcon
          title="订单包裹状态同步失败"
          description={loadError.message}
          action={
            <Button size="small" onClick={() => void reloadFulfillment()}>
              重试
            </Button>
          }
        />
      )}

      <Row gutter={[12, 12]}>
        {kpiCards.map((item) => (
          <Col xs={12} sm={8} lg={4} xl={4} key={item.key} className="flex-1">
            <Card
              size="small"
              hoverable
              onClick={() => selectTabManually(item.key)}
              className={
                filters.tab === item.key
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

      <PickupVerificationStation
        stationRef={stationRef}
        readyPickupCount={actionableReadyPickupShipments.length}
        readyPickupOrderCount={readyPickupOrderIds.size}
        hasMore={Boolean(readyPickupShipmentsQuery.hasNextPage)}
        loadError={Boolean(loadError)}
        canVerifyPickup={canVerifyPickup}
        station={station}
        onCodeChange={(value) =>
          setStation((prev) => ({
            ...prev,
            code: value,
            preview: null,
            verifiedCode: "",
            error: prev.error ? "" : prev.error,
          }))
        }
        onLookup={() => void handleStationLookup()}
        onResetPreview={() =>
          setStation((prev) => ({
            ...prev,
            preview: null,
            verifiedCode: "",
            error: "",
          }))
        }
        onConfirmHandover={handleStationConfirmHandover}
      />

      {freightPendingOrders.length > 0 && (
        <Card
          size="small"
          className="border-brand-merchant-border bg-brand-merchant-soft/30 shadow-card"
          data-testid="merchant-freight-quote-panel"
          title={
            <Space size={8}>
              <span>大宗协商运费待核价订单</span>
              <Tag color="warning" className="m-0">
                {freightPendingOrders.length}
                {hasMoreOrders ? "+" : ""} 单
              </Tag>
            </Space>
          }
        >
          <div className="divide-y divide-line">
            {freightPendingOrders.map((ord) => (
              <div
                key={ord.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyId id={ord.id} />
                    <ConsoleStatusTag domain="order" code={ord.state} />
                    <span className="text-dense font-medium text-ink-primary">
                      {ord.buyer}
                    </span>
                  </div>
                  <div className="text-dense text-ink-secondary">
                    {ord.item} · 货款{" "}
                    {typeof ord.goodsCents === "number"
                      ? formatMoneyFromCents(ord.goodsCents)
                      : formatMoneyYuan(ord.amount)}
                    {ord.state === "AWAITING_FREIGHT_CONFIRM" &&
                    typeof ord.freightCents === "number"
                      ? ` · 已报运费 ${formatMoneyFromCents(ord.freightCents)}`
                      : ""}
                  </div>
                  {ord.freightNote && (
                    <div className="text-caption text-ink-muted">
                      条款/说明：{ord.freightNote}
                    </div>
                  )}
                </div>
                <Button
                  size="small"
                  type={canQuoteFreight ? "primary" : "default"}
                  onClick={() => openDetail(ord.id)}
                >
                  {!canQuoteFreight
                    ? "查看详情"
                    : ord.state === "AWAITING_FREIGHT_CONFIRM"
                      ? "调整核定运费"
                      : "录入核定运费"}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <ConsoleTableCard<Order>
        header={
          <Tabs
            activeKey={filters.tab}
            onChange={(key) => selectTabManually(key as ShippingTab)}
            className="mb-0"
            items={[
              {
                key: "WAIT",
                label: `待发货 (${counts.WAIT}${cursorSuffix})`,
              },
              {
                key: "PARTIAL",
                label: `部分发货 (${counts.PARTIAL}${cursorSuffix})`,
              },
              {
                key: "PICKUP_WAIT",
                label: `待自提 (${loadError ? "—" : `${counts.PICKUP_WAIT}${cursorSuffix}`})`,
              },
              {
                key: "SHIPPED",
                label: `已发货 (${counts.SHIPPED}${cursorSuffix})`,
              },
              {
                key: "AFTER_SALES",
                label: `售后冻结 (${counts.AFTER_SALES}${cursorSuffix})`,
              },
              {
                key: "DONE",
                label: `已完成 (${counts.DONE}${cursorSuffix})`,
              },
            ]}
          />
        }
        banner={
          autoSearchLimitReached && !loadError ? (
            <Alert
              type="info"
              showIcon
              title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多订单可继续加载`}
              action={
                <Button
                  size="small"
                  loading={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  继续加载
                </Button>
              }
            />
          ) : hasMoreCursor && !loadError ? (
            <Alert
              type="info"
              showIcon
              title={`当前列表与页签计数基于已加载的前 ${mergedOrders.length} 笔订单，点击底部“加载更多”可加载全部历史订单`}
            />
          ) : undefined
        }
        toolbar={
          <>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-ink-placeholder" />}
              value={filters.query}
              onChange={(e) => patchFilters({ query: e.target.value })}
              placeholder="搜索订单号 / 收货人 / 11位手机号 / 商品名称"
              aria-label="搜索订单"
              className="w-72"
            />
            <Select
              value={filters.warehouse}
              onChange={(val) => patchFilters({ warehouse: val })}
              aria-label="发货仓库"
              className="w-40"
              options={[
                { value: "全部仓库", label: "全部仓库" },
                ...warehouses.map((item) => ({ value: item, label: item })),
              ]}
            />
            <Select
              value={filters.delivery}
              onChange={(val) => patchFilters({ delivery: val })}
              aria-label="发货方式"
              className="w-36"
              options={[
                { value: "全部方式", label: "全部方式" },
                { value: "物流", label: "快递发货" },
                { value: "自提", label: "到店自提" },
              ]}
            />
          </>
        }
        toolbarExtra={
          <Button
            icon={<ReloadOutlined />}
            loading={
              refreshing ||
              ordersQuery.isFetching ||
              shipmentsQuery.isFetching ||
              readyPickupShipmentsQuery.isFetching ||
              wechatShippingQuery.isFetching
            }
            disabled={
              refreshing ||
              ordersQuery.isFetching ||
              shipmentsQuery.isFetching ||
              readyPickupShipmentsQuery.isFetching ||
              wechatShippingQuery.isFetching
            }
            onClick={() => void handleManualRefresh()}
          >
            刷新
          </Button>
        }
        selectionBar={
          activeSelectedKeys.length > 0 ? (
            <>
              <span>已选 {activeSelectedKeys.length} 笔订单</span>
              <Space size={8}>
                <Button
                  size="small"
                  disabled={activeSelectedKeys.length === 0}
                  onClick={() => {
                    const set = new Set(activeSelectedKeys.map(String));
                    const selectedVisibleOrders = filtered.filter((o) =>
                      set.has(o.id),
                    );
                    if (selectedVisibleOrders.length === 0) return;
                    exportOrders(selectedVisibleOrders, readyPickupOrderIds);
                    onNotify("已选订单 CSV 已导出", "success");
                  }}
                >
                  导出已选订单
                </Button>
                <Button size="small" type="link" onClick={() => setSelectedKeys([])}>
                  清空选择
                </Button>
              </Space>
            </>
          ) : undefined
        }
        columns={columns}
        dataSource={filtered}
        rowKey="id"
        rowSelection={{
          selectedRowKeys: activeSelectedKeys,
          onChange: (keys) => setSelectedKeys(keys),
        }}
        onRow={(record) => ({
          onClick: (event) => {
            const target = event.target as HTMLElement | null;
            if (
              target?.closest(
                'button, input, textarea, select, a, label, .ant-checkbox-wrapper, .ant-btn, .ant-input-affix-wrapper, [role="button"]',
              )
            ) {
              return;
            }
            const selection = window.getSelection?.();
            if (selection && selection.toString().trim().length > 0) {
              return;
            }
            openDetail(record.id);
          },
          className: "cursor-pointer",
        })}
        loading={isInitialLoading || autoSearchingOrders}
        hasMore={hasMoreCursor}
        loadingMore={loadingMore}
        onLoadMore={() => void handleLoadMore()}
        loadedSummary={`当前筛选 ${filtered.length} 单（累计加载 ${mergedOrders.length} 单）`}
        loadMoreText="加载更多"
        emptyTitle="当前没有匹配订单"
        emptyDescription="切换状态标签或调整筛选条件后再试"
      />

      {selectedOrder && selectedProduct && (
        <OrderDrawer
          key={`${selectedOrder.id}-${drawer.mode}-${drawer.editorKey}`}
          liveUserId={liveUserId}
          merchantId={effectiveMerchantId}
          order={selectedOrder}
          product={selectedProduct}
          orderShipments={shipmentsByOrder.get(selectedOrder.id) ?? []}
          wechatSyncByShipment={wechatSyncMaps.byShipment}
          mode={drawer.mode}
          canShip={canShip}
          canQuoteFreight={canQuoteFreight}
          canVerifyPickup={canVerifyPickup}
          health={healthQuery.data}
          onModeChange={(nextMode) =>
            setDrawer((prev) => ({ ...prev, mode: nextMode }))
          }
          onFreightQuoted={(updated) => {
            syncUpdatedOrder(updated);
          }}
          onShipmentCreated={(updated) => {
            const tabEpochAtAction = tabEpochRef.current;
            syncUpdatedOrder(updated);
            if (
              shouldApplyAutoTabAfterRefresh(
                tabEpochAtAction,
                tabEpochRef.current,
              )
            ) {
              applyAutoTab(
                updated.delivery === "自提"
                  ? "PICKUP_WAIT"
                  : tabForOrder(updated),
              );
            }
            setDrawer((prev) => ({ ...prev, mode: "detail" }));
          }}
          onShipmentUpdated={() => {}}
          onPickupLookup={(shipment, code) =>
            handleStationLookup(code, {
              kind: "shipment",
              shipmentId: shipment.id,
              orderId: selectedOrder.id,
            })
          }
          onOrderMutated={() => void reloadFulfillment()}
          onNotify={onNotify}
          onClose={clearDrawerSelection}
        />
      )}

      <BatchWaybillImportModal
        open={batchImportOpen}
        mode="order"
        title="商家批量导入快递运单（CSV）"
        resolveMatch={(orderId) => {
          const ord = mergedOrders.find((o) => o.id === orderId);
          if (!ord) {
            return { matched: false, hint: "未找到对应订单" };
          }
          if (ord.delivery === "自提") {
            return { matched: false, hint: "该单为到店自提单，无需导入快递运单" };
          }
          const rem = warehouseLines(ord).reduce(
            (sum, line) => sum + availableToShip(line),
            0,
          );
          if (rem <= 0) {
            return { matched: false, hint: "该单已发完或暂不可发货" };
          }
          return {
            matched: true,
            hint: `匹配订单 ${ord.id}（将发 ${rem} 件）`,
          };
        }}
        onExecuteRow={async (row) => {
          const ord = mergedOrders.find((o) => o.id === row.targetId);
          if (!ord) throw new Error("未找到匹配订单");
          const quantities: Record<string, number> = {};
          for (const line of warehouseLines(ord)) {
            const q = quantityToShip(line);
            if (q > 0) quantities[line.id] = q;
          }
          if (Object.keys(quantities).length === 0) {
            throw new Error("该订单暂无可发商品");
          }
          await httpClient.command(
            "shipment.create",
            {
              orderId: ord.id,
              carrier: row.carrier,
              carrierCode: resolveCarrierCode(row.carrier) || null,
              trackingNo: row.trackingNo,
              quantities,
              pickupExpiresAt: "",
            },
            { surface: "merchant" },
          );
        }}
        onCompleted={({ succeeded, failed }) => {
          void reloadFulfillment();
          onNotify(
            `批量录单发货完成：成功 ${succeeded} 单${failed > 0 ? `，失败 ${failed} 单` : ""}`,
            failed > 0 ? "warning" : "success",
          );
        }}
        onClose={() => setBatchImportOpen(false)}
      />

      <WechatShippingSyncModal
        open={wechatModalOpen}
        items={wechatSyncItems}
        loading={
          wechatShippingQuery.isLoading ||
          (wechatShippingQuery.isFetching &&
            !wechatShippingQuery.isFetchingNextPage)
        }
        error={wechatShippingError}
        hasMore={Boolean(wechatShippingQuery.hasNextPage)}
        loadingMore={wechatShippingQuery.isFetchingNextPage}
        health={healthQuery.data}
        onReload={() => void wechatShippingQuery.refetch()}
        onLoadMore={() => void wechatShippingQuery.fetchNextPage()}
        onClose={() => setWechatModalOpen(false)}
      />
    </div>
  );
}
