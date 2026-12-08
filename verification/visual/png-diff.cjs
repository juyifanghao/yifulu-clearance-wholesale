"use strict";
/**
 * 零外部依赖的 PNG 编解码与逐像素视觉比对引擎（基于 Node 内置 node:zlib 与 node:crypto）。
 *
 * 功能：
 * 1. 解码 Chromium / Playwright 输出的标准 8 位 PNG（支持灰度、RGB、调色板、灰度+Alpha、RGBA 及 5 种滤波模式）；
 * 2. 基于 NTSC YIQ 感知色差逐像素比对，允许通过 pixelThreshold 过滤极微小的抗锯齿亚像素波动；
 * 3. 输出清晰的高亮差异图（匹配像素淡化为浅灰，差异像素高亮为玫红，尺寸不一致区域高亮为品红）。
 */

const crypto = require("node:crypto");
const zlib = require("node:zlib");

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// 预计算 IEEE 802.3 CRC32 查找表（PNG 块校验）
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * 将标准 8 位非隔行 PNG Buffer 解码为统一 RGBA Uint8Array。
 * @param {Buffer} buffer
 * @returns {{ width: number, height: number, data: Uint8Array }}
 */
function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
    throw new Error("无效的 PNG 数据：长度不足");
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("无效的 PNG 数据：文件头签名不匹配");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      throw new Error(`PNG 数据块 ${type} 越界`);
    }

    if (type === "IHDR") {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      const compression = buffer[dataStart + 10];
      const filter = buffer[dataStart + 11];
      interlace = buffer[dataStart + 12];
      if (bitDepth !== 8) {
        throw new Error(`暂仅支持 8 位色深 PNG，实际 bitDepth=${bitDepth}`);
      }
      if (compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new Error(
          `暂不支持隔行或非标准压缩 PNG (compression=${compression}, filter=${filter}, interlace=${interlace})`,
        );
      }
    } else if (type === "PLTE") {
      palette = buffer.subarray(dataStart, dataEnd);
    } else if (type === "tRNS") {
      trns = buffer.subarray(dataStart, dataEnd);
    } else if (type === "IDAT") {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    throw new Error("PNG 缺少有效的 IHDR 或 IDAT 数据块");
  }

  const channelsMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = channelsMap[colorType];
  if (!bpp) {
    throw new Error(`不支持的 PNG 色彩类型 colorType=${colorType}`);
  }

  const compressed = Buffer.concat(idatChunks);
  const inflated = zlib.inflateSync(compressed);
  const stride = width * bpp;
  const expectedLen = height * (stride + 1);
  if (inflated.length < expectedLen) {
    throw new Error(`PNG 解压长度不足：期望 ${expectedLen}，实际 ${inflated.length}`);
  }

  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filterType = inflated[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = inflated[srcRow + x];
      const left = x >= bpp ? raw[dstRow + x - bpp] : 0;
      const up = y > 0 ? raw[prevRow + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[prevRow + x - bpp] : 0;

      let recon = val;
      if (filterType === 1) {
        recon = (val + left) & 0xff;
      } else if (filterType === 2) {
        recon = (val + up) & 0xff;
      } else if (filterType === 3) {
        recon = (val + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      } else if (filterType !== 0) {
        throw new Error(`未知 PNG 扫描行滤波类型: ${filterType}`);
      }
      raw[dstRow + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (colorType === 6) {
    rgba.set(raw);
  } else if (colorType === 2) {
    for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
      rgba[j] = raw[i];
      rgba[j + 1] = raw[i + 1];
      rgba[j + 2] = raw[i + 2];
      rgba[j + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0, j = 0; i < raw.length; i += 1, j += 4) {
      const g = raw[i];
      rgba[j] = g;
      rgba[j + 1] = g;
      rgba[j + 2] = g;
      rgba[j + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0, j = 0; i < raw.length; i += 2, j += 4) {
      const g = raw[i];
      rgba[j] = g;
      rgba[j + 1] = g;
      rgba[j + 2] = g;
      rgba[j + 3] = raw[i + 1];
    }
  } else if (colorType === 3) {
    if (!palette) {
      throw new Error("调色板 PNG 缺少 PLTE 数据块");
    }
    for (let i = 0, j = 0; i < raw.length; i += 1, j += 4) {
      const idx = raw[i];
      rgba[j] = palette[idx * 3] ?? 0;
      rgba[j + 1] = palette[idx * 3 + 1] ?? 0;
      rgba[j + 2] = palette[idx * 3 + 2] ?? 0;
      rgba[j + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  return { width, height, data: rgba };
}

function makeChunk(type, payload) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const body = Buffer.concat([typeBuf, payload]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

/**
 * 将 RGBA Uint8Array 编码为标准 8 位 RGBA PNG Buffer。
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} rgba
 * @returns {Buffer}
 */
function encodeRgbaToPng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // colorType RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const scanlines = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    scanlines[rowStart] = 0; // Filter None
    const srcStart = y * stride;
    scanlines.set(rgba.subarray(srcStart, srcStart + stride), rowStart + 1);
  }
  const compressed = zlib.deflateSync(scanlines, { level: 6 });

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function blendOverWhite(r, g, b, a) {
  if (a === 255) return [r, g, b];
  const alpha = a / 255;
  return [
    255 + (r - 255) * alpha,
    255 + (g - 255) * alpha,
    255 + (b - 255) * alpha,
  ];
}

const DEFAULT_PIXEL_THRESHOLD = 0.08;
const DEFAULT_MAX_DIFF_RATIO = 0.00005;
const DEFAULT_MAX_DIFF_PIXELS = 16;

function colorDeltaYiq(r1, g1, b1, a1, r2, g2, b2, a2) {
  if (r1 === r2 && g1 === g2 && b1 === b2 && a1 === a2) return 0;
  let c1r = r1;
  let c1g = g1;
  let c1b = b1;
  let c2r = r2;
  let c2g = g2;
  let c2b = b2;
  if (a1 < 255) {
    [c1r, c1g, c1b] = blendOverWhite(r1, g1, b1, a1);
  }
  if (a2 < 255) {
    [c2r, c2g, c2b] = blendOverWhite(r2, g2, b2, a2);
  }
  const dr = c1r - c2r;
  const dg = c1g - c2g;
  const db = c1b - c2b;
  const y = dr * 0.29889531 + dg * 0.58662247 + db * 0.11448223;
  const i = dr * 0.59597799 - dg * 0.2741761 - db * 0.32180189;
  const q = dr * 0.21147017 - dg * 0.52261711 + db * 0.31114694;
  return 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
}

function brightnessDeltaY(img, pos1, pos2) {
  const data = img.data;
  let r1 = data[pos1];
  let g1 = data[pos1 + 1];
  let b1 = data[pos1 + 2];
  const a1 = data[pos1 + 3];
  let r2 = data[pos2];
  let g2 = data[pos2 + 1];
  let b2 = data[pos2 + 2];
  const a2 = data[pos2 + 3];
  if (r1 === r2 && g1 === g2 && b1 === b2 && a1 === a2) return 0;
  if (a1 < 255) [r1, g1, b1] = blendOverWhite(r1, g1, b1, a1);
  if (a2 < 255) [r2, g2, b2] = blendOverWhite(r2, g2, b2, a2);
  return (r1 - r2) * 0.29889531 + (g1 - g2) * 0.58662247 + (b1 - b2) * 0.11448223;
}

function hasManySiblings(img, x1, y1) {
  const { width, height, data } = img;
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;

  for (let x = x0; x <= x2; x += 1) {
    for (let y = y0; y <= y2; y += 1) {
      if (x === x1 && y === y1) continue;
      const pos2 = (y * width + x) * 4;
      if (
        data[pos] === data[pos2] &&
        data[pos + 1] === data[pos2 + 1] &&
        data[pos + 2] === data[pos2 + 2] &&
        data[pos + 3] === data[pos2 + 3]
      ) {
        zeroes += 1;
      }
      if (zeroes > 2) return true;
    }
  }
  return false;
}

/**
 * Vysniauskas (2009) / pixelmatch 同款 3x3 孤立抗锯齿边缘像素判定。
 * 仅过滤位于两块平坦色域之间的 1px 过渡斜坡像素，绝不过滤实心色块或文字主体消失。
 */
function isAntialiased(img1, x1, y1, img2) {
  const { width, height } = img1;
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
  let min = 0;
  let max = 0;
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;

  for (let x = x0; x <= x2; x += 1) {
    for (let y = y0; y <= y2; y += 1) {
      if (x === x1 && y === y1) continue;
      const delta = brightnessDeltaY(img1, pos, (y * width + x) * 4);
      if (delta === 0) {
        zeroes += 1;
        if (zeroes > 2) return false;
      } else if (delta < min) {
        min = delta;
        minX = x;
        minY = y;
      } else if (delta > max) {
        max = delta;
        maxX = x;
        maxY = y;
      }
    }
  }

  if (min === 0 || max === 0) return false;

  return (
    (hasManySiblings(img1, minX, minY) && hasManySiblings(img2, minX, minY)) ||
    (hasManySiblings(img1, maxX, maxY) && hasManySiblings(img2, maxX, maxY))
  );
}

/**
 * 逐像素比对两张 PNG，返回差异统计与（有差异时的）差异图 PNG Buffer。
 *
 * @param {Buffer} baselineBuf
 * @param {Buffer} actualBuf
 * @param {{ pixelThreshold?: number, maxDiffRatio?: number, maxDiffPixels?: number | null, includeAA?: boolean }} [options]
 */
function comparePngBuffers(baselineBuf, actualBuf, options = {}) {
  const pixelThreshold =
    typeof options.pixelThreshold === "number"
      ? options.pixelThreshold
      : DEFAULT_PIXEL_THRESHOLD;
  const maxDiffRatio =
    typeof options.maxDiffRatio === "number"
      ? options.maxDiffRatio
      : DEFAULT_MAX_DIFF_RATIO;
  const maxDiffPixels =
    options.maxDiffPixels === null
      ? null
      : typeof options.maxDiffPixels === "number"
        ? options.maxDiffPixels
        : DEFAULT_MAX_DIFF_PIXELS;
  const includeAA = Boolean(options.includeAA);

  const baseImg = decodePng(baselineBuf);
  const actualImg = decodePng(actualBuf);

  const dimensionMatch =
    baseImg.width === actualImg.width && baseImg.height === actualImg.height;
  const outWidth = Math.max(baseImg.width, actualImg.width);
  const outHeight = Math.max(baseImg.height, actualImg.height);
  const totalPixels = outWidth * outHeight;

  // 字节级完全一致时走快速通道，直接返回 0 差异
  if (dimensionMatch && baselineBuf.equals(actualBuf)) {
    return {
      passed: true,
      dimensionMatch: true,
      baselineWidth: baseImg.width,
      baselineHeight: baseImg.height,
      actualWidth: actualImg.width,
      actualHeight: actualImg.height,
      totalPixels,
      diffPixels: 0,
      aaPixels: 0,
      diffRatio: 0,
      diffPng: null,
    };
  }

  const maxDelta = 35215 * pixelThreshold * pixelThreshold;
  const diffRgba = new Uint8Array(outWidth * outHeight * 4);
  let diffPixels = 0;
  let aaPixels = 0;

  for (let y = 0; y < outHeight; y += 1) {
    const inBaseY = y < baseImg.height;
    const inActualY = y < actualImg.height;
    for (let x = 0; x < outWidth; x += 1) {
      const outPos = (y * outWidth + x) * 4;
      const inBase = inBaseY && x < baseImg.width;
      const inActual = inActualY && x < actualImg.width;

      if (!inBase || !inActual) {
        diffPixels += 1;
        // 尺寸溢出区域标为品红
        diffRgba[outPos] = 217;
        diffRgba[outPos + 1] = 70;
        diffRgba[outPos + 2] = 239;
        diffRgba[outPos + 3] = 255;
        continue;
      }

      const bPos = (y * baseImg.width + x) * 4;
      const aPos = (y * actualImg.width + x) * 4;
      const r1 = baseImg.data[bPos];
      const g1 = baseImg.data[bPos + 1];
      const b1 = baseImg.data[bPos + 2];
      const al1 = baseImg.data[bPos + 3];
      const r2 = actualImg.data[aPos];
      const g2 = actualImg.data[aPos + 1];
      const b2 = actualImg.data[aPos + 2];
      const al2 = actualImg.data[aPos + 3];

      const delta = colorDeltaYiq(r1, g1, b1, al1, r2, g2, b2, al2);
      if (delta > maxDelta) {
        const aaEdge =
          !includeAA &&
          dimensionMatch &&
          (isAntialiased(baseImg, x, y, actualImg) ||
            isAntialiased(actualImg, x, y, baseImg));
        if (aaEdge) {
          aaPixels += 1;
          diffRgba[outPos] = 255;
          diffRgba[outPos + 1] = 230;
          diffRgba[outPos + 2] = 109;
          diffRgba[outPos + 3] = 255;
        } else {
          diffPixels += 1;
          // 差异像素高亮为玫红
          diffRgba[outPos] = 255;
          diffRgba[outPos + 1] = 30;
          diffRgba[outPos + 2] = 86;
          diffRgba[outPos + 3] = 255;
        }
      } else {
        // 一致像素淡化为浅灰底图，便于定位差异位置
        const gray = Math.round(r1 * 0.299 + g1 * 0.587 + b1 * 0.114);
        const faded = Math.round(255 - (255 - gray) * 0.22);
        diffRgba[outPos] = faded;
        diffRgba[outPos + 1] = faded;
        diffRgba[outPos + 2] = faded;
        diffRgba[outPos + 3] = 255;
      }
    }
  }

  const diffRatio = totalPixels > 0 ? diffPixels / totalPixels : 0;
  const withinRatio = diffRatio <= maxDiffRatio;
  const withinAbs = maxDiffPixels === null || diffPixels <= maxDiffPixels;
  const passed = dimensionMatch && withinRatio && withinAbs;
  const diffPng = diffPixels > 0 || !dimensionMatch
    ? encodeRgbaToPng(outWidth, outHeight, diffRgba)
    : null;

  return {
    passed,
    dimensionMatch,
    baselineWidth: baseImg.width,
    baselineHeight: baseImg.height,
    actualWidth: actualImg.width,
    actualHeight: actualImg.height,
    totalPixels,
    diffPixels,
    aaPixels,
    diffRatio,
    diffPng,
  };
}

module.exports = {
  DEFAULT_MAX_DIFF_PIXELS,
  DEFAULT_MAX_DIFF_RATIO,
  DEFAULT_PIXEL_THRESHOLD,
  comparePngBuffers,
  decodePng,
  encodeRgbaToPng,
  sha256Hex,
};
