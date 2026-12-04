import type { ChangeEvent } from "react";
import {
  CopyId,
  Icon,
  QueryErrorBanner,
  formatCategories,
} from "../../../components/ui";
import type { SELLER_TYPE_META } from "../merchantApi";
import type {
  StoreProfileField,
  StoreProfileState,
} from "./storeProfileReducer";

type SellerBadgeMeta = (typeof SELLER_TYPE_META)[keyof typeof SELLER_TYPE_META];

export function StoreLivePreviewBanner({
  effectiveMerchantId,
  merchantName,
  profile,
  badgeMeta,
  activePointCount,
}: {
  effectiveMerchantId: string;
  merchantName: string;
  profile: StoreProfileState;
  badgeMeta: SellerBadgeMeta;
  activePointCount: number;
}) {
  return (
    <section
      className="store-live-preview-banner"
      aria-label="采购商城店铺招牌实时预览"
    >
      <div className="store-live-preview-left">
        {profile.logoPreview ? (
          <img
            src={profile.logoPreview}
            alt="店铺标志预览"
            className="store-live-logo"
          />
        ) : (
          <span className="store-live-logo-fallback">
            {(profile.shopName || merchantName || "店").trim().slice(0, 1)}
          </span>
        )}
        <div className="store-live-meta">
          <div className="store-live-title-row">
            <b>{profile.shopName.trim() || merchantName || "未命名店铺"}</b>
            <span
              className={`supplier-status-pill tone-${badgeMeta.tone}`}
              data-testid="merchant-seller-type-badge"
            >
              {badgeMeta.label}
            </span>
            <span className="store-live-preview-tag">买家端招牌实时预览</span>
          </div>
          <p>
            {profile.storefrontLoadError
              ? "店铺资料加载异常，请重新加载恢复"
              : profile.intro.trim() ||
                "源头品质现货直供，支持线上下单物流直发及多门店凭码自提。"}
          </p>
          <div className="store-live-chips">
            <span>
              <Icon name="shop" size={14} />
              {activePointCount > 0
                ? `已开通 ${activePointCount} 家自提门店`
                : profile.pickupAddress.trim() || "支持快递物流直发"}
            </span>
            {profile.servicePhone.trim() && (
              <span>客服热线：{profile.servicePhone.trim()}</span>
            )}
          </div>
        </div>
      </div>
      <a
        href={
          effectiveMerchantId
            ? `#market/shop/${encodeURIComponent(effectiveMerchantId)}`
            : "#market"
        }
        className="supplier-outline-button"
      >
        <Icon name="external" size={14} />
        去商城查看
      </a>
    </section>
  );
}

export function StorefrontProfileCard({
  effectiveMerchantId,
  merchantState,
  profile,
  badgeMeta,
  canEditShop,
  canSaveStorefrontState,
  shopFormReadOnly,
  onReload,
  onFieldChange,
  onUploadLogo,
  onSaveShop,
}: {
  effectiveMerchantId: string;
  merchantState?: string;
  profile: StoreProfileState;
  badgeMeta: SellerBadgeMeta;
  canEditShop: boolean;
  canSaveStorefrontState: boolean;
  shopFormReadOnly: boolean;
  onReload: () => void;
  onFieldChange: (field: StoreProfileField, value: string) => void;
  onUploadLogo: (event: ChangeEvent<HTMLInputElement>) => void;
  onSaveShop: () => void;
}) {
  return (
    <section className="supplier-table-card merchant-settings-card">
      <div className="merchant-card-head">
        <div>
          <h2>店铺资料</h2>
        </div>
        <span className={`supplier-status-pill tone-${badgeMeta.tone}`}>
          {badgeMeta.desc}
        </span>
      </div>

      {profile.loadingShop ? (
        <div className="merchant-card-body">正在同步店铺资料…</div>
      ) : (
        <div className="merchant-card-body">
          {profile.storefrontLoadError && (
            <QueryErrorBanner
              error={profile.storefrontLoadError}
              onRetry={onReload}
              title="店铺资料加载失败"
            />
          )}

          <div className="merchant-identity-strip">
            <div>
              <span>店铺编号</span>
              <b>
                <CopyId id={effectiveMerchantId} />
              </b>
            </div>
            <div>
              <span>营业状态</span>
              <b>
                {merchantState === "SUSPENDED"
                  ? "已暂停"
                  : merchantState === "APPLIED"
                    ? "待审核"
                    : "正常营业"}
              </b>
            </div>
            <div>
              <span>核准经营类目</span>
              <b className="span-wide">
                {profile.approvedCategories.length > 0
                  ? formatCategories(profile.approvedCategories)
                  : profile.storefrontLoadError
                    ? "—"
                    : "综合百货"}
              </b>
            </div>
          </div>

          <div className="merchant-logo-row">
            <div>
              <span>店铺标志</span>
              <small>
                {profile.logoRef
                  ? "已上传品牌标志（PNG / JPG）"
                  : "建议上传正方形图片，未上传时默认展示首字"}
              </small>
            </div>
            {canEditShop &&
              canSaveStorefrontState &&
              !profile.storefrontLoadError && (
                <label className="merchant-upload-trigger compact">
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    disabled={profile.uploadingLogo}
                    onChange={onUploadLogo}
                    aria-label="上传店铺标识"
                  />
                  <Icon name="plus" size={14} />
                  <span>{profile.uploadingLogo ? "上传中…" : "上传标志"}</span>
                </label>
              )}
          </div>

          <div className="quote-field-grid">
            <label className="supplier-form-field">
              <span>
                店铺展示名称 <em>*</em>
              </span>
              <input
                value={profile.shopName}
                readOnly={shopFormReadOnly}
                onChange={(e) => onFieldChange("shopName", e.target.value)}
                placeholder="例如：易富路官方自营旗舰店"
                aria-label="店铺名称"
              />
            </label>
            <label className="supplier-form-field">
              <span>客服与退货联系电话</span>
              <input
                value={profile.servicePhone}
                readOnly={shopFormReadOnly}
                onChange={(e) => onFieldChange("servicePhone", e.target.value)}
                placeholder="例如：0755-88886666 / 400-800-0001"
                aria-label="客服电话"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>主仓提货与售后退货地址</span>
              <input
                value={profile.pickupAddress}
                readOnly={shopFormReadOnly}
                onChange={(e) => onFieldChange("pickupAddress", e.target.value)}
                placeholder="用于默认总仓自提与买家退货寄回地址"
                aria-label="默认自提地址"
              />
            </label>
            <label className="supplier-form-field supplier-field-span-2">
              <span>店铺主营优势简介</span>
              <textarea
                className="merchant-textarea"
                rows={3}
                value={profile.intro}
                readOnly={shopFormReadOnly}
                onChange={(e) => onFieldChange("intro", e.target.value)}
                placeholder="介绍主营货源优势、起批政策与门店自提服务说明"
                aria-label="店铺简介"
              />
            </label>
          </div>

          {profile.shopError && (
            <div className="supplier-inline-error">
              <Icon name="alert" size={15} />
              {profile.shopError}
            </div>
          )}

          <div className="merchant-card-actions">
            <button
              type="button"
              className="supplier-primary-button"
              disabled={
                Boolean(profile.storefrontLoadError) ||
                profile.loadingShop ||
                !canEditShop ||
                !canSaveStorefrontState ||
                profile.savingShop ||
                profile.uploadingLogo
              }
              title={
                profile.storefrontLoadError
                  ? "店铺资料加载失败，请先重新加载以防覆盖已有配置"
                  : !canEditShop
                    ? "当前岗位无店铺编辑权限"
                    : !canSaveStorefrontState
                      ? "商家通过审核后才可修改店铺资料"
                      : undefined
              }
              onClick={onSaveShop}
            >
              {profile.savingShop ? "保存中…" : "保存店铺设置"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
