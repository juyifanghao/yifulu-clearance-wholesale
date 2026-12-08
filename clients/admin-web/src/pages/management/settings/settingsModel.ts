import {
  ROLE_CODE_LABEL,
  classifyAuditGroup,
  humanizeAuditCommand,
  humanizeAuditTarget,
} from "../../../constants/domainLabels";
import type {
  AuditLogItem,
  HealthStatus,
  LiveUser,
  PiiEncryptionStatusInfo,
  PiiReencryptResult,
  ShopInfo,
  SystemJobsResult,
  ToastMessage,
} from "../../../types";

/** 审计日志筛选默认全部领域值 */
export const ALL_AUDIT_GROUPS = "全部操作";

/** 演示模式下的默认审计日志列表 */
export const DEMO_AUDIT_LOGS: AuditLogItem[] = [
  {
    id: "aud_demo_01",
    version: 0,
    ownerId: "usr_platform_admin",
    merchantId: "mer_self_01",
    command: "ReviewMerchant",
    targetType: "Merchant",
    targetId: "mer_self_01",
    requestKey: "req_demo_01",
    occurredAt: "2026-11-24 10:15:08",
  },
  {
    id: "aud_demo_02",
    version: 0,
    ownerId: "usr_platform_reviewer",
    merchantId: "mer_factory_01",
    command: "ReviewListing",
    targetType: "Listing",
    targetId: "lst_demo_201",
    requestKey: "req_demo_02",
    occurredAt: "2026-11-24 09:42:31",
  },
  {
    id: "aud_demo_03",
    version: 0,
    ownerId: "usr_platform_finance",
    merchantId: "mer_self_01",
    command: "VerifyBankReceipt",
    targetType: "PaymentVoucher",
    targetId: "voc_demo_088",
    requestKey: "req_demo_03",
    occurredAt: "2026-11-24 09:18:12",
  },
];

/** 演示模式下的默认服务健康与通道状态 */
export const DEMO_HEALTH_STATUS: HealthStatus = {
  status: "UP",
  liveMode: false,
  testPayments: true,
  bankTransfer: true,
  wechatPayments: false,
  wechatPaySimulator: true,
  wechatPayMode: "SIMULATOR",
  wechatShippingUpload: false,
  logisticsTrackingConfigured: false,
};

/** 演示模式下的默认敏感聚合加密状态 */
export const DEMO_PII_ENCRYPTION_STATUS: PiiEncryptionStatusInfo = {
  sensitiveTypeCount: 10,
  unencryptedCount: 0,
  staleKeyCount: 0,
  activeKeyId: "dev-derived",
  allowPlaintextRead: true,
  fullyEncrypted: true,
};

/** 演示模式下的手动系统巡检模拟结果 */
export const DEMO_SYSTEM_JOBS_RESULT: SystemJobsResult = {
  expiredOrders: 0,
  deliveredEvents: 2,
  wechatSweep: { checked: 1, failures: 0 },
  wechatShippingSweep: { synced: 0, failed: 0, skipped: 0 },
};

/**
 * 按业务领域与关键词筛选审计日志列表（纯函数）。
 * 同时匹配中文操作事项、原始命令名、中文对象类型、目标单号、执行账号与所属商家。
 */
export function filterAuditLogs(
  logs: readonly AuditLogItem[],
  auditGroup: string,
  auditQuery: string,
): AuditLogItem[] {
  const q = auditQuery.trim().toLowerCase();
  return logs.filter((entry) => {
    const group = classifyAuditGroup(entry.command);
    if (auditGroup !== ALL_AUDIT_GROUPS && group !== auditGroup) return false;
    if (!q) return true;
    const humanCmd = humanizeAuditCommand(entry.command);
    const humanTarget = humanizeAuditTarget(entry.targetType);
    return `${humanCmd} ${entry.command} ${humanTarget} ${entry.targetId} ${entry.ownerId} ${entry.merchantId}`
      .toLowerCase()
      .includes(q);
  });
}

/**
 * 游标分页追加审计日志并按 id 去重（纯函数），保留原顺序且屏蔽重复记录。
 */
export function appendUniqueAuditLogs(
  prev: readonly AuditLogItem[],
  nextItems: readonly AuditLogItem[],
): AuditLogItem[] {
  const seen = new Set(prev.map((item) => item.id));
  const merged = [...prev];
  for (const item of nextItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export interface AccountSummaryInput {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  merchantId?: string;
  merchantName?: string;
  shopInfo?: ShopInfo | null;
}

export type ActiveMerchantSummary = LiveUser["merchants"][number];

export interface AccountSummaryModel {
  activeMerchant?: ActiveMerchantSummary;
  displayShopName: string;
  activeRoles: string[];
  activePermissions: string[];
}

/**
 * 根据当前工作台类型、登录用户信息与店铺信息计算账号/店铺摘要模型。
 */
export function resolveAccountSummary({
  isPlatform,
  liveUser,
  merchantId,
  merchantName,
  shopInfo,
}: AccountSummaryInput): AccountSummaryModel {
  const activeMerchant = liveUser?.merchants?.length
    ? (liveUser.merchants.find((m) => m.id === merchantId) ??
      liveUser.merchants[0])
    : undefined;

  const displayShopName = isPlatform
    ? "易富路双板块交易平台"
    : shopInfo?.shopName || merchantName || activeMerchant?.name || "当前商家";

  const activeRoles = isPlatform
    ? (liveUser?.platformRoles ?? []).map((r) => ROLE_CODE_LABEL[r] ?? r)
    : (activeMerchant?.roles ?? []).map((r) => ROLE_CODE_LABEL[r] ?? r);

  const activePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (activeMerchant?.permissions ?? []);

  return {
    activeMerchant,
    displayShopName,
    activeRoles,
    activePermissions,
  };
}

/**
 * 格式化权限标签列表，未知权限码回退显示原始权限码。
 */
export function formatPermissionBadges(
  permissions: readonly string[],
  labelMap: Readonly<Record<string, string>>,
): Array<{ code: string; label: string }> {
  return permissions.map((code) => ({
    code,
    label: Object.prototype.hasOwnProperty.call(labelMap, code)
      ? labelMap[code]
      : code,
  }));
}

/** 格式化在线重加密轮换结果提示文案与色调 */
export function formatPiiReencryptNotice(res: PiiReencryptResult): {
  text: string;
  tone: ToastMessage["tone"];
} {
  return {
    text: `已按密钥 ${res.activeKeyId} 重加密 ${res.reencrypted} 条记录（剩余未加密 ${res.remainingUnencrypted} 条 · 旧密钥 ${res.remainingStaleKey} 条）`,
    tone:
      res.remainingUnencrypted === 0 && res.remainingStaleKey === 0
        ? "success"
        : "info",
  };
}

/** 格式化系统巡检执行结果提示文案 */
export function formatSystemJobsNotice(res: SystemJobsResult): string {
  return `巡检完成：超时关单 ${res.expiredOrders} 笔 · 消息投递 ${res.deliveredEvents} 条`;
}
