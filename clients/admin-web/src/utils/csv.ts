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

/**
 * 解析 CSV 或从 Excel 直接复制粘贴的制表符（TSV）表格文本。
 * 支持 UTF-8 BOM、CRLF/LF 换行以及 RFC-4180 双引号包裹字段。
 */
export function parseDelimitedTable(rawText: string): string[][] {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "");
  if (!cleaned.trim()) return [];

  const firstNonEmptyLine =
    cleaned
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0) ?? "";
  const tabCount = (firstNonEmptyLine.match(/\t/g) || []).length;
  const commaCount = (firstNonEmptyLine.match(/,/g) || []).length;
  const delimiter = tabCount > 0 && tabCount >= commaCount ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") {
        i += 1;
      }
      row.push(field.trim());
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (ch === "\n") {
      row.push(field.trim());
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

/** 解码本地 CSV/TSV 字节流：优先严格 UTF-8，失败时回退 GB18030/GBK，并剥离前导 BOM。 */
export function decodeCsvBytes(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    decoded = new TextDecoder("gb18030").decode(u8);
  }
  return decoded.replace(/^\uFEFF/, "");
}

/** 读取本地 CSV/TSV 文件文本（自动兼容 UTF-8 与 Windows Excel GBK/GB18030 编码）。 */
export async function readCsvFileText(file: Blob): Promise<string> {
  if (typeof file.arrayBuffer === "function") {
    return decodeCsvBytes(await file.arrayBuffer());
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(decodeCsvBytes(reader.result));
      } else if (typeof reader.result === "string") {
        resolve(reader.result.replace(/^\uFEFF/, ""));
      } else {
        reject(new Error("无法读取文件内容"));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("无法读取文件内容"));
    };
    reader.readAsArrayBuffer(file);
  });
}

function triggerCsvBlobDownload(filename: string, csvBody: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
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

export function downloadRawCsvTemplate(
  filename: string,
  csvContent: string,
): void {
  triggerCsvBlobDownload(filename, csvContent.replace(/^\uFEFF/, ""));
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
): void {
  triggerCsvBlobDownload(filename, buildSafeCsv(headers, rows));
}
