import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { formatYuan, snapQuantity } from "../storefrontFormat";
import { SfIcon } from "../StorefrontIcons";
import type { BuyerInquirySubTab, CatalogDetail } from "../storefrontTypes";
import { defaultVisitDate } from "./productDetailMatrix";

export type ProductInquiryDrawerMode = "none" | "bid" | "visit";

export const MAX_INQUIRY_NOTE_LENGTH = 1000;

export function getLocalTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function extractInquiryErrorCode(cause: unknown): string {
  if (!cause || typeof cause !== "object") return "";
  const code = (cause as { code?: unknown }).code;
  if (typeof code === "string" && code.trim()) {
    return code.trim().toUpperCase();
  }
  const msg = (cause as { message?: unknown }).message;
  if (typeof msg === "string" && /^[A-Z0-9_]+$/.test(msg.trim())) {
    return msg.trim().toUpperCase();
  }
  return "";
}

export function translateAppointmentError(cause: unknown): string {
  const code = extractInquiryErrorCode(cause);
  if (code === "OUT_OF_STOCK" || code === "LOT_ALREADY_SOLD") {
    return "该清仓货源已售罄或已被预订，暂无法预约看货";
  }
  return translateStorefrontError(cause, "预约看货提交失败");
}

export function ProductInquiryDrawer({
  mode,
  openToken,
  hidden,
  detail,
  isTakeAll,
  safeQty,
  parsedQty,
  minQty,
  stepQty,
  unit,
  estTotalCents,
  isLoggedIn,
  onClose,
  onRequireLogin,
  onOpenMyQuotes,
  onUnavailable,
  onNotify,
}: {
  mode: ProductInquiryDrawerMode;
  openToken?: number;
  hidden: boolean;
  detail: CatalogDetail;
  isTakeAll: boolean;
  safeQty: number;
  parsedQty: number;
  minQty: number;
  stepQty: number;
  unit: string;
  estTotalCents: number;
  isLoggedIn: boolean;
  onClose: () => void;
  onRequireLogin: (afterLogin: () => void) => void;
  onOpenMyQuotes: (subTab?: BuyerInquirySubTab) => void;
  onUnavailable: (listingId: string, message: string) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [bidPriceYuan, setBidPriceYuan] = useState("");
  const [bidNote, setBidNote] = useState("");
  const [visitDate, setVisitDate] = useState(defaultVisitDate);
  const [visitTime, setVisitTime] = useState("10:00");
  const [visitNote, setVisitNote] = useState("");
  const [submittingAction, setSubmittingAction] = useState(false);
  const [drawerError, setDrawerError] = useState("");
  const submitInFlightRef = useRef(false);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerError("");
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (openToken && openToken > 0) {
      setDrawerError("");
    }
  }, [openToken]);

  useEffect(() => {
    if (hidden || mode === "none") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeDrawer();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden, mode, closeDrawer]);

  const clearanceUnavailable =
    detail.scene === "CLEARANCE" && detail.available <= 0;
  const todayIsoDate = getLocalTodayIsoDate();

  const submitBid = async (event: FormEvent) => {
    event.preventDefault();
    if (hidden || clearanceUnavailable || submitInFlightRef.current) return;
    const qty = isTakeAll
      ? 1
      : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const priceHint = bidPriceYuan.trim()
      ? `意向总价 ¥${bidPriceYuan.trim()}；`
      : "";
    const message = `${priceHint}${bidNote.trim() || "诚意采购，申请优惠报价"}`;
    if (message.length > MAX_INQUIRY_NOTE_LENGTH) {
      setDrawerError("议价备注不能为空且长度不能超过 1000 字");
      return;
    }

    const runBid = async () => {
      if (submitInFlightRef.current || !activeRef.current) return;
      submitInFlightRef.current = true;
      setSubmittingAction(true);
      setDrawerError("");
      try {
        await storefrontApi.requestQuotation(detail.id, qty, message);
        if (!activeRef.current) return;
        onNotify("议价单已提交，可在“议价与看货”跟踪商家报价", "success");
        onClose();
        setBidPriceYuan("");
        setBidNote("");
      } catch (cause) {
        if (!activeRef.current) return;
        if (isListingUnavailableError(cause)) {
          const unavailableMsg = resolveListingUnavailableMessage(cause);
          setDrawerError("");
          onUnavailable(detail.id, unavailableMsg);
          onNotify(unavailableMsg, "warning");
          return;
        }
        setDrawerError(translateStorefrontError(cause, "提交议价失败"));
      } finally {
        submitInFlightRef.current = false;
        if (activeRef.current) {
          setSubmittingAction(false);
        }
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void runBid();
      });
      return;
    }
    await runBid();
  };

  const submitVisit = async (event: FormEvent) => {
    event.preventDefault();
    if (hidden || clearanceUnavailable || submitInFlightRef.current) return;
    const currentToday = getLocalTodayIsoDate();
    if (!visitDate || visitDate < currentToday) {
      setDrawerError("预约看货日期不能早于今天");
      return;
    }
    const dt = new Date(`${visitDate}T${visitTime || "10:00"}:00+08:00`);
    if (!Number.isFinite(dt.getTime())) {
      setDrawerError("请选择有效的预约看货日期与时间");
      return;
    }
    if (dt.getTime() <= Date.now()) {
      setDrawerError("预约看货时间需晚于当前时间");
      return;
    }
    const finalVisitNote = visitNote.trim() || "预约到仓现场验货";
    if (finalVisitNote.length > MAX_INQUIRY_NOTE_LENGTH) {
      setDrawerError("留言备注不能为空且长度不能超过 1000 字");
      return;
    }
    const runVisit = async () => {
      if (submitInFlightRef.current || !activeRef.current) return;
      submitInFlightRef.current = true;
      setSubmittingAction(true);
      setDrawerError("");
      try {
        await storefrontApi.requestAppointment(
          detail.id,
          dt.toISOString(),
          finalVisitNote,
        );
        if (!activeRef.current) return;
        onNotify("看货预约已提交，可在“议价与看货”查看接待回复", "success");
        onClose();
        setVisitNote("");
      } catch (cause) {
        if (!activeRef.current) return;
        if (isListingUnavailableError(cause)) {
          const unavailableMsg = resolveListingUnavailableMessage(cause);
          setDrawerError("");
          onUnavailable(detail.id, unavailableMsg);
          onNotify(unavailableMsg, "warning");
          return;
        }
        setDrawerError(translateAppointmentError(cause));
      } finally {
        submitInFlightRef.current = false;
        if (activeRef.current) {
          setSubmittingAction(false);
        }
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void runVisit();
      });
      return;
    }
    await runVisit();
  };

  if (hidden || clearanceUnavailable || mode === "none") {
    return null;
  }

  if (mode === "bid" && detail.negotiable) {
    return (
      <div className="sf-modal-backdrop" onClick={closeDrawer}>
        <div
          className="sf-compact-modal"
          role="dialog"
          aria-modal="true"
          aria-label="在线议价"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sf-compact-modal-head">
            <h3>在线出价议价</h3>
            <button
              type="button"
              className="sf-modal-close"
              onClick={closeDrawer}
              aria-label="关闭议价窗口"
            >
              <SfIcon name="close" size={18} />
            </button>
          </div>
          <form className="sf-compact-modal-body" onSubmit={submitBid}>
            <div className="sf-drawer-item-brief">
              <b>{detail.title}</b>
              <small>
                当前挂牌价 ¥{formatYuan(estTotalCents)} · 数量{" "}
                {isTakeAll ? "1 整批" : `${safeQty} ${unit}`}
              </small>
            </div>

            <label className="sf-block-field">
              <span>意向目标总价（元，选填）</span>
              <input
                type="number"
                min="1"
                step="0.01"
                value={bidPriceYuan}
                onChange={(e) => setBidPriceYuan(e.target.value)}
                placeholder={`挂牌价 ¥${formatYuan(estTotalCents)}`}
              />
            </label>

            <label className="sf-block-field">
              <span className="sf-field-label-row">
                <span>采购与提货说明</span>
                <small className="sf-char-counter">
                  {bidNote.length}/{MAX_INQUIRY_NOTE_LENGTH}
                </small>
              </span>
              <input
                type="text"
                maxLength={MAX_INQUIRY_NOTE_LENGTH}
                value={bidNote}
                onChange={(e) => setBidNote(e.target.value)}
                placeholder="如：本周可安排车辆自提，诚意求整批底价"
              />
            </label>

            {drawerError && (
              <div className="sf-inline-alert">{drawerError}</div>
            )}

            <div className="sf-compact-modal-foot sf-compact-foot-between">
              <button
                type="button"
                className="sf-link-btn"
                onClick={() => {
                  onClose();
                  onOpenMyQuotes("quotes");
                }}
              >
                查看我的议价单 &gt;
              </button>
              <div className="sf-foot-btn-pair">
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost"
                  onClick={closeDrawer}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="sf-btn sf-btn-primary"
                  disabled={submittingAction}
                >
                  {submittingAction ? "正在提交…" : "提交议价申请"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (mode === "visit") {
    return (
      <div className="sf-modal-backdrop" onClick={closeDrawer}>
        <div
          className="sf-compact-modal"
          role="dialog"
          aria-modal="true"
          aria-label="预约看货"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sf-compact-modal-head">
            <h3>预约现场看货</h3>
            <button
              type="button"
              className="sf-modal-close"
              onClick={closeDrawer}
              aria-label="关闭预约看货窗口"
            >
              <SfIcon name="close" size={18} />
            </button>
          </div>
          <form className="sf-compact-modal-body" onSubmit={submitVisit}>
            <div className="sf-drawer-item-brief">
              <b>免费预约到仓验货，满意再下单</b>
              <small>
                看货地址：
                {detail.disclosure?.publicLocation ||
                  detail.merchantName + " 现货仓库"}
              </small>
            </div>

            <div className="sf-form-row-2">
              <label className="sf-block-field">
                <span>预约日期 *</span>
                <input
                  type="date"
                  min={todayIsoDate}
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                  required
                />
              </label>
              <label className="sf-block-field">
                <span>预计到场时间 *</span>
                <input
                  type="time"
                  value={visitTime}
                  onChange={(e) => setVisitTime(e.target.value)}
                  required
                />
              </label>
            </div>

            <label className="sf-block-field">
              <span className="sf-field-label-row">
                <span>到场人数与验货需求</span>
                <small className="sf-char-counter">
                  {visitNote.length}/{MAX_INQUIRY_NOTE_LENGTH}
                </small>
              </span>
              <input
                type="text"
                maxLength={MAX_INQUIRY_NOTE_LENGTH}
                value={visitNote}
                onChange={(e) => setVisitNote(e.target.value)}
                placeholder="如：2人到场核点层板数量与设备通电状态"
              />
            </label>

            {drawerError && (
              <div className="sf-inline-alert">{drawerError}</div>
            )}

            <div className="sf-compact-modal-foot sf-compact-foot-between">
              <button
                type="button"
                className="sf-link-btn"
                onClick={() => {
                  onClose();
                  onOpenMyQuotes("appointments");
                }}
              >
                查看预约看货记录 &gt;
              </button>
              <div className="sf-foot-btn-pair">
                <button
                  type="button"
                  className="sf-btn sf-btn-ghost"
                  onClick={closeDrawer}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="sf-btn sf-btn-primary"
                  disabled={submittingAction}
                >
                  {submittingAction ? "正在预约…" : "确认预约看货"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return null;
}
