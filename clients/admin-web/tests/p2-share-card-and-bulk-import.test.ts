import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLEARANCE_CSV_TEMPLATE,
  WHOLESALE_CSV_TEMPLATE,
  parseClearanceImportText,
  parseDelimitedTable,
  parseWholesaleImportText,
} from "../src/pages/merchant/bulkImportParser";

const require = createRequire(import.meta.url);
const shareCardPath = path.resolve(
  __dirname,
  "../../mini-program/utils/shareCard.js",
);
const {
  buildProductSharePayload,
  buildShopSharePayload,
} = require(shareCardPath) as {
  buildProductSharePayload: (
    detail: Record<string, unknown>,
    options?: { apiBase?: string },
  ) => { title: string; path: string; imageUrl: string };
  buildShopSharePayload: (
    shop: Record<string, unknown>,
    options?: { apiBase?: string },
  ) => { title: string; path: string; imageUrl: string };
};

describe("Slice-2E: 小程序分享卡片构建与商品批量导入解析", () => {
  it("builds clearance product share payload with condition, price/unit, encoded path and first public image", () => {
    const payload = buildProductSharePayload(
      {
        id: "lot_abc/01",
        scene: "CLEARANCE",
        title: "食品厂搬迁商用双门冷柜",
        unit: "台",
        priceCents: 280000,
        disclosure: {
          condition: "USED_EQUIPMENT",
          images: ["ev_img_01", "ev_img_02"],
        },
      },
      { apiBase: "https://mall.yifulu.example" },
    );

    expect(payload.title).toBe(
      "【企业清仓·库存整备设备】食品厂搬迁商用双门冷柜 ¥2800.00/台",
    );
    expect(payload.path).toBe("/subpackages/catalog/pages/detail/index?id=lot_abc%2F01");
    expect(payload.imageUrl).toBe(
      "https://mall.yifulu.example/api/media/lot_abc%2F01/ev_img_01",
    );
  });

  it("builds wholesale product share payload using MOQ price and tier fallback", () => {
    const payload = buildProductSharePayload({
      id: "off_9001",
      scene: "WHOLESALE",
      title: "五层加厚瓦楞打包纸箱",
      unit: "箱",
      minOrderQty: 10,
      tiers: [
        { threshold: 1, unitPriceCents: 1250 },
        { threshold: 10, unitPriceCents: 980 },
        { threshold: 50, unitPriceCents: 850 },
      ],
      imageUrls: ["https://cdn.yifulu.example/box-cover.jpg"],
    });

    expect(payload.title).toBe("【10箱起批 ¥9.80/箱】五层加厚瓦楞打包纸箱");
    expect(payload.path).toBe("/subpackages/catalog/pages/detail/index?id=off_9001");
    expect(payload.imageUrl).toBe("https://cdn.yifulu.example/box-cover.jpg");
  });

  it("builds shop share card payload with encoded merchantId and shop logo", () => {
    const payload = buildShopSharePayload(
      {
        merchantId: "mer_factory_88",
        shopName: "江南包装源头厂",
        logoRef: "ev_logo_1",
      },
      { apiBase: "https://mall.yifulu.example" },
    );

    expect(payload.title).toBe("【聚方好货源头店铺】江南包装源头厂 · 在售好货直供");
    expect(payload.path).toBe("/subpackages/catalog/pages/shop/index?merchantId=mer_factory_88");
    expect(payload.imageUrl).toBe(
      "https://mall.yifulu.example/api/shops/mer_factory_88/logo",
    );
  });

  it("parses wholesale CSV template and Excel TSV pasted text with quoted fields and default images", () => {
    const csvResult = parseWholesaleImportText(WHOLESALE_CSV_TEMPLATE, {
      defaultImageIds: ["ev_default_1"],
    });
    expect(csvResult.parseErrors).toHaveLength(0);
    expect(csvResult.totalDataRows).toBe(2);
    expect(csvResult.rows[0].skuCode).toBe("SKU-2026-001");
    expect(csvResult.rows[0].minOrderQty).toBe(10);
    expect(csvResult.rows[0].purchaseStep).toBe(5);
    expect(csvResult.rows[0].tiers).toEqual([
      { threshold: 1, unitPriceCents: 1250 },
      { threshold: 10, unitPriceCents: 1080 },
      { threshold: 50, unitPriceCents: 950 },
    ]);
    expect(csvResult.rows[0].deliveryMethods).toEqual(["SHIP", "PICKUP"]);
    expect(csvResult.rows[0].images).toEqual(["ev_default_1"]);

    // Excel 复制粘贴（制表符分隔 + 带逗号标题）
    const excelTsv = [
      "skuCode\ttitle\tcategory\tunit\tminOrderQty\tpurchaseStep\ttiers\tdeliveryMethods\tdeliveryFeeYuan\tstock\timages\tdescription\tspuId",
      "TSV-001\t高密气泡膜, 50cm宽\tGENERAL\t卷\t5\t5\t1:25.00;5:22.50\tSHIP\t8.5\t300\tev_img_a|ev_img_b\t缓冲防震包装膜\tSPU-BUBBLE",
    ].join("\r\n");
    const tsvResult = parseWholesaleImportText(excelTsv);
    expect(tsvResult.parseErrors).toHaveLength(0);
    expect(tsvResult.rows).toHaveLength(1);
    expect(tsvResult.rows[0].title).toBe("高密气泡膜, 50cm宽");
    expect(tsvResult.rows[0].deliveryFeeCents).toBe(850);
    expect(tsvResult.rows[0].images).toEqual(["ev_img_a", "ev_img_b"]);
  });

  it("parses clearance CSV template and reports row-level format errors and >50 row cap", () => {
    const clearanceRes = parseClearanceImportText(CLEARANCE_CSV_TEMPLATE, {
      defaultImageIds: ["ev_lot_cover"],
    });
    expect(clearanceRes.parseErrors).toHaveLength(0);
    expect(clearanceRes.totalDataRows).toBe(2);
    expect(clearanceRes.rows[0].saleMode).toBe("PIECE");
    expect(clearanceRes.rows[0].priceCents).toBe(280000);
    expect(clearanceRes.rows[0].assets[0]).toEqual({
      assetRef: "ASSET-FRIDGE-01",
      name: "双门商用不锈钢冷柜",
      quantity: 5,
      unit: "台",
    });
    expect(clearanceRes.rows[0].disclosure.images).toEqual(["ev_lot_cover"]);
    expect(clearanceRes.rows[0].disclosure.condition).toBe("USED_EQUIPMENT");
    expect(clearanceRes.rows[1].saleMode).toBe("TAKE_ALL");
    expect(clearanceRes.rows[1].disclosure.condition).toBe("DISPLAY_SAMPLE");

    // #676 缺省成色应默认合法枚举 USED_EQUIPMENT，非法成色 USED_GOOD/NEAR_NEW 必须报错且不推入有效行
    const defaultCondCsv = [
      "title,category,saleMode,assetRef,assetName,assetQty,assetUnit,priceYuan,negotiable,condition,publicLocation,defects,handoverTerms,afterSalesTerms,deliveryMethods,deliveryFeeYuan,expiresAt,images",
      "缺省成色冷柜,GENERAL,PIECE,ASSET-DEF-01,冷柜,2,台,1800.00,false,,苏州仓库,轻微划痕,现场自提,现状交付,PICKUP,0,2027-06-30T16:00:00Z,ev_1",
    ].join("\n");
    const defaultCondRes = parseClearanceImportText(defaultCondCsv);
    expect(defaultCondRes.parseErrors).toHaveLength(0);
    expect(defaultCondRes.rows).toHaveLength(1);
    expect(defaultCondRes.rows[0].disclosure.condition).toBe("USED_EQUIPMENT");

    const invalidCondCsv = [
      "title,category,saleMode,assetRef,assetName,assetQty,assetUnit,priceYuan,negotiable,condition,publicLocation,defects,handoverTerms,afterSalesTerms,deliveryMethods,deliveryFeeYuan,expiresAt,images",
      "旧枚举冷柜,GENERAL,PIECE,ASSET-BAD-01,冷柜,2,台,1800.00,false,USED_GOOD,苏州仓库,轻微划痕,现场自提,现状交付,PICKUP,0,2027-06-30T16:00:00Z,ev_1",
    ].join("\n");
    const invalidCondRes = parseClearanceImportText(invalidCondCsv);
    expect(invalidCondRes.parseErrors.length).toBeGreaterThanOrEqual(1);
    expect(invalidCondRes.rows).toHaveLength(0);

    // #677 坏行错误定位且绝不静默伪造 ¥1.00 / 默认起批量 / 默认库存
    const badCsv = [
      'skuCode,title,category,unit,minOrderQty,purchaseStep,tiers,deliveryMethods,deliveryFeeYuan,stock,images,description',
      ',缺少SKU的标题,GENERAL,件,1,1,bad_tier,SHIP,0,10,ev_1,说明',
      'SKU-CORRUPT-1YUAN,错格阶梯价误变1元测试纸箱,GENERAL,箱,abc,xyz,1:abc;10:def,SHIP,0,-5,ev_1,测试错格阶梯价',
    ].join("\n");
    const badRes = parseWholesaleImportText(badCsv);
    expect(badRes.parseErrors.length).toBeGreaterThanOrEqual(4);
    expect(badRes.rows).toHaveLength(0);

    const badClearanceCsv = [
      "title,category,saleMode,assetRef,assetName,assetQty,assetUnit,priceYuan,negotiable,condition,publicLocation,defects,handoverTerms,afterSalesTerms,deliveryMethods,deliveryFeeYuan,expiresAt,images",
      "错格清仓行,GENERAL,PIECE,ASSET-CORRUPT-01,错格设备,abc,台,xyz,true,USED_EQUIPMENT,苏州仓库,划痕,自提,无质保,PICKUP,-10,2027-06-30T16:00:00Z,ev_1",
    ].join("\n");
    const badClearanceRes = parseClearanceImportText(badClearanceCsv);
    expect(badClearanceRes.parseErrors.length).toBeGreaterThanOrEqual(2);
    expect(badClearanceRes.rows).toHaveLength(0);

    // 超过 50 行上限提示
    const over50Lines = [
      "skuCode,title,category,unit,minOrderQty,purchaseStep,tiers",
      ...Array.from(
        { length: 51 },
        (_, i) => `SKU-${i + 1},商品${i + 1},GENERAL,件,1,1,1:10.00`,
      ),
    ].join("\n");
    const overRes = parseWholesaleImportText(over50Lines);
    expect(overRes.parseErrors.some((e) => e.message.includes("50"))).toBe(true);

    // RFC-4180 双引号转义校验
    const quotedTable = parseDelimitedTable('a,"hello, ""world""",c\n1,2,3');
    expect(quotedTable).toEqual([
      ["a", 'hello, "world"', "c"],
      ["1", "2", "3"],
    ]);
  });
});
