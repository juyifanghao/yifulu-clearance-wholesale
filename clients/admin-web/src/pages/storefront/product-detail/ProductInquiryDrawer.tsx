import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  isListingUnavailableError,
  resolveListingUnavailableMessage,
} from "../../../domain/listingAvailability";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST,
  SF_BTN_PRIMARY,
  SF_INPUT,
  StorefrontDialog,
} from "../StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  formatYuan,
  resolveClearancePieceUnit,
  snapQuantity,
} from "../storefrontFormat";
import type { BuyerInquirySubTab, CatalogDetail } from "../storefrontTypes";
import { defaultVisitDate } from "./productDetailMatrix";

export type ProductInquiryDrawerMode = "none" | "bid" | "visit";

export const MAX_INQUIRY_NOTE_LENGTH = 1000;

export function formatInquiryPriceHint(bidPriceYuan: string): string {
  const trimmed = bidPriceYuan.trim();
  return trimmed ? `意向总价 ¥${trimmed}；` : "";
}

export function computeMaxBidNoteLength(bidPriceYuan: string): number {
  return Math.max(
    0,
    MAX_INQUIRY_NOTE_LENGTH - formatInquiryPriceHint(bidPriceYuan).length,
  );
}

export function resolveInquiryPieceUnit(
  detail: Pick<CatalogDetail, "scene" | "assets" | "unit">,
  fallbackUnit: string,
): string {
  if (detail.scene === "CLEARANCE") {
    return resolveClearancePieceUnit(
      detail.assets,
      detail.unit?.trim() || fallbackUnit,
    );
  }
  return (
    detail.assets?.[0]?.unit?.trim() ||
    detail.unit?.trim() ||
    fallbackUnit.trim() ||
    "件"
  );
}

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
  const queryClient = useAppQueryClient();
  const [bidPriceYuan, setBidPriceYuan] = useState("");
  const [bidNote, setBidNote] = useState("");
  const [visitDate, setVisitDate] = useState(defaultVisitDate);
  const [visitTime, setVisitTime] = useState("10:00");
  const [visitPhone, setVisitPhone] = useState("");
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

  const resetDraft = useCallback(() => {
    setBidPriceYuan("");
    setBidNote("");
    setVisitDate(defaultVisitDate());
    setVisitTime("10:00");
    setVisitPhone("");
    setVisitNote("");
    setDrawerError("");
  }, []);

  const closeDrawer = useCallback(() => {
    if (submitInFlightRef.current) return;
    resetDraft();
    onClose();
  }, [onClose, resetDraft]);

  useEffect(() => {
    if (mode === "none" && !submitInFlightRef.current) {
      resetDraft();
    }
  }, [mode, resetDraft]);

  useEffect(() => {
    if (openToken && openToken > 0) {
      setDrawerError("");
    }
  }, [openToken]);

  const clearanceUnavailable =
    detail.scene === "CLEARANCE" && detail.available <= 0;
  const todayIsoDate = getLocalTodayIsoDate();
  const maxBidNoteLength = computeMaxBidNoteLength(bidPriceYuan);
  const displayPieceUnit = resolveInquiryPieceUnit(detail, unit);

  const submitBid = async (event: FormEvent) => {
    event.preventDefault();
    if (hidden || clearanceUnavailable || submitInFlightRef.current) return;
    const qty = isTakeAll
      ? 1
      : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const priceHint = formatInquiryPriceHint(bidPriceYuan);
    const trimmedNote = bidNote.trim();
    if (trimmedNote.length > maxBidNoteLength) {
      setDrawerError(
        `采购说明长度不能超过 ${maxBidNoteLength} 字（总长度上限 ${MAX_INQUIRY_NOTE_LENGTH} 字）`,
      );
      return;
    }
    const message = `${priceHint}${trimmedNote || "诚意采购，申请优惠报价"}`;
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
        void queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === "buyer" &&
            (q.queryKey[2] === "quotes" || q.queryKey[2] === "stats"),
        });
        if (!activeRef.current) return;
        onNotify("议价单已提交，可在“议价与看货”跟踪商家报价", "success");
        resetDraft();
        onClose();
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
    const trimmedPhone = visitPhone.trim();
    if (!/^1[3-9]\d{9}$/.test(trimmedPhone)) {
      setDrawerError("请填写有效的 11 位联系电话，便于仓库接待确认");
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
          trimmedPhone,
        );
        void queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === "buyer" &&
            (q.queryKey[2] === "appointments" || q.queryKey[2] === "stats"),
        });
        if (!activeRef.current) return;
        onNotify("看货预约已提交，可在“议价与看货”查看接待回复", "success");
        resetDraft();
        onClose();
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
      <StorefrontDialog
        open
        onClose={closeDrawer}
        disableDismiss={submittingAction}
        ariaLabel="在线议价"
        title="在线出价议价"
        closeLabel="关闭议价窗口"
        maxWidthClass="max-w-lg"
      >
        <form
          className="space-y-4 overflow-y-auto p-5"
          onSubmit={(e) => void submitBid(e)}
        >
          <div className="rounded-xl border border-line bg-canvas-subtle p-3">
            <b className="block text-console font-bold text-ink-storefront">
              {detail.title}
            </b>
            <small className="mt-0.5 block text-caption text-ink-muted">
              当前挂牌价 ¥{formatYuan(estTotalCents)} · 数量{" "}
              {isTakeAll ? "1 整批" : `${safeQty} ${displayPieceUnit}`}
            </small>
          </div>

          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              意向目标总价（元，选填）
            </span>
            <input
              type="number"
              min="1"
              step="0.01"
              value={bidPriceYuan}
              onChange={(e) => {
                const nextPrice = e.target.value;
                const nextMax = computeMaxBidNoteLength(nextPrice);
                setDrawerError("");
                setBidPriceYuan(nextPrice);
                setBidNote((prev) =>
                  prev.length > nextMax ? prev.slice(0, nextMax) : prev,
                );
              }}
              className={SF_INPUT}
              placeholder={`挂牌价 ¥${formatYuan(estTotalCents)}`}
            />
          </label>

          <label className="block space-y-1">
            <span className="flex items-center justify-between text-dense font-medium text-ink-secondary">
              <span>采购与提货说明</span>
              <small className="text-caption text-ink-muted">
                {bidNote.length}/{maxBidNoteLength}
              </small>
            </span>
            <input
              type="text"
              maxLength={maxBidNoteLength}
              value={bidNote}
              onChange={(e) => {
                setDrawerError("");
                setBidNote(e.target.value.slice(0, maxBidNoteLength));
              }}
              className={SF_INPUT}
              placeholder="如：本周可安排车辆自提，诚意求整批底价"
            />
          </label>

          {drawerError && (
            <div className={SF_ALERT_ERROR} role="alert">
              {drawerError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <button
              type="button"
              disabled={submittingAction}
              className="text-dense font-semibold text-brand-storefront hover:underline disabled:pointer-events-none disabled:opacity-50"
              onClick={() => {
                if (submitInFlightRef.current) return;
                resetDraft();
                onClose();
                onOpenMyQuotes("quotes");
              }}
            >
              查看我的议价单 &gt;
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={SF_BTN_GHOST}
                disabled={submittingAction}
                onClick={closeDrawer}
              >
                取消
              </button>
              <button
                type="submit"
                className={SF_BTN_PRIMARY}
                disabled={submittingAction}
              >
                {submittingAction ? "正在提交…" : "提交议价申请"}
              </button>
            </div>
          </div>
        </form>
      </StorefrontDialog>
    );
  }

  if (mode === "visit") {
    return (
      <StorefrontDialog
        open
        onClose={closeDrawer}
        disableDismiss={submittingAction}
        ariaLabel="预约看货"
        title="预约现场看货"
        closeLabel="关闭预约看货窗口"
        maxWidthClass="max-w-lg"
      >
        <form
          className="space-y-4 overflow-y-auto p-5"
          onSubmit={(e) => void submitVisit(e)}
        >
          <div className="rounded-xl border border-line bg-canvas-subtle p-3">
            <b className="block text-console font-bold text-ink-storefront">
              免费预约到仓验货，满意再下单
            </b>
            <small className="mt-0.5 block text-caption text-ink-muted">
              看货地址：
              {detail.disclosure?.publicLocation ||
                detail.merchantName + " 现货仓库"}
            </small>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                预约日期 *
              </span>
              <input
                type="date"
                min={todayIsoDate}
                value={visitDate}
                onChange={(e) => {
                  setDrawerError("");
                  setVisitDate(e.target.value);
                }}
                className={SF_INPUT}
                required
              />
            </label>
            <label className="block space-y-1">
              <span className="text-dense font-medium text-ink-secondary">
                预计到场时间 *
              </span>
              <input
                type="time"
                value={visitTime}
                onChange={(e) => {
                  setDrawerError("");
                  setVisitTime(e.target.value);
                }}
                className={SF_INPUT}
                required
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              联系电话 *（方便仓库接待联系）
            </span>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={20}
              value={visitPhone}
              onChange={(e) => {
                setDrawerError("");
                setVisitPhone(e.target.value);
              }}
              className={SF_INPUT}
              placeholder="请输入 11 位手机号"
              aria-label="预约看货联系电话"
              required
            />
          </label>

          <label className="block space-y-1">
            <span className="flex items-center justify-between text-dense font-medium text-ink-secondary">
              <span>到场人数与验货需求</span>
              <small className="text-caption text-ink-muted">
                {visitNote.length}/{MAX_INQUIRY_NOTE_LENGTH}
              </small>
            </span>
            <input
              type="text"
              maxLength={MAX_INQUIRY_NOTE_LENGTH}
              value={visitNote}
              onChange={(e) => {
                setDrawerError("");
                setVisitNote(e.target.value);
              }}
              className={SF_INPUT}
              placeholder="如：2人到场核点层板数量与设备通电状态"
            />
          </label>

          {drawerError && (
            <div className={SF_ALERT_ERROR} role="alert">
              {drawerError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <button
              type="button"
              disabled={submittingAction}
              className="text-dense font-semibold text-brand-storefront hover:underline disabled:pointer-events-none disabled:opacity-50"
              onClick={() => {
                if (submitInFlightRef.current) return;
                resetDraft();
                onClose();
                onOpenMyQuotes("appointments");
              }}
            >
              查看预约看货记录 &gt;
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={SF_BTN_GHOST}
                disabled={submittingAction}
                onClick={closeDrawer}
              >
                取消
              </button>
              <button
                type="submit"
                className={SF_BTN_PRIMARY}
                disabled={submittingAction}
              >
                {submittingAction ? "正在预约…" : "确认预约看货"}
              </button>
            </div>
          </div>
        </form>
      </StorefrontDialog>
    );
  }

  return null;
}
