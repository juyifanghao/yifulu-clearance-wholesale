/**
 * Pure-TypeScript ISO/IEC 18004 QR Code (Byte Mode, Error Correction Level M, Versions 1–10)
 * SVG path generator with zero external dependencies and strict CSP compatibility.
 */

export interface QrMatrixSvg {
  readonly version: number;
  readonly size: number;
  readonly modules: ReadonlyArray<ReadonlyArray<boolean>>;
  readonly pathData: string;
}

interface VersionSpecM {
  readonly version: number;
  readonly totalDataCodewords: number;
  readonly ecCodewordsPerBlock: number;
  readonly group1Blocks: number;
  readonly group1DataCodewords: number;
  readonly group2Blocks: number;
  readonly group2DataCodewords: number;
  readonly alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Table 9 (Error Correction Level M) & Annex E (Alignment Patterns), Versions 1–10
const VERSION_SPECS_M: readonly VersionSpecM[] = [
  {
    version: 1,
    totalDataCodewords: 16,
    ecCodewordsPerBlock: 10,
    group1Blocks: 1,
    group1DataCodewords: 16,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [],
  },
  {
    version: 2,
    totalDataCodewords: 28,
    ecCodewordsPerBlock: 16,
    group1Blocks: 1,
    group1DataCodewords: 28,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 18],
  },
  {
    version: 3,
    totalDataCodewords: 44,
    ecCodewordsPerBlock: 26,
    group1Blocks: 1,
    group1DataCodewords: 44,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 22],
  },
  {
    version: 4,
    totalDataCodewords: 64,
    ecCodewordsPerBlock: 18,
    group1Blocks: 2,
    group1DataCodewords: 32,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 26],
  },
  {
    version: 5,
    totalDataCodewords: 86,
    ecCodewordsPerBlock: 24,
    group1Blocks: 2,
    group1DataCodewords: 43,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 30],
  },
  {
    version: 6,
    totalDataCodewords: 108,
    ecCodewordsPerBlock: 16,
    group1Blocks: 4,
    group1DataCodewords: 27,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 34],
  },
  {
    version: 7,
    totalDataCodewords: 124,
    ecCodewordsPerBlock: 18,
    group1Blocks: 4,
    group1DataCodewords: 31,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 22, 38],
  },
  {
    version: 8,
    totalDataCodewords: 154,
    ecCodewordsPerBlock: 22,
    group1Blocks: 2,
    group1DataCodewords: 38,
    group2Blocks: 2,
    group2DataCodewords: 39,
    alignmentCenters: [6, 24, 42],
  },
  {
    version: 9,
    totalDataCodewords: 182,
    ecCodewordsPerBlock: 22,
    group1Blocks: 3,
    group1DataCodewords: 36,
    group2Blocks: 2,
    group2DataCodewords: 37,
    alignmentCenters: [6, 26, 46],
  },
  {
    version: 10,
    totalDataCodewords: 216,
    ecCodewordsPerBlock: 26,
    group1Blocks: 4,
    group1DataCodewords: 43,
    group2Blocks: 1,
    group2DataCodewords: 44,
    alignmentCenters: [6, 28, 50],
  },
];

// GF(256) tables using QR primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if ((value & 0x100) !== 0) {
      value ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  const logA = GF_LOG[a] ?? 0;
  const logB = GF_LOG[b] ?? 0;
  return GF_EXP[logA + logB] ?? 0;
}

function buildRsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, root);
    }
    poly = next;
  }
  return poly;
}

function computeRsEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const generator = buildRsGenerator(ecCount);
  const remainder = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = (data[i] ?? 0) ^ (remainder[0] ?? 0);
    for (let j = 0; j < ecCount - 1; j += 1) {
      remainder[j] = remainder[j + 1] ?? 0;
    }
    remainder[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        const genCoeff = generator[j + 1] ?? 0;
        remainder[j] = (remainder[j] ?? 0) ^ gfMul(genCoeff, factor);
      }
    }
  }
  return remainder;
}

function encodeUtf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
        i += 1;
        continue;
      }
      bytes.push(0xef, 0xbf, 0xbd);
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

function selectVersionM(byteLength: number): VersionSpecM {
  for (const spec of VERSION_SPECS_M) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const capacityBits = spec.totalDataCodewords * 8;
    const requiredBits = 4 + countBits + byteLength * 8;
    if (requiredBits <= capacityBits) {
      return spec;
    }
  }
  throw new RangeError(
    `QR payload too long (${byteLength} bytes); maximum supported by versions 1–10 (EC-M) is 213 bytes`,
  );
}

function encodeDataCodewords(
  payload: Uint8Array,
  spec: VersionSpecM,
): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, bitCount: number) => {
    for (let i = bitCount - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  const countBits = spec.version <= 9 ? 8 : 16;
  pushBits(payload.length, countBits);
  for (let i = 0; i < payload.length; i += 1) {
    pushBits(payload[i] ?? 0, 8);
  }

  const totalDataBits = spec.totalDataCodewords * 8;
  const terminatorLen = Math.min(4, totalDataBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.totalDataCodewords);
  const writtenBytes = bits.length / 8;
  for (let byteIdx = 0; byteIdx < writtenBytes; byteIdx += 1) {
    let byteVal = 0;
    for (let b = 0; b < 8; b += 1) {
      byteVal = (byteVal << 1) | (bits[byteIdx * 8 + b] ?? 0);
    }
    codewords[byteIdx] = byteVal;
  }

  let padToggle = 0;
  for (let byteIdx = writtenBytes; byteIdx < spec.totalDataCodewords; byteIdx += 1) {
    codewords[byteIdx] = padToggle === 0 ? 0xec : 0x11;
    padToggle = 1 - padToggle;
  }
  return codewords;
}

function interleaveCodewords(
  dataCodewords: Uint8Array,
  spec: VersionSpecM,
): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.group1Blocks; i += 1) {
    const block = dataCodewords.slice(offset, offset + spec.group1DataCodewords);
    offset += spec.group1DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(computeRsEcc(block, spec.ecCodewordsPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i += 1) {
    const block = dataCodewords.slice(offset, offset + spec.group2DataCodewords);
    offset += spec.group2DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(computeRsEcc(block, spec.ecCodewordsPerBlock));
  }

  const totalBlocks = spec.group1Blocks + spec.group2Blocks;
  const totalBytes =
    spec.totalDataCodewords + totalBlocks * spec.ecCodewordsPerBlock;
  const result = new Uint8Array(totalBytes);
  let outIdx = 0;
  const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);

  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        result[outIdx] = block[i] ?? 0;
        outIdx += 1;
      }
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const ecBlock of ecBlocks) {
      result[outIdx] = ecBlock[i] ?? 0;
      outIdx += 1;
    }
  }
  return result;
}

function createMatrix(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array<boolean>(size).fill(false));
}

function setModule(
  grid: boolean[][],
  isFunction: boolean[][],
  row: number,
  col: number,
  dark: boolean,
): void {
  const gridRow = grid[row];
  const fnRow = isFunction[row];
  if (!gridRow || !fnRow || col < 0 || col >= gridRow.length) return;
  gridRow[col] = dark;
  fnRow[col] = true;
}

function drawFinderPattern(
  grid: boolean[][],
  isFunction: boolean[][],
  topRow: number,
  leftCol: number,
  size: number,
): void {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = topRow + dr;
      const c = leftCol + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const inFinder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      setModule(grid, isFunction, r, c, inFinder && (inOuterBorder || inCenter));
    }
  }
}

function drawAlignmentPattern(
  grid: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number,
): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setModule(
        grid,
        isFunction,
        centerRow + dr,
        centerCol + dc,
        dist !== 1,
      );
    }
  }
}

function computeFormatBitsM(maskPattern: number): number {
  // Error Correction Level M indicator is 00 (binary)
  const data = maskPattern & 0x07;
  let rem = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((rem & (1 << (i + 10))) !== 0) {
      rem ^= 0x537 << i;
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if ((rem & (1 << (i + 12))) !== 0) {
      rem ^= 0x1f25 << i;
    }
  }
  return (version << 12) | rem;
}

function drawFormatInfo(
  grid: boolean[][],
  isFunction: boolean[][],
  size: number,
  maskPattern: number,
): void {
  const bits = computeFormatBitsM(maskPattern);
  const bitAt = (index: number): boolean => ((bits >>> index) & 1) !== 0;

  // Copy 1 around top-left finder
  const topLeftRow8Cols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < topLeftRow8Cols.length; i += 1) {
    const col = topLeftRow8Cols[i] ?? 0;
    setModule(grid, isFunction, 8, col, bitAt(14 - i));
  }
  const topLeftCol8Rows = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < topLeftCol8Rows.length; i += 1) {
    const row = topLeftCol8Rows[i] ?? 0;
    setModule(grid, isFunction, row, 8, bitAt(6 - i));
  }

  // Copy 2 along bottom-left and top-right finders
  for (let i = 0; i < 7; i += 1) {
    setModule(grid, isFunction, size - 1 - i, 8, bitAt(14 - i));
  }
  for (let i = 0; i < 8; i += 1) {
    setModule(grid, isFunction, 8, size - 8 + i, bitAt(7 - i));
  }
}

function drawVersionInfo(
  grid: boolean[][],
  isFunction: boolean[][],
  size: number,
  version: number,
): void {
  if (version < 7) return;
  const bits = computeVersionBits(version);
  for (let k = 0; k < 18; k += 1) {
    const dark = ((bits >>> k) & 1) !== 0;
    const a = size - 11 + (k % 3);
    const b = Math.floor(k / 3);
    setModule(grid, isFunction, a, b, dark);
    setModule(grid, isFunction, b, a, dark);
  }
}

function drawFunctionPatterns(
  grid: boolean[][],
  isFunction: boolean[][],
  spec: VersionSpecM,
  size: number,
): void {
  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    setModule(grid, isFunction, 6, i, dark);
    setModule(grid, isFunction, i, 6, dark);
  }

  // Three finder patterns + separators
  drawFinderPattern(grid, isFunction, 0, 0, size);
  drawFinderPattern(grid, isFunction, 0, size - 7, size);
  drawFinderPattern(grid, isFunction, size - 7, 0, size);

  // Alignment patterns
  const centers = spec.alignmentCenters;
  const lastIdx = centers.length - 1;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const overlapsFinder =
        (i === 0 && j === 0) ||
        (i === 0 && j === lastIdx) ||
        (i === lastIdx && j === 0);
      if (overlapsFinder) continue;
      const r = centers[i];
      const c = centers[j];
      if (r !== undefined && c !== undefined) {
        drawAlignmentPattern(grid, isFunction, r, c);
      }
    }
  }

  // Reserve format information slots (overwritten per mask later)
  drawFormatInfo(grid, isFunction, size, 0);

  // Dark module at (4 * version + 9, 8)
  setModule(grid, isFunction, 4 * spec.version + 9, 8, true);

  // Version information for versions 7–10
  drawVersionInfo(grid, isFunction, size, spec.version);
}

function placeCodewords(
  grid: boolean[][],
  isFunction: boolean[][],
  codewords: Uint8Array,
  size: number,
): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) {
      rightCol = 5;
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      const fnRow = isFunction[row];
      const gridRow = grid[row];
      if (!fnRow || !gridRow) continue;
      for (let offset = 0; offset < 2; offset += 1) {
        const col = rightCol - offset;
        if (fnRow[col]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const byteVal = codewords[bitIdx >>> 3] ?? 0;
          dark = ((byteVal >>> (7 - (bitIdx & 7))) & 1) !== 0;
          bitIdx += 1;
        }
        gridRow[col] = dark;
      }
    }
    upward = !upward;
  }
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(
  base: boolean[][],
  isFunction: boolean[][],
  size: number,
  mask: number,
): boolean[][] {
  const candidate = createMatrix(size);
  for (let r = 0; r < size; r += 1) {
    const baseRow = base[r];
    const fnRow = isFunction[r];
    const outRow = candidate[r];
    if (!baseRow || !fnRow || !outRow) continue;
    for (let c = 0; c < size; c += 1) {
      const val = Boolean(baseRow[c]);
      outRow[c] = fnRow[c] ? val : maskCondition(mask, r, c) ? !val : val;
    }
  }
  drawFormatInfo(candidate, isFunction, size, mask);
  return candidate;
}

function countFinderLikePatterns(line: readonly boolean[]): number {
  let count = 0;
  for (let i = 0; i <= line.length - 11; i += 1) {
    const patternA =
      line[i] === true &&
      line[i + 1] === false &&
      line[i + 2] === true &&
      line[i + 3] === true &&
      line[i + 4] === true &&
      line[i + 5] === false &&
      line[i + 6] === true &&
      line[i + 7] === false &&
      line[i + 8] === false &&
      line[i + 9] === false &&
      line[i + 10] === false;
    const patternB =
      line[i] === false &&
      line[i + 1] === false &&
      line[i + 2] === false &&
      line[i + 3] === false &&
      line[i + 4] === true &&
      line[i + 5] === false &&
      line[i + 6] === true &&
      line[i + 7] === true &&
      line[i + 8] === true &&
      line[i + 9] === false &&
      line[i + 10] === true;
    if (patternA || patternB) {
      count += 1;
    }
  }
  return count;
}

function calculatePenalty(grid: boolean[][], size: number): number {
  let penalty = 0;

  // Rule 1: Adjacent modules in row/column in same color (>= 5)
  for (let r = 0; r < size; r += 1) {
    const row = grid[r];
    if (!row) continue;
    let runColor = Boolean(row[0]);
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      const current = Boolean(row[c]);
      if (current === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = current;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c += 1) {
    let runColor = Boolean(grid[0]?.[c]);
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      const current = Boolean(grid[r]?.[c]);
      if (current === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = current;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    const rowA = grid[r];
    const rowB = grid[r + 1];
    if (!rowA || !rowB) continue;
    for (let c = 0; c < size - 1; c += 1) {
      const v = Boolean(rowA[c]);
      if (
        v === Boolean(rowA[c + 1]) &&
        v === Boolean(rowB[c]) &&
        v === Boolean(rowB[c + 1])
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns with 4-module light margin
  for (let r = 0; r < size; r += 1) {
    const row = grid[r];
    if (row) {
      penalty += 40 * countFinderLikePatterns(row);
    }
  }
  const colBuf: boolean[] = Array<boolean>(size).fill(false);
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r < size; r += 1) {
      colBuf[r] = Boolean(grid[r]?.[c]);
    }
    penalty += 40 * countFinderLikePatterns(colBuf);
  }

  // Rule 4: Dark/light balance deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < size; c += 1) {
      if (row[c]) darkCount += 1;
    }
  }
  const totalModules = size * size;
  const k = Math.floor(
    Math.abs((darkCount * 20) / totalModules - 10),
  );
  penalty += k * 10;

  return penalty;
}

function buildSvgPath(modules: ReadonlyArray<ReadonlyArray<boolean>>): string {
  const parts: string[] = [];
  for (let r = 0; r < modules.length; r += 1) {
    const row = modules[r];
    if (!row) continue;
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < row.length && row[c]) {
        c += 1;
      }
      const run = c - start;
      parts.push(`M${start} ${r}h${run}v1h-${run}z`);
    }
  }
  return parts.join("");
}

/**
 * Generates an ISO/IEC 18004 QR Code (Byte Mode, Error Correction Level M, Versions 1–10)
 * as an immutable boolean matrix and compact SVG `<path d="...">` string.
 */
export function generateQrSvg(text: string): QrMatrixSvg {
  if (!text || text.length === 0) {
    throw new RangeError("QR payload must be non-empty");
  }
  const payload = encodeUtf8Bytes(text);
  const spec = selectVersionM(payload.length);
  const size = spec.version * 4 + 17;

  const dataCodewords = encodeDataCodewords(payload, spec);
  const finalCodewords = interleaveCodewords(dataCodewords, spec);

  const baseGrid = createMatrix(size);
  const isFunction = createMatrix(size);
  drawFunctionPatterns(baseGrid, isFunction, spec, size);
  placeCodewords(baseGrid, isFunction, finalCodewords, size);

  let bestGrid: boolean[][] | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(baseGrid, isFunction, size, mask);
    const penalty = calculatePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGrid = candidate;
    }
  }

  const finalGrid = bestGrid ?? applyMask(baseGrid, isFunction, size, 0);
  return {
    version: spec.version,
    size,
    modules: finalGrid,
    pathData: buildSvgPath(finalGrid),
  };
}
