const FORMULA_TRIGGER_CHARS = new Set([
  "=",
  "+",
  "-",
  "@",
  "\t",
  "\r",
  "\n",
]);

const ILLEGAL_FILENAME_CHARS = new Set([
  "\\",
  "/",
  ":",
  "*",
  "?",
  "\"",
  "<",
  ">",
  "|",
]);

function needsFormulaPrefix(raw: string): boolean {
  if (raw.length === 0) return false;
  if (FORMULA_TRIGGER_CHARS.has(raw[0])) return true;
  const trimmed = raw.trimStart();
  return trimmed.length > 0 && FORMULA_TRIGGER_CHARS.has(trimmed[0]);
}

function wrapAndEscapeCsv(cell: string): string {
  if (
    cell.includes("\"") ||
    cell.includes(",") ||
    cell.includes("\n") ||
    cell.includes("\r") ||
    cell.includes("\t")
  ) {
    return `"${cell.replace(/"/g, "\"\"")}"`;
  }
  return cell;
}

export function sanitizeCsvCell(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    if (value >= 0) {
      return String(value === 0 ? 0 : value);
    }
  }
  let s: string;
  if (value instanceof Date) {
    s = Number.isNaN(value.getTime()) ? "" : value.toISOString();
  } else if (typeof value === "object") {
    s = JSON.stringify(value) ?? "";
  } else {
    s = String(value);
  }
  if (s.length === 0) return "";
  if (needsFormulaPrefix(s)) {
    s = `'${s}`;
  }
  return wrapAndEscapeCsv(s);
}

export function sanitizeDownloadFilename(name: string): string {
  let out = "";
  let prevReplaced = false;
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    const ch = name[i];
    const isForbidden =
      code <= 0x1f || code === 0x7f || ILLEGAL_FILENAME_CHARS.has(ch);
    if (isForbidden) {
      if (!prevReplaced) {
        out += "_";
        prevReplaced = true;
      }
    } else {
      out += ch;
      prevReplaced = false;
    }
  }
  const trimmed = out.trim().replace(/^\.+/, "_");
  return trimmed || "export";
}

export function buildSafeCsv(
  headers: string[],
  rows: Array<Array<unknown>>,
): string {
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(headers.map((header) => sanitizeCsvCell(header)).join(","));
  }
  for (const row of rows) {
    lines.push(row.map((cell) => sanitizeCsvCell(cell)).join(","));
  }
  return lines.join("\r\n");
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const csvBody = buildSafeCsv(headers, rows);
  const blob = new Blob([`\uFEFF${csvBody}`], {
    type: "text/csv;charset=utf-8",
  });
  const baseName = sanitizeDownloadFilename(filename);
  const finalFilename = baseName.toLowerCase().endsWith(".csv")
    ? baseName
    : `${baseName}.csv`;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = finalFilename;
  anchor.rel = "noopener";
  anchor.className = "sr-clipboard-fallback";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    const revoke = () => {
      URL.revokeObjectURL(objectUrl);
    };
    if (
      typeof window !== "undefined" &&
      typeof window.setTimeout === "function"
    ) {
      window.setTimeout(revoke, 1000);
    } else {
      revoke();
    }
  }
}
