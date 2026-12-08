"use strict";
/**
 * png-diff.cjs 单元测试：验证 PNG 编解码、0 差异快速通道、单像素变色检出、抗锯齿容差与尺寸不匹配处理。
 */

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  comparePngBuffers,
  decodePng,
  encodeRgbaToPng,
  sha256Hex,
} = require("./png-diff.cjs");

function makeSolidRgba(width, height, r, g, b, a = 255) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

test("PNG 编解码回环保持像素与尺寸一致", () => {
  const rgba = makeSolidRgba(16, 12, 37, 99, 235, 255);
  rgba[0] = 255;
  rgba[1] = 80;
  rgba[2] = 0;
  const png = encodeRgbaToPng(16, 12, rgba);
  const decoded = decodePng(png);
  assert.equal(decoded.width, 16);
  assert.equal(decoded.height, 12);
  assert.deepEqual(Array.from(decoded.data), Array.from(rgba));
  assert.equal(sha256Hex(png).length, 64);
});

test("完全相同的 PNG 比对必须为 0 差异且不生成差异图", () => {
  const pngA = encodeRgbaToPng(20, 20, makeSolidRgba(20, 20, 255, 80, 0));
  const pngB = Buffer.from(pngA);
  const res = comparePngBuffers(pngA, pngB);
  assert.equal(res.passed, true);
  assert.equal(res.dimensionMatch, true);
  assert.equal(res.diffPixels, 0);
  assert.equal(res.diffRatio, 0);
  assert.equal(res.diffPng, null);
});

test("单个按钮区域变色必须检出精确差异像素并生成有效差异图", () => {
  const base = makeSolidRgba(40, 40, 255, 255, 255);
  const changed = new Uint8Array(base);
  // 模拟一个 10x4 区域按钮从蓝色变成橙色
  for (let y = 5; y < 9; y += 1) {
    for (let x = 5; x < 15; x += 1) {
      const p = (y * 40 + x) * 4;
      base[p] = 37;
      base[p + 1] = 99;
      base[p + 2] = 235;
      changed[p] = 255;
      changed[p + 1] = 80;
      changed[p + 2] = 0;
    }
  }
  const res = comparePngBuffers(
    encodeRgbaToPng(40, 40, base),
    encodeRgbaToPng(40, 40, changed),
    { maxDiffRatio: 0.001 },
  );
  assert.equal(res.passed, false);
  assert.equal(res.diffPixels, 40);
  assert.ok(res.diffPng && Buffer.isBuffer(res.diffPng));
  const diffDecoded = decodePng(res.diffPng);
  assert.equal(diffDecoded.width, 40);
  assert.equal(diffDecoded.height, 40);
});

test("微小 1/255 抗锯齿色差在默认 pixelThreshold 下可通过", () => {
  const base = makeSolidRgba(20, 20, 120, 120, 120);
  const slight = makeSolidRgba(20, 20, 121, 120, 120);
  const res = comparePngBuffers(
    encodeRgbaToPng(20, 20, base),
    encodeRgbaToPng(20, 20, slight),
  );
  assert.equal(res.passed, true);
  assert.equal(res.diffPixels, 0);
});

test("图像尺寸变化必须判为失败并产出联合尺寸差异图", () => {
  const a = encodeRgbaToPng(20, 20, makeSolidRgba(20, 20, 240, 240, 240));
  const b = encodeRgbaToPng(20, 24, makeSolidRgba(20, 24, 240, 240, 240));
  const res = comparePngBuffers(a, b);
  assert.equal(res.passed, false);
  assert.equal(res.dimensionMatch, false);
  assert.equal(res.diffPixels, 80);
  assert.ok(res.diffPng);
  const diffDecoded = decodePng(res.diffPng);
  assert.equal(diffDecoded.width, 20);
  assert.equal(diffDecoded.height, 24);
});

test("默认绝对像素上限必须拦截长图上的局部色块/文字消失（防比例稀释）", () => {
  // 1000x1000 大图上仅抹除 5x5=25 像素色块（比例 0.0025% < 0.005%），但超过默认 maxDiffPixels=16
  const base = makeSolidRgba(1000, 1000, 255, 255, 255);
  const changed = new Uint8Array(base);
  for (let y = 100; y < 105; y += 1) {
    for (let x = 100; x < 105; x += 1) {
      const p = (y * 1000 + x) * 4;
      base[p] = 220;
      base[p + 1] = 38;
      base[p + 2] = 38;
    }
  }
  const res = comparePngBuffers(
    encodeRgbaToPng(1000, 1000, base),
    encodeRgbaToPng(1000, 1000, changed),
  );
  assert.equal(res.passed, false);
  assert.equal(res.diffPixels, 25);
});

test("孤立 1px 抗锯齿圆角边缘波动被识别为 AA，而 1px 细字形消失必须检出失败", () => {
  // 1) 斜边 1px 抗锯齿过渡点变化：左白右橙，对角线单像素过渡值偏移
  const aaBase = makeSolidRgba(20, 20, 255, 255, 255);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const p = (y * 20 + x) * 4;
      if (x > y) {
        aaBase[p] = 255;
        aaBase[p + 1] = 80;
        aaBase[p + 2] = 0;
      } else if (x === y) {
        aaBase[p] = 255;
        aaBase[p + 1] = 170;
        aaBase[p + 2] = 128;
      }
    }
  }
  const aaShift = new Uint8Array(aaBase);
  const mid = (10 * 20 + 10) * 4;
  aaShift[mid] = 255;
  aaShift[mid + 1] = 120;
  aaShift[mid + 2] = 60;
  const aaRes = comparePngBuffers(
    encodeRgbaToPng(20, 20, aaBase),
    encodeRgbaToPng(20, 20, aaShift),
  );
  assert.equal(aaRes.passed, true);
  assert.equal(aaRes.diffPixels, 0);
  assert.equal(aaRes.aaPixels, 1);

  const strictRes = comparePngBuffers(
    encodeRgbaToPng(20, 20, aaBase),
    encodeRgbaToPng(20, 20, aaShift),
    { includeAA: true, maxDiffPixels: 0 },
  );
  assert.equal(strictRes.passed, false);
  assert.equal(strictRes.diffPixels, 1);

  // 2) 1px 细字形（T 形 20 像素黑线）整体消失 -> 不得被 AA 误滤，必须判 FAIL
  const glyphBase = makeSolidRgba(40, 40, 255, 255, 255);
  const glyphGone = makeSolidRgba(40, 40, 255, 255, 255);
  for (let x = 10; x < 22; x += 1) {
    const p = (10 * 40 + x) * 4;
    glyphBase[p] = 15;
    glyphBase[p + 1] = 23;
    glyphBase[p + 2] = 42;
  }
  for (let y = 11; y < 22; y += 1) {
    const p = (y * 40 + 16) * 4;
    glyphBase[p] = 15;
    glyphBase[p + 1] = 23;
    glyphBase[p + 2] = 42;
  }
  const glyphRes = comparePngBuffers(
    encodeRgbaToPng(40, 40, glyphBase),
    encodeRgbaToPng(40, 40, glyphGone),
  );
  assert.equal(glyphRes.passed, false);
  assert.equal(glyphRes.diffPixels, 23);
});
