import { useEffect, useState } from "react";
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
  resetSeq,
}: {
  detail: CatalogDetail;
  isClearance: boolean;
  unit: string;
  minQty: number;
  stepQty: number;
  mixedBanner: string;
  deadlineInfo: ReturnType<typeof formatClearanceDeadline>;
  resetSeq: number;
}) {
  const [clearanceTab, setClearanceTab] = useState<
    "manifest" | "condition" | "guarantee"
  >("manifest");
  const [wholesaleTab, setWholesaleTab] = useState<"detail" | "guide">(
    "detail",
  );

  useEffect(() => {
    setClearanceTab("manifest");
    setWholesaleTab("detail");
  }, [resetSeq]);

  return (
    <div className="sf-detail-bottom">
      {isClearance ? (
        <>
          <div className="sf-detail-section-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={clearanceTab === "manifest"}
              className={clearanceTab === "manifest" ? "is-active" : ""}
              onClick={() => setClearanceTab("manifest")}
            >
              实物交接清单
              {Array.isArray(detail.assets) && detail.assets.length > 0
                ? ` (${detail.assets.length})`
                : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={clearanceTab === "condition"}
              className={clearanceTab === "condition" ? "is-active" : ""}
              onClick={() => setClearanceTab("condition")}
            >
              成色与验货说明
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={clearanceTab === "guarantee"}
              className={clearanceTab === "guarantee" ? "is-active" : ""}
              onClick={() => setClearanceTab("guarantee")}
            >
              提货与交易保障
            </button>
          </div>

          {clearanceTab === "manifest" && (
            <div className="sf-detail-panel">
              <table className="sf-manifest-table">
                <thead>
                  <tr>
                    <th>序号</th>
                    <th>物品名称与规格</th>
                    <th>数量</th>
                    <th>单位</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail.assets ?? []).map((asset, index) => (
                    <tr key={`${asset.name}-${index}`}>
                      <td>{index + 1}</td>
                      <td>{asset.name}</td>
                      <td>{asset.quantity}</td>
                      <td>{asset.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {clearanceTab === "condition" && (
            <div className="sf-detail-panel">
              <dl className="sf-disclosure-dl">
                <div>
                  <dt>实物成色</dt>
                  <dd>{conditionLabelOf(detail.disclosure?.condition)}</dd>
                </div>
                {detail.disclosure?.manufactureYear ? (
                  <div>
                    <dt>购置年份</dt>
                    <dd>{detail.disclosure.manufactureYear} 年</dd>
                  </div>
                ) : null}
                {detail.disclosure?.publicLocation && (
                  <div>
                    <dt>存放仓库</dt>
                    <dd>{detail.disclosure.publicLocation}</dd>
                  </div>
                )}
                <div>
                  <dt>实况说明</dt>
                  <dd>
                    {detail.disclosure?.defects ||
                      "现场实物完好，支持预约到仓实地通电查验。"}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {clearanceTab === "guarantee" && (
            <div className="sf-detail-panel">
              <dl className="sf-disclosure-dl">
                <div>
                  <dt>交接与提货</dt>
                  <dd>
                    {detail.disclosure?.handoverTerms ||
                      "支持快递或门店自提当面验货。"}
                  </dd>
                </div>
                <div>
                  <dt>售后约定</dt>
                  <dd>
                    {detail.disclosure?.afterSalesTerms ||
                      "按披露清单与实拍成色交接，签收异常可凭实拍照片发起售后处理。"}
                  </dd>
                </div>
                {deadlineInfo && (
                  <div>
                    <dt>清仓有效期</dt>
                    <dd>
                      截止 {deadlineInfo.dateText}
                      {deadlineInfo.remainText
                        ? `（${deadlineInfo.remainText}）`
                        : ""}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="sf-detail-section-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={wholesaleTab === "detail"}
              className={wholesaleTab === "detail" ? "is-active" : ""}
              onClick={() => setWholesaleTab("detail")}
            >
              商品详情与参数
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={wholesaleTab === "guide"}
              className={wholesaleTab === "guide" ? "is-active" : ""}
              onClick={() => setWholesaleTab("guide")}
            >
              采购说明
            </button>
          </div>

          {wholesaleTab === "detail" ? (
            <div className="sf-detail-panel">
              <p className="sf-wholesale-desc">
                {detail.description || "源头现货直供，按量享阶梯批价。"}
              </p>
              <div className="sf-spec-kv-grid">
                <div>
                  <span>计价单位</span>
                  <b>{unit}</b>
                </div>
                <div>
                  <span>最低起批量</span>
                  <b>
                    {minQty} {unit}
                  </b>
                </div>
                <div>
                  <span>加购步长</span>
                  <b>
                    {stepQty} {unit}
                  </b>
                </div>
                <div>
                  <span>当前现货库存</span>
                  <b>
                    {detail.available} {unit}
                  </b>
                </div>
              </div>
            </div>
          ) : (
            <div className="sf-detail-panel">
              <dl className="sf-disclosure-dl">
                <div>
                  <dt>阶梯价</dt>
                  <dd>达对应数量自动享阶梯价，支持同店多款合并结算。</dd>
                </div>
                {mixedBanner && (
                  <div>
                    <dt>同店混批</dt>
                    <dd>{mixedBanner}</dd>
                  </div>
                )}
                <div>
                  <dt>配送方式</dt>
                  <dd>
                    {supportsPickup(detail)
                      ? "支持快递寄送与门店免费自提。"
                      : "快递发货，物流轨迹可查。"}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </>
      )}
    </div>
  );
}
