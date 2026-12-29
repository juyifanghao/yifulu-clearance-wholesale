import { useMemo, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { ShieldCheck } from "lucide-react";
import type {
  CatalogItemResponseDTOPublicAssetDTO,
  DisclosureResponseDTO,
  FlawHotspotDTO,
} from "../../../generated/contracts";
import {
  conditionLabelOf,
  formatClearanceDeadline,
  formatYuan,
  supportsPickup,
} from "../storefrontFormat";
import type {
  CatalogDetail,
  ClearanceAssetItem,
  ClearanceDisclosureView,
} from "../storefrontTypes";
import {
  hotspotGradeBadgeClass,
  normalizeFlawHotspots,
} from "./ProductDetailGallery";

type ClearanceDisclosureExt = ClearanceDisclosureView & {
  flawHotspots?: ReadonlyArray<FlawHotspotDTO> | null;
  ownershipDeclaration?: DisclosureResponseDTO["ownershipDeclaration"];
  policyVersion?: DisclosureResponseDTO["policyVersion"] | null;
};

type ClearanceAssetExt = ClearanceAssetItem &
  Partial<
    Pick<
      CatalogItemResponseDTOPublicAssetDTO,
      "assetRef" | "allocatedPriceCents"
    >
  >;

const DEFAULT_OWNERSHIP_DECLARATION =
  "卖家承诺对该批清仓物资享有完整合法处置权，无权属争议与抵押查封";
const DEFAULT_DEFECTS_TEXT = "现场实物完好，支持预约到仓实地通电查验。";
const DEFAULT_HANDOVER_TEXT = "支持快递或指定重货仓库当面验货交接。";
const DEFAULT_AFTERSALES_TEXT =
  "按披露清单与实拍成色交接，签收发现局部货损可凭实拍留痕发起部分折价赔偿或退货售后。";

function summarizeClause(raw: string, maxChars = 32): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  const firstClause = cleaned.split(/[。；;\n]+/).find((s) => s.trim()) ?? cleaned;
  const chars = Array.from(firstClause.trim());
  if (chars.length <= maxChars) return firstClause.trim();
  return `${chars.slice(0, maxChars).join("")}…`;
}

export function ProductDetailLowerTabs({
  detail,
  isClearance,
  unit,
  minQty,
  stepQty,
  mixedBanner,
  deadlineInfo,
}: {
  detail: CatalogDetail;
  isClearance: boolean;
  unit: string;
  minQty: number;
  stepQty: number;
  mixedBanner: string;
  deadlineInfo: ReturnType<typeof formatClearanceDeadline>;
}) {
  const [clearanceTab, setClearanceTab] = useState<
    "manifest" | "condition" | "guarantee"
  >("manifest");
  const [wholesaleTab, setWholesaleTab] = useState<"detail" | "guide">(
    "detail",
  );

  const disclosure = detail.disclosure as ClearanceDisclosureExt | undefined;
  const assets = (detail.assets ?? []) as ClearanceAssetExt[];
  const hotspots = useMemo(
    () => normalizeFlawHotspots(disclosure?.flawHotspots),
    [disclosure?.flawHotspots],
  );

  const ownershipDeclaration =
    disclosure?.ownershipDeclaration?.trim() || DEFAULT_OWNERSHIP_DECLARATION;
  const policyVersion = disclosure?.policyVersion?.trim() || "";
  const defectsText = disclosure?.defects?.trim() || DEFAULT_DEFECTS_TEXT;
  const handoverText = disclosure?.handoverTerms?.trim() || DEFAULT_HANDOVER_TEXT;
  const afterSalesText =
    disclosure?.afterSalesTerms?.trim() || DEFAULT_AFTERSALES_TEXT;

  const defectsSummary = summarizeClause(defectsText, 30);
  const afterSalesSummary = summarizeClause(afterSalesText, 30);

  const tabClass = (active: boolean) =>
    `border-b-2 px-4 py-3 text-console font-semibold transition-colors ${
      active
        ? "border-brand-storefront text-brand-storefront"
        : "border-transparent text-ink-muted hover:text-ink-storefront"
    }`;

  return (
    <div className="border-t border-line bg-surface">
      {isClearance ? (
        <div>
          <section
            data-testid="clearance-disclosure-direct"
            className="border-b border-rose-200/70 bg-rose-50/45 px-5 py-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-console font-bold text-status-crimson">
                清仓披露直显核验摘要
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-caption">
                {policyVersion && (
                  <span className="rounded border border-rose-200 bg-surface px-2 py-0.5 font-mono font-medium text-ink-secondary">
                    规范 {policyVersion}
                  </span>
                )}
                {deadlineInfo && (
                  <span className="font-medium text-ink-secondary">
                    清仓截止：{deadlineInfo.dateText}
                    {deadlineInfo.remainText ? `（${deadlineInfo.remainText}）` : ""}
                  </span>
                )}
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-caption">
              <span className="rounded border border-rose-200/80 bg-surface px-2 py-0.5 font-semibold text-ink-storefront">
                {conditionLabelOf(disclosure?.condition)}
              </span>
              {disclosure?.manufactureYear ? (
                <span className="rounded border border-line bg-surface px-2 py-0.5 font-medium text-ink-secondary">
                  {disclosure.manufactureYear}年购置
                </span>
              ) : null}
              {disclosure?.publicLocation && (
                <span className="rounded border border-line bg-surface px-2 py-0.5 font-medium text-ink-secondary">
                  存放仓：{disclosure.publicLocation}
                </span>
              )}
              <span
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-status-success-soft px-2 py-0.5 font-semibold text-status-success-ink"
                title={ownershipDeclaration}
              >
                <ShieldCheck size={12} aria-hidden="true" />
                已附合法权属声明
              </span>
              {hotspots.length > 0 && (
                <span className="rounded border border-brand-storefront-border bg-brand-storefront-soft px-2 py-0.5 font-semibold text-brand-storefront">
                  含 {hotspots.length} 处瑕疵打点
                </span>
              )}
            </div>

            <p className="mt-2 m-0 text-dense leading-relaxed text-ink-secondary">
              <span className="font-semibold text-ink-storefront">瑕疵重点：</span>
              {defectsSummary}
              <span className="mx-2 text-line-strong" aria-hidden="true">
                |
              </span>
              <span className="font-semibold text-ink-storefront">售后要点：</span>
              {afterSalesSummary}
            </p>
          </section>

          <Tabs.Root
            value={clearanceTab}
            onValueChange={(val) => {
              if (
                val === "manifest" ||
                val === "condition" ||
                val === "guarantee"
              ) {
                setClearanceTab(val);
              }
            }}
          >
            <Tabs.List className="flex flex-wrap border-b border-line bg-canvas-subtle/60 px-5">
              <Tabs.Tab
                value="manifest"
                className={tabClass(clearanceTab === "manifest")}
              >
                实物交接清单
                {assets.length > 0 ? ` (${assets.length})` : ""}
              </Tabs.Tab>
              <Tabs.Tab
                value="condition"
                className={tabClass(clearanceTab === "condition")}
              >
                成色与验货说明
              </Tabs.Tab>
              <Tabs.Tab
                value="guarantee"
                className={tabClass(clearanceTab === "guarantee")}
              >
                提货与交易保障
              </Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="manifest" className="p-5">
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full border-collapse text-left text-dense">
                  <thead className="border-b border-line bg-canvas-subtle text-caption font-semibold text-ink-muted">
                    <tr>
                      <th className="w-16 px-4 py-2.5">序号</th>
                      <th className="w-36 px-4 py-2.5">资产编号</th>
                      <th className="px-4 py-2.5">物品名称与规格</th>
                      <th className="w-24 px-4 py-2.5">数量</th>
                      <th className="w-20 px-4 py-2.5">单位</th>
                      <th className="w-32 px-4 py-2.5 text-right">
                        参考分摊货值
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {assets.length > 0 ? (
                      assets.map((asset, index) => {
                        const refText = asset.assetRef?.trim() || "—";
                        const hasAlloc =
                          asset.allocatedPriceCents != null &&
                          Number.isFinite(asset.allocatedPriceCents) &&
                          asset.allocatedPriceCents > 0;
                        return (
                          <tr key={`${refText}-${asset.name}-${index}`}>
                            <td className="px-4 py-2.5 text-ink-muted tabular-nums">
                              {index + 1}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-caption text-ink-muted">
                              {refText}
                            </td>
                            <td className="px-4 py-2.5 font-medium text-ink-storefront">
                              {asset.name}
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-ink-storefront tabular-nums">
                              {asset.quantity}
                            </td>
                            <td className="px-4 py-2.5 text-ink-secondary">
                              {asset.unit}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-ink-storefront tabular-nums">
                              {hasAlloc
                                ? `¥${formatYuan(asset.allocatedPriceCents)}`
                                : "—"}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-6 text-center text-dense text-ink-muted"
                        >
                          暂无子资产明细
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Tabs.Panel>

            <Tabs.Panel value="condition" className="space-y-4 p-5">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                  <dt className="text-caption text-ink-muted">实物成色</dt>
                  <dd className="mt-1 text-console font-semibold text-ink-storefront">
                    {conditionLabelOf(disclosure?.condition)}
                  </dd>
                </div>
                {disclosure?.manufactureYear ? (
                  <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                    <dt className="text-caption text-ink-muted">购置年份</dt>
                    <dd className="mt-1 text-console font-semibold text-ink-storefront">
                      {disclosure.manufactureYear} 年
                    </dd>
                  </div>
                ) : null}
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5 sm:col-span-2">
                  <dt className="text-caption text-ink-muted">
                    存放仓库与现场看货支持
                  </dt>
                  <dd className="mt-1 text-console font-semibold text-ink-storefront">
                    {disclosure?.publicLocation
                      ? `${disclosure.publicLocation} · 支持预约到仓实地验货`
                      : "支持预约到仓实地验货"}
                  </dd>
                </div>
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5 sm:col-span-2">
                  <dt className="text-caption text-ink-muted">
                    瑕疵与实况说明
                  </dt>
                  <dd className="mt-1 text-console leading-relaxed text-ink-secondary">
                    {defectsText}
                  </dd>
                </div>
              </dl>

              {hotspots.length > 0 && (
                <div className="space-y-2 rounded-xl border border-line bg-canvas-subtle/50 p-3.5">
                  <h4 className="m-0 text-dense font-bold text-ink-storefront">
                    实拍瑕疵打点记录（{hotspots.length} 处）
                  </h4>
                  <ul className="m-0 list-none space-y-2 p-0">
                    {hotspots.map((hs) => (
                      <li
                        key={`record-${hs.id}-${hs.displayNum}`}
                        className="rounded-lg border border-line bg-surface px-3 py-2 text-dense"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-storefront px-1.5 text-2xs font-bold text-white tabular-nums">
                            #{hs.displayNum}
                          </span>
                          <strong className="font-semibold text-ink-storefront">
                            {hs.part}
                          </strong>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-2xs font-semibold ${hotspotGradeBadgeClass(
                              hs.gradeTone,
                            )}`}
                          >
                            {hs.gradeText}
                          </span>
                        </div>
                        <p className="mt-1 m-0 text-caption leading-relaxed text-ink-secondary">
                          {hs.note}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Tabs.Panel>

            <Tabs.Panel value="guarantee" className="p-5">
              <dl className="space-y-3">
                <div className="rounded-lg border border-emerald-200/80 bg-status-success-soft/60 p-3.5">
                  <dt className="inline-flex items-center gap-1.5 text-caption font-semibold text-status-success-ink">
                    <ShieldCheck size={14} aria-hidden="true" />
                    合法权属声明
                  </dt>
                  <dd className="mt-1 text-console leading-relaxed text-ink-storefront">
                    {ownershipDeclaration}
                  </dd>
                </div>
                {policyVersion && (
                  <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                    <dt className="text-caption text-ink-muted">
                      披露规范版本
                    </dt>
                    <dd className="mt-1 font-mono text-console font-semibold text-ink-storefront">
                      {policyVersion}
                    </dd>
                  </div>
                )}
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                  <dt className="text-caption text-ink-muted">
                    交接与装卸约定
                  </dt>
                  <dd className="mt-1 text-console leading-relaxed text-ink-secondary">
                    {handoverText}
                  </dd>
                </div>
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                  <dt className="text-caption text-ink-muted">
                    售后与局部子资产分摊退赔规则
                  </dt>
                  <dd className="mt-1 text-console leading-relaxed text-ink-secondary">
                    {afterSalesText}
                  </dd>
                </div>
                {deadlineInfo && (
                  <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                    <dt className="text-caption text-ink-muted">清仓有效期</dt>
                    <dd className="mt-1 text-console font-medium text-ink-storefront">
                      截止 {deadlineInfo.dateText}
                      {deadlineInfo.remainText
                        ? `（${deadlineInfo.remainText}）`
                        : ""}
                    </dd>
                  </div>
                )}
              </dl>
            </Tabs.Panel>
          </Tabs.Root>
        </div>
      ) : (
        <Tabs.Root
          value={wholesaleTab}
          onValueChange={(val) => {
            if (val === "detail" || val === "guide") {
              setWholesaleTab(val);
            }
          }}
        >
          <Tabs.List className="flex flex-wrap border-b border-line bg-canvas-subtle/60 px-5">
            <Tabs.Tab
              value="detail"
              className={tabClass(wholesaleTab === "detail")}
            >
              商品详情与参数
            </Tabs.Tab>
            <Tabs.Tab
              value="guide"
              className={tabClass(wholesaleTab === "guide")}
            >
              采购说明
            </Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="detail" className="space-y-4 p-5">
            <p className="text-console leading-relaxed text-ink-secondary">
              {detail.description || "源头现货直供，按量享阶梯批价。"}
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3">
                <span className="block text-caption text-ink-muted">
                  计价单位
                </span>
                <b className="mt-0.5 block text-console font-bold text-ink-storefront">
                  {unit}
                </b>
              </div>
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3">
                <span className="block text-caption text-ink-muted">
                  最低起批量
                </span>
                <b className="mt-0.5 block text-console font-bold text-ink-storefront">
                  {minQty} {unit}
                </b>
              </div>
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3">
                <span className="block text-caption text-ink-muted">
                  加购步长
                </span>
                <b className="mt-0.5 block text-console font-bold text-ink-storefront">
                  {stepQty} {unit}
                </b>
              </div>
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3">
                <span className="block text-caption text-ink-muted">
                  当前现货库存
                </span>
                <b className="mt-0.5 block text-console font-bold text-ink-storefront">
                  {detail.available} {unit}
                </b>
              </div>
            </div>
          </Tabs.Panel>

          <Tabs.Panel value="guide" className="p-5">
            <dl className="space-y-3">
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                <dt className="text-caption text-ink-muted">阶梯价</dt>
                <dd className="mt-1 text-console text-ink-secondary">
                  达对应数量自动享阶梯价，支持同店多款合并结算。
                </dd>
              </div>
              {mixedBanner && (
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                  <dt className="text-caption text-ink-muted">同店混批</dt>
                  <dd className="mt-1 text-console font-medium text-brand-storefront">
                    {mixedBanner}
                  </dd>
                </div>
              )}
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                <dt className="text-caption text-ink-muted">配送方式</dt>
                <dd className="mt-1 text-console text-ink-secondary">
                  {supportsPickup(detail)
                    ? "支持快递寄送与门店免费自提。"
                    : "快递发货，物流轨迹可查。"}
                </dd>
              </div>
            </dl>
          </Tabs.Panel>
        </Tabs.Root>
      )}
    </div>
  );
}
