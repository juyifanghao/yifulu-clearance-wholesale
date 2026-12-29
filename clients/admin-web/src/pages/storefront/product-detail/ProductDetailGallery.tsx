import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ChevronLeft, ChevronRight, MapPin, X, ZoomIn } from "lucide-react";
import type { FlawHotspotDTO } from "../../../generated/contracts";
import { ProductPhoto } from "../StorefrontPrimitives";

export interface NormalizedFlawHotspot {
  id: string;
  displayNum: number;
  xPct: number;
  yPct: number;
  part: string;
  grade: string;
  gradeText: string;
  gradeTone: "emerald" | "amber" | "rose";
  note: string;
}

const HOTSPOT_GRADE_MAP: Record<
  string,
  { label: string; tone: "emerald" | "amber" | "rose" }
> = {
  A: { label: "A级成色", tone: "emerald" },
  B: { label: "B级轻瑕", tone: "amber" },
  C: { label: "C级明显瑕疵", tone: "rose" },
  D: { label: "D级需整备", tone: "rose" },
};

function resolveHotspotGrade(rawGrade: string): {
  gradeText: string;
  gradeTone: "emerald" | "amber" | "rose";
} {
  const trimmed = rawGrade.trim();
  if (!trimmed) {
    return { gradeText: "实拍记录", gradeTone: "amber" };
  }
  const upper = trimmed.toUpperCase();
  const mapped = HOTSPOT_GRADE_MAP[upper];
  if (mapped) {
    return { gradeText: mapped.label, gradeTone: mapped.tone };
  }
  if (/^A\b|准新|完好|优秀/.test(trimmed)) {
    return { gradeText: trimmed, gradeTone: "emerald" };
  }
  if (/^B\b|轻瑕|轻微|良品/.test(trimmed)) {
    return { gradeText: trimmed, gradeTone: "amber" };
  }
  return { gradeText: trimmed, gradeTone: "rose" };
}

export function normalizeFlawHotspots(
  rawHotspots?: ReadonlyArray<FlawHotspotDTO> | null,
): NormalizedFlawHotspot[] {
  if (!Array.isArray(rawHotspots) || rawHotspots.length === 0) return [];
  const normalized: NormalizedFlawHotspot[] = [];
  for (let i = 0; i < rawHotspots.length; i += 1) {
    const item = rawHotspots[i];
    if (!item || typeof item !== "object") continue;
    const xRaw = Number(item.xPct);
    const yRaw = Number(item.yPct);
    if (!Number.isFinite(xRaw) || !Number.isFinite(yRaw)) continue;
    const part = String(item.part ?? "").trim();
    const note = String(item.note ?? "").trim();
    const grade = String(item.grade ?? "").trim();
    if (!part && !note && !grade) continue;
    const xPct = Number(Math.max(0, Math.min(100, xRaw)).toFixed(2));
    const yPct = Number(Math.max(0, Math.min(100, yRaw)).toFixed(2));
    const { gradeText, gradeTone } = resolveHotspotGrade(grade);
    normalized.push({
      id: String(item.id || `hs-${i + 1}`).trim(),
      displayNum: normalized.length + 1,
      xPct,
      yPct,
      part: part || "实拍部位",
      grade,
      gradeText,
      gradeTone,
      note: note || "详见仓管实拍图核验",
    });
  }
  return normalized;
}

export function hotspotGradeBadgeClass(
  tone: "emerald" | "amber" | "rose",
): string {
  if (tone === "emerald") {
    return "border-emerald-200 bg-status-success-soft text-status-success-ink";
  }
  if (tone === "amber") {
    return "border-amber-200 bg-status-warning-soft text-status-warning-ink";
  }
  return "border-rose-200 bg-status-crimson-soft text-status-crimson";
}

interface ProductDetailGalleryProps {
  listingId: string;
  category: string;
  title: string;
  images: string[];
  resetSeq: number;
  flawHotspots?: ReadonlyArray<FlawHotspotDTO> | null;
}

export function ProductDetailGallery({
  listingId,
  category,
  title,
  images,
  resetSeq,
  flawHotspots,
}: ProductDetailGalleryProps) {
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [activeHotspotIdx, setActiveHotspotIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const validHotspots = useMemo(
    () => normalizeFlawHotspots(flawHotspots),
    [flawHotspots],
  );

  const safeImageCount = Math.max(1, images.length);
  const clampedImageIdx =
    images.length > 0 ? Math.min(activeImageIdx, images.length - 1) : 0;
  const clampedHotspotIdx =
    validHotspots.length > 0
      ? Math.min(activeHotspotIdx, validHotspots.length - 1)
      : 0;
  const activeHotspot =
    validHotspots.length > 0 ? validHotspots[clampedHotspotIdx] : null;
  const activeImageId = images[clampedImageIdx] ?? images[0];

  useEffect(() => {
    setActiveImageIdx(0);
    setActiveHotspotIdx(0);
    setLightboxOpen(false);
  }, [resetSeq]);

  useEffect(() => {
    if (!lightboxOpen || images.length <= 1) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setActiveImageIdx((prev) => (prev - 1 + images.length) % images.length);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setActiveImageIdx((prev) => (prev + 1) % images.length);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxOpen, images.length]);

  const showPrevImage = () => {
    if (images.length <= 1) return;
    setActiveImageIdx((prev) => (prev - 1 + images.length) % images.length);
  };

  const showNextImage = () => {
    if (images.length <= 1) return;
    setActiveImageIdx((prev) => (prev + 1) % images.length);
  };

  return (
    <div className="space-y-2.5">
      <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-line bg-canvas-subtle">
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label="放大查看高清实物图"
          className="group block h-full w-full cursor-zoom-in text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-storefront/40 focus-visible:ring-inset"
        >
          <ProductPhoto
            listingId={listingId}
            imageId={activeImageId}
            category={category}
            title={title}
            className="h-full w-full"
            eager
          />
          <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-slate-900/65 px-2.5 py-1 text-caption font-medium text-white backdrop-blur-xs transition-colors group-hover:bg-slate-900/80">
            <ZoomIn size={12} aria-hidden="true" />
            点击放大检视
          </span>
        </button>

        {validHotspots.length > 0 && clampedImageIdx === 0 &&
          validHotspots.map((hs, idx) => {
            const isSelected = idx === clampedHotspotIdx;
            return (
              <button
                key={`${hs.id}-${hs.displayNum}`}
                type="button"
                data-testid={`flaw-hotspot-pin-${hs.displayNum}`}
                style={{ left: `${hs.xPct}%`, top: `${hs.yPct}%` }}
                aria-label={`查看第 ${hs.displayNum} 处瑕疵点：${hs.part}`}
                aria-pressed={isSelected}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveHotspotIdx(idx);
                }}
                onMouseEnter={() => setActiveHotspotIdx(idx)}
                onFocus={() => setActiveHotspotIdx(idx)}
                className={`absolute z-10 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-caption font-bold text-white shadow-md transition-transform outline-none focus-visible:ring-2 focus-visible:ring-brand-storefront ${
                  isSelected
                    ? "scale-110 bg-brand-storefront ring-4 ring-brand-storefront/25"
                    : "bg-status-crimson hover:scale-105"
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 animate-ping rounded-full bg-brand-storefront/45"
                  />
                )}
                <span className="relative z-10 leading-none">
                  {hs.displayNum}
                </span>
              </button>
            );
          })}

        {validHotspots.length > 0 && clampedImageIdx !== 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActiveImageIdx(0);
            }}
            className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 rounded-full border border-white/60 bg-slate-900/75 px-2.5 py-1 text-caption font-semibold text-white backdrop-blur-xs transition-colors hover:bg-brand-storefront"
          >
            <MapPin size={12} aria-hidden="true" />
            主图含 {validHotspots.length} 处实拍打点
          </button>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {images.map((imgId, idx) => (
            <button
              key={imgId}
              type="button"
              className={`h-15 w-15 overflow-hidden rounded-lg border-2 transition-colors ${
                idx === clampedImageIdx
                  ? "border-brand-storefront"
                  : "border-line hover:border-brand-storefront/50"
              }`}
              onClick={() => setActiveImageIdx(idx)}
              aria-label={`查看第 ${idx + 1} 张实物图`}
            >
              <ProductPhoto
                listingId={listingId}
                imageId={imgId}
                category={category}
                title={title}
                className="h-full w-full"
                eager
              />
            </button>
          ))}
        </div>
      )}

      {activeHotspot && (
        <div
          data-testid="flaw-hotspot-inspector"
          className="space-y-2 rounded-xl border border-brand-storefront-border bg-brand-storefront-soft/50 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-dense font-bold text-ink-storefront">
              <MapPin
                size={13}
                className="shrink-0 text-brand-storefront"
                aria-hidden="true"
              />
              部位成色检视卡
            </span>
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="瑕疵打点切换">
              {validHotspots.map((hs, idx) => {
                const isSelected = idx === clampedHotspotIdx;
                return (
                  <button
                    key={`tab-${hs.id}-${hs.displayNum}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => {
                      setActiveHotspotIdx(idx);
                      if (clampedImageIdx !== 0) {
                        setActiveImageIdx(0);
                      }
                    }}
                    className={`inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-full border px-1.5 text-2xs font-bold tabular-nums transition-colors ${
                      isSelected
                        ? "border-brand-storefront bg-brand-storefront text-white"
                        : "border-line bg-surface text-ink-secondary hover:border-brand-storefront hover:text-brand-storefront"
                    }`}
                  >
                    {hs.displayNum}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-line bg-surface px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-storefront px-1.5 text-2xs font-bold text-white tabular-nums">
                #{activeHotspot.displayNum}
              </span>
              <strong className="text-dense font-semibold text-ink-storefront">
                {activeHotspot.part}
              </strong>
              <span
                className={`rounded border px-1.5 py-0.5 text-2xs font-semibold ${hotspotGradeBadgeClass(
                  activeHotspot.gradeTone,
                )}`}
              >
                {activeHotspot.gradeText}
              </span>
            </div>
            <p className="mt-1 m-0 text-caption leading-relaxed text-ink-secondary">
              {activeHotspot.note}
            </p>
          </div>
        </div>
      )}

      {lightboxOpen && (
        <Dialog.Root open={lightboxOpen} onOpenChange={setLightboxOpen}>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs" />
            <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
              <Dialog.Popup
                aria-label="高清实物图预览"
                className="pointer-events-auto relative flex max-h-[92vh] w-full max-w-4xl flex-col gap-3 rounded-2xl border border-white/15 bg-slate-900/95 p-4 text-white shadow-modal outline-none"
              >
                <div className="flex items-center justify-between gap-3">
                  <Dialog.Title className="m-0 min-w-0 truncate text-console font-semibold text-white">
                    {title} · 高清实物图预览
                  </Dialog.Title>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className="rounded-full bg-white/10 px-2.5 py-0.5 text-caption font-semibold text-white tabular-nums"
                      aria-live="polite"
                    >
                      {clampedImageIdx + 1} / {safeImageCount}
                    </span>
                    <Dialog.Close
                      aria-label="关闭高清预览"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
                    >
                      <X size={18} aria-hidden="true" />
                    </Dialog.Close>
                  </div>
                </div>

                <div className="relative flex items-center justify-center">
                  {images.length > 1 && (
                    <button
                      type="button"
                      onClick={showPrevImage}
                      aria-label="上一张实物图"
                      className="absolute left-2 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-slate-950/70 text-white transition-colors hover:bg-brand-storefront"
                    >
                      <ChevronLeft size={20} aria-hidden="true" />
                    </button>
                  )}

                  <div className="aspect-square w-full max-h-[75vh] max-w-[min(86vw,75vh)] overflow-hidden rounded-xl border border-white/10 bg-surface">
                    <ProductPhoto
                      listingId={listingId}
                      imageId={activeImageId}
                      category={category}
                      title={title}
                      className="h-full w-full"
                      eager
                    />
                  </div>

                  {images.length > 1 && (
                    <button
                      type="button"
                      onClick={showNextImage}
                      aria-label="下一张实物图"
                      className="absolute right-2 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-slate-950/70 text-white transition-colors hover:bg-brand-storefront"
                    >
                      <ChevronRight size={20} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </Dialog.Popup>
            </div>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
