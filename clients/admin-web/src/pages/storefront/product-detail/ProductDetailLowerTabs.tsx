import { useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import {
  conditionLabelOf,
  formatClearanceDeadline,
  supportsPickup,
} from "../storefrontFormat";
import type { CatalogDetail } from "../storefrontTypes";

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
            className="border-b border-rose-200/70 bg-rose-50/45 px-5 py-4"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-console font-bold text-status-crimson">
                成色、瑕疵与交接售后核心披露（直显必读）
              </h3>
              {deadlineInfo && (
                <span className="text-caption font-medium text-ink-secondary">
                  清仓截止：{deadlineInfo.dateText}
                  {deadlineInfo.remainText ? `（${deadlineInfo.remainText}）` : ""}
                </span>
              )}
            </div>
            <dl className="grid grid-cols-1 gap-2.5 text-dense sm:grid-cols-2">
              <div className="rounded-lg border border-rose-200/70 bg-white/90 px-3 py-2">
                <dt className="text-caption text-ink-muted">实物成色与存放仓</dt>
                <dd className="mt-0.5 font-semibold text-ink-storefront">
                  {conditionLabelOf(detail.disclosure?.condition)}
                  {detail.disclosure?.manufactureYear
                    ? ` · ${detail.disclosure.manufactureYear}年`
                    : ""}
                  {detail.disclosure?.publicLocation
                    ? ` · ${detail.disclosure.publicLocation}`
                    : ""}
                </dd>
              </div>
              <div className="rounded-lg border border-rose-200/70 bg-white/90 px-3 py-2">
                <dt className="text-caption text-ink-muted">瑕疵与实况说明</dt>
                <dd className="mt-0.5 text-ink-storefront">
                  {detail.disclosure?.defects ||
                    "现场实物完好，支持预约到仓实地通电查验。"}
                </dd>
              </div>
              <div className="rounded-lg border border-rose-200/70 bg-white/90 px-3 py-2">
                <dt className="text-caption text-ink-muted">交接与装卸约定</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  {detail.disclosure?.handoverTerms ||
                    "支持快递或指定重货仓库当面验货交接。"}
                </dd>
              </div>
              <div className="rounded-lg border border-rose-200/70 bg-white/90 px-3 py-2">
                <dt className="text-caption text-ink-muted">售后与局部货损折价</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  {detail.disclosure?.afterSalesTerms ||
                    "按披露清单与实拍成色交接，签收发现局部货损可凭实拍留痕发起部分折价赔偿或退货售后。"}
                </dd>
              </div>
            </dl>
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
              {Array.isArray(detail.assets) && detail.assets.length > 0
                ? ` (${detail.assets.length})`
                : ""}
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
                    <th className="px-4 py-2.5">物品名称与规格</th>
                    <th className="w-28 px-4 py-2.5">数量</th>
                    <th className="w-24 px-4 py-2.5">单位</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(detail.assets ?? []).map((asset, index) => (
                    <tr key={`${asset.name}-${index}`}>
                      <td className="px-4 py-2.5 text-ink-muted">
                        {index + 1}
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Tabs.Panel>

          <Tabs.Panel value="condition" className="p-5">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                <dt className="text-caption text-ink-muted">实物成色</dt>
                <dd className="mt-1 text-console font-semibold text-ink-storefront">
                  {conditionLabelOf(detail.disclosure?.condition)}
                </dd>
              </div>
              {detail.disclosure?.manufactureYear ? (
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                  <dt className="text-caption text-ink-muted">购置年份</dt>
                  <dd className="mt-1 text-console font-semibold text-ink-storefront">
                    {detail.disclosure.manufactureYear} 年
                  </dd>
                </div>
              ) : null}
              {detail.disclosure?.publicLocation && (
                <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                  <dt className="text-caption text-ink-muted">存放仓库</dt>
                  <dd className="mt-1 text-console font-semibold text-ink-storefront">
                    {detail.disclosure.publicLocation}
                  </dd>
                </div>
              )}
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5 sm:col-span-2">
                <dt className="text-caption text-ink-muted">实况说明</dt>
                <dd className="mt-1 text-console text-ink-secondary">
                  {detail.disclosure?.defects ||
                    "现场实物完好，支持预约到仓实地通电查验。"}
                </dd>
              </div>
            </dl>
          </Tabs.Panel>

          <Tabs.Panel value="guarantee" className="p-5">
            <dl className="space-y-3">
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                <dt className="text-caption text-ink-muted">交接与提货</dt>
                <dd className="mt-1 text-console text-ink-secondary">
                  {detail.disclosure?.handoverTerms ||
                    "支持快递或门店自提当面验货。"}
                </dd>
              </div>
              <div className="rounded-lg border border-line bg-canvas-subtle/60 p-3.5">
                <dt className="text-caption text-ink-muted">售后约定</dt>
                <dd className="mt-1 text-console text-ink-secondary">
                  {detail.disclosure?.afterSalesTerms ||
                    "按披露清单与实拍成色交接，签收异常可凭实拍照片发起售后处理。"}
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
