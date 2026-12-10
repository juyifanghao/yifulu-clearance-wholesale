export const TRACKING_SOURCE_LABEL: Readonly<Record<string, string>> = {
  MERCHANT_CONSOLE: "商家录单",
  WAYBILL_API: "电子面单",
  SUPPLIER_PORTAL: "代发门户",
  SUPPLIER_API: "API 回传",
  OPS_MANUAL: "运营补录",
  E_WAYBILL: "电子面单",
};

export const EXPRESS_CARRIER_OPTIONS: ReadonlyArray<{
  readonly name: string;
  readonly code: string;
}> = [
  { name: "顺丰速运", code: "SF" },
  { name: "中通快递", code: "ZTO" },
  { name: "圆通速递", code: "YTO" },
  { name: "申通快递", code: "STO" },
  { name: "韵达快递", code: "YD" },
  { name: "极兔速递", code: "JTSD" },
  { name: "京东物流", code: "JD" },
  { name: "德邦快递", code: "DBL" },
  { name: "EMS", code: "EMS" },
  { name: "跨越速运", code: "KYE" },
  { name: "安能物流", code: "ANE" },
];

export function resolveCarrierCode(carrierName?: string | null): string {
  if (!carrierName) return "";
  const trimmed = carrierName.trim();
  if (!trimmed) return "";
  const upper = trimmed.toUpperCase();
  const exact = EXPRESS_CARRIER_OPTIONS.find(
    (opt) => opt.name === trimmed || opt.code === upper,
  );
  if (exact) return exact.code;
  if (trimmed.includes("顺丰")) return "SF";
  if (trimmed.includes("中通")) return "ZTO";
  if (trimmed.includes("圆通")) return "YTO";
  if (trimmed.includes("申通")) return "STO";
  if (trimmed.includes("韵达")) return "YD";
  if (trimmed.includes("极兔")) return "JTSD";
  if (trimmed.includes("京东")) return "JD";
  if (trimmed.includes("德邦")) return "DBL";
  if (trimmed.includes("邮政") || upper.includes("EMS")) return "EMS";
  if (trimmed.includes("跨越")) return "KYE";
  if (trimmed.includes("安能")) return "ANE";
  return "";
}

export function dispatchQuantity(
  dispatch: { readonly refunded?: Readonly<Record<string, number>> | null },
  line: { readonly lineId: string; readonly quantity: number },
): number {
  return line.quantity - (dispatch.refunded?.[line.lineId] ?? 0);
}
