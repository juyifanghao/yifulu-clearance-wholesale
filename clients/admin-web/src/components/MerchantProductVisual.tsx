import { useEffect, useState } from "react";
import { fetchAuthorizedMerchantEvidenceUrl } from "../queries/merchantQueries";
import { api } from "../services/api";
import type { Product } from "../types";

type VisualKind =
  | "tissue"
  | "garment"
  | "helmet"
  | "squeegee"
  | "markers"
  | "pipe"
  | "bolt"
  | "glove"
  | "carton"
  | "tape"
  | "generic";

const visualKind = (product: Product): VisualKind => {
  const source = `${product.title}${product.category}`;
  if (/抽纸|纸巾|复印纸/.test(source)) return "tissue";
  if (/背心|女装|服饰|夹克|工装/.test(source)) return "garment";
  if (/头盔|安全帽/.test(source)) return "helmet";
  if (/刮水器|清洁|垃圾袋/.test(source)) return "squeegee";
  if (/马克笔|文具|中性笔/.test(source)) return "markers";
  if (/不锈钢|操作台|货架|钢管/.test(source)) return "pipe";
  if (/螺栓|紧固|扳手|五金/.test(source)) return "bolt";
  if (/手套|防护/.test(source)) return "glove";
  if (/纸箱|瓦楞|收纳箱|周转/.test(source)) return "carton";
  if (/胶带|奶茶|饮品杯|注塑/.test(source)) return "tape";
  return "generic";
};

const Artwork = ({ kind }: { kind: VisualKind }) => {
  switch (kind) {
    case "tissue":
      return (
        <>
          <path d="M11 17 28 9h38l14 9-16 8H27Z" fill="#f1ca62" />
          <path d="M27 26h37v39H27Z" fill="#f6e3a5" />
          <ellipse cx="45.5" cy="31" rx="13" ry="5.5" fill="#fff8e2" />
          <path d="M39 20c2-7 11-9 15-3 1 2 0 4-1 5 5-1 7 4 4 7-3 2-7-1-11 1Z" fill="#fff" />
          <path d="M29 53h34M29 59h27" stroke="#c79a39" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    case "garment":
      return (
        <>
          <path d="m28 22 11-8c3 5 11 5 14 0l11 8 7 13-10 7-5-7v40H36V35l-5 7-10-7Z" fill="#4f637d" />
          <path d="M43 17c2 5 6 7 10 8-1-5-5-9-10-8Z" fill="#cbd5e1" />
          <path d="M39 38h18v9H39Z" fill="#64748b" opacity=".7" />
          <path d="M36 45v30M57 45v30" stroke="#334155" strokeWidth="1.4" />
        </>
      );
    case "helmet":
      return (
        <>
          <path d="M20 52c1-24 13-37 30-37s29 13 30 37Z" fill="#28313a" />
          <path d="M18 52h64l-9 11H27Z" fill="#161c21" />
          <path d="M31 43c2-13 9-21 19-23-5 9-7 17-7 25Z" fill="#4e5a64" opacity=".9" />
          <path d="M45 19h10v28H45Z" fill="#151b20" opacity=".7" />
          <rect x="31" y="47" width="40" height="5" rx="2.5" fill="#6f7a83" opacity=".55" />
        </>
      );
    case "squeegee":
      return (
        <>
          <path d="M41 12h9v28l-4 8-4-8Z" fill="#e3b15a" />
          <rect x="36" y="47" width="19" height="8" rx="3" fill="#4d5b67" />
          <path d="M12 53h68l-8 9H20Z" fill="#3e8fd3" />
          <path d="M18 53h56" stroke="#d8f0ff" strokeWidth="2" />
        </>
      );
    case "markers":
      return (
        <>
          {[
            ["#d6574d", 21],
            ["#3c85d8", 30],
            ["#5b9d68", 39],
            ["#e2b447", 48],
            ["#8153ac", 57],
            ["#313b48", 66],
          ].map(([color, x]) => (
            <g key={String(x)}>
              <rect x={Number(x)} y="18" width="7" height="41" rx="3" fill={String(color)} />
              <path d={`M${Number(x) + 1} 18h5l-2.5-8Z`} fill="#f1d0b1" />
              <rect x={Number(x) + 1} y="35" width="5" height="11" rx="1" fill="#fff" opacity=".8" />
            </g>
          ))}
          <path d="M17 59h54" stroke="#7b8792" strokeWidth="3" strokeLinecap="round" />
        </>
      );
    case "pipe":
      return (
        <>
          <ellipse cx="21" cy="22" rx="11" ry="9" fill="#b9c1c8" />
          <ellipse cx="21" cy="22" rx="6.5" ry="5" fill="#525b64" />
          <path d="M21 22h53c5 0 8 4 8 9v33c0 6-5 10-11 10H21Z" fill="#858f98" />
          <path d="M26 27h48c4 0 6 3 6 7v29" fill="none" stroke="#d8dde1" strokeWidth="3" />
          <ellipse cx="71" cy="74" rx="11" ry="7" fill="#6e7780" />
          <ellipse cx="71" cy="74" rx="6" ry="4" fill="#3d444b" />
        </>
      );
    case "bolt":
      return (
        <>
          <path d="m21 32 10-7 12 7v14l-12 7-10-7Z" fill="#767f88" />
          <path d="M31 32h41v12H31Z" fill="#a0a8ae" />
          <path d="M31 35h41M31 41h41" stroke="#d2d7da" strokeWidth="2" />
          <path d="M72 27h6v22h-6Z" fill="#6e777f" />
          <path d="m21 32 10-7 12 7-12 5Z" fill="#aab1b7" />
        </>
      );
    case "glove":
      return (
        <>
          <path d="M28 65c-6-10-5-22 0-34 2-5 8-6 10-1l4 10-1-20c0-6 8-7 9-1l2 19 3-18c1-6 9-5 9 1l2 17 4-12c2-5 9-3 9 3l-3 24c-1 12-8 22-20 23-12 1-21-3-28-11Z" fill="#dce5ec" />
          <path d="M38 55c10 8 21 10 32 5" fill="none" stroke="#b6c4ce" strokeWidth="2" />
          <path d="M32 69h36l-4 12c-1 4-5 7-9 7H39c-6 0-10-5-9-11Z" fill="#e8edf1" />
        </>
      );
    case "carton":
      return (
        <>
          <path d="m19 31 31-15 31 15v42L50 87 19 73Z" fill="#b68558" />
          <path d="m19 31 31 14 31-14M50 45v42" fill="none" stroke="#7c5939" strokeWidth="2.4" />
          <path d="m35 23 30 14v10L35 33Z" fill="#d2ab7e" />
          <rect x="43" y="51" width="14" height="8" rx="2" fill="#f4eadc" opacity=".9" />
        </>
      );
    case "tape":
      return (
        <>
          <ellipse cx="49" cy="51" rx="30" ry="25" fill="#d9b16e" />
          <ellipse cx="49" cy="51" rx="16" ry="13" fill="#f6f1e6" />
          <ellipse cx="49" cy="51" rx="9" ry="7" fill="#c9c2b5" />
          <path d="M78 49c8 2 11 9 8 17l-7 10-6-5 7-10c2-4 0-7-4-8Z" fill="#ead9ae" />
          <path d="M30 37c13-8 27-7 39-2" fill="none" stroke="#fff4d8" strokeWidth="2" opacity=".75" />
        </>
      );
    default:
      return (
        <>
          <path d="m20 31 30-15 30 15v39L50 85 20 70Z" fill="#93c5fd" />
          <path d="m20 31 30 15 30-15" fill="#bfdbfe" />
          <path d="m20 31 30 15 30-15M50 46v39" fill="none" stroke="#3b82f6" strokeWidth="2.2" />
          <path d="m35 23.5 30 15v10l-30-15Z" fill="#eff6ff" opacity=".9" />
        </>
      );
  }
};

export function MerchantProductVisual({
  product,
  size = "md",
  className = "",
}: {
  product: Product;
  size?: "sm" | "md";
  className?: string;
}) {
  const evidenceId = (product.evidenceId || product.images?.[0] || "").trim();
  const cachedEvidenceUrl = evidenceId
    ? api.getCachedEvidenceUrl(evidenceId)
    : undefined;
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [failedAuth, setFailedAuth] = useState(false);
  const [resolvedEvidenceUrl, setResolvedEvidenceUrl] = useState<
    string | undefined
  >(() => (!product.imageUrl ? cachedEvidenceUrl : undefined));

  useEffect(() => {
    setFailedPrimary(false);
    setFailedAuth(false);
  }, [product.imageUrl, evidenceId]);

  const needsAuthorizedUrl =
    Boolean(evidenceId) && (!product.imageUrl || failedPrimary);

  useEffect(() => {
    if (!needsAuthorizedUrl || !evidenceId) {
      setResolvedEvidenceUrl(undefined);
      return;
    }
    const cached = api.getCachedEvidenceUrl(evidenceId);
    if (cached) {
      setResolvedEvidenceUrl(cached);
      return;
    }
    let cancelled = false;
    setResolvedEvidenceUrl(undefined);
    void fetchAuthorizedMerchantEvidenceUrl(evidenceId).then((url) => {
      if (!cancelled && url) {
        setResolvedEvidenceUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [evidenceId, needsAuthorizedUrl]);

  const boxSizeClass = size === "sm" ? "h-9 w-9" : "h-10 w-10";
  const svgSizeClass = size === "sm" ? "h-7 w-7" : "h-8 w-8";

  if (product.imageUrl && !failedPrimary) {
    return (
      <span
        className={`mp-visual mp-visual-photo inline-flex ${boxSizeClass} shrink-0 flex-none items-center justify-center overflow-hidden rounded-lg border border-line bg-canvas-subtle ${className}`.trim()}
      >
        <img
          src={product.imageUrl}
          alt={product.title}
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => setFailedPrimary(true)}
        />
      </span>
    );
  }

  const authSrc = needsAuthorizedUrl
    ? (resolvedEvidenceUrl ?? cachedEvidenceUrl)
    : undefined;

  if (authSrc && !failedAuth) {
    return (
      <span
        className={`mp-visual mp-visual-photo inline-flex ${boxSizeClass} shrink-0 flex-none items-center justify-center overflow-hidden rounded-lg border border-line bg-canvas-subtle ${className}`.trim()}
      >
        <img
          src={authSrc}
          alt={product.title}
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => setFailedAuth(true)}
        />
      </span>
    );
  }

  const kind = visualKind(product);
  return (
    <span
      className={`mp-visual mp-visual-${kind} inline-flex ${boxSizeClass} shrink-0 flex-none items-center justify-center overflow-hidden rounded-lg border border-line bg-canvas-subtle ${className}`.trim()}
    >
      <svg viewBox="0 0 100 100" className={svgSizeClass} aria-hidden="true">
        <Artwork kind={kind} />
      </svg>
    </span>
  );
}
