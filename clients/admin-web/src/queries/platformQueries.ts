/**
 * 平台治理端数据层聚合兼容桶导出。
 * 业务页面优先从 `./platform/*` 按子域精准导入。
 */
export { isForbiddenQueryError } from "./financeQueries";
export { flattenInfinitePages } from "./supplierQueries";
export * from "./platform/platformDashboardQueries";
export * from "./platform/platformMerchantsQueries";
export * from "./platform/platformCatalogQueries";
export * from "./platform/platformOrdersQueries";
export * from "./platform/platformAfterSalesQueries";
export * from "./platform/platformGovernanceQueries";
