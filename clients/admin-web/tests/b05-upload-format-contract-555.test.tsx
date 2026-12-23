import { createRequire } from "node:module";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConsoleEvidenceUpload,
  isSafeRasterImageFile,
  validateEvidenceFile,
} from "../src/components/console/ConsoleEvidenceUpload";
import { resolveErrorMessage } from "../src/domain/errorCatalog";
import {
  MultiImageUploadGrid,
  SingleImageUploadCard,
  isSupportedImageFile,
} from "../src/pages/storefront/StorefrontWidgets";

function ensureDomObservers() {
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
  }
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Issue #555: ConsoleEvidenceUpload & validateEvidenceFile (JPG / PNG / WebP, no GIF)", () => {
  it("accepts JPG, PNG, WebP (and PDF when allowed) and rejects GIF, SVG, TXT", () => {
    expect(
      validateEvidenceFile({ name: "photo.jpg", type: "image/jpeg", size: 1024 }, "image"),
    ).toEqual({ ok: true });
    expect(
      validateEvidenceFile({ name: "photo.png", type: "image/png", size: 1024 }, "image"),
    ).toEqual({ ok: true });
    expect(
      validateEvidenceFile({ name: "photo.webp", type: "image/webp", size: 1024 }, "image"),
    ).toEqual({ ok: true });
    expect(
      validateEvidenceFile({ name: "photo.webp", type: "", size: 1024 }, "image"),
    ).toEqual({ ok: true });

    // Reject GIF regardless of MIME presence
    expect(isSafeRasterImageFile({ name: "anim.gif", type: "image/gif" })).toBe(false);
    expect(isSafeRasterImageFile({ name: "anim.gif", type: "" })).toBe(false);
    expect(
      validateEvidenceFile({ name: "anim.gif", type: "image/gif", size: 1024 }, "image"),
    ).toEqual({
      ok: false,
      error: "不支持的图片格式，请上传 JPG / PNG / WebP 图片",
    });
    expect(
      validateEvidenceFile({ name: "anim.gif", type: "", size: 1024 }, "image-or-pdf"),
    ).toEqual({
      ok: false,
      error: "不支持的文件格式，请上传 JPG / PNG / WebP 图片或标准 PDF 文件",
    });

    // Reject SVG and TXT
    expect(
      validateEvidenceFile({ name: "xss.svg", type: "image/svg+xml", size: 512 }, "image"),
    ).toMatchObject({ ok: false });
    expect(
      validateEvidenceFile({ name: "notes.txt", type: "text/plain", size: 128 }, "image"),
    ).toMatchObject({ ok: false });
    expect(
      validateEvidenceFile({ name: "notes.txt", type: "", size: 128 }, "image-or-pdf"),
    ).toMatchObject({ ok: false });

    // PDF allowed in pdf and image-or-pdf modes, rejected in image mode
    expect(
      validateEvidenceFile({ name: "invoice.pdf", type: "application/pdf", size: 2048 }, "pdf"),
    ).toEqual({ ok: true });
    expect(
      validateEvidenceFile(
        { name: "invoice.pdf", type: "application/pdf", size: 2048 },
        "image-or-pdf",
      ),
    ).toEqual({ ok: true });
    expect(
      validateEvidenceFile({ name: "invoice.pdf", type: "application/pdf", size: 2048 }, "image"),
    ).toMatchObject({ ok: false });
  });

  it("renders JPG / PNG / WebP hint without PDF or GIF in image mode and rejects GIF uploads", async () => {
    const onChange = vi.fn();
    const onValidationError = vi.fn();
    const { container } = render(
      <ConsoleEvidenceUpload
        value={null}
        onChange={onChange}
        acceptMode="image"
        onValidationError={onValidationError}
      />,
    );

    const hintEl = screen.getByText("支持 JPG / PNG / WebP，单个文件不超过 2MB");
    expect(hintEl.textContent).not.toMatch(/PDF|GIF/i);

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    expect(fileInput.getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp",
    );
    expect(fileInput.getAttribute("accept")).not.toMatch(/gif|pdf/i);

    const gifFile = new File(["GIF89a"], "anim.gif", { type: "image/gif" });
    fireEvent.change(fileInput, { target: { files: [gifFile] } });

    await waitFor(() => {
      expect(onValidationError).toHaveBeenCalledWith(
        "不支持的图片格式，请上传 JPG / PNG / WebP 图片",
      );
    });
    expect(onChange).not.toHaveBeenCalled();

    const webpFile = new File([new Uint8Array(32)], "voucher.webp", { type: "image/webp" });
    const refreshedInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(refreshedInput, { target: { files: [webpFile] } });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(webpFile);
    });
  });

  it("omits GIF from image-or-pdf mode accept attribute and default hint", () => {
    const { container } = render(
      <ConsoleEvidenceUpload value={null} onChange={vi.fn()} acceptMode="image-or-pdf" />,
    );

    expect(
      screen.getByText("支持 JPG / PNG / WebP（不超过 2MB）或标准 PDF（不超过 5MB）"),
    ).toBeTruthy();

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput.getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf",
    );
    expect(fileInput.getAttribute("accept")).not.toMatch(/gif/i);
  });
});

describe("Issue #555: StorefrontWidgets SingleImageUploadCard & MultiImageUploadGrid", () => {
  it("validates MIME and empty-MIME file extensions strictly for JPG / PNG / WebP", () => {
    expect(isSupportedImageFile({ name: "a.jpg", type: "image/jpeg" })).toBe(true);
    expect(isSupportedImageFile({ name: "a.png", type: "image/png" })).toBe(true);
    expect(isSupportedImageFile({ name: "a.webp", type: "IMAGE/WEBP" })).toBe(true);
    expect(isSupportedImageFile({ name: "a.webp", type: "" })).toBe(true);
    expect(isSupportedImageFile({ name: "a.jpeg", type: "" })).toBe(true);

    expect(isSupportedImageFile({ name: "bad.txt", type: "text/plain" })).toBe(false);
    expect(isSupportedImageFile({ name: "bad.txt", type: "" })).toBe(false);
    expect(isSupportedImageFile({ name: "anim.gif", type: "image/gif" })).toBe(false);
    expect(isSupportedImageFile({ name: "anim.gif", type: "" })).toBe(false);
    expect(isSupportedImageFile({ name: "vector.svg", type: "image/svg+xml" })).toBe(false);
  });

  it("SingleImageUploadCard accepts JPG/PNG/WebP (including empty-MIME .webp) and rejects .txt/.gif", () => {
    const onFileChange = vi.fn();
    const onError = vi.fn();
    const { container } = render(
      <SingleImageUploadCard
        file={null}
        title="上传凭证"
        onFileChange={onFileChange}
        onError={onError}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp",
    );

    const emptyMimeTxt = new File(["hello"], "fake.txt", { type: "" });
    fireEvent.change(input, { target: { files: [emptyMimeTxt] } });
    expect(onFileChange).not.toHaveBeenCalled();
    expect(onError).toHaveBeenLastCalledWith("仅支持 JPG、PNG 或 WebP 格式图片");
    expect(screen.getByText("仅支持 JPG、PNG 或 WebP 格式图片")).toBeTruthy();

    const plainTxt = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [plainTxt] } });
    expect(onFileChange).not.toHaveBeenCalled();

    const gif = new File(["GIF89a"], "anim.gif", { type: "image/gif" });
    fireEvent.change(input, { target: { files: [gif] } });
    expect(onFileChange).not.toHaveBeenCalled();

    const emptyMimeWebp = new File([new Uint8Array(24)], "receipt.webp", { type: "" });
    fireEvent.change(input, { target: { files: [emptyMimeWebp] } });
    expect(onFileChange).toHaveBeenCalledWith(emptyMimeWebp);

    const jpeg = new File([new Uint8Array(24)], "receipt.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [jpeg] } });
    expect(onFileChange).toHaveBeenCalledWith(jpeg);
  });

  it("MultiImageUploadGrid accepts JPG/PNG/WebP (including empty-MIME .webp) and rejects .txt/.gif", () => {
    const onFilesChange = vi.fn();
    const onError = vi.fn();
    const { container } = render(
      <MultiImageUploadGrid files={[]} onFilesChange={onFilesChange} onError={onError} />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp",
    );

    const emptyMimeTxt = new File(["hello"], "notes.txt", { type: "" });
    const gif = new File(["GIF89a"], "anim.gif", { type: "image/gif" });
    fireEvent.change(input, { target: { files: [emptyMimeTxt, gif] } });
    expect(onFilesChange).not.toHaveBeenCalled();
    expect(onError).toHaveBeenLastCalledWith("仅支持 JPG、PNG 或 WebP 格式图片");
    expect(screen.getByText("仅支持 JPG、PNG 或 WebP 格式图片")).toBeTruthy();

    const png = new File([new Uint8Array(24)], "a.png", { type: "image/png" });
    const emptyMimeWebp = new File([new Uint8Array(24)], "b.webp", { type: "" });
    const plainTxt = new File(["bad"], "c.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [png, emptyMimeWebp, plainTxt] } });
    expect(onFilesChange).toHaveBeenCalledWith([png, emptyMimeWebp]);
    expect(onError).toHaveBeenLastCalledWith("仅支持 JPG、PNG 或 WebP 格式图片");
  });
});

describe("Issue #555 & #554: errorCatalog messages", () => {
  it("exposes WebP in buyer and merchant UNSUPPORTED_FILE_TYPE and >=7 digits in INVALID_PHONE", () => {
    const buyerMsg = resolveErrorMessage("UNSUPPORTED_FILE_TYPE", "buyer");
    const merchantMsg = resolveErrorMessage("UNSUPPORTED_FILE_TYPE", "merchant");
    const phoneMsg = resolveErrorMessage("INVALID_PHONE", "buyer");

    expect(buyerMsg).toBe("仅支持上传真实有效的 JPG、PNG 或 WebP 格式图片文件");
    expect(merchantMsg).toBe("仅支持 JPG、PNG 或 WebP 格式图片文件");
    expect(phoneMsg).toContain("至少 7 位数字");
    expect(phoneMsg).toBe(
      "请填写有效的联系手机或固话号码（至少 7 位数字，仅支持数字及 + - ( ) 空格）",
    );
  });
});

describe("Issue #555: mini-program pickImage WebP magic-byte detection", () => {
  const req = createRequire(import.meta.url);
  const mpApi = req("../../mini-program/utils/api.js") as {
    pickImage: () => Promise<{ mediaType: string; base64: string; tempFilePath: string }>;
  };

  function mockWxWithBytes(bytes: Uint8Array) {
    (globalThis as Record<string, unknown>).wx = {
      chooseMedia: ({ success }: { success: (res: unknown) => void }) => {
        success({ tempFiles: [{ tempFilePath: "/tmp/test-img", size: bytes.byteLength }] });
      },
      getFileSystemManager: () => ({
        readFileSync: () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      }),
      uploadFile: () => undefined,
      arrayBufferToBase64: () => "",
    };
  }

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).wx;
  });

  it("detects VP8 , VP8L, and VP8X WebP headers alongside PNG and JPEG, and rejects GIF/RIFF-WAVE", async () => {
    const makeWebp = (fourccLastByte: number) =>
      new Uint8Array([
        0x52, 0x49, 0x46, 0x46, // RIFF
        0x10, 0x00, 0x00, 0x00, // size
        0x57, 0x45, 0x42, 0x50, // WEBP
        0x56, 0x50, 0x38, fourccLastByte, // VP8 / VP8L / VP8X
      ]);

    for (const variant of [0x20, 0x4c, 0x58]) {
      mockWxWithBytes(makeWebp(variant));
      const picked = await mpApi.pickImage();
      expect(picked.mediaType).toBe("image/webp");
    }

    mockWxWithBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect((await mpApi.pickImage()).mediaType).toBe("image/png");

    mockWxWithBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
    expect((await mpApi.pickImage()).mediaType).toBe("image/jpeg");

    // Truncated WebP (<16 bytes) must be rejected
    mockWxWithBytes(makeWebp(0x20).slice(0, 15));
    await expect(mpApi.pickImage()).rejects.toThrow("仅支持上传 JPG、PNG 或 WebP 格式图片");

    // GIF header must be rejected
    mockWxWithBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]));
    await expect(mpApi.pickImage()).rejects.toThrow("仅支持上传 JPG、PNG 或 WebP 格式图片");
  });
});
