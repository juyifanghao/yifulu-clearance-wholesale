import { describe, expect, it } from "vitest";
import { parseDelimitedTable as reexportedParseDelimitedTable } from "../src/pages/merchant/bulkImportParser";
import {
  decodeCsvBytes,
  parseDelimitedTable,
  readCsvFileText,
} from "../src/utils/csv";
import { parseBatchWaybillCsv } from "../src/utils/printSheets";

describe("FE CSV unification & GBK/GB18030 decoding", () => {
  it("re-exports the unified parseDelimitedTable from bulkImportParser", () => {
    expect(reexportedParseDelimitedTable).toBe(parseDelimitedTable);
  });

  it("parses batch waybill CSV with quoted commas, escaped quotes, header skipping, and blank lines", () => {
    const csv = [
      "",
      "派单号(dispatchId),快递公司,运单号",
      "",
      'dsp_001,"顺丰速运,快运",SF1001',
      'dsp_002,"中通""加急""",ZTO2002',
      "",
    ].join("\r\n");

    expect(parseBatchWaybillCsv(csv)).toEqual([
      {
        lineNo: 2,
        targetId: "dsp_001",
        carrier: "顺丰速运,快运",
        trackingNo: "SF1001",
      },
      {
        lineNo: 3,
        targetId: "dsp_002",
        carrier: '中通"加急"',
        trackingNo: "ZTO2002",
      },
    ]);
  });

  it("parses batch waybill TSV input and skips malformed rows", () => {
    const tsv = [
      "订单号\t快递公司\t运单号",
      "ord_001\t顺丰速运\tSF3003",
      "incomplete_row\tonly_two_cols",
      "ord_002\t德邦快递\tDPK4004",
    ].join("\n");

    expect(parseBatchWaybillCsv(tsv)).toEqual([
      {
        lineNo: 2,
        targetId: "ord_001",
        carrier: "顺丰速运",
        trackingNo: "SF3003",
      },
      {
        lineNo: 4,
        targetId: "ord_002",
        carrier: "德邦快递",
        trackingNo: "DPK4004",
      },
    ]);
  });

  it("decodes UTF-8 bytes with and without BOM", () => {
    const encoder = new TextEncoder();
    const plain = encoder.encode("派单号,顺丰速运,SF123");
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...plain]);

    expect(decodeCsvBytes(plain)).toBe("派单号,顺丰速运,SF123");
    expect(decodeCsvBytes(withBom)).toBe("派单号,顺丰速运,SF123");
    expect(decodeCsvBytes(withBom.buffer)).toBe("派单号,顺丰速运,SF123");
  });

  it("falls back to GB18030/GBK when bytes are not valid UTF-8", async () => {
    // GBK 编码："中文,测试,SF123"（中=D6 D0, 文=CE C4, 测=B2 E2, 试=CA D4）
    const gbkBytes = new Uint8Array([
      0xd6, 0xd0, 0xce, 0xc4, 0x2c, 0xb2, 0xe2, 0xca, 0xd4, 0x2c, 0x53, 0x46,
      0x31, 0x32, 0x33,
    ]);

    expect(decodeCsvBytes(gbkBytes)).toBe("中文,测试,SF123");
    expect(decodeCsvBytes(gbkBytes.buffer)).toBe("中文,测试,SF123");
    await expect(readCsvFileText(new Blob([gbkBytes]))).resolves.toBe(
      "中文,测试,SF123",
    );
  });

  it("reads UTF-8 BOM Blob via readCsvFileText", async () => {
    const utf8BomBlob = new Blob(["\uFEFFdsp_001,顺丰速运,SF1001"], {
      type: "text/csv;charset=utf-8",
    });

    await expect(readCsvFileText(utf8BomBlob)).resolves.toBe(
      "dsp_001,顺丰速运,SF1001",
    );
  });
});
