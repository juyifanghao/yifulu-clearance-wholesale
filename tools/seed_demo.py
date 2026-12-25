#!/usr/bin/env python3
"""聚方好货混合 B2B（批发 + 清仓）演示数据一键种子脚本。

特点：
1. 纯 Python 3 标准库实现，跨平台显式 UTF-8 输出，无第三方依赖（含纯 Python 240x240 PNG 生成）。
2. 严格通过运行中宿主的真实 HTTP API（/api/auth/*、/api/commands/*、/api/wechat/* 等）写入，
   绝不直接读写或篡改 local-database.json。
3. 幂等可重入：重复对同一数据目录执行时自动识别已有账号、类目、商家、网点、商品与样例交易，
   跳过重复创建，不会触发 409/422 冲突。
4. 仓库内不硬编码弱口令；演示账号口令在运行期派生或读取并输出到未入库的凭据文件与终端表格。
"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import struct
import sys
from typing import Any
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zlib

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
DEMO_ASSETS_DIR = ROOT / "tools" / "demo-assets"
_JPEG_B64_CACHE: dict[str, str] = {}

# 7 个受控演示类目（遵循规划基线，排除食品/美妆/医疗器械/3C 等需额外许可品类）
DEMO_CATEGORIES: list[dict[str, Any]] = [
    {"code": "GENERAL", "name": "日用百货", "scenes": ["WHOLESALE", "CLEARANCE"], "sortOrder": 10},
    {"code": "HARDWARE", "name": "五金工具", "scenes": ["WHOLESALE", "CLEARANCE"], "sortOrder": 20},
    {"code": "APPAREL", "name": "服装鞋帽", "scenes": ["WHOLESALE", "CLEARANCE"], "sortOrder": 30},
    {"code": "OFFICE", "name": "办公文具", "scenes": ["WHOLESALE"], "sortOrder": 40},
    {"code": "PACKAGING", "name": "包装耗材", "scenes": ["WHOLESALE"], "sortOrder": 50},
    {"code": "EQUIPMENT", "name": "商用设备", "scenes": ["CLEARANCE"], "sortOrder": 60},
    {"code": "DISPLAY", "name": "展示陈列", "scenes": ["CLEARANCE"], "sortOrder": 70},
]

PLATFORM_ACCOUNTS: list[dict[str, Any]] = [
    {"login": "demo_reviewer", "label": "平台准入与商品审核员", "roles": ["REVIEWER"]},
    {"login": "demo_finance", "label": "平台财务核验员（经办）", "roles": ["FINANCE"]},
    {"login": "demo_finance_checker", "label": "平台财务复核员（双人复核）", "roles": ["FINANCE"]},
    {"login": "demo_support", "label": "平台售后与客服专员", "roles": ["SUPPORT"]},
]

BUYER_ACCOUNTS: list[dict[str, Any]] = [
    {"login": "demo_buyer_shop", "label": "门店采购员（买家）"},
    {"login": "demo_buyer_personal", "label": "个体进货买家"},
]

SUPPLIER_PARTNER_SPEC: dict[str, Any] = {
    "login": "demo_supplier_partner",
    "label": "自营合作代发商（浙北塑业）",
    "supplierName": "浙北塑业合作代发一厂",
    "contactName": "周厂长",
    "contactPhone": "13757106688",
    "note": "聚方好货自营封箱胶带与塑业耗材合作产线，支持订单自动拆单推送与一件代发回传单号",
}

SELLER_SPECS: list[dict[str, Any]] = [
    {
        "key": "self",
        "login": "demo_seller_self",
        "label": "自营卖家主账号",
        "legalName": "聚方好货自营供应链中心",
        "shopName": "聚方好货自营供应链中心",
        "sellerType": "SELF_OPERATED",
        "payeeRef": "demo-payee-yifulu-self",
        "categories": ["GENERAL", "EQUIPMENT", "DISPLAY", "PACKAGING"],
        "intro": "公司自营中心仓直供，覆盖商超陈列设备、商用不锈钢设备与门店高频日用百货，支持快递及三大直营门店免运费自提。",
        "servicePhone": "0571-86801100",
        "pickupAddress": "杭州市上城区解放路168号聚方好货一号总店自提区",
        "pickupPoints": [
            {
                "name": "聚方好货一号总店（城中自提点）",
                "address": "杭州市上城区解放路168号聚方好货大厦一楼自提区",
                "contactPhone": "0571-86801101",
                "businessHours": "08:30-20:30",
            },
            {
                "name": "聚方好货二号直营店（城东自提点）",
                "address": "杭州市上城区九堡商贸城B区28号城东直营仓店",
                "contactPhone": "0571-86801102",
                "businessHours": "08:30-20:30",
            },
            {
                "name": "聚方好货三号直营店（高新自提点）",
                "address": "杭州市滨江区江南大道588号高新直营门市",
                "contactPhone": "0571-86801103",
                "businessHours": "08:30-20:30",
            },
        ],
        "taxPolicy": {
            "supportedInvoiceTypes": ["NORMAL", "SPECIAL"],
            "priceTaxInclusive": True,
            "freightInvoicable": True,
            "issueLeadDays": 3,
        },
    },
    {
        "key": "factory",
        "login": "demo_seller_factory",
        "label": "源头工厂卖家主账号",
        "legalName": "源头精工五金塑包厂",
        "shopName": "源头精工五金塑包厂",
        "sellerType": "FACTORY",
        "payeeRef": "demo-payee-jinggong-factory",
        "categories": ["HARDWARE", "PACKAGING", "APPAREL", "EQUIPMENT"],
        "intro": "自有注塑车间与五金锻造产线，专供餐饮注塑杯、BOPP封箱胶带、铬钒钢工具组套及劳保耗材，整箱阶梯出厂价直发。",
        "servicePhone": "0579-85526600",
        "pickupAddress": "金华义乌市苏溪工业园区精工大道18号厂区发货部",
        "pickupPoints": [],
        "taxPolicy": {
            "supportedInvoiceTypes": ["NORMAL", "SPECIAL"],
            "priceTaxInclusive": True,
            "freightInvoicable": True,
            "issueLeadDays": 3,
        },
    },
    {
        "key": "merchant",
        "login": "demo_seller_merchant",
        "label": "实力商行卖家主账号",
        "legalName": "华南百货文具实力商行",
        "shopName": "华南百货文具实力商行",
        "sellerType": "MERCHANT",
        "payeeRef": "demo-payee-huanan-merchant",
        "categories": ["OFFICE", "GENERAL", "APPAREL"],
        "intro": "大型商业办公耗材与四季工装尾货实力批发商，常备A4复印纸、中性笔及换季断码劳保服装现货。",
        "servicePhone": "020-83395588",
        "pickupAddress": "广州市白云区增槎路百货批发市场C栋105档",
        "pickupPoints": [],
        "taxPolicy": {
            "supportedInvoiceTypes": ["NORMAL"],
            "priceTaxInclusive": True,
            "freightInvoicable": False,
            "issueLeadDays": 5,
        },
    },
]

# 6 个清仓批次（含 12 项资产明细撤场货架包、大宗协商运费设备批次、整批定额折价演示专批）
CLEARANCE_SPECS: list[dict[str, Any]] = [
    {
        "code": "LOT-SELF-RACK-12",
        "sellerKey": "self",
        "title": "门店升级撤场重型双面展示货架与收银台整批包（共12项资产）",
        "category": "DISPLAY",
        "saleMode": "TAKE_ALL",
        "priceCents": 680000,
        "negotiable": True,
        "deliveryMethods": ["SHIP", "PICKUP"],
        "deliveryFeeCents": 20000,
        "condition": "USED_EQUIPMENT",
        "manufactureYear": 2024,
        "publicLocation": "杭州市上城区九堡自营周转仓",
        "defects": "立柱底部有轻微理货车擦痕，层板卡扣齐全无变形，LED灯带与收银台电源测试正常。",
        "handoverTerms": "整批一口价含清单全部12项陈列资产，支持三大直营门店预约调拨自提或同城专车配送。",
        "afterSalesTerms": "清仓整批物资按现场或披露照片现状交接，签收或自提核销时当面清点件数。",
        "photo": "01-display-racks.jpg",
        "extraPhotos": ["08-steel-shelving.jpg"],
        "variant": 1,
        "assets": [
            {"assetRef": "DEMO-RACK-01", "name": "双面中岛主货架（120×90×165cm）", "quantity": 6, "unit": "组"},
            {"assetRef": "DEMO-RACK-02", "name": "双面中岛副货架（120×90×165cm）", "quantity": 12, "unit": "组"},
            {"assetRef": "DEMO-RACK-03", "name": "单面靠墙高货架（120×45×200cm）", "quantity": 8, "unit": "组"},
            {"assetRef": "DEMO-RACK-04", "name": "端头促销展示架（90×45×165cm）", "quantity": 4, "unit": "组"},
            {"assetRef": "DEMO-RACK-05", "name": "双工位钢木组合收银台（180×60cm）", "quantity": 2, "unit": "台"},
            {"assetRef": "DEMO-RACK-06", "name": "镀铬洞洞板五金展示挂钩（20cm）", "quantity": 200, "unit": "支"},
            {"assetRef": "DEMO-RACK-07", "name": "透明亚克力卡扣标价条（120cm）", "quantity": 120, "unit": "根"},
            {"assetRef": "DEMO-RACK-08", "name": "特价堆头折叠展示围栏", "quantity": 4, "unit": "套"},
            {"assetRef": "DEMO-RACK-09", "name": "货架分层加密储物网篮", "quantity": 24, "unit": "个"},
            {"assetRef": "DEMO-RACK-10", "name": "带刹防滑移动理货阶梯车", "quantity": 2, "unit": "辆"},
            {"assetRef": "DEMO-RACK-11", "name": "落地试衣镜及立式中岛挂衣杆", "quantity": 3, "unit": "套"},
            {"assetRef": "DEMO-RACK-12", "name": "货架层板磁吸LED暖白灯带（含变压器）", "quantity": 16, "unit": "条"},
        ],
    },
    {
        "code": "LOT-SELF-WORKBENCH",
        "sellerKey": "self",
        "title": "闲置商用304不锈钢双层操作台与四层置物架整批处置",
        "category": "EQUIPMENT",
        "saleMode": "TAKE_ALL",
        "priceCents": 420000,
        "negotiable": True,
        "deliveryMethods": ["SHIP", "PICKUP"],
        "deliveryFeeCents": 15000,
        "condition": "USED_EQUIPMENT",
        "manufactureYear": 2025,
        "publicLocation": "杭州市上城区解放路一号总店后仓",
        "defects": "台面有正常使用细纹，无凹陷无锈蚀，调节地脚完好。",
        "handoverTerms": "整批共13台套不锈钢设备打包出售，支持门店自提免运费或物流打木架发货。",
        "afterSalesTerms": "按披露清单逐项清点交付，非清单缺件问题不接受单台拆退。",
        "photo": "02-stainless-workbench.jpg",
        "extraPhotos": ["01-display-racks.jpg"],
        "freightPolicy": {
            "mode": "NEGOTIATED_FREIGHT",
            "handlingTerms": "平板/整车专运，卖方核定运费并经买方确认后解锁付款",
        },
        "variant": 2,
        "assets": [
            {"assetRef": "DEMO-EQP-01", "name": "1.8米加厚双层不锈钢平工作台", "quantity": 3, "unit": "台"},
            {"assetRef": "DEMO-EQP-02", "name": "1.5米带后挡水边备料操作台", "quantity": 2, "unit": "台"},
            {"assetRef": "DEMO-EQP-03", "name": "四层重型冲孔不锈钢置物架", "quantity": 6, "unit": "组"},
            {"assetRef": "DEMO-EQP-04", "name": "三层静音万向轮不锈钢周转推车", "quantity": 2, "unit": "辆"},
        ],
    },
    {
        "code": "LOT-MER-JACKET",
        "sellerKey": "merchant",
        "title": "换季纯棉耐磨多口袋劳保工装夹克断码尾货清仓",
        "category": "APPAREL",
        "saleMode": "PIECE",
        "priceCents": 2900,
        "negotiable": True,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1200,
        "condition": "NEW_OVERSTOCK",
        "manufactureYear": 2025,
        "publicLocation": "广州市白云区百货仓",
        "defects": "全新独立塑封库存尾货，尺码以L/XL为主，外箱轻微压痕不影响穿着。",
        "handoverTerms": "支持按件起拍或议价整拿，48小时内仓库打包发出。",
        "afterSalesTerms": "全新尾货签收7日内如有破损开线包退换，断码清仓不因尺码偏好退换。",
        "photo": "03-workwear-jacket.jpg",
        "extraPhotos": ["10-work-gloves.jpg"],
        "variant": 3,
        "assets": [
            {"assetRef": "DEMO-APP-JACKET-01", "name": "深藏青纯棉耐磨工装夹克（L/XL混码）", "quantity": 120, "unit": "件"},
        ],
    },
    {
        "code": "LOT-FAC-WRENCH",
        "sellerKey": "factory",
        "title": "出口尾单铬钒钢镜面两用梅花开口扳手12件套库存清仓",
        "category": "HARDWARE",
        "saleMode": "PIECE",
        "priceCents": 3600,
        "negotiable": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1000,
        "condition": "NEW_OVERSTOCK",
        "manufactureYear": 2025,
        "publicLocation": "义乌市苏溪精工产线成品库",
        "defects": "外贸中性英文纸盒包装改版余单，工具本体全新防锈油封完好。",
        "handoverTerms": "一口价按套直发，含8mm-24mm共12支常用规格及牛津布卷袋。",
        "afterSalesTerms": "工业级CR-V锻造，签收核验如有缺支或断裂由工厂补发。",
        "photo": "04-wrench-set.jpg",
        "extraPhotos": ["09-socket-toolkit.jpg"],
        "variant": 4,
        "assets": [
            {"assetRef": "DEMO-HDW-WRENCH-12", "name": "8-24mm铬钒钢两用扳手12件套（含卷袋）", "quantity": 85, "unit": "套"},
        ],
    },
    {
        "code": "LOT-FAC-RACK-BULK",
        "sellerKey": "factory",
        "title": "工业厂房搬迁重型高位横梁仓储货架设备清仓（按组拆售·大宗协商运费）",
        "category": "EQUIPMENT",
        "saleMode": "PIECE",
        "priceCents": 125000,
        "negotiable": True,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 0,
        "condition": "USED_EQUIPMENT",
        "manufactureYear": 2024,
        "publicLocation": "金华义乌市苏溪精工产线大件周转仓",
        "defects": "横梁立柱有正常叉车作业掉漆与轻微磕碰，主体承重结构完好无焊裂，出库前提供装车复核照片。",
        "handoverTerms": "平板/整车专运发货，下单锁库存后由卖方核定运费与装卸条款，买方确认运费后解锁付款。",
        "afterSalesTerms": "大宗二手仓储设备按披露现状整组交付，签收前当场清点立柱横梁及安全销件数。",
        "photo": "08-steel-shelving.jpg",
        "extraPhotos": ["01-display-racks.jpg"],
        "freightPolicy": {
            "mode": "NEGOTIATED_FREIGHT",
            "handlingTerms": "平板/整车专运，卖方核定运费并经买方确认后解锁付款",
        },
        "variant": 5,
        "assets": [
            {
                "assetRef": "DEMO-BULK-RACK-01",
                "name": "重型高位横梁仓储货架（2700×1000×4000mm·三层含层网）",
                "quantity": 12,
                "unit": "组",
            },
        ],
    },
    {
        "code": "LOT-SELF-RACK-COMP",
        "sellerKey": "self",
        "title": "连锁门店撤场展示货架整批 20 组（含层板与挂钩·整批清仓）",
        "category": "DISPLAY",
        "saleMode": "TAKE_ALL",
        "priceCents": 580000,
        "negotiable": True,
        "deliveryMethods": ["SHIP", "PICKUP"],
        "deliveryFeeCents": 15000,
        "condition": "USED_EQUIPMENT",
        "manufactureYear": 2024,
        "publicLocation": "杭州市上城区九堡自营周转仓二区",
        "defects": "部分层板边角有撤场搬运轻度擦痕，立柱承重结构完整，随批附赠备用卡扣与防滑脚垫。",
        "handoverTerms": "整批共20组展示货架及配套挂钩打包交接，专车配送至门店后仓或预约自提。",
        "afterSalesTerms": "清仓整批物资支持局部运输受损定额折价协商赔偿（保留整批不退货）。",
        "photo": "01-display-racks.jpg",
        "extraPhotos": ["08-steel-shelving.jpg"],
        "variant": 6,
        "assets": [
            {
                "assetRef": "DEMO-COMP-RACK-20",
                "name": "连锁门店双面钢木展示货架（120×80×165cm·含层板挂钩）",
                "quantity": 20,
                "unit": "组",
            },
        ],
    },
]

# 批发商品（含 2 组多规格同 SPU 兄弟 SKU + 1 组同店显式混批策略 + 1 款自营一件代发 + 双层包装换算 + 拿样 + 一件起购 + 多模运费）
WHOLESALE_SPECS: list[dict[str, Any]] = [
    {
        "sellerKey": "factory",
        "spuId": "spu-pp-cup",
        "skuCode": "SKU-CUP-500",
        "title": "加厚高透PP注塑奶茶饮品杯 500ml（90口径·500只/箱）",
        "category": "PACKAGING",
        "unit": "箱",
        "baseUnit": "只",
        "unitsPerPackage": 500,
        "minOrderQty": 5,
        "purchaseStep": 5,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 6800},
            {"threshold": 20, "unitPriceCents": 6200},
            {"threshold": 50, "unitPriceCents": 5600},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1500,
        "description": "食品接触级全新PP原料注塑成型，杯身挺括耐冷热（-10℃~110℃），90mm通用口径适配封口膜与防漏杯盖，整箱500只防尘袋装。",
        "specs": {
            "材质工艺": "食品接触级全新PP注塑",
            "规格尺寸": "500ml·90口径通用杯型",
            "包装方式": "500只/箱·防尘袋整箱装",
            "质保发货": "48小时发车·运输破损补发",
        },
        "stock": 600,
        "photo": "05-pp-cups.jpg",
        "extraPhotos": ["06-packing-tape.jpg"],
        "variant": 1,
    },
    {
        "sellerKey": "factory",
        "spuId": "spu-pp-cup",
        "skuCode": "SKU-CUP-700",
        "title": "加厚高透PP注塑奶茶饮品杯 700ml（90口径·500只/箱）",
        "category": "PACKAGING",
        "unit": "箱",
        "baseUnit": "只",
        "unitsPerPackage": 500,
        "sampleUnitPriceCents": 9500,
        "maxSampleQty": 2,
        "minOrderQty": 5,
        "purchaseStep": 5,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 7600},
            {"threshold": 20, "unitPriceCents": 6900},
            {"threshold": 50, "unitPriceCents": 6300},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1500,
        "freightPolicy": {
            "mode": "FREIGHT_COLLECT",
            "estimatedMinCents": 4000,
            "estimatedMaxCents": 8000,
            "logisticsNote": "安能/德邦快运专线到付，卸货后线下付给承运物流商",
        },
        "description": "大容量700ml水果茶/柠檬茶主力杯型，高透磨砂质感可选，90mm通用口径与500ml共用杯盖，整箱500只原厂直发，支持专线到付与拿样试杯。",
        "specs": {
            "材质工艺": "食品接触级全新PP高透料",
            "规格尺寸": "700ml·90口径大容量杯型",
            "包装方式": "500只/箱·加厚瓦楞外箱",
            "质保发货": "48小时专线到付·支持拿样",
        },
        "stock": 500,
        "photo": "05-pp-cups.jpg",
        "extraPhotos": ["06-packing-tape.jpg"],
        "variant": 2,
    },
    {
        "sellerKey": "factory",
        "spuId": "spu-bopp-tape",
        "skuCode": "SKU-TAPE-45",
        "title": "高粘加厚BOPP透明封箱胶带 45mm×100y（72卷/箱）",
        "category": "PACKAGING",
        "unit": "箱",
        "baseUnit": "卷",
        "unitsPerPackage": 72,
        "minOrderQty": 6,
        "purchaseStep": 2,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 14800},
            {"threshold": 10, "unitPriceCents": 13800},
            {"threshold": 30, "unitPriceCents": 12900},
        ],
        "useMixed": True,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1200,
        "description": "52μ高初粘压敏胶涂布，抗拉不断裂，适合电商仓配与门店打包；与60mm规格共享同店满10箱混批豁免单规格起批量。",
        "specs": {
            "材质工艺": "52μ高初粘BOPP压敏胶",
            "规格尺寸": "45mm宽×100码足米",
            "包装方式": "72卷/箱·支持同店10箱混批",
            "质保发货": "现货当日发出·断胶包换",
        },
        "stock": 400,
        "photo": "06-packing-tape.jpg",
        "variant": 3,
    },
    {
        "sellerKey": "factory",
        "spuId": "spu-bopp-tape",
        "skuCode": "SKU-TAPE-60",
        "title": "高粘加厚BOPP透明封箱胶带 60mm×100y（54卷/箱）",
        "category": "PACKAGING",
        "unit": "箱",
        "baseUnit": "卷",
        "unitsPerPackage": 54,
        "minOrderQty": 6,
        "purchaseStep": 2,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 15600},
            {"threshold": 10, "unitPriceCents": 14500},
            {"threshold": 30, "unitPriceCents": 13500},
        ],
        "useMixed": True,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1200,
        "description": "60mm加宽重型封箱规格，重货五层瓦楞纸箱一次封牢；支持与45mm规格同店混批满10箱起订。",
        "specs": {
            "材质工艺": "52μ重型加宽BOPP胶膜",
            "规格尺寸": "60mm宽×100码足米",
            "包装方式": "54卷/箱·支持同店10箱混批",
            "质保发货": "现货当日发出·重箱封口专用",
        },
        "stock": 400,
        "photo": "06-packing-tape.jpg",
        "variant": 4,
    },
    {
        "sellerKey": "self",
        "spuId": "spu-storage-bin",
        "skuCode": "SKU-BIN-60L",
        "title": "聚方好货自营加厚HDPE带盖物流周转收纳箱 60L（工业蓝）",
        "category": "GENERAL",
        "unit": "只",
        "minOrderQty": 10,
        "purchaseStep": 5,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 2800},
            {"threshold": 50, "unitPriceCents": 2450},
            {"threshold": 200, "unitPriceCents": 2100},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP", "PICKUP"],
        "deliveryFeeCents": 1000,
        "description": "全新高密度HDPE抗冲击材质，底部网格加强筋承重60kg，空箱可套叠、满箱可堆码，支持快递物流及三大直营门店免运费自提。",
        "specs": {
            "材质工艺": "全新抗冲击高密度HDPE",
            "规格尺寸": "60L（600×400×340mm）",
            "包装方式": "嵌套堆码发货·工业蓝连体盖",
            "质保发货": "24小时仓发·三直营店免运费自提",
        },
        "stock": 800,
        "photo": "07-storage-bin.jpg",
        "extraPhotos": ["08-steel-shelving.jpg"],
        "variant": 1,
    },
    {
        "sellerKey": "self",
        "spuId": "spu-boltless-shelf",
        "skuCode": "SKU-SHELF-4T",
        "title": "聚方好货自营卡扣式轻型四层钢制仓储货架（单层承重200kg）",
        "category": "GENERAL",
        "unit": "组",
        "minOrderQty": 2,
        "purchaseStep": 1,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 16800},
            {"threshold": 10, "unitPriceCents": 15200},
            {"threshold": 30, "unitPriceCents": 13900},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP", "PICKUP"],
        "deliveryFeeCents": 1800,
        "description": "免螺丝蝴蝶孔卡扣结构，单人10分钟快速组装，层高自由调节，适合门店后仓、便利店库房及办公室档案收纳，支持三大门店自提。",
        "specs": {
            "材质工艺": "冷轧碳钢静电喷塑防锈",
            "规格尺寸": "120×40×180cm·四层哑光白",
            "包装方式": "拆装纸箱打包·免螺丝卡扣",
            "质保发货": "三年结构质保·三直营店可自提",
        },
        "stock": 180,
        "photo": "08-steel-shelving.jpg",
        "extraPhotos": ["07-storage-bin.jpg"],
        "variant": 2,
    },
    {
        "sellerKey": "factory",
        "spuId": "spu-driver-socket",
        "skuCode": "SKU-TOOL-38",
        "title": "工业级铬钒钢棘轮螺丝刀与六角套筒组套（38件吹塑盒装）",
        "category": "HARDWARE",
        "unit": "套",
        "sampleUnitPriceCents": 6500,
        "maxSampleQty": 2,
        "minOrderQty": 1,
        "purchaseStep": 1,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 5200},
            {"threshold": 20, "unitPriceCents": 4600},
            {"threshold": 100, "unitPriceCents": 4100},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1000,
        "freightPolicy": {
            "mode": "PER_UNIT",
            "firstUnits": 2,
            "firstFeeCents": 1000,
            "nextUnits": 3,
            "nextFeeCents": 400,
        },
        "description": "CR-V铬钒合金钢热处理，72齿双向快脱棘轮扳手配强磁批头，支持1套起购与拿样试单，按件阶梯运费，门店物业维保与五金门市常备畅销款。",
        "specs": {
            "材质工艺": "CR-V铬钒合金钢热处理",
            "规格尺寸": "38件72齿双向棘轮套筒组",
            "包装方式": "防摔吹塑手提工具箱",
            "质保发货": "支持1套起购与拿样·48小时发货",
        },
        "stock": 500,
        "photo": "09-socket-toolkit.jpg",
        "extraPhotos": ["04-wrench-set.jpg"],
        "variant": 1,
    },
    {
        "sellerKey": "factory",
        "spuId": "spu-work-gloves",
        "skuCode": "SKU-GLOVE-12",
        "title": "加密棉纱点塑防滑耐磨搬运劳保手套（12双/打）",
        "category": "APPAREL",
        "unit": "打",
        "baseUnit": "双",
        "unitsPerPackage": 12,
        "sampleUnitPriceCents": 2600,
        "maxSampleQty": 3,
        "minOrderQty": 10,
        "purchaseStep": 10,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 1950},
            {"threshold": 50, "unitPriceCents": 1700},
            {"threshold": 200, "unitPriceCents": 1500},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 800,
        "description": "750g/打加密纯棉线针织，掌心PVC颗粒防滑点塑，透气吸汗抓握稳固，适合仓储装卸、五金装配及日常门店理货，支持拿样试戴。",
        "specs": {
            "材质工艺": "750g加密棉纱+PVC防滑点塑",
            "规格尺寸": "均码加长护腕（全长24cm）",
            "包装方式": "12双/打·独立捆扎防潮袋",
            "质保发货": "原厂现货直发·支持拿样试戴",
        },
        "stock": 1000,
        "photo": "10-work-gloves.jpg",
        "variant": 1,
    },
    {
        "sellerKey": "merchant",
        "spuId": "spu-office-paper",
        "skuCode": "SKU-A4-70G",
        "title": "高白度70g无尘双面A4商业办公复印纸（500张×8包/整箱）",
        "category": "OFFICE",
        "unit": "箱",
        "baseUnit": "包",
        "unitsPerPackage": 8,
        "minOrderQty": 5,
        "purchaseStep": 5,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 11800},
            {"threshold": 20, "unitPriceCents": 11200},
            {"threshold": 100, "unitPriceCents": 10600},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1500,
        "freightPolicy": {
            "mode": "BY_WEIGHT",
            "unitGrossWeightGrams": 16000,
            "firstWeightGrams": 20000,
            "firstFeeCents": 2200,
            "stepWeightGrams": 10000,
            "stepFeeCents": 800,
        },
        "description": "原生木浆静电防卡纸裁切，兼容激光/喷墨打印与高速双面复印，整箱8包共4000张防潮箱装，按箱毛重16kg阶梯计费。",
        "specs": {
            "材质工艺": "100%原生木浆防静电裁切",
            "规格尺寸": "A4（210×297mm）·70g高白",
            "包装方式": "500张×8包/箱·防潮瓦楞箱",
            "质保发货": "48小时快运直发·支持开普票",
        },
        "stock": 600,
        "photo": "11-copy-paper.jpg",
        "extraPhotos": ["12-gel-pens.jpg"],
        "variant": 1,
    },
    {
        "sellerKey": "merchant",
        "spuId": "spu-gel-pen",
        "skuCode": "SKU-PEN-05-BLK",
        "title": "顺滑速干0.5mm子弹头按动中性签字笔（黑色·12支/盒）",
        "category": "OFFICE",
        "unit": "盒",
        "baseUnit": "支",
        "unitsPerPackage": 12,
        "sampleUnitPriceCents": 1280,
        "maxSampleQty": 5,
        "minOrderQty": 1,
        "purchaseStep": 1,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 980},
            {"threshold": 50, "unitPriceCents": 850},
            {"threshold": 200, "unitPriceCents": 720},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 0,
        "freightPolicy": {
            "mode": "FREE",
        },
        "description": "碳化钨球珠不断墨，软胶防滑握杆，全国包邮且支持1盒起购与拿样试写，门店收银签单与企业日常办公高频耗材。",
        "specs": {
            "材质工艺": "碳化钨0.5mm球珠+软胶握杆",
            "规格尺寸": "全长145mm·黑色速干油墨",
            "包装方式": "12支/盒·独立展示彩盒",
            "质保发货": "全国包邮·1盒起购支持拿样",
        },
        "stock": 1200,
        "photo": "12-gel-pens.jpg",
        "extraPhotos": ["11-copy-paper.jpg"],
        "variant": 2,
    },
    {
        "sellerKey": "self",
        "spuId": "spu-self-tape-drop",
        "skuCode": "SKU-TAPE-SELF-DROP",
        "title": "聚方好货自营定制印字高粘BOPP封箱胶带 48mm×100y（合作产线直发）",
        "category": "PACKAGING",
        "unit": "箱",
        "baseUnit": "卷",
        "unitsPerPackage": 60,
        "minOrderQty": 4,
        "purchaseStep": 2,
        "tiers": [
            {"threshold": 1, "unitPriceCents": 14600},
            {"threshold": 10, "unitPriceCents": 13600},
            {"threshold": 30, "unitPriceCents": 12800},
        ],
        "useMixed": False,
        "deliveryMethods": ["SHIP"],
        "deliveryFeeCents": 1200,
        "description": "聚方好货自营品质监制，由浙北塑业合作产线整箱一件代发，支持自营统一开具电子发票。",
        "specs": {
            "材质工艺": "自营监制52μ印字BOPP膜",
            "规格尺寸": "48mm宽×100码足米",
            "包装方式": "60卷/箱·合作产线原箱代发",
            "质保发货": "下单自动拆单派发·自营统一开票",
        },
        "stock": 300,
        "photo": "06-packing-tape.jpg",
        "fulfillmentMode": "SUPPLIER_DROPSHIP",
        "supplierSkuCode": "ZB-BOPP-48",
        "supplierCostCents": 11800,
        "variant": 2,
    },
]


def derive_demo_password(seed_secret: str, login: str) -> str:
    """基于运行期管理员密钥派生 18 位本地演示口令，不在代码库保存明文固定口令。"""
    digest = hmac.new(
        seed_secret.encode("utf-8"),
        f"yifulu-d7-demo-account:{login}".encode("utf-8"),
        hashlib.sha256,
    ).digest()
    token = base64.urlsafe_b64encode(digest[:12]).decode("ascii").rstrip("=")
    return f"YfDemo!{token[:12]}"


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def generate_demo_png_base64(category: str, variant: int = 1) -> str:
    """使用纯标准库生成清晰的 240x240 彩色几何产品缩略图（无 Pillow 依赖）。"""
    width, height = 240, 240
    palettes: dict[str, tuple[tuple[int, int, int], tuple[int, int, int], tuple[int, int, int]]] = {
        "GENERAL": ((26, 95, 180), (232, 243, 255), (255, 163, 72)),
        "HARDWARE": ((46, 64, 83), (235, 239, 244), (245, 176, 65)),
        "APPAREL": ((142, 68, 173), (246, 236, 252), (241, 148, 138)),
        "OFFICE": ((20, 143, 119), (232, 248, 245), (84, 153, 199)),
        "PACKAGING": ((211, 84, 0), (254, 242, 231), (243, 156, 18)),
        "EQUIPMENT": ((52, 73, 94), (236, 240, 241), (41, 128, 185)),
        "DISPLAY": ((183, 28, 28), (253, 237, 236), (255, 179, 0)),
        "QUALIFICATION": ((30, 100, 70), (236, 249, 242), (212, 172, 13)),
        "AFTERSALES": ((169, 50, 38), (253, 237, 236), (230, 126, 34)),
        "LOGO": ((230, 81, 0), (255, 245, 235), (33, 150, 243)),
    }
    primary, bg_light, accent = palettes.get(category, palettes["GENERAL"])
    # 轻微按 variant 偏移强调色，确保同品类多 SKU 图像哈希唯一且视觉可区分
    shift = ((variant - 1) * 22) % 66
    accent = (
        min(255, max(20, accent[0] - shift // 2)),
        min(255, max(20, (accent[1] + shift) % 240)),
        min(255, max(20, (accent[2] + shift * 2) % 240)),
    )

    buf = bytearray((width * 3 + 1) * height)
    stride = width * 3 + 1

    # 1. 背景柔和渐变 + 外框卡片
    for y in range(height):
        row_off = y * stride
        buf[row_off] = 0
        ratio = y / (height - 1)
        br = int(bg_light[0] * (1 - 0.12 * ratio) + primary[0] * (0.12 * ratio))
        bg = int(bg_light[1] * (1 - 0.12 * ratio) + primary[1] * (0.12 * ratio))
        bb = int(bg_light[2] * (1 - 0.12 * ratio) + primary[2] * (0.12 * ratio))
        px_off = row_off + 1
        for x in range(width):
            if x < 10 or x >= width - 10 or y < 10 or y >= height - 10:
                buf[px_off] = primary[0]
                buf[px_off + 1] = primary[1]
                buf[px_off + 2] = primary[2]
            elif 18 <= x < width - 18 and 18 <= y < 54:
                buf[px_off] = primary[0]
                buf[px_off + 1] = primary[1]
                buf[px_off + 2] = primary[2]
            elif 18 <= x < width - 18 and height - 34 <= y < height - 18:
                buf[px_off] = accent[0]
                buf[px_off + 1] = accent[1]
                buf[px_off + 2] = accent[2]
            else:
                buf[px_off] = br
                buf[px_off + 1] = bg
                buf[px_off + 2] = bb
            px_off += 3

    def fill_rect(x0: int, y0: int, x1: int, y1: int, color: tuple[int, int, int]) -> None:
        cx0, cy0 = max(0, x0), max(0, y0)
        cx1, cy1 = min(width, x1), min(height, y1)
        r, g, b = color
        for yy in range(cy0, cy1):
            base = yy * stride + 1 + cx0 * 3
            for _ in range(cx0, cx1):
                buf[base] = r
                buf[base + 1] = g
                buf[base + 2] = b
                base += 3

    # 顶部圆点装饰表示规格序号
    for idx in range(min(4, max(1, variant))):
        fill_rect(28 + idx * 18, 30, 38 + idx * 18, 42, accent)

    white = (255, 255, 255)
    # 2. 按品类绘制几何产品剪影
    if category == "DISPLAY":
        # 多层商超货架剪影
        fill_rect(52, 70, 62, 190, primary)
        fill_rect(178, 70, 188, 190, primary)
        for sy in (84, 118, 152, 182):
            fill_rect(52, sy, 188, sy + 8, primary)
        fill_rect(72, 96, 108, 118, accent)
        fill_rect(122, 96, 166, 118, accent)
        fill_rect(70, 130, 130, 152, accent)
    elif category == "EQUIPMENT":
        # 商用不锈钢双层操作台
        fill_rect(44, 86, 196, 100, primary)
        fill_rect(44, 76, 196, 84, accent)
        fill_rect(54, 100, 66, 188, primary)
        fill_rect(174, 100, 186, 188, primary)
        fill_rect(54, 148, 186, 158, primary)
    elif category == "PACKAGING":
        if variant in (1, 2):
            # 注塑奶茶杯剪影
            fill_rect(74, 76, 166, 88, accent)
            for yy in range(88, 186):
                shrink = (yy - 88) // 8
                fill_rect(82 + shrink, yy, 158 - shrink, yy + 1, primary)
            fill_rect(96, 116, 144, 142, white)
        else:
            # 封箱胶带卷剪影
            fill_rect(68, 76, 172, 180, primary)
            fill_rect(94, 102, 146, 154, bg_light)
            fill_rect(146, 140, 190, 156, accent)
    elif category == "HARDWARE":
        # 工具箱与扳手条纹
        fill_rect(54, 92, 186, 182, primary)
        fill_rect(92, 74, 148, 92, accent)
        fill_rect(104, 82, 136, 92, bg_light)
        fill_rect(54, 128, 186, 138, accent)
        fill_rect(110, 122, 130, 146, white)
    elif category == "APPAREL":
        # 工装夹克 / 劳保织物剪影
        fill_rect(82, 76, 158, 184, primary)
        fill_rect(54, 84, 82, 142, primary)
        fill_rect(158, 84, 186, 142, primary)
        fill_rect(106, 76, 134, 94, bg_light)
        fill_rect(117, 94, 123, 184, accent)
        fill_rect(90, 124, 108, 144, accent)
        fill_rect(132, 124, 150, 144, accent)
    elif category == "OFFICE":
        # A4纸箱 / 文具页剪影
        fill_rect(68, 72, 172, 186, white)
        fill_rect(68, 72, 172, 82, primary)
        fill_rect(68, 178, 172, 186, primary)
        fill_rect(68, 72, 76, 186, primary)
        fill_rect(164, 72, 172, 186, primary)
        for ly in (98, 118, 138, 158):
            fill_rect(86, ly, 154, ly + 7, accent if ly == 98 else primary)
    else:
        # 周转箱 / 通用立方货箱
        fill_rect(52, 84, 188, 102, accent)
        fill_rect(60, 102, 180, 182, primary)
        fill_rect(98, 120, 142, 134, white)
        fill_rect(76, 148, 164, 164, accent)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    compressed = zlib.compress(bytes(buf), level=6)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", compressed)
        + _png_chunk(b"IEND", b"")
    )
    return base64.b64encode(png_bytes).decode("ascii")


def load_demo_jpeg_base64(filename: str) -> str:
    """读取 tools/demo-assets 下的 560x560 高清棚拍商品 JPEG 并缓存 Base64。"""
    cached = _JPEG_B64_CACHE.get(filename)
    if cached:
        return cached
    asset_path = DEMO_ASSETS_DIR / filename
    if not asset_path.is_file():
        raise FileNotFoundError(f"缺少演示棚拍商品图文件: {asset_path}")
    raw = asset_path.read_bytes()
    if len(raw) <= 20_000 or not raw.startswith(b"\xff\xd8\xff"):
        raise ValueError(f"商品图 {asset_path} 不是大于 20KB 的有效 JPEG (bytes={len(raw)})")
    encoded = base64.b64encode(raw).decode("ascii")
    _JPEG_B64_CACHE[filename] = encoded
    return encoded


class DemoApiClient:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        token: str | None = None,
        idem_key: str | None = None,
        expected: int | tuple[int, ...] = 200,
    ) -> tuple[int, Any]:
        headers: dict[str, str] = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if idem_key:
            headers["Idempotency-Key"] = idem_key
        raw: bytes | None = None
        if payload is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(self.base_url + path, data=raw, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                status = resp.status
                body = resp.read()
        except urllib.error.HTTPError as exc:
            status = exc.code
            body = exc.read()
        allowed = (expected,) if isinstance(expected, int) else expected
        if status not in allowed:
            preview = body[:800].decode("utf-8", errors="replace")
            raise RuntimeError(f"{method} {path} 期望状态 {allowed}，实际 {status}: {preview}")
        if not body:
            return status, None
        parsed = json.loads(body.decode("utf-8"))
        return status, parsed.get("data", parsed) if isinstance(parsed, dict) else parsed

    def cmd(
        self,
        command: str,
        payload: dict[str, Any],
        token: str,
        idem_key: str | None = None,
    ) -> Any:
        _, data = self.request(
            "POST",
            f"/api/commands/{command}",
            payload=payload,
            token=token,
            idem_key=idem_key or uuid.uuid4().hex,
            expected=200,
        )
        return data

    def query_items(
        self,
        view: str,
        token: str,
        scope: str = "buyer",
        merchant_id: str = "",
        supplier_id: str = "",
        state: str = "",
    ) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        cursor = ""
        while True:
            params: dict[str, str] = {
                "view": view,
                "scope": scope,
                "merchantId": merchant_id,
                "state": state,
                "cursor": cursor,
            }
            if supplier_id:
                params["supplierId"] = supplier_id
            qs = urllib.parse.urlencode(params)
            _, page = self.request("GET", f"/api/query?{qs}", token=token)
            batch = page.get("items", []) if isinstance(page, dict) else []
            items.extend(batch)
            next_cursor = page.get("nextCursor") if isinstance(page, dict) else None
            if not next_cursor:
                break
            cursor = str(next_cursor)
        return items

    def upload_png(self, token: str, purpose: str, category: str, variant: int = 1) -> str:
        res = self.cmd(
            "evidence.upload",
            {
                "mediaType": "image/png",
                "base64": generate_demo_png_base64(category, variant),
                "purpose": purpose,
            },
            token=token,
        )
        return str(res["id"])

    def upload_studio_jpeg(self, token: str, filename: str, seller_key: str) -> str:
        res = self.cmd(
            "evidence.upload",
            {
                "mediaType": "image/jpeg",
                "base64": load_demo_jpeg_base64(filename),
                "purpose": "PRODUCT",
            },
            token=token,
            idem_key=f"seed-studio-jpg-{seller_key}-{filename}",
        )
        return str(res["id"])


def ensure_account(
    client: DemoApiClient,
    login: str,
    password: str,
) -> dict[str, Any]:
    """幂等注册或登录账号，单次调用避免触发 /api/auth 速率限制。"""
    status, data = client.request(
        "POST",
        "/api/auth/register",
        {"login": login, "password": password},
        expected=(200, 422),
    )
    if status == 200:
        return {"login": login, "password": password, "userId": data["userId"], "token": data["token"], "created": True}
    code = data.get("code", "") if isinstance(data, dict) else ""
    if code != "LOGIN_ALREADY_EXISTS":
        raise RuntimeError(f"注册账号 {login} 失败: {data}")
    _, login_data = client.request(
        "POST",
        "/api/auth/login",
        {"login": login, "password": password},
        expected=200,
    )
    return {
        "login": login,
        "password": password,
        "userId": login_data["userId"],
        "token": login_data["token"],
        "created": False,
    }


def preview_and_place_order(
    client: DemoApiClient,
    token: str,
    checkout_payload: dict[str, Any],
    *,
    purchase_purpose: str | None = None,
    disclosure_acknowledged: bool | None = None,
) -> dict[str, Any]:
    preview = client.cmd("checkout.preview", checkout_payload, token)
    place_payload: dict[str, Any] = {
        **checkout_payload,
        "expectedTotalCents": int(preview["totalCents"]),
        "expectedPreviewId": str(preview["id"]),
    }
    if purchase_purpose is not None:
        place_payload["purchasePurpose"] = purchase_purpose
    if disclosure_acknowledged is not None:
        place_payload["disclosureAcknowledged"] = disclosure_acknowledged
    return client.cmd("order.place", place_payload, token)


def pay_order_for_demo(
    client: DemoApiClient,
    order_id: str,
    buyer_token: str,
    finance_token: str,
    simulator_enabled: bool,
) -> dict[str, Any]:
    """优先走真实 WechatPaymentCases + 模拟器对账入账；若外部宿主未开启模拟器则回退 TEST 核验。"""
    if simulator_enabled:
        payment = client.cmd("payment.create", {"orderId": order_id, "channel": "WECHAT"}, buyer_token)
        client.request("POST", "/api/wechat/prepay", {"paymentId": payment["id"]}, token=buyer_token)
        client.request(
            "POST",
            "/api/wechat/simulator/pay",
            {"paymentId": payment["id"], "outcome": "SUCCESS"},
            token=buyer_token,
        )
        return {"channel": "WECHAT_SIMULATOR", "paymentId": payment["id"]}
    payment = client.cmd("payment.create", {"orderId": order_id, "channel": "TEST"}, buyer_token)
    client.cmd(
        "payment.testConfirm",
        {
            "paymentId": payment["id"],
            "amountCents": payment["amountCents"],
            "payeeRef": payment["payeeRef"],
            "providerTradeNo": f"DEMO-TEST-{order_id}",
        },
        finance_token,
    )
    return {"channel": "TEST", "paymentId": payment["id"]}


def find_seeded_paid_order(
    orders: list[dict[str, Any]],
    *,
    listing_id: str,
    delivery_method: str | None = None,
) -> dict[str, Any] | None:
    """定位已存在的单商品已付款演示订单，避免误命中未付款对公转账单或双行混批单。"""
    for order in orders:
        if order.get("paymentState") != "PAID":
            continue
        if order.get("state") in {"CANCELLED", "PAYMENT_EXCEPTION"}:
            continue
        if delivery_method is not None and order.get("delivery", {}).get("method") != delivery_method:
            continue
        lines = order.get("lines", [])
        if len(lines) == 1 and lines[0].get("listingId") == listing_id:
            return order
    return None


def find_seeded_active_order(
    orders: list[dict[str, Any]],
    *,
    listing_id: str,
    delivery_method: str | None = None,
) -> dict[str, Any] | None:
    """定位已存在的单商品有效演示订单（含待核定/待确认运费等非取消态订单），保证幂等重跑不重复锁单。"""
    for order in orders:
        if order.get("state") in {"CANCELLED", "PAYMENT_EXCEPTION"}:
            continue
        if delivery_method is not None and order.get("delivery", {}).get("method") != delivery_method:
            continue
        lines = order.get("lines", [])
        if len(lines) == 1 and lines[0].get("listingId") == listing_id:
            return order
    return None


def tax_policy_matches(current: dict[str, Any] | None, desired: dict[str, Any]) -> bool:
    """对比当前商家税票政策与目标配置是否完全一致（用于幂等跳过）。"""
    if not isinstance(current, dict):
        return False
    return (
        set(current.get("supportedInvoiceTypes") or []) == set(desired.get("supportedInvoiceTypes") or [])
        and bool(current.get("priceTaxInclusive")) is bool(desired.get("priceTaxInclusive"))
        and bool(current.get("freightInvoicable")) is bool(desired.get("freightInvoicable"))
        and int(current.get("issueLeadDays", -1)) == int(desired.get("issueLeadDays", -2))
    )


_FREIGHT_POLICY_INT_FIELDS = (
    "fixedFeeCents",
    "firstUnits",
    "firstFeeCents",
    "nextUnits",
    "nextFeeCents",
    "unitGrossWeightGrams",
    "firstWeightGrams",
    "stepWeightGrams",
    "stepFeeCents",
    "estimatedMinCents",
    "estimatedMaxCents",
)
_FREIGHT_POLICY_TEXT_FIELDS = ("logisticsNote", "handlingTerms")


def freight_policy_matches(current: dict[str, Any] | None, desired: dict[str, Any]) -> bool:
    """对比当前商品级运费策略与目标配置是否完全一致（用于幂等跳过，避免无谓递增店铺版本）。"""
    if not isinstance(current, dict):
        return False
    if str(current.get("mode") or "") != str(desired.get("mode") or ""):
        return False
    for field in _FREIGHT_POLICY_INT_FIELDS:
        cur_val = current.get(field)
        des_val = desired.get(field)
        if (cur_val is None) != (des_val is None):
            return False
        if cur_val is not None and int(cur_val) != int(des_val):
            return False
    for field in _FREIGHT_POLICY_TEXT_FIELDS:
        if str(current.get(field) or "") != str(desired.get(field) or ""):
            return False
    return True


def seed_demo(
    base_url: str,
    admin_login: str,
    admin_password: str,
    credentials_out: Path | None = None,
    quiet: bool = False,
) -> dict[str, Any]:
    if not admin_password or len(admin_password) < 12:
        raise SystemExit("管理员密码 (--admin-password 或 BOOTSTRAP_ADMIN_PASSWORD) 长度须不少于 12 位")

    client = DemoApiClient(base_url)
    _, health = client.request("GET", "/api/health")
    if health.get("liveMode"):
        raise SystemExit("拒绝向 LIVE_MODE=true 生产宿主写入演示种子数据")
    simulator_enabled = bool(health.get("wechatPaySimulator"))

    # 读取已有凭据文件（若存在），确保重跑时口令完全一致
    saved_passwords: dict[str, str] = {}
    if credentials_out and credentials_out.is_file():
        try:
            existing_doc = json.loads(credentials_out.read_text(encoding="utf-8"))
            for acc in existing_doc.get("accounts", []):
                if acc.get("login") and acc.get("password"):
                    saved_passwords[str(acc["login"])] = str(acc["password"])
        except Exception:
            saved_passwords = {}

    def password_for(login: str) -> str:
        return saved_passwords.get(login) or derive_demo_password(admin_password, login)

    # 1. 登录平台初始管理员
    _, admin_session = client.request(
        "POST",
        "/api/auth/login",
        {"login": admin_login, "password": admin_password},
        expected=200,
    )
    admin_token = str(admin_session["token"])

    # 2. 写入 7 个受控类目（幂等对比）
    _, existing_cats_list = client.request("GET", "/api/categories")
    existing_cats = {c["code"]: c for c in (existing_cats_list or [])}
    categories_written = 0
    for cat in DEMO_CATEGORIES:
        cur = existing_cats.get(cat["code"])
        same = (
            cur is not None
            and cur.get("name") == cat["name"]
            and set(cur.get("scenes", [])) == set(cat["scenes"])
            and int(cur.get("sortOrder", -1)) == int(cat["sortOrder"])
            and bool(cur.get("enabled", False)) is True
        )
        if not same:
            client.cmd(
                "category.save",
                {
                    "code": cat["code"],
                    "name": cat["name"],
                    "parentCode": "",
                    "scenes": cat["scenes"],
                    "sortOrder": cat["sortOrder"],
                    "enabled": True,
                },
                admin_token,
            )
            categories_written += 1

    # 3. 平台角色账号（REVIEWER / FINANCE / SUPPORT）与买家账号
    accounts_summary: list[dict[str, Any]] = [
        {
            "roleGroup": "平台管理员",
            "label": "平台超级管理员",
            "login": admin_login,
            "password": admin_password,
            "workspace": "平台运营后台 (/console/#platform)",
        }
    ]
    platform_users: dict[str, dict[str, Any]] = {}
    for spec in PLATFORM_ACCOUNTS:
        acc = ensure_account(client, spec["login"], password_for(spec["login"]))
        _, me = client.request("GET", "/api/me", token=acc["token"])
        if set(me.get("platformRoles", [])) != set(spec["roles"]):
            client.cmd(
                "platform.roles",
                {"userId": acc["userId"], "roles": spec["roles"]},
                admin_token,
            )
        platform_users[spec["login"]] = acc
        accounts_summary.append(
            {
                "roleGroup": ",".join(spec["roles"]),
                "label": spec["label"],
                "login": acc["login"],
                "password": acc["password"],
                "workspace": "平台运营后台 (/console/#platform)",
            }
        )

    reviewer_token = platform_users["demo_reviewer"]["token"]
    finance_token = platform_users["demo_finance"]["token"]

    buyers: dict[str, dict[str, Any]] = {}
    for spec in BUYER_ACCOUNTS:
        acc = ensure_account(client, spec["login"], password_for(spec["login"]))
        buyers[spec["login"]] = acc
        accounts_summary.append(
            {
                "roleGroup": "BUYER",
                "label": spec["label"],
                "login": acc["login"],
                "password": acc["password"],
                "workspace": "PC买家商城 (/) & 小程序",
            }
        )

    # 4. 三类混合卖家（SELF_OPERATED + 3 直营自提门店 / FACTORY / MERCHANT）
    sellers: dict[str, dict[str, Any]] = {}
    for idx, spec in enumerate(SELLER_SPECS, start=1):
        acc = ensure_account(client, spec["login"], password_for(spec["login"]))
        _, me = client.request("GET", "/api/me", token=acc["token"])
        merchant_list = me.get("merchants", [])
        if not merchant_list:
            qual_id = client.upload_png(acc["token"], "QUALIFICATION", "QUALIFICATION", variant=idx)
            applied = client.cmd(
                "merchant.apply",
                {
                    "legalName": spec["legalName"],
                    "qualificationRef": qual_id,
                    "categories": spec["categories"],
                },
                acc["token"],
            )
            merchant_id = str(applied["id"])
            merchant_state = str(applied["state"])
            current_seller_type = str(applied.get("sellerType", "MERCHANT"))
        else:
            merchant_id = str(merchant_list[0]["id"])
            merchant_state = str(merchant_list[0]["state"])
            current_seller_type = str(merchant_list[0].get("sellerType", "MERCHANT"))

        if merchant_state == "APPLIED":
            reviewed = client.cmd(
                "merchant.review",
                {
                    "merchantId": merchant_id,
                    "approve": True,
                    "reason": f"核验资质通过，核定卖家类型为 {spec['sellerType']}",
                    "payeeRef": spec["payeeRef"],
                    "sellerType": spec["sellerType"],
                },
                reviewer_token,
            )
            current_seller_type = str(reviewed.get("sellerType", spec["sellerType"]))
        elif merchant_state == "ACTIVE" and current_seller_type != spec["sellerType"]:
            client.cmd(
                "merchant.sellerType",
                {
                    "merchantId": merchant_id,
                    "sellerType": spec["sellerType"],
                    "reason": f"校准混合模式卖家身份为 {spec['sellerType']}",
                },
                reviewer_token,
            )

        _, shop = client.request("GET", f"/api/shops/{merchant_id}")
        if (
            shop.get("shopName") != spec["shopName"]
            or shop.get("intro") != spec["intro"]
            or shop.get("servicePhone") != spec["servicePhone"]
            or shop.get("pickupAddress") != spec["pickupAddress"]
            or not shop.get("logoRef")
        ):
            logo_ref = shop.get("logoRef") or client.upload_png(acc["token"], "PRODUCT", "LOGO", variant=idx)
            client.cmd(
                "merchant.storefront",
                {
                    "merchantId": merchant_id,
                    "shopName": spec["shopName"],
                    "logoRef": logo_ref,
                    "intro": spec["intro"],
                    "servicePhone": spec["servicePhone"],
                    "pickupAddress": spec["pickupAddress"],
                },
                acc["token"],
            )

        desired_tax_policy = spec.get("taxPolicy")
        if desired_tax_policy and not tax_policy_matches(shop.get("taxPolicy"), desired_tax_policy):
            client.cmd(
                "merchant.taxPolicy",
                {
                    "merchantId": merchant_id,
                    "supportedInvoiceTypes": desired_tax_policy["supportedInvoiceTypes"],
                    "priceTaxInclusive": desired_tax_policy["priceTaxInclusive"],
                    "freightInvoicable": desired_tax_policy["freightInvoicable"],
                    "issueLeadDays": desired_tax_policy["issueLeadDays"],
                },
                acc["token"],
            )

        existing_points = {
            p["name"]: p
            for p in client.query_items(
                "pickupPoints",
                acc["token"],
                scope="merchant",
                merchant_id=merchant_id,
            )
        }
        pickup_points_by_name: dict[str, dict[str, Any]] = dict(existing_points)
        for pp in spec["pickupPoints"]:
            if pp["name"] not in pickup_points_by_name:
                created_pp = client.cmd(
                    "merchant.pickupPointCreate",
                    {
                        "merchantId": merchant_id,
                        "name": pp["name"],
                        "address": pp["address"],
                        "contactPhone": pp["contactPhone"],
                        "businessHours": pp["businessHours"],
                    },
                    acc["token"],
                )
                pickup_points_by_name[pp["name"]] = created_pp

        sellers[spec["key"]] = {
            **acc,
            "merchantId": merchant_id,
            "shopName": spec["shopName"],
            "sellerType": spec["sellerType"],
            "pickupPoints": pickup_points_by_name,
        }
        accounts_summary.append(
            {
                "roleGroup": f"SELLER:{spec['sellerType']}",
                "label": f"{spec['label']}（{spec['shopName']}）",
                "login": acc["login"],
                "password": acc["password"],
                "workspace": "卖家工作台 (/console/#merchant)",
                "merchantId": merchant_id,
            }
        )

    # 4.5 为自营卖家创建合作一件代发供应商并绑定 demo_supplier_partner 门户账号（幂等）
    self_seller = sellers["self"]
    supplier_partner = ensure_account(
        client,
        SUPPLIER_PARTNER_SPEC["login"],
        password_for(SUPPLIER_PARTNER_SPEC["login"]),
    )
    existing_suppliers = client.query_items(
        "suppliers",
        self_seller["token"],
        scope="merchant",
        merchant_id=self_seller["merchantId"],
    )
    self_supplier = next(
        (s for s in existing_suppliers if s.get("name") == SUPPLIER_PARTNER_SPEC["supplierName"]),
        None,
    )
    if not self_supplier:
        self_supplier = client.cmd(
            "supplier.create",
            {
                "merchantId": self_seller["merchantId"],
                "name": SUPPLIER_PARTNER_SPEC["supplierName"],
                "contactName": SUPPLIER_PARTNER_SPEC["contactName"],
                "contactPhone": SUPPLIER_PARTNER_SPEC["contactPhone"],
                "note": SUPPLIER_PARTNER_SPEC["note"],
            },
            self_seller["token"],
        )
    elif self_supplier.get("state") != "ACTIVE":
        self_supplier = client.cmd(
            "supplier.setState",
            {
                "supplierId": self_supplier["id"],
                "state": "ACTIVE",
                "reason": "恢复演示合作代发供应商启用态",
            },
            self_seller["token"],
        )

    if set(self_supplier.get("memberUserIds", [])) != {supplier_partner["userId"]}:
        self_supplier = client.cmd(
            "supplier.setMembers",
            {
                "supplierId": self_supplier["id"],
                "memberUserIds": [supplier_partner["userId"]],
            },
            self_seller["token"],
        )

    accounts_summary.append(
        {
            "roleGroup": "SUPPLIER",
            "label": SUPPLIER_PARTNER_SPEC["label"],
            "login": supplier_partner["login"],
            "password": supplier_partner["password"],
            "workspace": "代发门户 (/console/#supplier)",
            "supplierId": self_supplier["id"],
        }
    )

    # 5. 为工厂卖家创建同店显式混批策略（满 10 箱豁免单规格起批量）
    factory = sellers["factory"]
    existing_mixed = client.query_items(
        "mixed",
        factory["token"],
        scope="merchant",
        merchant_id=factory["merchantId"],
    )
    mixed_policy = next(
        (
            m
            for m in existing_mixed
            if m.get("enabled")
            and m.get("thresholdType") == "QUANTITY"
            and int(m.get("minimum", 0)) == 10
            and m.get("quantityUnit") == "箱"
        ),
        None,
    )
    if not mixed_policy:
        mixed_policy = client.cmd(
            "wholesale.mixed",
            {
                "merchantId": factory["merchantId"],
                "thresholdType": "QUANTITY",
                "minimum": 10,
                "waiveSkuMinimum": True,
                "quantityUnit": "箱",
            },
            factory["token"],
        )
    factory_mixed_id = str(mixed_policy["id"])

    # 6. 发布并独立审核 4 个清仓批次 + 10 个批发商品
    future_30d = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat().replace("+00:00", "Z")
    lots_by_code: dict[str, dict[str, Any]] = {}
    offers_by_sku: dict[str, dict[str, Any]] = {}

    # 预先拉取各卖家的已有批次/商品/发布单，实现幂等
    seller_lots: dict[str, dict[str, dict[str, Any]]] = {}
    seller_offers: dict[str, dict[str, dict[str, Any]]] = {}
    seller_listings: dict[str, dict[str, dict[str, Any]]] = {}
    for skey, sdata in sellers.items():
        mid = sdata["merchantId"]
        tok = sdata["token"]
        seller_lots[skey] = {
            lot["title"]: lot
            for lot in client.query_items("lots", tok, scope="merchant", merchant_id=mid)
        }
        seller_offers[skey] = {
            off["skuCode"]: off
            for off in client.query_items("offers", tok, scope="merchant", merchant_id=mid)
        }
        seller_listings[skey] = {
            lst["id"]: lst
            for lst in client.query_items("listings", tok, scope="merchant", merchant_id=mid)
        }

    listings_created = 0
    desired_freight_policies: list[tuple[str, str, dict[str, Any]]] = []
    for spec in CLEARANCE_SPECS:
        skey = spec["sellerKey"]
        sdata = sellers[skey]
        lot = seller_lots[skey].get(spec["title"])
        if not lot:
            photo_names = [spec["photo"], *spec.get("extraPhotos", [])]
            img_ids = [client.upload_studio_jpeg(sdata["token"], name, skey) for name in photo_names]
            disclosure = {
                "condition": spec["condition"],
                "defects": spec["defects"],
                "manufactureYear": spec["manufactureYear"],
                "publicLocation": spec["publicLocation"],
                "images": img_ids,
                "handoverTerms": spec["handoverTerms"],
                "afterSalesTerms": spec["afterSalesTerms"],
                "policyVersion": "demo-v1",
            }
            lot = client.cmd(
                "clearance.create",
                {
                    "merchantId": sdata["merchantId"],
                    "title": spec["title"],
                    "category": spec["category"],
                    "saleMode": spec["saleMode"],
                    "assets": spec["assets"],
                    "priceCents": spec["priceCents"],
                    "negotiable": spec["negotiable"],
                    "disclosure": disclosure,
                    "deliveryMethods": spec["deliveryMethods"],
                    "deliveryFeeCents": spec["deliveryFeeCents"],
                    "expiresAt": future_30d,
                },
                sdata["token"],
            )
            listings_created += 1
        listing = seller_listings[skey].get(lot["id"])
        if not listing or listing.get("state") == "PENDING_REVIEW":
            client.cmd(
                "listing.review",
                {
                    "listingId": lot["id"],
                    "expectedContentVersion": lot["version"],
                    "approve": True,
                    "reason": "资产明细、棚拍实图与现场交接披露核验通过",
                },
                reviewer_token,
            )
        lots_by_code[spec["code"]] = lot
        if spec.get("freightPolicy"):
            desired_freight_policies.append((skey, str(lot["id"]), spec["freightPolicy"]))

    for spec in WHOLESALE_SPECS:
        skey = spec["sellerKey"]
        sdata = sellers[skey]
        offer = seller_offers[skey].get(spec["skuCode"])
        if not offer:
            photo_names = [spec["photo"], *spec.get("extraPhotos", [])]
            img_ids = [client.upload_studio_jpeg(sdata["token"], name, skey) for name in photo_names]
            create_payload: dict[str, Any] = {
                "merchantId": sdata["merchantId"],
                "spuId": spec["spuId"],
                "skuCode": spec["skuCode"],
                "title": spec["title"],
                "category": spec["category"],
                "unit": spec["unit"],
                "minOrderQty": spec["minOrderQty"],
                "purchaseStep": spec["purchaseStep"],
                "tiers": spec["tiers"],
                "mixedGroupId": factory_mixed_id if spec["useMixed"] else "",
                "deliveryMethods": spec["deliveryMethods"],
                "deliveryFeeCents": spec["deliveryFeeCents"],
                "description": spec["description"],
                "images": img_ids,
                "stock": spec["stock"],
                "specs": spec["specs"],
            }
            if spec.get("baseUnit") is not None and spec.get("unitsPerPackage") is not None:
                create_payload["baseUnit"] = spec["baseUnit"]
                create_payload["unitsPerPackage"] = spec["unitsPerPackage"]
            if spec.get("sampleUnitPriceCents") is not None and spec.get("maxSampleQty") is not None:
                create_payload["sampleUnitPriceCents"] = spec["sampleUnitPriceCents"]
                create_payload["maxSampleQty"] = spec["maxSampleQty"]
            if spec.get("fulfillmentMode") == "SUPPLIER_DROPSHIP":
                create_payload["fulfillmentMode"] = "SUPPLIER_DROPSHIP"
                create_payload["supplierId"] = self_supplier["id"]
                create_payload["supplierSkuCode"] = spec.get("supplierSkuCode", "")
                create_payload["supplierCostCents"] = spec.get("supplierCostCents")
            offer = client.cmd("wholesale.create", create_payload, sdata["token"])
            listings_created += 1
        listing = seller_listings[skey].get(offer["id"])
        if not listing or listing.get("state") == "PENDING_REVIEW":
            client.cmd(
                "listing.review",
                {
                    "listingId": offer["id"],
                    "expectedContentVersion": offer["version"],
                    "approve": True,
                    "reason": "批发阶梯价、起批步长与多规格参数核验通过",
                },
                reviewer_token,
            )
        offers_by_sku[spec["skuCode"]] = offer
        if spec.get("freightPolicy"):
            desired_freight_policies.append((skey, str(offer["id"]), spec["freightPolicy"]))

    # 6.5 为非既有付费样例商品配置多模式店铺运费策略（FREE / PER_UNIT / BY_WEIGHT / FREIGHT_COLLECT / NEGOTIATED_FREIGHT，严格幂等）
    existing_freight_by_seller: dict[str, dict[str, dict[str, Any]]] = {}
    for skey, sdata in sellers.items():
        sf_items = client.query_items(
            "storefronts",
            sdata["token"],
            scope="merchant",
            merchant_id=sdata["merchantId"],
        )
        sf_doc = next(
            (sf for sf in sf_items if sf.get("merchantId") == sdata["merchantId"] or sf.get("id") == sdata["merchantId"]),
            {},
        )
        existing_freight_by_seller[skey] = dict((sf_doc.get("freightConfig") or {}).get("listingPolicies") or {})

    for skey, listing_id, policy_spec in desired_freight_policies:
        sdata = sellers[skey]
        cur_policy = existing_freight_by_seller[skey].get(listing_id)
        if not freight_policy_matches(cur_policy, policy_spec):
            saved_sf = client.cmd(
                "merchant.freightPolicy",
                {
                    "merchantId": sdata["merchantId"],
                    "listingId": listing_id,
                    "policy": policy_spec,
                },
                sdata["token"],
            )
            existing_freight_by_seller[skey] = dict((saved_sf.get("freightConfig") or {}).get("listingPolicies") or {})

    # 7. 构造真实业务态样例交易（幂等检测，确保重跑不重复造单）
    buyer_shop = buyers["demo_buyer_shop"]
    buyer_personal = buyers["demo_buyer_personal"]
    self_seller = sellers["self"]
    store2 = self_seller["pickupPoints"]["聚方好货二号直营店（城东自提点）"]
    rack_lot = lots_by_code["LOT-SELF-RACK-12"]
    bin_offer = offers_by_sku["SKU-BIN-60L"]
    shelf_offer = offers_by_sku["SKU-SHELF-4T"]
    drop_tape_offer = offers_by_sku["SKU-TAPE-SELF-DROP"]
    cup500_offer = offers_by_sku["SKU-CUP-500"]
    tape45_offer = offers_by_sku["SKU-TAPE-45"]
    tape60_offer = offers_by_sku["SKU-TAPE-60"]

    sample_summary: dict[str, Any] = {
        "selfSupplierId": self_supplier["id"],
        "selfSupplierName": self_supplier["name"],
    }

    # 7.1 待卖家回复的清仓议价单（S03 客户询盘）
    shop_quotes = client.query_items("quotes", buyer_shop["token"], scope="buyer")
    pending_quote = next(
        (q for q in shop_quotes if q.get("lotId") == rack_lot["id"]),
        None,
    )
    if not pending_quote:
        pending_quote = client.cmd(
            "quotation.request",
            {
                "lotId": rack_lot["id"],
                "quantity": 1,
                "message": "城西分店下周进场装修，12项货架与收银台整批自提拉走，诚心求包批底价。",
            },
            buyer_shop["token"],
        )
    sample_summary["pendingInquiryId"] = pending_quote["id"]

    # 7.2 已付款待发货批发订单（S04 订单发货 - 快递物流）
    shop_orders = client.query_items("orders", buyer_shop["token"], scope="buyer")
    paid_wait_ship = find_seeded_paid_order(
        shop_orders,
        listing_id=bin_offer["id"],
        delivery_method="SHIP",
    )
    if not paid_wait_ship:
        paid_wait_ship = preview_and_place_order(
            client,
            buyer_shop["token"],
            {
                "selections": [{"listingId": bin_offer["id"], "quantity": 20, "quotationId": ""}],
                "delivery": {
                    "method": "SHIP",
                    "receiver": "陈店长（门店采购）",
                    "phone": "13857108801",
                    "address": "杭州市西湖区文三路259号社区联营超市收货部",
                },
            },
        )
        pay_order_for_demo(
            client,
            str(paid_wait_ship["id"]),
            buyer_shop["token"],
            finance_token,
            simulator_enabled,
        )
    sample_summary["paidPendingShipOrderId"] = paid_wait_ship["id"]

    # 7.3 二号直营店已备货待自提核销订单（附真实 8 位提货码）
    pickup_ready_order = find_seeded_paid_order(
        shop_orders,
        listing_id=shelf_offer["id"],
        delivery_method="PICKUP",
    )
    pickup_shipment_id = ""
    pickup_code = ""
    if not pickup_ready_order:
        pickup_ready_order = preview_and_place_order(
            client,
            buyer_shop["token"],
            {
                "selections": [{"listingId": shelf_offer["id"], "quantity": 4, "quotationId": ""}],
                "delivery": {
                    "method": "PICKUP",
                    "receiver": "陈店长",
                    "phone": "13857108801",
                    "address": "",
                },
                "pickupPointId": store2["id"],
            },
        )
        pay_order_for_demo(
            client,
            str(pickup_ready_order["id"]),
            buyer_shop["token"],
            finance_token,
            simulator_enabled,
        )
        pickup_exp = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat().replace("+00:00", "Z")
        line_id = str(pickup_ready_order["lines"][0]["lineId"])
        pickup_ship = client.cmd(
            "shipment.create",
            {
                "orderId": pickup_ready_order["id"],
                "quantities": {line_id: 4},
                "carrier": "",
                "trackingNo": "",
                "pickupLocation": "",
                "pickupExpiresAt": pickup_exp,
            },
            self_seller["token"],
        )
        pickup_shipment_id = str(pickup_ship["id"])
    else:
        shipments = client.query_items("shipments", buyer_shop["token"], scope="buyer")
        matched_ship = next(
            (s for s in shipments if s.get("orderId") == pickup_ready_order["id"]),
            None,
        )
        if matched_ship:
            pickup_shipment_id = str(matched_ship["id"])

    if pickup_shipment_id:
        status_code, code_res = client.request(
            "GET",
            f"/api/pickup-code/{pickup_shipment_id}",
            token=buyer_shop["token"],
            expected=(200, 422),
        )
        if status_code == 200 and isinstance(code_res, dict):
            pickup_code = str(code_res.get("code", ""))
    sample_summary["readyPickupOrderId"] = pickup_ready_order["id"]
    sample_summary["readyPickupStore"] = store2["name"]
    sample_summary["readyPickupShipmentId"] = pickup_shipment_id
    sample_summary["readyPickupCode"] = pickup_code

    # 7.4 已签收批发订单 + 待处理售后申请单（演示商家审核售后 -> 申请退款 -> 财务模拟原路退款）
    personal_orders = client.query_items("orders", buyer_personal["token"], scope="buyer")
    completed_order = find_seeded_paid_order(
        personal_orders,
        listing_id=cup500_offer["id"],
    )
    if not completed_order:
        completed_order = preview_and_place_order(
            client,
            buyer_personal["token"],
            {
                "selections": [{"listingId": cup500_offer["id"], "quantity": 10, "quotationId": ""}],
                "delivery": {
                    "method": "SHIP",
                    "receiver": "林老板（饮品店进货）",
                    "phone": "13957109902",
                    "address": "杭州市拱墅区湖墅南路112号鲜果茶饮门店",
                },
            },
        )
        pay_order_for_demo(
            client,
            str(completed_order["id"]),
            buyer_personal["token"],
            finance_token,
            simulator_enabled,
        )
        cup_line_id = str(completed_order["lines"][0]["lineId"])
        cup_ship = client.cmd(
            "shipment.create",
            {
                "orderId": completed_order["id"],
                "quantities": {cup_line_id: 10},
                "carrier": "中通快运",
                "trackingNo": "ZTO7582099182",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            factory["token"],
        )
        client.cmd(
            "shipment.receive",
            {"shipmentId": cup_ship["id"], "cumulative": {cup_line_id: 10}},
            buyer_personal["token"],
        )

    personal_aftersales = client.query_items("aftersales", buyer_personal["token"], scope="buyer")
    open_aftersales = next(
        (a for a in personal_aftersales if a.get("orderId") == completed_order["id"]),
        None,
    )
    if not open_aftersales:
        cup_line_id = str(completed_order["lines"][0]["lineId"])
        af_img = client.upload_png(buyer_personal["token"], "AFTERSALES", "AFTERSALES", variant=1)
        open_aftersales = client.cmd(
            "aftersales.open",
            {
                "orderId": completed_order["id"],
                "type": "REFUND_ONLY",
                "quantities": {cup_line_id: 2},
                "includeFreight": False,
                "reason": "物流外箱受潮挤压，开箱清点发现2箱注塑杯边缘开裂，申请仅退2箱货款。",
                "evidenceIds": [af_img],
            },
            buyer_personal["token"],
        )
    sample_summary["completedOrderId"] = completed_order["id"]
    sample_summary["openAfterSalesId"] = open_aftersales["id"]

    # 7.5 自营一件代发已付款订单 -> 自动拆分生成待处理代发派单（供 #supplier 与 #merchant 代发页即开即看）
    dropship_order = find_seeded_paid_order(
        shop_orders,
        listing_id=drop_tape_offer["id"],
    )
    if not dropship_order:
        dropship_order = preview_and_place_order(
            client,
            buyer_shop["token"],
            {
                "selections": [{"listingId": drop_tape_offer["id"], "quantity": 4, "quotationId": ""}],
                "delivery": {
                    "method": "SHIP",
                    "receiver": "陈店长（门店打包耗材补货）",
                    "phone": "13857108801",
                    "address": "杭州市西湖区文三路259号社区联营超市后仓",
                },
            },
        )
        pay_order_for_demo(
            client,
            str(dropship_order["id"]),
            buyer_shop["token"],
            finance_token,
            simulator_enabled,
        )
    supplier_dispatches = client.query_items(
        "dispatches",
        supplier_partner["token"],
        scope="supplier",
        supplier_id=str(self_supplier["id"]),
    )
    matched_dispatch = next(
        (d for d in supplier_dispatches if d.get("orderId") == dropship_order["id"]),
        supplier_dispatches[0] if supplier_dispatches else None,
    )
    sample_summary["dropshipOrderId"] = dropship_order["id"]
    sample_summary["pendingDropshipDispatchId"] = matched_dispatch["id"] if matched_dispatch else ""

    # 7.6 买家企业发票抬头档案 + 自营已付款订单开票申请（供买家端与平台财务开票台即开即看）
    shop_profiles = client.query_items("invoiceProfiles", buyer_shop["token"], scope="buyer")
    shop_inv_profile = next(
        (
            p
            for p in shop_profiles
            if p.get("state") == "ACTIVE" and p.get("taxId") == "91330106MA28Y6688X"
        ),
        None,
    )
    if not shop_inv_profile:
        shop_inv_profile = client.cmd(
            "invoice.profileSave",
            {
                "profileId": "",
                "invoiceType": "NORMAL",
                "buyerKind": "ENTERPRISE",
                "title": "杭州城西联营生活超市有限公司",
                "taxId": "91330106MA28Y6688X",
                "email": "finance@chengximart.cn",
                "bankName": "中国工商银行杭州文三路支行",
                "bankAccount": "1202022709900088661",
                "registerAddress": "杭州市西湖区文三路259号一楼",
                "registerPhone": "0571-88996601",
            },
            buyer_shop["token"],
        )

    personal_profiles = client.query_items("invoiceProfiles", buyer_personal["token"], scope="buyer")
    personal_inv_profile = next(
        (
            p
            for p in personal_profiles
            if p.get("state") == "ACTIVE" and p.get("taxId") == "92330105MA27K9912L"
        ),
        None,
    )
    if not personal_inv_profile:
        client.cmd(
            "invoice.profileSave",
            {
                "profileId": "",
                "invoiceType": "NORMAL",
                "buyerKind": "ENTERPRISE",
                "title": "杭州拱墅鲜果茶饮管理店",
                "taxId": "92330105MA27K9912L",
                "email": "lin@fruittea.cn",
                "bankName": "",
                "bankAccount": "",
                "registerAddress": "杭州市拱墅区湖墅南路112号",
                "registerPhone": "13957109902",
            },
            buyer_personal["token"],
        )

    shop_invoices = client.query_items("invoices", buyer_shop["token"], scope="buyer")
    shop_invoice_req = next(
        (inv for inv in shop_invoices if inv.get("orderId") == paid_wait_ship["id"]),
        None,
    )
    if not shop_invoice_req:
        shop_invoice_req = client.cmd(
            "invoice.request",
            {
                "orderId": paid_wait_ship["id"],
                "profileId": shop_inv_profile["id"],
            },
            buyer_shop["token"],
        )
    sample_summary["buyerInvoiceProfileId"] = shop_inv_profile["id"]
    sample_summary["pendingInvoiceRequestId"] = shop_invoice_req["id"]

    # 7.7 为个体买家预置跨卖家 + 同店混批进货车（若当前进货车为空）
    _, cart_view = client.request("GET", "/api/cart", token=buyer_personal["token"])
    if not cart_view.get("items"):
        v = int(cart_view.get("version", -1))
        c1 = client.cmd(
            "cart.change",
            {"listingId": tape45_offer["id"], "quantity": 4, "expectedVersion": v},
            buyer_personal["token"],
        )
        c2 = client.cmd(
            "cart.change",
            {"listingId": tape60_offer["id"], "quantity": 6, "expectedVersion": c1["version"]},
            buyer_personal["token"],
        )
        client.cmd(
            "cart.change",
            {"listingId": bin_offer["id"], "quantity": 10, "expectedVersion": c2["version"]},
            buyer_personal["token"],
        )

    # 7.8 预置一笔对公银行转账待核验水单（若已启用对公转账，供 #platform 财务「收款核验」即开即审）
    if bool(health.get("bankTransfer")):
        existing_payments = client.query_items("payments", finance_token, scope="platform")
        bank_pay = next((p for p in existing_payments if p.get("channel") == "BANK"), None)
        if not bank_pay:
            # 对公银行转账仅允许平台自营卖家（BANK_SELF_OPERATED_ONLY），选用自营仓储货架与周转箱样例
            bank_order = preview_and_place_order(
                client,
                buyer_shop["token"],
                {
                    "selections": [
                        {"listingId": bin_offer["id"], "quantity": 10, "quotationId": ""},
                        {"listingId": shelf_offer["id"], "quantity": 2, "quotationId": ""},
                    ],
                    "delivery": {
                        "method": "SHIP",
                        "receiver": "陈店长（城西超市对公采购）",
                        "phone": "13857108801",
                        "address": "杭州市西湖区文三路259号社区联营超市总仓",
                    },
                },
            )
            bank_pay = client.cmd(
                "payment.create",
                {"orderId": bank_order["id"], "channel": "BANK"},
                buyer_shop["token"],
            )
            bank_ev = client.upload_png(buyer_shop["token"], "PAYMENT", "OFFICE", variant=2)
            client.cmd(
                "payment.voucher",
                {
                    "paymentId": bank_pay["id"],
                    "evidenceIds": [bank_ev],
                    "payerNote": "杭州城西联营生活超市有限公司对公汇款（演示沙箱电子回单）",
                },
                buyer_shop["token"],
            )
        sample_summary["pendingBankOrderId"] = bank_pay.get("orderId", "")
        sample_summary["pendingBankPaymentId"] = bank_pay.get("id", "")

    # 7.9 大宗协商运费待买家确认样例（下单锁单 -> 卖家核定运费 28000 分 -> AWAITING_FREIGHT_CONFIRM）
    bulk_rack_lot = lots_by_code["LOT-FAC-RACK-BULK"]
    freight_confirm_order = find_seeded_active_order(
        shop_orders,
        listing_id=bulk_rack_lot["id"],
        delivery_method="SHIP",
    )
    if not freight_confirm_order:
        freight_confirm_order = preview_and_place_order(
            client,
            buyer_shop["token"],
            {
                "selections": [{"listingId": bulk_rack_lot["id"], "quantity": 2, "quotationId": ""}],
                "delivery": {
                    "method": "SHIP",
                    "receiver": "陈店长（城西中心仓扩建采购）",
                    "phone": "13857108801",
                    "address": "杭州市西湖区文三路259号联营超市物流后仓月台",
                },
            },
            purchase_purpose="ENTERPRISE_PROCUREMENT",
            disclosure_acknowledged=True,
        )
    if freight_confirm_order.get("state") == "AWAITING_FREIGHT_QUOTE":
        freight_confirm_order = client.cmd(
            "order.quoteFreight",
            {
                "orderId": freight_confirm_order["id"],
                "freightCents": 28000,
                "handlingTerms": "4.2米高栏专车直达月台，含装车绑扎，买方自备叉车或人工卸货",
                "note": "核定义乌至杭州城西专车运费 ¥280，确认后即可在线付款",
            },
            factory["token"],
        )
    sample_summary["pendingFreightConfirmOrderId"] = freight_confirm_order["id"]

    # 7.10 整批清仓定额折价还价样例（下单支付 -> 发货签收 -> 买家发起 NEGOTIATED_COMPENSATION -> 卖家还价 COUNTER_OFFERED）
    comp_rack_lot = lots_by_code["LOT-SELF-RACK-COMP"]
    comp_order = find_seeded_paid_order(
        shop_orders,
        listing_id=comp_rack_lot["id"],
        delivery_method="SHIP",
    )
    if not comp_order:
        comp_order = preview_and_place_order(
            client,
            buyer_shop["token"],
            {
                "selections": [{"listingId": comp_rack_lot["id"], "quantity": 1, "quotationId": ""}],
                "delivery": {
                    "method": "SHIP",
                    "receiver": "陈店长（分店翻新陈列采购）",
                    "phone": "13857108801",
                    "address": "杭州市西湖区文三路259号社区联营超市二期门店",
                },
            },
            purchase_purpose="ENTERPRISE_PROCUREMENT",
            disclosure_acknowledged=True,
        )
        pay_order_for_demo(
            client,
            str(comp_order["id"]),
            buyer_shop["token"],
            finance_token,
            simulator_enabled,
        )
        comp_line_id = str(comp_order["lines"][0]["lineId"])
        comp_ship = client.cmd(
            "shipment.create",
            {
                "orderId": comp_order["id"],
                "quantities": {comp_line_id: 1},
                "carrier": "跨越速运专车",
                "trackingNo": "KYE202609188201",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            self_seller["token"],
        )
        client.cmd(
            "shipment.receive",
            {"shipmentId": comp_ship["id"], "cumulative": {comp_line_id: 1}},
            buyer_shop["token"],
        )

    shop_aftersales = client.query_items("aftersales", buyer_shop["token"], scope="buyer")
    comp_aftersales = next(
        (a for a in shop_aftersales if a.get("orderId") == comp_order["id"]),
        None,
    )
    comp_line_id = str(comp_order["lines"][0]["lineId"])
    if not comp_aftersales:
        comp_af_img = client.upload_png(buyer_shop["token"], "AFTERSALES", "AFTERSALES", variant=2)
        comp_aftersales = client.cmd(
            "aftersales.open",
            {
                "orderId": comp_order["id"],
                "type": "REFUND_ONLY",
                "includeFreight": False,
                "reason": "整批20组展示货架到货清点发现2组层板边缘运输压弯，保留整批不退货，协商定额折价赔偿600元。",
                "evidenceIds": [comp_af_img],
                "resolutionMode": "NEGOTIATED_COMPENSATION",
                "requestedLineAmountsCents": {comp_line_id: 60000},
                "assetClaims": [
                    {
                        "assetRef": "DEMO-COMP-RACK-20",
                        "damagedQty": 2,
                        "agreedAmountCents": 60000,
                    }
                ],
            },
            buyer_shop["token"],
        )
    if comp_aftersales.get("state") == "APPLIED":
        comp_aftersales = client.cmd(
            "aftersales.review",
            {
                "afterSalesId": comp_aftersales["id"],
                "approve": True,
                "reason": "已核验2组层板压痕照片，可更换备用卡扣继续使用，商家还价同意定额折价赔偿450元。",
                "counterOffer": True,
                "approvedOrCounterLineAmountsCents": {comp_line_id: 45000},
            },
            self_seller["token"],
        )
    sample_summary["negotiatedCompensationOrderId"] = comp_order["id"]
    sample_summary["negotiatedCompensationAfterSalesId"] = comp_aftersales["id"]

    # 投递本地 Outbox 事件到 Inbox，并触发微信发货同步沙箱入队与回执
    client.request("POST", "/api/admin/run-jobs", {}, token=admin_token)

    # 汇总检查目录数量
    _, clearance_cat = client.request("GET", "/api/catalog?scene=CLEARANCE")
    _, wholesale_cat = client.request("GET", "/api/catalog?scene=WHOLESALE")
    _, platform_dash = client.request("GET", "/api/dashboard?scope=platform&window=30d", token=admin_token)

    result_doc: dict[str, Any] = {
        "baseUrl": base_url,
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "wechatPaySimulator": simulator_enabled,
        "bankTransfer": bool(health.get("bankTransfer")),
        "wechatShippingMode": health.get("wechatShippingMode", "DISABLED"),
        "logisticsTrackingProvider": health.get("logisticsTrackingProvider", "NONE"),
        "waybillProvider": health.get("waybillProvider", "NONE"),
        "counts": {
            "categories": len(DEMO_CATEGORIES),
            "categoriesUpdated": categories_written,
            "merchants": len(sellers),
            "selfOperatedPickupPoints": len(self_seller["pickupPoints"]),
            "activeDropshipSuppliers": 1,
            "publishedClearance": len(clearance_cat.get("items", [])),
            "publishedWholesale": len(wholesale_cat.get("items", [])),
            "listingsCreatedThisRun": listings_created,
            "paidOrders30d": platform_dash.get("paidOrders", 0),
            "paidGmvCents30d": platform_dash.get("paidGmvCents", 0),
        },
        "accounts": accounts_summary,
        "samples": sample_summary,
    }

    if credentials_out:
        credentials_out.parent.mkdir(parents=True, exist_ok=True)
        credentials_out.write_text(
            json.dumps(result_doc, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    if not quiet:
        print_seed_report(result_doc, credentials_out)
    return result_doc


def print_seed_report(doc: dict[str, Any], credentials_out: Path | None) -> None:
    counts = doc["counts"]
    samples = doc["samples"]
    print("=" * 86)
    print("聚方好货混合 B2B 双板块演示数据准备完成（真实 HTTP API 写入 · 幂等可重跑）")
    print("=" * 86)
    print(
        f"接口地址: {doc['baseUrl']}  |  模拟微信支付: {'已启用 (SIMULATOR)' if doc['wechatPaySimulator'] else '未启用 (回退TEST)'}"
    )
    print(
        f"受控类目: {counts['categories']} 个  |  合作/自营卖家: {counts['merchants']} 家  |  自营直营自提门店: {counts['selfOperatedPickupPoints']} 家"
    )
    print(
        f"在售清仓批次: {counts['publishedClearance']} 个  |  在售批发 SKU: {counts['publishedWholesale']} 个  |  已入账订单: {counts['paidOrders30d']} 笔"
    )
    print("-" * 86)
    print(f"{'角色职责':<28} {'登录账号':<22} {'演示口令':<20} {'使用入口'}")
    print("-" * 86)
    for acc in doc["accounts"]:
        print(f"{acc['label'][:26]:<28} {acc['login']:<22} {acc['password']:<20} {acc['workspace']}")
    print("-" * 86)
    print("预置待演示业务单据：")
    print(f"  1. 待报价清仓询盘 (S03): {samples.get('pendingInquiryId')}")
    print(f"  2. 已付款待发货批发单 (S04): {samples.get('paidPendingShipOrderId')}")
    print(
        f"  3. 二号直营店待自提核销单: {samples.get('readyPickupOrderId')}  |  发货单: {samples.get('readyPickupShipmentId')}  |  8位提货码: {samples.get('readyPickupCode') or '已核销'}"
    )
    print(
        f"  4. 已签收订单与待审售后单: 订单 {samples.get('completedOrderId')}  |  售后单 {samples.get('openAfterSalesId')}"
    )
    print(
        f"  5. 自营合作一件代发派单 (#supplier): 供应商 {samples.get('selfSupplierId')}  |  待发派单 {samples.get('pendingDropshipDispatchId')}"
    )
    print(
        f"  6. 自营订单待开具发票申请 (#platform): 发票单 {samples.get('pendingInvoiceRequestId')}  |  买家税号抬头 {samples.get('buyerInvoiceProfileId')}"
    )
    if samples.get("pendingBankPaymentId"):
        print(
            f"  7. 对公银行转账待核验水单 (#platform): 订单 {samples.get('pendingBankOrderId')}  |  收款单 {samples.get('pendingBankPaymentId')}"
        )
    if samples.get("pendingFreightConfirmOrderId"):
        print(
            f"  8. 大宗协商运费待确认订单 (买家端): 订单 {samples.get('pendingFreightConfirmOrderId')}（已核定运费 ¥280，等待确认付款）"
        )
    if samples.get("negotiatedCompensationAfterSalesId"):
        print(
            f"  9. 整批清仓定额折价还价单 (买家端): 售后单 {samples.get('negotiatedCompensationAfterSalesId')}  |  订单 {samples.get('negotiatedCompensationOrderId')}（商家还价 ¥450 待接受）"
        )
    if credentials_out:
        print(f"凭据与单号已写入本地未跟踪文件: {credentials_out}")
    print("=" * 86)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="通过真实 HTTP API 幂等灌入聚方好货混合 B2B 演示数据")
    parser.add_argument(
        "--base-url",
        default=os.environ.get("BASE_URL", "http://127.0.0.1:8080"),
        help="运行中的后端地址（默认 http://127.0.0.1:8080）",
    )
    parser.add_argument(
        "--admin-login",
        default=os.environ.get("BOOTSTRAP_ADMIN_LOGIN", "market_admin"),
        help="平台初始管理员登录名（默认读取 BOOTSTRAP_ADMIN_LOGIN 或 market_admin）",
    )
    parser.add_argument(
        "--admin-password",
        default=os.environ.get("BOOTSTRAP_ADMIN_PASSWORD", ""),
        help="平台初始管理员密码（默认读取 BOOTSTRAP_ADMIN_PASSWORD，不少于 12 位）",
    )
    parser.add_argument(
        "--credentials-out",
        default="",
        help="将生成的演示账号口令与样例单号写入指定 JSON 路径（如 runtime-data/demo-accounts.json）",
    )
    parser.add_argument(
        "--quiet",
        action="store_true",
        help="静默模式，不打印终端账号表（供上层启动器统一排版输出）",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    cred_path = Path(args.credentials_out) if args.credentials_out else (ROOT / "runtime-data" / "demo-accounts.json")
    seed_demo(
        base_url=args.base_url,
        admin_login=args.admin_login,
        admin_password=args.admin_password,
        credentials_out=cred_path,
        quiet=args.quiet,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
