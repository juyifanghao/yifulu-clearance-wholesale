window.MARKET_CONTRACTS = {
  "commands": {
    "aftersales.attributeRefundSource": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAttributeRefundSource"
      }
    },
    "aftersales.dispute": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesDispute"
      }
    },
    "aftersales.inspect": {
      "schema": {
        "$ref": "#/components/schemas/CommandsReturnInspect"
      }
    },
    "aftersales.open": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesOpen"
      }
    },
    "aftersales.return": {
      "schema": {
        "$ref": "#/components/schemas/CommandsReturnGoods"
      }
    },
    "aftersales.review": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesReview"
      }
    },
    "aftersales.withdraw": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesId"
      }
    },
    "appointment.cancel": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAppointmentId"
      }
    },
    "appointment.reply": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAppointmentReply"
      }
    },
    "appointment.request": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAppointmentCreate"
      }
    },
    "cart.batchChange": {
      "schema": {
        "$ref": "#/components/schemas/CommandsCartBatchChange"
      }
    },
    "cart.change": {
      "schema": {
        "$ref": "#/components/schemas/CommandsCartChange"
      }
    },
    "category.save": {
      "schema": {
        "$ref": "#/components/schemas/CommandsCategorySave"
      }
    },
    "checkout.preview": {
      "schema": {
        "$ref": "#/components/schemas/CommandsPreview"
      }
    },
    "clearance.create": {
      "schema": {
        "$ref": "#/components/schemas/CommandsClearanceCreate"
      }
    },
    "clearance.revise": {
      "schema": {
        "$ref": "#/components/schemas/CommandsClearanceRevise"
      }
    },
    "dispatch.ship": {
      "schema": {
        "$ref": "#/components/schemas/CommandsDispatchShip"
      }
    },
    "evidence.upload": {
      "schema": {
        "$ref": "#/components/schemas/CommandsEvidenceUpload"
      }
    },
    "finance.reconcile": {
      "schema": {
        "$ref": "#/components/schemas/CommandsReconcile"
      }
    },
    "identity.deleteAccount": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAccountDelete"
      }
    },
    "inventory.adjust": {
      "schema": {
        "$ref": "#/components/schemas/CommandsStockAdjust"
      }
    },
    "inventory.recordLegacyStocktake": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRecordLegacyStocktake"
      }
    },
    "inventory.verifyLegacyFulfillment": {
      "schema": {
        "$ref": "#/components/schemas/CommandsVerifyLegacyFulfillment"
      }
    },
    "inventory.verifyLegacyRestockUnit": {
      "schema": {
        "$ref": "#/components/schemas/CommandsVerifyLegacyRestockUnit"
      }
    },
    "invoice.issue": {
      "schema": {
        "$ref": "#/components/schemas/CommandsInvoiceIssue"
      }
    },
    "invoice.markRedFlushed": {
      "schema": {
        "$ref": "#/components/schemas/CommandsInvoiceMarkRedFlushed"
      }
    },
    "invoice.profileDelete": {
      "schema": {
        "$ref": "#/components/schemas/CommandsInvoiceProfileDelete"
      }
    },
    "invoice.profileSave": {
      "schema": {
        "$ref": "#/components/schemas/CommandsInvoiceProfileSave"
      }
    },
    "invoice.reject": {
      "schema": {
        "$ref": "#/components/schemas/CommandsInvoiceReject"
      }
    },
    "invoice.request": {
      "schema": {
        "$ref": "#/components/schemas/CommandsInvoiceRequestCreate"
      }
    },
    "listing.resubmit": {
      "schema": {
        "$ref": "#/components/schemas/CommandsListingResubmit"
      }
    },
    "listing.review": {
      "schema": {
        "$ref": "#/components/schemas/CommandsListingReview"
      }
    },
    "listing.suspend": {
      "schema": {
        "$ref": "#/components/schemas/CommandsListingSuspend"
      }
    },
    "merchant.apply": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantApply"
      }
    },
    "merchant.member": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMemberChange"
      }
    },
    "merchant.pickupPointCreate": {
      "schema": {
        "$ref": "#/components/schemas/CommandsPickupPointCreate"
      }
    },
    "merchant.pickupPointUpdate": {
      "schema": {
        "$ref": "#/components/schemas/CommandsPickupPointUpdate"
      }
    },
    "merchant.restore": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantRestore"
      }
    },
    "merchant.resubmit": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantResubmit"
      }
    },
    "merchant.review": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantReview"
      }
    },
    "merchant.sellerType": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantSellerTypeChange"
      }
    },
    "merchant.storefront": {
      "schema": {
        "$ref": "#/components/schemas/CommandsStorefrontSave"
      }
    },
    "merchant.suspend": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantSuspend"
      }
    },
    "order.cancel": {
      "schema": {
        "$ref": "#/components/schemas/CommandsOrderId"
      }
    },
    "order.place": {
      "schema": {
        "$ref": "#/components/schemas/CommandsPlaceOrder"
      }
    },
    "payment.claimBank": {
      "schema": {
        "$ref": "#/components/schemas/CommandsBankClaim"
      }
    },
    "payment.closeUnpaid": {
      "schema": {
        "$ref": "#/components/schemas/CommandsCloseUnpaid"
      }
    },
    "payment.create": {
      "schema": {
        "$ref": "#/components/schemas/CommandsPaymentCreate"
      }
    },
    "payment.reverseLate": {
      "schema": {
        "$ref": "#/components/schemas/CommandsLatePaymentRefund"
      }
    },
    "payment.testConfirm": {
      "schema": {
        "$ref": "#/components/schemas/CommandsTestPayment"
      }
    },
    "payment.verifyBank": {
      "schema": {
        "$ref": "#/components/schemas/CommandsBankVerify"
      }
    },
    "payment.voucher": {
      "schema": {
        "$ref": "#/components/schemas/CommandsVoucherSubmit"
      }
    },
    "platform.roles": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRoleChange"
      }
    },
    "platform.userStatus": {
      "schema": {
        "$ref": "#/components/schemas/CommandsUserStatusChange"
      }
    },
    "quotation.accept": {
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteId"
      }
    },
    "quotation.issue": {
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteIssue"
      }
    },
    "quotation.request": {
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteRequest"
      }
    },
    "quotation.withdraw": {
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteId"
      }
    },
    "refund.cancel": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRefundCancel"
      }
    },
    "refund.confirm": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRefundConfirm"
      }
    },
    "refund.request": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesId"
      }
    },
    "role.binding": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRoleBindingChange"
      }
    },
    "role.create": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRoleCreate"
      }
    },
    "role.update": {
      "schema": {
        "$ref": "#/components/schemas/CommandsRoleUpdate"
      }
    },
    "shipment.attributeHistoricalRefund": {
      "schema": {
        "$ref": "#/components/schemas/CommandsAttributeHistoricalRefund"
      }
    },
    "shipment.correctTracking": {
      "schema": {
        "$ref": "#/components/schemas/CommandsCorrectTracking"
      }
    },
    "shipment.create": {
      "schema": {
        "$ref": "#/components/schemas/CommandsShip"
      }
    },
    "shipment.extendPickup": {
      "schema": {
        "$ref": "#/components/schemas/CommandsExtendPickup"
      }
    },
    "shipment.pickup": {
      "schema": {
        "$ref": "#/components/schemas/CommandsPickup"
      }
    },
    "shipment.receive": {
      "schema": {
        "$ref": "#/components/schemas/CommandsReceive"
      }
    },
    "supplier.create": {
      "schema": {
        "$ref": "#/components/schemas/CommandsSupplierCreate"
      }
    },
    "supplier.revokeApiKey": {
      "schema": {
        "$ref": "#/components/schemas/CommandsSupplierId"
      }
    },
    "supplier.setMembers": {
      "schema": {
        "$ref": "#/components/schemas/CommandsSupplierMembersSet"
      }
    },
    "supplier.setState": {
      "schema": {
        "$ref": "#/components/schemas/CommandsSupplierStateChange"
      }
    },
    "supplier.update": {
      "schema": {
        "$ref": "#/components/schemas/CommandsSupplierUpdate"
      }
    },
    "wechatShipping.retry": {
      "schema": {
        "$ref": "#/components/schemas/CommandsWechatShippingRetry"
      }
    },
    "wholesale.create": {
      "schema": {
        "$ref": "#/components/schemas/CommandsWholesaleCreate"
      }
    },
    "wholesale.mixed": {
      "schema": {
        "$ref": "#/components/schemas/CommandsMixedCreate"
      }
    },
    "wholesale.reprice": {
      "schema": {
        "$ref": "#/components/schemas/CommandsReprice"
      }
    },
    "wholesale.revise": {
      "schema": {
        "$ref": "#/components/schemas/CommandsWholesaleRevise"
      }
    }
  },
  "schemas": {
    "ApiRouterAbnormalRefundResolution": {
      "additionalProperties": false,
      "description": "针对微信原路退款确认 `ABNORMAL`/`CLOSED` 终态异常后登记线下银行转卡打款凭证。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "offlineReference": {
          "description": "微信原路退款终态异常后，线下转卡退回买家并经双人复核登记的唯一银行打款流水号。",
          "type": "string"
        },
        "refundId": {
          "description": "关联退款单唯一 ID（`RefundOrder.id`）。",
          "type": "string"
        },
        "refundedAt": {
          "description": "线下退款打款完成或异常退款收口确认的实际退款时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "refundId",
        "offlineReference",
        "amountCents"
      ],
      "title": "微信异常退款线下打款收口请求",
      "type": "object"
    },
    "ApiRouterCredentials": {
      "additionalProperties": false,
      "description": "用于用户注册或账号密码登录的凭证载荷。",
      "properties": {
        "login": {
          "description": "用户登录账号名（全局唯一）。",
          "type": "string"
        },
        "password": {
          "description": "用户登录明文密码（仅在注册/登录 HTTPS 请求体中传输，服务端绝不落库明文或回显）。",
          "type": "string"
        }
      },
      "required": [
        "login",
        "password"
      ],
      "title": "账号密码认证请求",
      "type": "object"
    },
    "ApiRouterPaymentReference": {
      "additionalProperties": false,
      "description": "指定目标支付单 ID，用于微信预下单、主动查单或渠道关单。",
      "properties": {
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "paymentId"
      ],
      "title": "支付单标识引用请求",
      "type": "object"
    },
    "ApiRouterReencryptPiiRequest": {
      "additionalProperties": false,
      "description": "指定单次在线 CAS 密钥轮转重加密的最大扫描批次数。",
      "properties": {
        "batchLimit": {
          "description": "本次在线重加密执行的最大扫描批次条数。",
          "format": "int32",
          "nullable": true,
          "type": "integer"
        }
      },
      "title": "敏感聚合在线批量重加密请求",
      "type": "object"
    },
    "ApiRouterRefundReference": {
      "additionalProperties": false,
      "description": "指定目标退款单 ID，用于触发微信原路退款执行。",
      "properties": {
        "refundId": {
          "description": "关联退款单唯一 ID（`RefundOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "refundId"
      ],
      "title": "退款单标识引用请求",
      "type": "object"
    },
    "ApiRouterSimulatedPayment": {
      "additionalProperties": false,
      "description": "在非生产演示沙箱中指定支付单与模拟渠道结果。",
      "properties": {
        "outcome": {
          "description": "模拟渠道返回结果枚举：`SUCCESS`（支付成功）、`FAIL`（支付失败）或 `CLOSED`（已关单）。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "paymentId",
        "outcome"
      ],
      "title": "模拟微信支付结果请求（仅沙箱）",
      "type": "object"
    },
    "ApiRouterWechatCode": {
      "additionalProperties": false,
      "description": "携带微信小程序 `wx.login` 获取的一次性临时授权码。",
      "properties": {
        "code": {
          "description": "微信小程序客户端新生成的临时登录授权码（一次性有效）。",
          "type": "string"
        }
      },
      "required": [
        "code"
      ],
      "title": "微信小程序登录凭证请求",
      "type": "object"
    },
    "BuyerOrderLineResponseDTO": {
      "additionalProperties": false,
      "description": "面向买家展示的订单行成交快照（自动剥离内部代发供应商标识与采购成本）。",
      "properties": {
        "contentVersion": {
          "description": "商品挂牌内容修订版本号（每次修改披露、价格或盘点找回件时递增）。",
          "format": "int64",
          "type": "integer"
        },
        "disclosureSnapshot": {
          "description": "订单成交瞬间固化的商品公开披露或批发规格阶梯 JSON 字符串快照（商品后续改版下架不影响此历史凭证）。",
          "type": "string"
        },
        "fulfillmentMode": {
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。",
          "type": "string"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "priceBasis": {
          "description": "固化在成交订单行中的可读计价依据摘要（如批发阶梯档位、混批豁免或清仓报价单号）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "quotationId": {
          "description": "清仓议价报价单唯一 ID；非议价直购时为空字符串或省略。",
          "nullable": true,
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "lineId",
        "listingId",
        "stockId",
        "contentVersion",
        "title",
        "quantity",
        "goodsCents",
        "priceBasis",
        "disclosureSnapshot",
        "fulfillmentMode"
      ],
      "title": "买家视角订单商品行",
      "type": "object"
    },
    "CheckoutPreviewResponseDTO": {
      "additionalProperties": false,
      "description": "服务端权威计算的商品明细、行级计价解释、运费、总额分及绑定资源版本号快照。",
      "properties": {
        "boundVersions": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "description": "结算预览生成时绑定的关键关联聚合版本号字典（键为资源标识，值为版本号，下单时逐项复核零漂移）。",
          "type": "object"
        },
        "delivery": {
          "allOf": [
            {
              "$ref": "#/components/schemas/DeliveryResponseDTO"
            }
          ],
          "description": "订单或结算预览的收货与自提交付信息对象。"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "freightCents": {
          "description": "订单或分摊核定的物流运费金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "fromCart": {
          "description": "本次结算预览是否从批发进货车发起（为 `true` 时，正式下单将在同一事务内精确扣减进货车已买数量）。",
          "type": "boolean"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lines": {
          "description": "当前单据（订单、结算预览、派单、进货车分组或自提预览）包含的商品明细行列表。",
          "items": {
            "$ref": "#/components/schemas/BuyerOrderLineResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "pricingBreakdown": {
          "description": "服务端逐行输出的计价规则命中与费用明细列表。",
          "items": {
            "$ref": "#/components/schemas/LinePricingResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "totalCents": {
          "description": "订单应付总金额，恒等于 `goodsCents + freightCents`（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "scene",
        "lines",
        "pricingBreakdown",
        "delivery",
        "goodsCents",
        "freightCents",
        "totalCents",
        "boundVersions",
        "payeeRef",
        "expiresAt",
        "fromCart"
      ],
      "title": "采购结算预览响应",
      "type": "object"
    },
    "ClearanceLotAssetLine": {
      "additionalProperties": false,
      "description": "录入清仓批次内包含的单类设备或尾货资产编号、名称、数量与单位。",
      "properties": {
        "assetRef": {
          "description": "清仓批次内单类资产的内部台账编号或序列号标识。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "unit": {
          "description": "商品销售与库存计量的中文单位名称（如 `件`、`批`、`台`、`箱`）。",
          "type": "string"
        }
      },
      "required": [
        "assetRef",
        "name",
        "quantity",
        "unit"
      ],
      "title": "清仓批次资产明细输入项",
      "type": "object"
    },
    "CommandResponsesAfterSalesCase": {
      "additionalProperties": false,
      "description": "记录售后类型、申请原因、行级退货退款分摊、退货物流单号及全流程审批时间线。",
      "properties": {
        "allocation": {
          "allOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesAllocation"
            }
          ],
          "description": "售后单在各订单行及运费上冻结/核定的退款件数与金额分摊对象。"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "decisionReason": {
          "description": "商家售后初审或平台仲裁员做出的裁决理由说明。",
          "type": "string"
        },
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "legacyRestockSource": {
          "description": "历史清仓售后单经平台仲裁核定的库存来源类型标记。",
          "type": "boolean"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "returnCarrier": {
          "description": "买家退货寄回时填写的快递公司名称。",
          "nullable": true,
          "type": "string"
        },
        "returnTracking": {
          "description": "买家退货寄回时填写的退货物流运单号。",
          "nullable": true,
          "type": "string"
        },
        "reviewDeadline": {
          "description": "当前售后阶段等待商家响应或买家退货/申诉的超时截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "description": "售后单状态：`APPLIED`（待商家初审）、`REJECTED`（初审驳回）、`DISPUTED`（平台仲裁中）、`RETURN_REQUIRED`（待买家退货）、`RETURN_IN_TRANSIT`（退货在途待验货）、`APPROVED`（已批准待退款）、`REFUNDING`（退款执行中）、`REFUNDED`（已退款完结）或 `CLOSED`（已关闭）。",
          "type": "string"
        },
        "timeline": {
          "description": "售后单从发起、初审、申诉、退货、验货到完结的不可篡改操作时间线列表。",
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTimelineEntry"
          },
          "type": "array",
          "uniqueItems": false
        },
        "type": {
          "description": "售后申请类型：`REFUND_ONLY`（仅退款）或 `RETURN_REFUND`（退货退款）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "orderId",
        "type",
        "allocation",
        "reason",
        "evidenceIds",
        "state",
        "decisionReason",
        "returnCarrier",
        "returnTracking",
        "createdAt",
        "reviewDeadline",
        "timeline",
        "legacyRestockSource"
      ],
      "title": "售后与争议单响应",
      "type": "object"
    },
    "CommandResponsesAllocation": {
      "additionalProperties": false,
      "description": "记录本笔售后在各订单行上锁定的退货件数、货款分摊金额分及退还运费金额分。",
      "properties": {
        "cents": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "description": "售后单在各订单行上锁定的应退货款分摊字典（键为 `lineId`，值为人民币整数分）。",
          "type": "object"
        },
        "freightCents": {
          "description": "订单或分摊核定的物流运费金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。",
          "type": "object"
        }
      },
      "required": [
        "quantities",
        "cents",
        "freightCents"
      ],
      "title": "售后退款金额与件数分摊明细",
      "type": "object"
    },
    "CommandResponsesAppointment": {
      "additionalProperties": false,
      "description": "记录买家看货申请留言、期望时间、商家接待回复及当前预约状态。",
      "properties": {
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "message": {
          "description": "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "reply": {
          "description": "商家对买家现场看货预约的接待时间与地点回复说明。",
          "type": "string"
        },
        "requestedAt": {
          "description": "买家期望现场看货的时间或预约发起时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "description": "看货预约状态：`REQUESTED`（待商家回复）、`ACCEPTED`（已确认接待）、`REJECTED`（已婉拒）或 `CANCELLED`（已取消）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "lotId",
        "requestedAt",
        "message",
        "state",
        "reply"
      ],
      "title": "清仓现场看货预约单响应",
      "type": "object"
    },
    "CommandResponsesAssetLine": {
      "additionalProperties": false,
      "description": "清仓批次所含单类实物资产的编号、名称、数量与计量单位。",
      "properties": {
        "assetRef": {
          "description": "清仓批次内单类资产的内部台账编号或序列号标识。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "unit": {
          "description": "商品销售与库存计量的中文单位名称（如 `件`、`批`、`台`、`箱`）。",
          "type": "string"
        }
      },
      "required": [
        "assetRef",
        "name",
        "quantity",
        "unit"
      ],
      "title": "清仓批次资产清单明细项",
      "type": "object"
    },
    "CommandResponsesCart": {
      "additionalProperties": false,
      "description": "买家进货车内保存的批发挂牌选购项列表及当前聚合版本号。",
      "properties": {
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "items": {
          "description": "当前页返回的业务资源记录列表，或进货车条目数组。",
          "items": {
            "$ref": "#/components/schemas/CommandResponsesItem"
          },
          "type": "array",
          "uniqueItems": false
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "items"
      ],
      "title": "批发进货车聚合响应",
      "type": "object"
    },
    "CommandResponsesCategory": {
      "additionalProperties": false,
      "description": "商品类目的编码、中文名称、父级编码、适用交易板块、排序号与启用状态。",
      "properties": {
        "code": {
          "description": "商品类目唯一编码（如 `APPAREL`、`ELECTRONICS`）。",
          "type": "string"
        },
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "parentCode": {
          "description": "上级父商品类目编码；一级根类目为空字符串 `\"\"`。",
          "type": "string"
        },
        "scenes": {
          "description": "该商品类目允许挂载发布的交易板块集合。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "sortOrder": {
          "description": "商品类目在前台导航中的升序排列权重整数。",
          "format": "int32",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "code",
        "name",
        "parentCode",
        "scenes",
        "sortOrder",
        "enabled"
      ],
      "title": "平台标准商品类目响应",
      "type": "object"
    },
    "CommandResponsesClearanceLot": {
      "additionalProperties": false,
      "description": "清仓批次的销售方式、一口价分、资产清单、结构化瑕疵披露及仓配履约配置。",
      "properties": {
        "assets": {
          "description": "企业清仓批次内包含的实物资产清单列表。",
          "items": {
            "$ref": "#/components/schemas/CommandResponsesAssetLine"
          },
          "type": "array",
          "uniqueItems": false
        },
        "category": {
          "description": "商品所属平台标准类目编码。",
          "type": "string"
        },
        "deliveryFeeCents": {
          "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "disclosure": {
          "allOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesDisclosure"
            }
          ],
          "description": "企业清仓商品强制填写的结构化实物成色、瑕疵与交接条款披露对象。"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "fulfillmentMode": {
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "negotiable": {
          "description": "清仓批次是否允许买家发起线上议价询单（`true` 允许议价，`false` 仅按标价直购）。",
          "type": "boolean"
        },
        "saleMode": {
          "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
          "type": "string"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "unitOrLotPriceCents": {
          "description": "清仓商品价格（单位：人民币整数分；`saleMode=TAKE_ALL` 时为整批打包总价，`PIECE` 时为单件清仓价）。",
          "format": "int64",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "title",
        "category",
        "saleMode",
        "assets",
        "unitOrLotPriceCents",
        "negotiable",
        "disclosure",
        "deliveryMethods",
        "deliveryFeeCents",
        "expiresAt",
        "fulfillmentMode",
        "supplierId",
        "supplierSkuCode",
        "supplierCostCents"
      ],
      "title": "企业清仓批次详情响应",
      "type": "object"
    },
    "CommandResponsesDisclosure": {
      "additionalProperties": false,
      "description": "对外公示的清仓商品成色、已知瑕疵、出厂年份、所在地、实拍图及交接售后条款。",
      "properties": {
        "afterSalesTerms": {
          "description": "清仓特殊商品约定的验货期与售后退换边界说明。",
          "type": "string"
        },
        "condition": {
          "description": "清仓货物成色等级编码（如 `NEW_UNUSED` 全新尾货、`LIKE_NEW` 九五新、`GOOD` 正常使用痕迹、`DEFECTIVE` 瑕疵待修）。",
          "type": "string"
        },
        "defects": {
          "description": "清仓货物已知外观、功能或包装瑕疵的如实文字披露说明。",
          "type": "string"
        },
        "handoverTerms": {
          "description": "清仓货物提货装卸、物流费用承担与现场交接责任条款说明。",
          "type": "string"
        },
        "images": {
          "description": "商品实拍展示图片凭证 ID 列表（按展示顺序排列，首张作为主图）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "manufactureYear": {
          "description": "清仓设备或货物的出厂/生产年份（四位整数，未知时可为 `null`）。",
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "ownershipDeclaration": {
          "description": "卖家对清仓处置资产合法所有权及无权利瑕疵的承诺声明。",
          "nullable": true,
          "type": "string"
        },
        "policyVersion": {
          "description": "适用的平台清仓交易披露规范版本号。",
          "type": "string"
        },
        "publicLocation": {
          "description": "清仓货物当前存放的城市或仓库片区公开位置说明。",
          "type": "string"
        }
      },
      "required": [
        "condition",
        "defects",
        "publicLocation",
        "images",
        "handoverTerms",
        "afterSalesTerms",
        "policyVersion"
      ],
      "title": "企业清仓瑕疵与交易条款披露响应",
      "type": "object"
    },
    "CommandResponsesEvidence": {
      "additionalProperties": false,
      "description": "上传成功后返回的凭证唯一 ID、媒体类型、业务用途、字节大小与 SHA-256 校验值。",
      "properties": {
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "mediaType": {
          "description": "上传凭证文件的标准 MIME 类型（`image/jpeg`、`image/png` 或 `application/pdf`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "purpose": {
          "description": "上传业务凭证的受控用途分类（`QUALIFICATION`/`PRODUCT`/`PAYMENT`/`AFTERSALES`/`INVOICE`/`WAREHOUSE_RECEIPT`）。",
          "type": "string"
        },
        "sha256": {
          "description": "已存储凭证文件内容的十六进制 SHA-256 完整性摘要。",
          "type": "string"
        },
        "sizeBytes": {
          "description": "已存储凭证文件的精确字节大小。",
          "format": "int64",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "mediaType",
        "sha256",
        "sizeBytes",
        "purpose",
        "createdAt"
      ],
      "title": "受控业务凭证元数据响应",
      "type": "object"
    },
    "CommandResponsesInventoryItem": {
      "additionalProperties": false,
      "description": "记录在库总量、未结订单预占量、累计已售量及清仓返仓配额状态。",
      "properties": {
        "frozenLegacyRestockQuota": {
          "description": "历史遗留清仓售后中待平台独立实盘核实后才允许释放的冻结返仓件数。",
          "format": "int32",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "onHand": {
          "description": "仓库当前物理在库总件数（包含已被未完结订单锁定的预占件数，非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "refundRestockQuota": {
          "description": "清仓商品因售后退货已核实可重新上架恢复销售的返仓配额件数。",
          "format": "int32",
          "type": "integer"
        },
        "replenishable": {
          "description": "是否允许补货增加库存（常规批发为 `true`，唯一性企业清仓批次通常为 `false`）。",
          "type": "boolean"
        },
        "reserved": {
          "description": "当前已被待支付或待发货订单原子预占锁定的库存件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "sold": {
          "description": "历史累计已完成出库/核销的售出总件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "onHand",
        "reserved",
        "sold",
        "replenishable",
        "refundRestockQuota",
        "frozenLegacyRestockQuota"
      ],
      "title": "商品本地库存聚合响应",
      "type": "object"
    },
    "CommandResponsesInvoiceProfile": {
      "additionalProperties": false,
      "description": "保存的个人或企业开票抬头、税号、收票邮箱及专票银行注册信息。",
      "properties": {
        "bankAccount": {
          "description": "购方企业银行账号（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "bankName": {
          "description": "购方企业开户银行名称（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "buyerKind": {
          "description": "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。",
          "type": "string"
        },
        "email": {
          "description": "接收电子发票 PDF 交付通知的电子邮箱地址。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "invoiceType": {
          "description": "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "registerAddress": {
          "description": "购方企业税务登记注册地址（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "registerPhone": {
          "description": "购方企业税务登记联系电话（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "state": {
          "description": "发票抬头状态：`ACTIVE`（正常可用）或 `DELETED`（已删除）。",
          "type": "string"
        },
        "taxId": {
          "description": "购方纳税人识别号（统一社会信用代码，企业开票必填）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "invoiceType",
        "buyerKind",
        "title",
        "taxId",
        "email",
        "bankName",
        "bankAccount",
        "registerAddress",
        "registerPhone",
        "state",
        "updatedAt"
      ],
      "title": "买家常用发票抬头响应",
      "type": "object"
    },
    "CommandResponsesInvoiceRequest": {
      "additionalProperties": false,
      "description": "记录订单实付净额开票申请、蓝票号码/凭证及退款触发的红冲登记状态。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "bankAccount": {
          "description": "购方企业银行账号（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "bankName": {
          "description": "购方企业开户银行名称（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "buyerKind": {
          "description": "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。",
          "type": "string"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "email": {
          "description": "接收电子发票 PDF 交付通知的电子邮箱地址。",
          "type": "string"
        },
        "evidenceId": {
          "description": "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "invoiceNo": {
          "description": "已开具的正式数电蓝字发票号码（全局唯一）。",
          "type": "string"
        },
        "invoiceType": {
          "description": "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。",
          "type": "string"
        },
        "issuedAt": {
          "description": "财务上传并开具蓝字电子发票的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "issuedBy": {
          "description": "上传并确认开具蓝字电子发票的平台财务人员账号 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "redFlushEvidenceId": {
          "description": "财务上传的红字冲销电子发票 PDF 凭证 ID（可选）。",
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "description": "因订单退款冲销登记的正式红字发票号码。",
          "type": "string"
        },
        "redFlushReason": {
          "description": "触发发票待红冲的系统或业务原因说明（如关联订单发生退款成功）。",
          "type": "string"
        },
        "redFlushedAt": {
          "description": "财务完成红字发票冲销登记的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "redFlushedBy": {
          "description": "完成红字发票冲销登记的平台财务人员账号 ID。",
          "type": "string"
        },
        "registerAddress": {
          "description": "购方企业税务登记注册地址（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "registerPhone": {
          "description": "购方企业税务登记联系电话（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "rejectReason": {
          "description": "财务驳回开票申请时填写的具体原因说明。",
          "type": "string"
        },
        "state": {
          "description": "发票状态：`REQUESTED`（待开票）、`ISSUED`（已开蓝票）、`REJECTED`（已驳回）、`RED_FLUSH_REQUIRED`（已退款待红冲）或 `RED_FLUSHED`（已完成红冲）。",
          "type": "string"
        },
        "taxId": {
          "description": "购方纳税人识别号（统一社会信用代码，企业开票必填）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "orderId",
        "amountCents",
        "invoiceType",
        "buyerKind",
        "title",
        "taxId",
        "email",
        "bankName",
        "bankAccount",
        "registerAddress",
        "registerPhone",
        "state",
        "invoiceNo",
        "evidenceId",
        "issuedBy",
        "issuedAt",
        "rejectReason",
        "redFlushReason",
        "redFlushInvoiceNo",
        "redFlushEvidenceId",
        "redFlushedBy",
        "redFlushedAt",
        "createdAt",
        "updatedAt"
      ],
      "title": "自营订单发票申请单命令响应",
      "type": "object"
    },
    "CommandResponsesItem": {
      "additionalProperties": false,
      "description": "进货车内单条批发商品的挂牌 ID、所属商家、数量、勾选状态及加购时所见挂牌版本。",
      "properties": {
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "seenVersion": {
          "description": "买家将该商品加入或更新进货车时所见的商品挂牌版本号，用于结算前检测改价或改版。",
          "format": "int64",
          "type": "integer"
        },
        "selected": {
          "description": "进货车中该商品条目是否被勾选参与本轮结算预览。",
          "nullable": true,
          "type": "boolean"
        }
      },
      "required": [
        "listingId",
        "merchantId",
        "quantity",
        "seenVersion"
      ],
      "title": "进货车商品条目快照",
      "type": "object"
    },
    "CommandResponsesListing": {
      "additionalProperties": false,
      "description": "连接清仓批次或批发商品与公开目录的发布审核及库存关联聚合。",
      "properties": {
        "contentVersion": {
          "description": "商品挂牌内容修订版本号（每次修改披露、价格或盘点找回件时递增）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "publishedAt": {
          "description": "商品挂牌最近一次审核通过上架的时间（ISO-8601 UTC 时间戳；未上架过为 `null`）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "reviewReason": {
          "description": "商品挂牌最近一次平台审核通过或驳回的审核意见。",
          "type": "string"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "state": {
          "description": "挂牌生命周期状态：`PENDING_REVIEW`（待平台审核）、`PUBLISHED`（已审核上架可售）、`REJECTED`（审核驳回）或 `SUSPENDED`（已下架）。",
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        },
        "targetId": {
          "description": "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "scene",
        "targetId",
        "contentVersion",
        "state",
        "reviewReason",
        "publishedAt",
        "stockId"
      ],
      "title": "目录商品挂牌记录响应",
      "type": "object"
    },
    "CommandResponsesMerchant": {
      "additionalProperties": false,
      "description": "商家的法定名称、营业资质引用、卖家身份、准入状态、收款主体及成员角色映射。",
      "properties": {
        "categories": {
          "description": "商家准入经营的商品类目编码列表，或店铺主营类目列表。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "legalName": {
          "description": "企业或个体工商户营业执照登记的法定主体全称。",
          "type": "string"
        },
        "members": {
          "additionalProperties": {
            "items": {
              "type": "string"
            },
            "type": "array",
            "uniqueItems": true
          },
          "description": "商家内部成员账号 ID 到其所持商家角色编码列表的映射字典。",
          "type": "object"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "qualificationRef": {
          "description": "入驻商家上传的营业执照及相关行业资质凭证文件 ID。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "selfOperated": {
          "description": "是否为平台公司直营主体商家（与 `sellerType == SELF_OPERATED` 同步）。",
          "type": "boolean"
        },
        "sellerType": {
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。",
          "type": "string"
        },
        "state": {
          "description": "商家经营状态：`APPLIED`（待准入审核）、`ACTIVE`（正常经营）、`REJECTED`（准入驳回）或 `SUSPENDED`（暂停经营）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "legalName",
        "qualificationRef",
        "categories",
        "members",
        "state",
        "reason",
        "payeeRef",
        "selfOperated",
        "sellerType"
      ],
      "title": "入驻商家主体档案响应",
      "type": "object"
    },
    "CommandResponsesMixedBatchPolicy": {
      "additionalProperties": false,
      "description": "定义同店混批组的门槛类型（件数/金额分）、最低达标值及是否豁免单品起订量。",
      "properties": {
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "minimum": {
          "description": "同店混批政策要求的最低达标数值（`QUANTITY` 时为总件数，`AMOUNT` 时为人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "quantityUnit": {
          "description": "按件数混批（`thresholdType=QUANTITY`）时强制统一的计量单位名称（如 `件`、`箱`）。",
          "type": "string"
        },
        "thresholdType": {
          "description": "同店混批门槛计算方式：`QUANTITY`（按混批组内商品总件数）或 `AMOUNT`（按混批组内商品总金额分）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        },
        "waiveSkuMinimum": {
          "description": "达成同店混批门槛且选购至少 2 个同组 SKU 时，是否豁免单个 SKU 的最低起订量（`minOrderQty`）。",
          "type": "boolean"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "thresholdType",
        "minimum",
        "waiveSkuMinimum",
        "quantityUnit",
        "enabled"
      ],
      "title": "店铺批发混批门槛策略响应",
      "type": "object"
    },
    "CommandResponsesPaymentOrder": {
      "additionalProperties": false,
      "description": "记录订单支付渠道、应付金额分、渠道交易流水号、付款时间及水单核验时限。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "paidAt": {
          "description": "渠道确认买家实际完成付款的时间（ISO-8601 UTC 时间戳；未付款时为 `null`）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "prepayRequestedAt": {
          "description": "最近一次发起微信预支付请求的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "providerTradeNo": {
          "description": "支付渠道（微信支付 `transaction_id` 或银行/测试通道）返回的唯一外部实收交易流水号。",
          "nullable": true,
          "type": "string"
        },
        "refundedCents": {
          "description": "累计已确认退回买家的金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "state": {
          "description": "支付单状态：`PENDING`（待支付/待核验）、`SUCCEEDED`（确认实收成功）或 `CLOSED`（确认未付关闭或关单后迟到收款留痕）。",
          "type": "string"
        },
        "verificationDeadlineAt": {
          "description": "买家上传水单后保留订单库存等待财务核验的保护截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        },
        "voucherDeadlineAt": {
          "description": "对公银行支付单允许买家上传水单的最晚截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "orderId",
        "channel",
        "payeeRef",
        "amountCents",
        "state",
        "providerTradeNo",
        "paidAt",
        "refundedCents",
        "voucherDeadlineAt",
        "verificationDeadlineAt",
        "prepayRequestedAt"
      ],
      "title": "交易支付指令单响应",
      "type": "object"
    },
    "CommandResponsesPaymentVoucher": {
      "additionalProperties": false,
      "description": "记录买家提交的银行回单图片凭证列表、汇款附言、财务核验人及核验状态。",
      "properties": {
        "bankReference": {
          "description": "平台财务核验确认的对公银行进账唯一流水号。",
          "nullable": true,
          "type": "string"
        },
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payerNote": {
          "description": "买家上传对公转账银行水单时填写的汇款户名、尾号或附言说明。",
          "nullable": true,
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        },
        "reviewedBy": {
          "description": "执行对公银行水单核验的平台财务人员账号 ID。",
          "nullable": true,
          "type": "string"
        },
        "state": {
          "description": "银行水单状态：`SUBMITTED`（待财务核验）、`APPROVED`（核验实收通过）、`REJECTED`（核实未到账驳回）或 `CLOSED`（随支付单关闭）。",
          "type": "string"
        },
        "submittedAt": {
          "description": "买家提交对公银行转账水单的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "paymentId",
        "evidenceIds",
        "payerNote",
        "state",
        "reviewedBy",
        "bankReference",
        "submittedAt"
      ],
      "title": "对公银行转账水单凭证响应",
      "type": "object"
    },
    "CommandResponsesPickupPoint": {
      "additionalProperties": false,
      "description": "门店自提网点的名称、详细地址、联系电话、营业时间与启用状态。",
      "properties": {
        "address": {
          "description": "快递详细收货地址，或门店自提网点的详细街道门牌地址。",
          "type": "string"
        },
        "businessHours": {
          "description": "门店自提网点对外接待提货的营业时间说明（如 `周一至周六 09:00-18:00`）。",
          "type": "string"
        },
        "contactPhone": {
          "description": "门店自提网点或合作供应商的联系电话。",
          "type": "string"
        },
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "name",
        "address",
        "contactPhone",
        "businessHours",
        "enabled",
        "updatedAt"
      ],
      "title": "商家线下门店自提网点响应",
      "type": "object"
    },
    "CommandResponsesQuotation": {
      "additionalProperties": false,
      "description": "记录清仓询价件数、商家签发总价分、有效期、关联成单号及议价状态。",
      "properties": {
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "goodsTotalCents": {
          "description": "清仓议价单核定的商品货款总价（单位：人民币整数分，不含运费）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "lotVersion": {
          "description": "签发清仓报价时绑定的清仓批次版本号。",
          "format": "int64",
          "type": "integer"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "message": {
          "description": "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "nullable": true,
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "saleMode": {
          "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
          "type": "string"
        },
        "state": {
          "description": "议价单状态：`REQUESTED`（待商家报价）、`ISSUED`（商家已报价待买家确认）、`ACCEPTED`（买家已接受可转单）、`CONSUMED`（已生成正式订单）或 `WITHDRAWN`（已撤回关闭）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "lotId",
        "lotVersion",
        "saleMode",
        "quantity",
        "goodsTotalCents",
        "message",
        "state",
        "expiresAt",
        "orderId"
      ],
      "title": "清仓议价报价单响应",
      "type": "object"
    },
    "CommandResponsesReconciliation": {
      "additionalProperties": false,
      "description": "记录对账商家、账期起止、渠道、比对收退款笔数、平账状态及逐条差异说明。",
      "properties": {
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "nullable": true,
          "type": "string"
        },
        "comparedPayments": {
          "description": "本次对账窗口内纳入核对的系统已确认收款笔数。",
          "format": "int32",
          "type": "integer"
        },
        "comparedRefunds": {
          "description": "本次对账窗口内纳入核对的系统已确认退款笔数。",
          "format": "int32",
          "type": "integer"
        },
        "comparedRows": {
          "description": "本次对账实际读取比对的外部账单总行数。",
          "format": "int32",
          "type": "integer"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "mismatches": {
          "description": "对账发现的金额不符、系统多账、渠道多账或状态不一致的逐条差异描述列表（平账时为空数组）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "nullable": true,
          "type": "string"
        },
        "periodEnd": {
          "description": "资金对账窗口截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "periodStart": {
          "description": "资金对账窗口起始时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "sourceReference": {
          "description": "导入外部银行或微信对账单时的批次文件名或来源流水单号引用。",
          "type": "string"
        },
        "status": {
          "description": "对账结果状态：`MATCHED`（账实完全一致）或 `MISMATCH_DETECTED`（存在金额、笔数或状态差异）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "createdAt",
        "sourceReference",
        "mismatches",
        "comparedRows",
        "periodStart",
        "periodEnd",
        "channel",
        "payeeRef",
        "comparedPayments",
        "comparedRefunds",
        "status"
      ],
      "title": "资金流水窗口对账报告响应",
      "type": "object"
    },
    "CommandResponsesRefundOrder": {
      "additionalProperties": false,
      "description": "记录售后或迟到冲正退款金额分、发起人、独立复核授权人、结算渠道及渠道退款状态。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "nullable": true,
          "type": "string"
        },
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "authorizedAt": {
          "description": "独立财务人员复核授权执行退款的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "authorizedBy": {
          "description": "独立复核并执行该笔退款打款的第二名平台财务人员账号 ID。",
          "nullable": true,
          "type": "string"
        },
        "confirmedAt": {
          "description": "系统最终确认退款单完结的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        },
        "providerRefundNo": {
          "description": "微信支付或银行返回的唯一外部退款流水号。",
          "nullable": true,
          "type": "string"
        },
        "providerRefundedAt": {
          "description": "外部支付渠道确认退款成功到账的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "providerStatus": {
          "description": "外部支付渠道最近一次返回或回调的原始退款状态标识（如 `PROCESSING`、`SUCCESS`、`ABNORMAL`、`CLOSED`）。",
          "type": "string"
        },
        "requestedBy": {
          "description": "发起该笔退款单的商家人员或财务人员账号 ID（双人复核时禁止同一人执行确认）。",
          "type": "string"
        },
        "settlementChannel": {
          "description": "退款单实际执行的资金结算通道（`WECHAT` 原路退回、`BANK` 银行转账/异常线下收口或仅测试环境的 `TEST`）。",
          "type": "string"
        },
        "state": {
          "description": "退款单状态：`REQUESTED`（待独立财务复核执行）、`EXECUTING`（渠道退款受理处理中）、`UNKNOWN`（渠道网络异常待查单核实）、`ABNORMAL`（原路退款异常待线下收口）、`SUCCEEDED`（退款确认到账）或 `CANCELLED`（未执行已取消）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "orderId",
        "paymentId",
        "afterSalesId",
        "amountCents",
        "state",
        "providerRefundNo",
        "confirmedAt",
        "requestedBy",
        "authorizedBy",
        "authorizedAt",
        "providerRefundedAt",
        "settlementChannel",
        "providerStatus"
      ],
      "title": "订单退款单响应",
      "type": "object"
    },
    "CommandResponsesRoleBinding": {
      "additionalProperties": false,
      "description": "记录用户在平台或指定商家作用域下绑定的角色 ID 及启用状态。",
      "properties": {
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "roleId": {
          "description": "平台或商家自定义/预设角色定义唯一 ID。",
          "type": "string"
        },
        "scopeId": {
          "description": "当 `scopeType=MERCHANT` 时绑定的商家 ID；`PLATFORM` 级角色绑定为空字符串 `\"\"`。",
          "type": "string"
        },
        "scopeType": {
          "description": "角色或授权绑定的作用域层级：`PLATFORM`（全平台级）或 `MERCHANT`（单商家租户级）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "scopeType",
        "scopeId",
        "roleId",
        "enabled"
      ],
      "title": "用户角色授权绑定响应",
      "type": "object"
    },
    "CommandResponsesRoleDefinition": {
      "additionalProperties": false,
      "description": "记录角色编码、中文名称、所属作用域类型及包含的受控权限码集合。",
      "properties": {
        "code": {
          "description": "角色在所属作用域内的唯一标识编码。",
          "type": "string"
        },
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "permissions": {
          "description": "经实时聚合计算出的细粒度受控权限码集合（均源自 `PermissionCatalog`，如 `merchant.order.ship`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "scopeId": {
          "description": "当 `scopeType=MERCHANT` 时绑定的商家 ID；`PLATFORM` 级角色绑定为空字符串 `\"\"`。",
          "type": "string"
        },
        "scopeType": {
          "description": "角色或授权绑定的作用域层级：`PLATFORM`（全平台级）或 `MERCHANT`（单商家租户级）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "scopeType",
        "scopeId",
        "code",
        "name",
        "permissions",
        "enabled"
      ],
      "title": "自定义角色定义响应",
      "type": "object"
    },
    "CommandResponsesShipment": {
      "additionalProperties": false,
      "description": "记录快递包裹或门店自提单的各行发货件数、累计签收件数、运单号及改单留痕。",
      "properties": {
        "carrier": {
          "description": "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。",
          "nullable": true,
          "type": "string"
        },
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "type": "string"
        },
        "dispatchId": {
          "description": "合作供应商一件代发派单唯一 ID（`FulfillmentDispatch.id`）。",
          "type": "string"
        },
        "externalShipmentNo": {
          "description": "合作供应商外部 ERP 系统传入的唯一发货单号，用于回调接口幂等去重。",
          "type": "string"
        },
        "fulfillmentMode": {
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "inTransitRefunded": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "该包裹在途期间发生退货退款已核减的按行件数字典（键为 `lineId`），签收上限会自动扣除此数量。",
          "type": "object"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "method": {
          "description": "本次订单或包裹采用的交付方式（`SHIP` 快递发货 / `PICKUP` 门店自提）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "pickupExpiresAt": {
          "description": "门店自提包裹的最晚提货截止时间（ISO-8601 UTC 时间；快递包裹为 `null` 或空）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "pickupLocation": {
          "description": "包裹备货存放的具体门店柜台或仓位说明。",
          "nullable": true,
          "type": "string"
        },
        "previousCarrier": {
          "description": "运单更正前原录入的承运商名称（未更正过为空字符串）。",
          "type": "string"
        },
        "previousTrackingNo": {
          "description": "运单更正前原录入的快递运单号（未更正过为空字符串）。",
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。",
          "type": "object"
        },
        "received": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行累计已确认签收/核销的商品件数字典（键为 `lineId`，值为整数件数）。",
          "type": "object"
        },
        "state": {
          "description": "包裹履约状态：`SHIPPED`（快递已发出在途）、`READY`（门店已备货待自提）、`PARTIALLY_RECEIVED`（部分签收）、`RECEIVED`（已全部签收/自提核销）或 `CANCELLED`（待提全额退款已取消）。",
          "type": "string"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        },
        "trackingCorrectionCount": {
          "description": "当前包裹已执行的运单号更正次数（上限为 `1` 次）。",
          "format": "int32",
          "type": "integer"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "nullable": true,
          "type": "string"
        },
        "trackingSource": {
          "description": "运单号录入来源标识（`OPS_MANUAL` 商家手工录入、`E_WAYBILL` 电子面单取号、`SUPPLIER_PORTAL` 供应商门户、`SUPPLIER_API` 外部 ERP 回调）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "orderId",
        "method",
        "quantities",
        "received",
        "carrier",
        "trackingNo",
        "pickupLocation",
        "pickupExpiresAt",
        "state",
        "fulfillmentMode",
        "supplierId",
        "dispatchId",
        "trackingSource",
        "carrierCode",
        "externalShipmentNo",
        "trackingCorrectionCount",
        "previousCarrier",
        "previousTrackingNo",
        "inTransitRefunded"
      ],
      "title": "发货包裹与自提单响应",
      "type": "object"
    },
    "CommandResponsesStorefront": {
      "additionalProperties": false,
      "description": "商家的店铺名称、Logo 凭证、简介、客服电话及默认自提地址。",
      "properties": {
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "intro": {
          "description": "商家店铺主营业务与实力简介。",
          "type": "string"
        },
        "logoRef": {
          "description": "商家店铺品牌 Logo 图片凭证 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "pickupAddress": {
          "description": "店铺主页公示的默认线下提货点概览地址。",
          "type": "string"
        },
        "servicePhone": {
          "description": "店铺对外公示的售后与采购咨询联系电话。",
          "type": "string"
        },
        "shopName": {
          "description": "公开展示的商家店铺名称。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "shopName",
        "logoRef",
        "intro",
        "servicePhone",
        "pickupAddress",
        "updatedAt"
      ],
      "title": "商家公开店铺主页配置响应",
      "type": "object"
    },
    "CommandResponsesSupplier": {
      "additionalProperties": false,
      "description": "商家名下代发供应商的基础联系资料、启用状态、门户成员及 API 密钥展示前缀（不含明文与哈希）。",
      "properties": {
        "apiKeyPrefix": {
          "description": "已签发供应商开放 API 密钥的可视识别前缀（不含敏感明文）。",
          "type": "string"
        },
        "contactName": {
          "description": "合作供应商或业务网点的日常对接联系人姓名。",
          "type": "string"
        },
        "contactPhone": {
          "description": "门店自提网点或合作供应商的联系电话。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "memberUserIds": {
          "description": "绑定至该合作代发供应商门户的平台用户 ID 列表。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "type": "string"
        },
        "state": {
          "description": "合作供应商状态：`ACTIVE`（正常启用）或 `DISABLED`（已停用）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "name",
        "contactName",
        "contactPhone",
        "state",
        "memberUserIds",
        "apiKeyPrefix",
        "note"
      ],
      "title": "合作代发供应商档案响应",
      "type": "object"
    },
    "CommandResponsesTier": {
      "additionalProperties": false,
      "description": "起批数量阈值与对应单件批发价格（整数分）。",
      "properties": {
        "threshold": {
          "description": "批发阶梯价生效的最低采购件数阈值（正整数，如满 `50` 件享二档价）。",
          "format": "int32",
          "type": "integer"
        },
        "unitPriceCents": {
          "description": "命中的单件成交批发价或阶梯单价（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "threshold",
        "unitPriceCents"
      ],
      "title": "批发阶梯单价档位响应",
      "type": "object"
    },
    "CommandResponsesTimelineEntry": {
      "additionalProperties": false,
      "description": "按时间顺序记录售后单每次操作的角色、操作人、动作编码、目标状态与备注。",
      "properties": {
        "action": {
          "description": "售后时间线记录的动作类型编码（如 `OPEN`、`MERCHANT_REVIEW`、`BUYER_DISPUTE`、`PLATFORM_DECIDE`）。",
          "type": "string"
        },
        "actorId": {
          "description": "执行本次业务操作的认证账号或供应商主体标识。",
          "type": "string"
        },
        "actorRole": {
          "description": "时间线记录中操作人当时的业务角色（如 `BUYER`、`MERCHANT`、`PLATFORM`）。",
          "type": "string"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "type": "string"
        },
        "occurredAt": {
          "description": "业务事件、审计记录、时间线动作或外部流水实际发生时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "targetState": {
          "description": "售后时间线该次动作推进到达的目标售后状态码。",
          "type": "string"
        }
      },
      "required": [
        "occurredAt",
        "actorId",
        "actorRole",
        "action",
        "targetState",
        "note"
      ],
      "title": "售后审批与流转时间线节点",
      "type": "object"
    },
    "CommandResponsesUserAccount": {
      "additionalProperties": false,
      "description": "用户账号唯一 ID、登录名、启用状态及持有的平台级内置角色集合。",
      "properties": {
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "login": {
          "description": "用户登录账号名（全局唯一）。",
          "type": "string"
        },
        "platformRoles": {
          "description": "用户持有的平台级内置角色编码列表（如 `ADMIN`、`REVIEWER`、`FINANCE`、`SUPPORT`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "login",
        "platformRoles",
        "enabled"
      ],
      "title": "平台用户账号信息响应",
      "type": "object"
    },
    "CommandResponsesWechatShippingSync": {
      "additionalProperties": false,
      "description": "跟踪微信支付订单包裹上传微信发货管理接口的状态、重试次数、追踪号及错误信息。",
      "properties": {
        "attempts": {
          "description": "异步投递或微信发货同步累计已尝试执行的次数。",
          "format": "int32",
          "type": "integer"
        },
        "buyerUserId": {
          "description": "订单所属采购买家用户账号 ID。",
          "type": "string"
        },
        "expressCompany": {
          "description": "映射为微信发货管理接口标准的快递公司编码（自提或虚拟发货时对应相应模式标识）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lastError": {
          "description": "最近一次同步微信发货信息失败时的错误摘要（成功时为空字符串）。",
          "type": "string"
        },
        "logisticsType": {
          "description": "微信发货管理接口定义的物流模式枚举整数（`1` 实体快递、`4` 用户自提等）。",
          "format": "int32",
          "type": "integer"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "nextAttemptAt": {
          "description": "异步事件或微信发货同步下一次退避重试的计划时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        },
        "providerTraceId": {
          "description": "微信发货信息管理接口成功受理或模拟器生成的追踪回执单号。",
          "type": "string"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "type": "string"
        },
        "state": {
          "description": "微信发货同步状态：`PENDING`（待上传或退避重试）、`SYNCED`（已成功同步）、`FAILED`（暂态失败待重试）、`DEAD`（重试耗尽待人工核查）、`SKIPPED_NON_WECHAT` 或 `SKIPPED_NOT_CONFIGURED`。",
          "type": "string"
        },
        "syncedAt": {
          "description": "包裹发货信息成功同步至微信支付平台的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        },
        "transactionId": {
          "description": "微信支付实收订单对应的微信侧 `transaction_id` 交易单号。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "buyerUserId",
        "merchantId",
        "orderId",
        "shipmentId",
        "paymentId",
        "transactionId",
        "logisticsType",
        "expressCompany",
        "trackingNo",
        "state",
        "attempts",
        "lastError",
        "providerTraceId",
        "nextAttemptAt",
        "syncedAt",
        "updatedAt"
      ],
      "title": "微信支付发货信息同步单响应",
      "type": "object"
    },
    "CommandResponsesWholesaleOffer": {
      "additionalProperties": false,
      "description": "批发商品的 SPU/SKU、阶梯价、起订步长、规格字典、图文详情及仓配代发配置。",
      "properties": {
        "category": {
          "description": "商品所属平台标准类目编码。",
          "type": "string"
        },
        "deliveryFeeCents": {
          "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "description": {
          "description": "批发商品图文规格说明，或物流轨迹节点的详细事件描述。",
          "type": "string"
        },
        "fulfillmentMode": {
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "images": {
          "description": "商品实拍展示图片凭证 ID 列表（按展示顺序排列，首张作为主图）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "minOrderQty": {
          "description": "单品最低起订量（MOQ，正整数；未满足同店混批豁免时单 SKU 采购量不得低于此值）。",
          "format": "int32",
          "type": "integer"
        },
        "mixedGroupId": {
          "description": "绑定的同店混批门槛策略组 ID；为空字符串表示不参与跨 SKU 混批。",
          "type": "string"
        },
        "purchaseStep": {
          "description": "采购数量递增步长（正整数，如整手/整箱 `5` 件一加；即使混批豁免起订量仍须满足步长倍数）。",
          "format": "int32",
          "type": "integer"
        },
        "skuCode": {
          "description": "商家内部商品规格编码（SKU 条码或货号）。",
          "type": "string"
        },
        "specs": {
          "additionalProperties": {
            "type": "string"
          },
          "description": "批发商品的规格属性键值对字典（如 `{\"颜色\": \"藏青\", \"尺码\": \"XXL\"}`）。",
          "nullable": true,
          "type": "object"
        },
        "spuId": {
          "description": "批发标准产品编码（SPU），同一款式不同颜色尺码的多规格批发商品共享同一 `spuId`。",
          "type": "string"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "type": "string"
        },
        "tiers": {
          "description": "按采购数量递增排列的批发阶梯单价档位列表。",
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTier"
          },
          "type": "array",
          "uniqueItems": false
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "unit": {
          "description": "商品销售与库存计量的中文单位名称（如 `件`、`批`、`台`、`箱`）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "spuId",
        "skuCode",
        "title",
        "category",
        "unit",
        "minOrderQty",
        "purchaseStep",
        "tiers",
        "mixedGroupId",
        "deliveryMethods",
        "deliveryFeeCents",
        "description",
        "images",
        "fulfillmentMode",
        "supplierId",
        "supplierSkuCode",
        "supplierCostCents"
      ],
      "title": "批发商品（SKU）详情响应",
      "type": "object"
    },
    "CommandsAccountDelete": {
      "additionalProperties": false,
      "description": "提交大写确认词以注销当前个人买家账号并吊销全部会话。",
      "properties": {
        "confirmation": {
          "description": "高危自助注销确认字符串，必须精确传入 `DELETE`。",
          "type": "string"
        }
      },
      "required": [
        "confirmation"
      ],
      "title": "自助注销个人账号请求",
      "type": "object"
    },
    "CommandsAfterSalesDispute": {
      "additionalProperties": false,
      "description": "买家在商家初审驳回后提交申诉理由申请平台独立仲裁。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "reason"
      ],
      "title": "售后申请平台介入申诉请求",
      "type": "object"
    },
    "CommandsAfterSalesId": {
      "additionalProperties": false,
      "description": "指定目标售后单 ID，用于买家撤回售后或基于已批准售后申请生成退款单。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        }
      },
      "required": [
        "afterSalesId"
      ],
      "title": "售后单标识请求",
      "type": "object"
    },
    "CommandsAfterSalesOpen": {
      "additionalProperties": false,
      "description": "买家按订单行与件数提交仅退款或退货退款申请及举证材料。",
      "properties": {
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "includeFreight": {
          "description": "发起售后申请时是否主张一并退还订单运费（受未发货状态及剩余可退运费预算约束）。",
          "type": "boolean"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。",
          "type": "object"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "refundPool": {
          "description": "发起售后时指定的退款扣减池：`UNSHIPPED`（退尚未发货的商品余量）或 `SHIPPED`（退已发出的包裹商品）。",
          "nullable": true,
          "type": "string"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "nullable": true,
          "type": "string"
        },
        "type": {
          "description": "售后类型：`REFUND_ONLY`（仅退款）或 `RETURN_REFUND`（退货退款）。",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "type",
        "quantities",
        "includeFreight",
        "reason",
        "evidenceIds"
      ],
      "title": "发起订单售后申请请求",
      "type": "object"
    },
    "CommandsAfterSalesReview": {
      "additionalProperties": false,
      "description": "商家售后初审或平台独立客服争议裁决载荷。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "approve": {
          "description": "审核或核验布尔结论：`true` 表示批准通过，`false` 表示驳回。",
          "type": "boolean"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "returnDisposition": {
          "description": "商家初审退货退款申请时的处置意见（如同意退货待寄回、仅退款豁免寄回等）。",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "approve",
        "reason"
      ],
      "title": "审核或仲裁售后单请求",
      "type": "object"
    },
    "CommandsAppointmentCreate": {
      "additionalProperties": false,
      "description": "买家提交目标清仓批次、期望看货时间与联络说明。",
      "properties": {
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "message": {
          "description": "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。",
          "type": "string"
        },
        "requestedAt": {
          "description": "买家期望现场看货的时间或预约发起时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        }
      },
      "required": [
        "lotId",
        "requestedAt",
        "message"
      ],
      "title": "申请清仓现场看货预约请求",
      "type": "object"
    },
    "CommandsAppointmentId": {
      "additionalProperties": false,
      "description": "指定待取消的现场看货预约单 ID。",
      "properties": {
        "appointmentId": {
          "description": "清仓现场看货预约单唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "appointmentId"
      ],
      "title": "看货预约单标识请求",
      "type": "object"
    },
    "CommandsAppointmentReply": {
      "additionalProperties": false,
      "description": "商家确认接待或婉拒买家的看货预约并附回复说明。",
      "properties": {
        "accept": {
          "description": "商家是否确认接受买家的现场看货预约（`true` 接受，`false` 婉拒）。",
          "type": "boolean"
        },
        "appointmentId": {
          "description": "清仓现场看货预约单唯一 ID。",
          "type": "string"
        },
        "reply": {
          "description": "商家对买家现场看货预约的接待时间与地点回复说明。",
          "type": "string"
        }
      },
      "required": [
        "appointmentId",
        "reply",
        "accept"
      ],
      "title": "商家回复现场看货预约请求",
      "type": "object"
    },
    "CommandsAttributeHistoricalRefund": {
      "additionalProperties": false,
      "description": "平台独立仲裁员将早期未绑定包裹的已退件数核定归属至具体包裹。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "nullable": true,
          "type": "string"
        },
        "carrierEvidenceId": {
          "description": "核定历史多包裹退款归属时提交的承运商退回或签收物流凭证 ID。",
          "nullable": true,
          "type": "string"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "refundReceiptEvidenceId": {
          "description": "核定历史多包裹退款归属时提交的原退款银行/渠道回单凭证 ID。",
          "nullable": true,
          "type": "string"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "lineId",
        "quantity",
        "reason"
      ],
      "title": "历史多包裹在途退款包裹归属请求",
      "type": "object"
    },
    "CommandsAttributeRefundSource": {
      "additionalProperties": false,
      "description": "平台独立仲裁员核定早期清仓售后属于未发退回或退货返仓。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "evidenceId": {
          "description": "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。",
          "type": "string"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "source": {
          "description": "核定历史清仓售后退款来源时指定的来源池编码（`UNSHIPPED` 未发退回、`RECEIVED` 已收货退回或具体在途包裹 `shipmentId`）。",
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "lineId",
        "source",
        "quantity",
        "evidenceId",
        "reason"
      ],
      "title": "历史售后退款库存来源核定请求",
      "type": "object"
    },
    "CommandsBankClaim": {
      "additionalProperties": false,
      "description": "平台财务凭真实银行进账流水号直接认领对应订单收款。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "bankReference": {
          "description": "平台财务核验确认的对公银行进账唯一流水号。",
          "type": "string"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "receivedAt": {
          "description": "对公银行进账单记载的实际到账时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "bankReference",
        "amountCents",
        "payeeRef",
        "receivedAt"
      ],
      "title": "无水单直认对公银行进账请求",
      "type": "object"
    },
    "CommandsBankVerify": {
      "additionalProperties": false,
      "description": "平台财务审核买家上传的银行回单，核准实收入账或核实未到账驳回。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "approve": {
          "description": "审核或核验布尔结论：`true` 表示批准通过，`false` 表示驳回。",
          "type": "boolean"
        },
        "bankReference": {
          "description": "平台财务核验确认的对公银行进账唯一流水号。",
          "type": "string"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "nullable": true,
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "receivedAt": {
          "description": "对公银行进账单记载的实际到账时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "voucherId": {
          "description": "买家提交的对公银行转账水单记录唯一 ID（`PaymentVoucher.id`）。",
          "type": "string"
        }
      },
      "required": [
        "voucherId",
        "approve",
        "bankReference",
        "amountCents",
        "payeeRef"
      ],
      "title": "核验买家对公银行水单请求",
      "type": "object"
    },
    "CommandsCartBatchChange": {
      "additionalProperties": false,
      "description": "单事务批量提交多个批发挂牌的数量设定、增减量或勾选状态。",
      "properties": {
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "items": {
          "description": "当前页返回的业务资源记录列表，或进货车条目数组。",
          "items": {
            "$ref": "#/components/schemas/CommandsCartItemMutation"
          },
          "type": "array",
          "uniqueItems": false
        }
      },
      "required": [
        "items"
      ],
      "title": "多规格原子批量变更进货车请求",
      "type": "object"
    },
    "CommandsCartChange": {
      "additionalProperties": false,
      "description": "设定单个批发商品在进货车中的目标采购数量与结算勾选状态。",
      "properties": {
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "selected": {
          "description": "进货车中该商品条目是否被勾选参与本轮结算预览。",
          "nullable": true,
          "type": "boolean"
        }
      },
      "required": [
        "listingId",
        "quantity",
        "expectedVersion"
      ],
      "title": "单品变更批发进货车请求",
      "type": "object"
    },
    "CommandsCartItemMutation": {
      "additionalProperties": false,
      "description": "描述单个批发挂牌的绝对目标数量、相对增减件数或勾选状态变更。",
      "properties": {
        "delta": {
          "description": "库存手工调整或进货车批量变更时的正负整数增减件数。",
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "selected": {
          "description": "进货车中该商品条目是否被勾选参与本轮结算预览。",
          "nullable": true,
          "type": "boolean"
        }
      },
      "required": [
        "listingId"
      ],
      "title": "进货车单项批量变更明细",
      "type": "object"
    },
    "CommandsCategorySave": {
      "additionalProperties": false,
      "description": "创建或更新平台标准商品类目编码、名称、层级、适用板块与启用状态。",
      "properties": {
        "code": {
          "description": "商品类目唯一业务编码（大写字母与下划线，如 `APPAREL`）。",
          "type": "string"
        },
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "parentCode": {
          "description": "上级父商品类目编码；一级根类目为空字符串 `\"\"`。",
          "type": "string"
        },
        "scenes": {
          "description": "该商品类目允许挂载发布的交易板块集合。",
          "items": {
            "$ref": "#/components/schemas/MarketScene"
          },
          "type": "array",
          "uniqueItems": true
        },
        "sortOrder": {
          "description": "商品类目在前台导航中的升序排列权重整数。",
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "code",
        "name",
        "parentCode",
        "scenes",
        "sortOrder",
        "enabled"
      ],
      "title": "保存平台商品类目请求",
      "type": "object"
    },
    "CommandsClearanceCreate": {
      "additionalProperties": false,
      "description": "发布整批打包或按件拆零的清仓商品批次及完整瑕疵披露信息。",
      "properties": {
        "assets": {
          "description": "企业清仓批次内包含的实物资产清单列表。",
          "items": {
            "$ref": "#/components/schemas/ClearanceLotAssetLine"
          },
          "type": "array",
          "uniqueItems": false
        },
        "category": {
          "description": "商品所属平台标准类目编码。",
          "type": "string"
        },
        "deliveryFeeCents": {
          "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
          "items": {
            "$ref": "#/components/schemas/DeliveryMethod"
          },
          "type": "array",
          "uniqueItems": true
        },
        "disclosure": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Disclosure"
            }
          ],
          "description": "企业清仓商品强制填写的结构化实物成色、瑕疵与交接条款披露对象。"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "fulfillmentMode": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/FulfillmentMode"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "negotiable": {
          "description": "清仓批次是否允许买家发起线上议价询单（`true` 允许议价，`false` 仅按标价直购）。",
          "type": "boolean"
        },
        "priceCents": {
          "description": "商品基准销售价格（单位：人民币整数分；整批清仓为整批一口价，按件清仓或批发为单件价）。",
          "format": "int64",
          "type": "integer"
        },
        "saleMode": {
          "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
          "type": "string"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "nullable": true,
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "title",
        "category",
        "saleMode",
        "assets",
        "priceCents",
        "negotiable",
        "disclosure",
        "deliveryMethods",
        "deliveryFeeCents",
        "expiresAt"
      ],
      "title": "创建企业清仓批次请求",
      "type": "object"
    },
    "CommandsClearanceRevise": {
      "additionalProperties": false,
      "description": "基于乐观锁版本号更新清仓批次标题、一口价、披露条款或履约配置。",
      "properties": {
        "deliveryFeeCents": {
          "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
          "items": {
            "$ref": "#/components/schemas/DeliveryMethod"
          },
          "type": "array",
          "uniqueItems": true
        },
        "disclosure": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Disclosure"
            }
          ],
          "description": "企业清仓商品强制填写的结构化实物成色、瑕疵与交接条款披露对象。"
        },
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "fulfillmentMode": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/FulfillmentMode"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。"
        },
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "negotiable": {
          "description": "清仓批次是否允许买家发起线上议价询单（`true` 允许议价，`false` 仅按标价直购）。",
          "type": "boolean"
        },
        "priceCents": {
          "description": "商品基准销售价格（单位：人民币整数分；整批清仓为整批一口价，按件清仓或批发为单件价）。",
          "format": "int64",
          "type": "integer"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "nullable": true,
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "lotId",
        "expectedVersion",
        "title",
        "priceCents",
        "negotiable",
        "disclosure",
        "deliveryMethods",
        "deliveryFeeCents",
        "expiresAt"
      ],
      "title": "修订企业清仓批次请求",
      "type": "object"
    },
    "CommandsCloseUnpaid": {
      "additionalProperties": false,
      "description": "财务登记银行核查凭据，确认未收款后关闭超期订单并释放库存。",
      "properties": {
        "bankCheckReference": {
          "description": "财务确认超期对公订单确实未到账时登记的银行流水核查批次或凭据号。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "paymentId",
        "bankCheckReference"
      ],
      "title": "核实未到账关闭超期银行支付订单请求",
      "type": "object"
    },
    "CommandsCorrectTracking": {
      "additionalProperties": false,
      "description": "在买家签收前更正快递承运商或运单号（每包裹限更正一次）。",
      "properties": {
        "carrier": {
          "description": "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。",
          "type": "string"
        },
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "nullable": true,
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "type": "string"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "carrier",
        "trackingNo",
        "reason"
      ],
      "title": "更正包裹快递单号请求",
      "type": "object"
    },
    "CommandsDispatchShip": {
      "additionalProperties": false,
      "description": "合作代发供应商针对名下派单录入物流承运商、运单号及各行实发数量。",
      "properties": {
        "carrier": {
          "description": "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。",
          "type": "string"
        },
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "nullable": true,
          "type": "string"
        },
        "dispatchId": {
          "description": "合作供应商一件代发派单唯一 ID（`FulfillmentDispatch.id`）。",
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。",
          "type": "object"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        }
      },
      "required": [
        "dispatchId",
        "quantities",
        "carrier",
        "trackingNo"
      ],
      "title": "供应商门户派单发货请求",
      "type": "object"
    },
    "CommandsEvidenceUpload": {
      "additionalProperties": false,
      "description": "提交 Base64 文件内容、媒体类型与业务用途以生成受控凭证 ID。",
      "properties": {
        "base64": {
          "description": "待上传文件原始字节的标准 Base64 编码字符串（不含 `data:...;base64,` 前缀）。",
          "type": "string"
        },
        "mediaType": {
          "description": "上传凭证文件的标准 MIME 类型（`image/jpeg`、`image/png` 或 `application/pdf`）。",
          "type": "string"
        },
        "purpose": {
          "description": "上传业务凭证的受控用途分类（`QUALIFICATION`/`PRODUCT`/`PAYMENT`/`AFTERSALES`/`INVOICE`/`WAREHOUSE_RECEIPT`）。",
          "type": "string"
        }
      },
      "required": [
        "mediaType",
        "base64",
        "purpose"
      ],
      "title": "上传受控业务凭证请求",
      "type": "object"
    },
    "CommandsExtendPickup": {
      "additionalProperties": false,
      "description": "商家顺延待核销门店自提包裹的最晚提货截止时间。",
      "properties": {
        "pickupExpiresAt": {
          "description": "门店自提包裹的最晚提货截止时间（ISO-8601 UTC 时间；快递包裹为 `null` 或空）。",
          "format": "date-time",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "pickupExpiresAt",
        "reason"
      ],
      "title": "延长门店自提有效期请求",
      "type": "object"
    },
    "CommandsInvoiceIssue": {
      "additionalProperties": false,
      "description": "平台财务绑定电子发票 PDF 凭证并录入正式蓝字发票号码。",
      "properties": {
        "evidenceId": {
          "description": "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。",
          "type": "string"
        },
        "invoiceId": {
          "description": "自营订单电子发票申请单唯一 ID（`InvoiceRequest.id`）。",
          "type": "string"
        },
        "invoiceNo": {
          "description": "已开具的正式数电蓝字发票号码（全局唯一）。",
          "type": "string"
        }
      },
      "required": [
        "invoiceId",
        "invoiceNo",
        "evidenceId"
      ],
      "title": "开具并上传电子蓝票请求",
      "type": "object"
    },
    "CommandsInvoiceMarkRedFlushed": {
      "additionalProperties": false,
      "description": "平台财务登记因退款触发的红字冲销发票号、实际红冲金额分与凭证。",
      "properties": {
        "actualRedAmountCents": {
          "description": "财务登记红字发票时实际冲销的含税金额（单位：人民币整数分，用于核验是否足额红冲）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "invoiceId": {
          "description": "自营订单电子发票申请单唯一 ID（`InvoiceRequest.id`）。",
          "type": "string"
        },
        "redFlushEvidenceId": {
          "description": "财务上传的红字冲销电子发票 PDF 凭证 ID（可选）。",
          "nullable": true,
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "description": "因订单退款冲销登记的正式红字发票号码。",
          "type": "string"
        }
      },
      "required": [
        "invoiceId",
        "redFlushInvoiceNo"
      ],
      "title": "登记红字发票冲销完成请求",
      "type": "object"
    },
    "CommandsInvoiceProfileDelete": {
      "additionalProperties": false,
      "description": "指定待删除的本人常用发票抬头档案 ID。",
      "properties": {
        "profileId": {
          "description": "买家常用发票抬头档案唯一 ID；新建保存时可省略由服务端生成。",
          "type": "string"
        }
      },
      "required": [
        "profileId"
      ],
      "title": "删除买家发票抬头请求",
      "type": "object"
    },
    "CommandsInvoiceProfileSave": {
      "additionalProperties": false,
      "description": "新建或修改个人普票、企业普票或企业增值税专票抬头信息。",
      "properties": {
        "bankAccount": {
          "description": "购方企业银行账号（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "bankName": {
          "description": "购方企业开户银行名称（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "buyerKind": {
          "description": "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。",
          "type": "string"
        },
        "email": {
          "description": "接收电子发票 PDF 交付通知的电子邮箱地址。",
          "nullable": true,
          "type": "string"
        },
        "invoiceType": {
          "description": "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。",
          "type": "string"
        },
        "profileId": {
          "description": "买家常用发票抬头档案唯一 ID；新建保存时可省略由服务端生成。",
          "nullable": true,
          "type": "string"
        },
        "registerAddress": {
          "description": "购方企业税务登记注册地址（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "registerPhone": {
          "description": "购方企业税务登记联系电话（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "taxId": {
          "description": "购方纳税人识别号（统一社会信用代码，企业开票必填）。",
          "nullable": true,
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "invoiceType",
        "buyerKind",
        "title"
      ],
      "title": "保存买家发票抬头请求",
      "type": "object"
    },
    "CommandsInvoiceReject": {
      "additionalProperties": false,
      "description": "财务填写明确原因驳回抬头信息有误或不满足开票条件的申请。",
      "properties": {
        "invoiceId": {
          "description": "自营订单电子发票申请单唯一 ID（`InvoiceRequest.id`）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "invoiceId",
        "reason"
      ],
      "title": "驳回买家开票申请请求",
      "type": "object"
    },
    "CommandsInvoiceRequestCreate": {
      "additionalProperties": false,
      "description": "买家针对已付自营订单提交抬头信息申请开票（金额由服务端按实付净额核算）。",
      "properties": {
        "bankAccount": {
          "description": "购方企业银行账号（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "bankName": {
          "description": "购方企业开户银行名称（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "buyerKind": {
          "description": "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。",
          "nullable": true,
          "type": "string"
        },
        "email": {
          "description": "接收电子发票 PDF 交付通知的电子邮箱地址。",
          "nullable": true,
          "type": "string"
        },
        "invoiceType": {
          "description": "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。",
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "profileId": {
          "description": "买家常用发票抬头档案唯一 ID；新建保存时可省略由服务端生成。",
          "nullable": true,
          "type": "string"
        },
        "registerAddress": {
          "description": "购方企业税务登记注册地址（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "registerPhone": {
          "description": "购方企业税务登记联系电话（申请增值税专用发票时必填）。",
          "nullable": true,
          "type": "string"
        },
        "taxId": {
          "description": "购方纳税人识别号（统一社会信用代码，企业开票必填）。",
          "nullable": true,
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "orderId"
      ],
      "title": "申请开具自营订单电子发票请求",
      "type": "object"
    },
    "CommandsLatePaymentRefund": {
      "additionalProperties": false,
      "description": "针对超期关单后才到账的迟到款生成全额冲正退款单。",
      "properties": {
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "reason"
      ],
      "title": "登记已关单迟到收款冲正退款请求",
      "type": "object"
    },
    "CommandsListingResubmit": {
      "additionalProperties": false,
      "description": "商家将已修订的商品挂牌重新送交平台独立审核。",
      "properties": {
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        }
      },
      "required": [
        "listingId"
      ],
      "title": "重新提交商品挂牌审核请求",
      "type": "object"
    },
    "CommandsListingReview": {
      "additionalProperties": false,
      "description": "核对挂牌内容版本号后批准商品公开上架或填写原因驳回。",
      "properties": {
        "approve": {
          "description": "审核或核验布尔结论：`true` 表示批准通过，`false` 表示驳回。",
          "type": "boolean"
        },
        "expectedContentVersion": {
          "description": "审核员在界面核验的商品挂牌内容版本号；若送审后商品内容或盘点版本已变更则拦截审批。",
          "format": "int64",
          "type": "integer"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "listingId",
        "expectedContentVersion",
        "approve",
        "reason"
      ],
      "title": "平台独立审核商品挂牌请求",
      "type": "object"
    },
    "CommandsListingSuspend": {
      "additionalProperties": false,
      "description": "商家或平台目录管理员下架已发布挂牌并说明原因。",
      "properties": {
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "listingId",
        "reason"
      ],
      "title": "下架商品挂牌请求",
      "type": "object"
    },
    "CommandsMemberChange": {
      "additionalProperties": false,
      "description": "为指定用户设置或清空在当前商家的预设角色列表。",
      "properties": {
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "roles": {
          "description": "用户在目标作用域下被授予的预设角色编码集合。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "userId": {
          "description": "目标平台用户账号唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "userId",
        "roles"
      ],
      "title": "变更商家成员预设角色请求",
      "type": "object"
    },
    "CommandsMerchantApply": {
      "additionalProperties": false,
      "description": "提交企业法定名称、经营类目与已上传营业资质凭证申请入驻。",
      "properties": {
        "categories": {
          "description": "商家准入经营的商品类目编码列表，或店铺主营类目列表。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "legalName": {
          "description": "企业或个体工商户营业执照登记的法定主体全称。",
          "type": "string"
        },
        "qualificationRef": {
          "description": "入驻商家上传的营业执照及相关行业资质凭证文件 ID。",
          "type": "string"
        }
      },
      "required": [
        "legalName",
        "qualificationRef",
        "categories"
      ],
      "title": "提交商家入驻申请请求",
      "type": "object"
    },
    "CommandsMerchantRestore": {
      "additionalProperties": false,
      "description": "平台审核员填写整改复核结论以恢复商家正常经营状态。",
      "properties": {
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "reason"
      ],
      "title": "恢复已暂停商家经营请求",
      "type": "object"
    },
    "CommandsMerchantResubmit": {
      "additionalProperties": false,
      "description": "入驻被驳回后更新经营类目与营业资质凭证重新提审。",
      "properties": {
        "categories": {
          "description": "商家准入经营的商品类目编码列表，或店铺主营类目列表。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "qualificationRef": {
          "description": "入驻商家上传的营业执照及相关行业资质凭证文件 ID。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "qualificationRef",
        "categories"
      ],
      "title": "重新提交商家入驻资料请求",
      "type": "object"
    },
    "CommandsMerchantReview": {
      "additionalProperties": false,
      "description": "批准或驳回商家准入申请，并在批准时核定收款主体与卖家类型。",
      "properties": {
        "approve": {
          "description": "审核或核验布尔结论：`true` 表示批准通过，`false` 表示驳回。",
          "type": "boolean"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "sellerType": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/SellerType"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。"
        }
      },
      "required": [
        "merchantId",
        "approve",
        "reason",
        "payeeRef"
      ],
      "title": "平台审核商家入驻申请请求",
      "type": "object"
    },
    "CommandsMerchantSellerTypeChange": {
      "additionalProperties": false,
      "description": "平台审核员调整商家的自营/工厂/普通商行身份标签。",
      "properties": {
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "sellerType": {
          "allOf": [
            {
              "$ref": "#/components/schemas/SellerType"
            }
          ],
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。"
        }
      },
      "required": [
        "merchantId",
        "sellerType",
        "reason"
      ],
      "title": "变更商家卖家身份类型请求",
      "type": "object"
    },
    "CommandsMerchantSuspend": {
      "additionalProperties": false,
      "description": "平台风控或审核员暂停商家新交易与上架资格并登记原因。",
      "properties": {
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "reason"
      ],
      "title": "暂停商家经营资格请求",
      "type": "object"
    },
    "CommandsMixedCreate": {
      "additionalProperties": false,
      "description": "配置按总件数或总金额分计算的同店跨 SKU 混批门槛与起订量豁免开关。",
      "properties": {
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "minimum": {
          "description": "同店混批政策要求的最低达标数值（`QUANTITY` 时为总件数，`AMOUNT` 时为人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "quantityUnit": {
          "description": "按件数混批（`thresholdType=QUANTITY`）时强制统一的计量单位名称（如 `件`、`箱`）。",
          "type": "string"
        },
        "thresholdType": {
          "description": "同店混批门槛计算方式：`QUANTITY`（按混批组内商品总件数）或 `AMOUNT`（按混批组内商品总金额分）。",
          "type": "string"
        },
        "waiveSkuMinimum": {
          "description": "达成同店混批门槛且选购至少 2 个同组 SKU 时，是否豁免单个 SKU 的最低起订量（`minOrderQty`）。",
          "type": "boolean"
        }
      },
      "required": [
        "merchantId",
        "thresholdType",
        "minimum",
        "waiveSkuMinimum",
        "quantityUnit"
      ],
      "title": "创建同店批发混批策略请求",
      "type": "object"
    },
    "CommandsOrderId": {
      "additionalProperties": false,
      "description": "指定待主动取消的目标未支付订单 ID。",
      "properties": {
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "orderId"
      ],
      "title": "交易订单标识请求",
      "type": "object"
    },
    "CommandsPaymentCreate": {
      "additionalProperties": false,
      "description": "为待支付订单选择收款渠道（微信支付或对公银行转账）并生成支付指令单。",
      "properties": {
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "channel"
      ],
      "title": "创建订单支付单请求",
      "type": "object"
    },
    "CommandsPickup": {
      "additionalProperties": false,
      "description": "门店核销员提交包裹 ID 与买家出示的 8 位提货码完成现场交付。",
      "properties": {
        "code": {
          "description": "买家出示的 8 位数字门店自提核销码（保留前导零）。",
          "type": "string"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "code"
      ],
      "title": "门店凭提货码核销自提包裹请求",
      "type": "object"
    },
    "CommandsPickupLookup": {
      "additionalProperties": false,
      "description": "在本店作用域下按 8 位提货码反查待提包裹预览明细。",
      "properties": {
        "code": {
          "description": "买家出示的 8 位数字门店自提核销码（保留前导零）。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "code"
      ],
      "title": "门店提货码单步核查请求",
      "type": "object"
    },
    "CommandsPickupPointCreate": {
      "additionalProperties": false,
      "description": "录入自提网点名称、详细地址、联系电话与营业时间。",
      "properties": {
        "address": {
          "description": "快递详细收货地址，或门店自提网点的详细街道门牌地址。",
          "type": "string"
        },
        "businessHours": {
          "description": "门店自提网点对外接待提货的营业时间说明（如 `周一至周六 09:00-18:00`）。",
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "description": "门店自提网点或合作供应商的联系电话。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "name",
        "address",
        "contactPhone"
      ],
      "title": "新增门店自提网点请求",
      "type": "object"
    },
    "CommandsPickupPointUpdate": {
      "additionalProperties": false,
      "description": "修改既有门店自提网点联系资料、营业时间或启用状态。",
      "properties": {
        "address": {
          "description": "快递详细收货地址，或门店自提网点的详细街道门牌地址。",
          "type": "string"
        },
        "businessHours": {
          "description": "门店自提网点对外接待提货的营业时间说明（如 `周一至周六 09:00-18:00`）。",
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "description": "门店自提网点或合作供应商的联系电话。",
          "type": "string"
        },
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "nullable": true,
          "type": "boolean"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "pickupPointId": {
          "description": "商家线下门店自提网点唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "pickupPointId",
        "name",
        "address",
        "contactPhone"
      ],
      "title": "更新门店自提网点请求",
      "type": "object"
    },
    "CommandsPlaceOrder": {
      "additionalProperties": false,
      "description": "引用服务端生成的有效结算预览 ID 原子锁库并生成正式采购订单。",
      "properties": {
        "checkoutQuoteId": {
          "description": "由 `checkout.preview` 生成的有效结算预览单唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "checkoutQuoteId"
      ],
      "title": "确认结算预览并创建采购订单请求",
      "type": "object"
    },
    "CommandsPreview": {
      "additionalProperties": false,
      "description": "提交选购商品列表、交付方式与收货/自提信息以获取服务端权威计价预览。",
      "properties": {
        "delivery": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Delivery"
            }
          ],
          "description": "订单或结算预览的收货与自提交付信息对象。"
        },
        "fromCart": {
          "description": "本次结算预览是否从批发进货车发起（为 `true` 时，正式下单将在同一事务内精确扣减进货车已买数量）。",
          "nullable": true,
          "type": "boolean"
        },
        "pickupPointId": {
          "description": "商家线下门店自提网点唯一 ID。",
          "nullable": true,
          "type": "string"
        },
        "selections": {
          "description": "发起结算预览时显式提交的选购挂牌及数量列表。",
          "items": {
            "$ref": "#/components/schemas/CommandsSelection"
          },
          "type": "array",
          "uniqueItems": false
        }
      },
      "required": [
        "selections",
        "delivery"
      ],
      "title": "生成采购结算预览请求",
      "type": "object"
    },
    "CommandsQuoteId": {
      "additionalProperties": false,
      "description": "指定待接受或待撤回的清仓议价报价单 ID。",
      "properties": {
        "quotationId": {
          "description": "清仓议价报价单唯一 ID；非议价直购时为空字符串或省略。",
          "nullable": true,
          "type": "string"
        }
      },
      "title": "清仓议价单标识请求",
      "type": "object"
    },
    "CommandsQuoteIssue": {
      "additionalProperties": false,
      "description": "针对买家询价单给出正式货款总价（整数分）与报价有效期。",
      "properties": {
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "quotationId": {
          "description": "清仓议价报价单唯一 ID；非议价直购时为空字符串或省略。",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "goodsCents",
        "expiresAt"
      ],
      "title": "商家签发清仓正式报价请求",
      "type": "object"
    },
    "CommandsQuoteRequest": {
      "additionalProperties": false,
      "description": "针对可议价清仓批次提交期望采购件数与议价说明。",
      "properties": {
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "message": {
          "description": "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "lotId",
        "quantity",
        "message"
      ],
      "title": "买家发起清仓议价询单请求",
      "type": "object"
    },
    "CommandsReceive": {
      "additionalProperties": false,
      "description": "按订单行提交当前包裹的累计实收合格件数。",
      "properties": {
        "cumulative": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "买家确认收货时按订单行提交的截至当前累计实收件数字典（键为 `lineId`，单调不减）。",
          "type": "object"
        },
        "shipmentId": {
          "description": "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。",
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "cumulative"
      ],
      "title": "买家确认包裹收货请求",
      "type": "object"
    },
    "CommandsReconcile": {
      "additionalProperties": false,
      "description": "导入外部银行或微信账单流水行，与系统指定账期内的收退款事实双向核对。",
      "properties": {
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "nullable": true,
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "nullable": true,
          "type": "string"
        },
        "periodEnd": {
          "description": "资金对账窗口截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "periodStart": {
          "description": "资金对账窗口起始时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "rows": {
          "description": "对账导入的流水行列表，或供应商代发对账报表导出的派单行明细列表。",
          "items": {
            "$ref": "#/components/schemas/CommandsStatementRow"
          },
          "type": "array",
          "uniqueItems": false
        },
        "sourceReference": {
          "description": "导入外部银行或微信对账单时的批次文件名或来源流水单号引用。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "sourceReference",
        "rows"
      ],
      "title": "执行资金流水窗口对账请求",
      "type": "object"
    },
    "CommandsRecordLegacyStocktake": {
      "additionalProperties": false,
      "description": "平台独立仲裁员提交实盘在库件数、盘点照片凭证及可选单件溯源明细。",
      "properties": {
        "countedOnHand": {
          "description": "平台仲裁员现场清点确认的实际仓内在库总件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "originalUnits": {
          "description": "历史清仓实物盘点时登记的原始批次找回件入库凭据与来源核定明细列表（可选）。",
          "items": {
            "$ref": "#/components/schemas/RecordLegacyStocktakeOriginalUnit"
          },
          "nullable": true,
          "type": "array",
          "uniqueItems": false
        },
        "physicalEvidenceId": {
          "description": "平台仲裁员现场实盘清仓库存时本人上传的实物盘点照片凭证 ID。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        },
        "units": {
          "description": "历史清仓实物盘点时逐件登记的关联历史售后返仓单件核实明细列表（可选）。",
          "items": {
            "$ref": "#/components/schemas/RecordLegacyStocktakeUnit"
          },
          "nullable": true,
          "type": "array",
          "uniqueItems": false
        }
      },
      "required": [
        "stockId",
        "expectedVersion",
        "countedOnHand",
        "physicalEvidenceId",
        "reason"
      ],
      "title": "登记历史清仓实物盘点请求",
      "type": "object"
    },
    "CommandsRefundCancel": {
      "additionalProperties": false,
      "description": "独立财务取消尚未发起外部渠道打款的待处理退款单并归还预算。",
      "properties": {
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "refundId": {
          "description": "关联退款单唯一 ID（`RefundOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "refundId",
        "reason"
      ],
      "title": "取消待执行退款单请求",
      "type": "object"
    },
    "CommandsRefundConfirm": {
      "additionalProperties": false,
      "description": "第二名独立平台财务核对并登记线下银行退款回单流水与实退金额分。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "externalReference": {
          "description": "线下银行退款打款完成后登记的唯一银行回单流水号。",
          "type": "string"
        },
        "refundId": {
          "description": "关联退款单唯一 ID（`RefundOrder.id`）。",
          "type": "string"
        },
        "refundedAt": {
          "description": "线下退款打款完成或异常退款收口确认的实际退款时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "refundId",
        "externalReference",
        "amountCents"
      ],
      "title": "双人复核确认线下退款完成请求",
      "type": "object"
    },
    "CommandsReprice": {
      "additionalProperties": false,
      "description": "基于乐观锁版本更新批发 SKU 的起订量、加购步长与各档阶梯单价。",
      "properties": {
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "minOrderQty": {
          "description": "单品最低起订量（MOQ，正整数；未满足同店混批豁免时单 SKU 采购量不得低于此值）。",
          "format": "int32",
          "type": "integer"
        },
        "offerId": {
          "description": "批发商品聚合唯一 ID（`WholesaleOffer.id`）。",
          "type": "string"
        },
        "purchaseStep": {
          "description": "采购数量递增步长（正整数，如整手/整箱 `5` 件一加；即使混批豁免起订量仍须满足步长倍数）。",
          "format": "int32",
          "type": "integer"
        },
        "tiers": {
          "description": "按采购数量递增排列的批发阶梯单价档位列表。",
          "items": {
            "$ref": "#/components/schemas/WholesaleOfferTier"
          },
          "type": "array",
          "uniqueItems": false
        }
      },
      "required": [
        "offerId",
        "expectedVersion",
        "minOrderQty",
        "purchaseStep",
        "tiers"
      ],
      "title": "调整批发商品阶梯价与起订门槛请求",
      "type": "object"
    },
    "CommandsReturnGoods": {
      "additionalProperties": false,
      "description": "买家寄出退货商品后提交退货承运商名称与快递运单号。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "carrier": {
          "description": "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。",
          "type": "string"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "carrier",
        "trackingNo"
      ],
      "title": "买家回填售后退货物流单号请求",
      "type": "object"
    },
    "CommandsReturnInspect": {
      "additionalProperties": false,
      "description": "商家查验退回实物成色与数量后提交验货通过或拒收说明。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "approved": {
          "description": "退货实物验货布尔结论：`true` 验货合格同意退款，`false` 验货不符拒收。",
          "nullable": true,
          "type": "boolean"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "note"
      ],
      "title": "商家售后退货验货请求",
      "type": "object"
    },
    "CommandsRoleBindingChange": {
      "additionalProperties": false,
      "description": "在平台或指定商家作用域下为用户启用或停用角色绑定。",
      "properties": {
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "roleId": {
          "description": "平台或商家自定义/预设角色定义唯一 ID。",
          "type": "string"
        },
        "scopeId": {
          "description": "当 `scopeType=MERCHANT` 时绑定的商家 ID；`PLATFORM` 级角色绑定为空字符串 `\"\"`。",
          "type": "string"
        },
        "scopeType": {
          "description": "角色或授权绑定的作用域层级：`PLATFORM`（全平台级）或 `MERCHANT`（单商家租户级）。",
          "type": "string"
        },
        "userId": {
          "description": "目标平台用户账号唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "userId",
        "roleId",
        "scopeType",
        "scopeId",
        "enabled"
      ],
      "title": "角色授权绑定变更请求",
      "type": "object"
    },
    "CommandsRoleChange": {
      "additionalProperties": false,
      "description": "平台超级管理员更新目标账号持有的平台级内置角色集合。",
      "properties": {
        "roles": {
          "description": "用户在目标作用域下被授予的预设角色编码集合。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "userId": {
          "description": "目标平台用户账号唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "userId",
        "roles"
      ],
      "title": "设置平台内置角色请求",
      "type": "object"
    },
    "CommandsRoleCreate": {
      "additionalProperties": false,
      "description": "在平台或商家作用域下创建带唯一编码与受控权限集合的角色。",
      "properties": {
        "code": {
          "description": "自定义角色在所属作用域内的唯一英文/下划线编码。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "permissions": {
          "description": "经实时聚合计算出的细粒度受控权限码集合（均源自 `PermissionCatalog`，如 `merchant.order.ship`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "scopeId": {
          "description": "当 `scopeType=MERCHANT` 时绑定的商家 ID；`PLATFORM` 级角色绑定为空字符串 `\"\"`。",
          "type": "string"
        },
        "scopeType": {
          "description": "角色或授权绑定的作用域层级：`PLATFORM`（全平台级）或 `MERCHANT`（单商家租户级）。",
          "type": "string"
        }
      },
      "required": [
        "scopeType",
        "scopeId",
        "code",
        "name",
        "permissions"
      ],
      "title": "创建自定义角色请求",
      "type": "object"
    },
    "CommandsRoleUpdate": {
      "additionalProperties": false,
      "description": "修改自定义角色显示名称、权限码列表或启用状态。",
      "properties": {
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "permissions": {
          "description": "经实时聚合计算出的细粒度受控权限码集合（均源自 `PermissionCatalog`，如 `merchant.order.ship`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "roleId": {
          "description": "平台或商家自定义/预设角色定义唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "roleId",
        "name",
        "permissions",
        "enabled"
      ],
      "title": "更新自定义角色请求",
      "type": "object"
    },
    "CommandsSelection": {
      "additionalProperties": false,
      "description": "指定单条挂牌 ID、采购件数及清仓议价转单时的已接受报价单 ID。",
      "properties": {
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "quotationId": {
          "description": "清仓议价报价单唯一 ID；非议价直购时为空字符串或省略。",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "listingId",
        "quantity"
      ],
      "title": "结算预览选购商品项",
      "type": "object"
    },
    "CommandsShip": {
      "additionalProperties": false,
      "description": "按订单行提交本次发货件数及快递单号或自提网点备货信息。",
      "properties": {
        "carrier": {
          "description": "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。",
          "type": "string"
        },
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "pickupExpiresAt": {
          "description": "门店自提包裹的最晚提货截止时间（ISO-8601 UTC 时间；快递包裹为 `null` 或空）。",
          "format": "date-time",
          "type": "string"
        },
        "pickupLocation": {
          "description": "包裹备货存放的具体门店柜台或仓位说明。",
          "nullable": true,
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。",
          "type": "object"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "quantities",
        "carrier",
        "trackingNo",
        "pickupExpiresAt"
      ],
      "title": "商家创建发货包裹或备货单请求",
      "type": "object"
    },
    "CommandsStatementRow": {
      "additionalProperties": false,
      "description": "导入的单条外部银行或微信收款/退款流水记录。",
      "properties": {
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "nullable": true,
          "type": "string"
        },
        "entryType": {
          "description": "外部对账流水行类型：`PAYMENT`（收款入账）或 `REFUND`（退款支出）。",
          "nullable": true,
          "type": "string"
        },
        "occurredAt": {
          "description": "业务事件、审计记录、时间线动作或外部流水实际发生时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "paidCents": {
          "description": "对账流水行中的实收金额，或退款预算账本中各订单行已确认退出的货款金额字典（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "nullable": true,
          "type": "string"
        },
        "providerRefundNo": {
          "description": "微信支付或银行返回的唯一外部退款流水号。",
          "nullable": true,
          "type": "string"
        },
        "providerTradeNo": {
          "description": "支付渠道（微信支付 `transaction_id` 或银行/测试通道）返回的唯一外部实收交易流水号。",
          "nullable": true,
          "type": "string"
        },
        "refundedCents": {
          "description": "累计已确认退回买家的金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "paidCents",
        "refundedCents"
      ],
      "title": "外部资金对账单流水明细行",
      "type": "object"
    },
    "CommandsStockAdjust": {
      "additionalProperties": false,
      "description": "基于当前库存乐观锁版本提交正负库存增减量与盘点原因。",
      "properties": {
        "delta": {
          "description": "库存手工调整或进货车批量变更时的正负整数增减件数。",
          "format": "int32",
          "type": "integer"
        },
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        }
      },
      "required": [
        "stockId",
        "expectedVersion",
        "delta",
        "reason"
      ],
      "title": "手工调整本地库存请求",
      "type": "object"
    },
    "CommandsStorefrontSave": {
      "additionalProperties": false,
      "description": "配置公开店铺名称、Logo 凭证、简介、客服电话与自提地址。",
      "properties": {
        "intro": {
          "description": "商家店铺主营业务与实力简介。",
          "type": "string"
        },
        "logoRef": {
          "description": "商家店铺品牌 Logo 图片凭证 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "pickupAddress": {
          "description": "店铺主页公示的默认线下提货点概览地址。",
          "type": "string"
        },
        "servicePhone": {
          "description": "店铺对外公示的售后与采购咨询联系电话。",
          "type": "string"
        },
        "shopName": {
          "description": "公开展示的商家店铺名称。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "shopName",
        "logoRef",
        "intro",
        "servicePhone",
        "pickupAddress"
      ],
      "title": "保存商家店铺主页请求",
      "type": "object"
    },
    "CommandsSupplierApiShip": {
      "additionalProperties": false,
      "description": "凭供应商 API 密钥回传派单发货承运商、运单号、外部单号与各行实发数量。",
      "properties": {
        "carrier": {
          "description": "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。",
          "type": "string"
        },
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "nullable": true,
          "type": "string"
        },
        "dispatchId": {
          "description": "合作供应商一件代发派单唯一 ID（`FulfillmentDispatch.id`）。",
          "type": "string"
        },
        "externalShipmentNo": {
          "description": "合作供应商外部 ERP 系统传入的唯一发货单号，用于回调接口幂等去重。",
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。",
          "type": "object"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        }
      },
      "required": [
        "dispatchId",
        "externalShipmentNo",
        "quantities",
        "carrier",
        "trackingNo"
      ],
      "title": "供应商外部 ERP 回调发货请求",
      "type": "object"
    },
    "CommandsSupplierCreate": {
      "additionalProperties": false,
      "description": "在商家工作台登记合作一件代发供应商名称与联络资料。",
      "properties": {
        "contactName": {
          "description": "合作供应商或业务网点的日常对接联系人姓名。",
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "description": "门店自提网点或合作供应商的联系电话。",
          "nullable": true,
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "name"
      ],
      "title": "新建合作代发供应商请求",
      "type": "object"
    },
    "CommandsSupplierId": {
      "additionalProperties": false,
      "description": "指定待吊销开放 API 密钥的合作供应商 ID。",
      "properties": {
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "supplierId"
      ],
      "title": "合作供应商标识请求",
      "type": "object"
    },
    "CommandsSupplierMembersSet": {
      "additionalProperties": false,
      "description": "绑定可登录 `#supplier` 门户处理该供应商派单的用户 ID 集合。",
      "properties": {
        "memberUserIds": {
          "description": "绑定至该合作代发供应商门户的平台用户 ID 列表。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "supplierId",
        "memberUserIds"
      ],
      "title": "设置供应商门户操作成员请求",
      "type": "object"
    },
    "CommandsSupplierStateChange": {
      "additionalProperties": false,
      "description": "切换供应商为启用（`ACTIVE`）或停用（`DISABLED`）并记录原因。",
      "properties": {
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "state": {
          "description": "目标供应商状态：`ACTIVE`（启用）或 `DISABLED`（停用）。",
          "type": "string"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "supplierId",
        "state",
        "reason"
      ],
      "title": "启停合作代发供应商请求",
      "type": "object"
    },
    "CommandsSupplierUpdate": {
      "additionalProperties": false,
      "description": "更新既有合作供应商名称、联系人、电话与备注。",
      "properties": {
        "contactName": {
          "description": "合作供应商或业务网点的日常对接联系人姓名。",
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "description": "门店自提网点或合作供应商的联系电话。",
          "nullable": true,
          "type": "string"
        },
        "name": {
          "description": "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。",
          "type": "string"
        },
        "note": {
          "description": "业务备注、核款说明、验货记录或时间线补充说明。",
          "nullable": true,
          "type": "string"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "supplierId",
        "name"
      ],
      "title": "修改合作代发供应商资料请求",
      "type": "object"
    },
    "CommandsTestPayment": {
      "additionalProperties": false,
      "description": "仅在测试通道开启时模拟确认支付单实收金额与测试流水号。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        },
        "providerTradeNo": {
          "description": "支付渠道（微信支付 `transaction_id` 或银行/测试通道）返回的唯一外部实收交易流水号。",
          "type": "string"
        }
      },
      "required": [
        "paymentId",
        "amountCents",
        "payeeRef",
        "providerTradeNo"
      ],
      "title": "非生产测试支付确认请求",
      "type": "object"
    },
    "CommandsUserStatusChange": {
      "additionalProperties": false,
      "description": "平台超级管理员启用或冻结指定用户账号并登记原因。",
      "properties": {
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "userId": {
          "description": "目标平台用户账号唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "userId",
        "enabled",
        "reason"
      ],
      "title": "启停平台用户账号请求",
      "type": "object"
    },
    "CommandsVerifyLegacyFulfillment": {
      "additionalProperties": false,
      "description": "基于实盘凭证核销待核历史清仓订单的实物交付状态。",
      "properties": {
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "physicalEvidenceId": {
          "description": "平台仲裁员现场实盘清仓库存时本人上传的实物盘点照片凭证 ID。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        }
      },
      "required": [
        "stockId",
        "expectedVersion",
        "orderId",
        "physicalEvidenceId",
        "reason"
      ],
      "title": "核实历史清仓关联订单履约请求",
      "type": "object"
    },
    "CommandsVerifyLegacyRestockUnit": {
      "additionalProperties": false,
      "description": "凭现场验货照片与单件实物标签释放冻结的历史返仓可售额度。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "physicalEvidenceId": {
          "description": "平台仲裁员现场实盘清仓库存时本人上传的实物盘点照片凭证 ID。",
          "type": "string"
        },
        "physicalUnitRef": {
          "description": "仓内单件清仓实物粘贴的唯一防伪盘点标签或机身序列号。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "unitNumber": {
          "description": "订单行或清仓资产行内的从 1 开始的单件序号（用于逐件实物溯源）。",
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "afterSalesId",
        "lineId",
        "unitNumber",
        "physicalUnitRef",
        "physicalEvidenceId",
        "reason"
      ],
      "title": "逐件核销历史清仓售后返仓额度请求",
      "type": "object"
    },
    "CommandsVoucherSubmit": {
      "additionalProperties": false,
      "description": "关联已上传银行回单图片凭证列表并附汇款备注。",
      "properties": {
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "payerNote": {
          "description": "买家上传对公转账银行水单时填写的汇款户名、尾号或附言说明。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "paymentId",
        "evidenceIds",
        "payerNote"
      ],
      "title": "提交对公转账银行水单请求",
      "type": "object"
    },
    "CommandsWaybillIssue": {
      "additionalProperties": false,
      "description": "按商家自有仓订单或供应商代发派单向指定承运商编码申请电子面单。",
      "properties": {
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "type": "string"
        },
        "dispatchId": {
          "description": "合作供应商一件代发派单唯一 ID（`FulfillmentDispatch.id`）。",
          "nullable": true,
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "nullable": true,
          "type": "string"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "carrierCode"
      ],
      "title": "申请电子面单取号请求",
      "type": "object"
    },
    "CommandsWechatShippingRetry": {
      "additionalProperties": false,
      "description": "指定待重新上传至微信发货管理接口的同步记录 ID。",
      "properties": {
        "syncId": {
          "description": "微信支付发货信息同步记录唯一 ID（格式通常为 `wxship_<shipmentId>`）。",
          "type": "string"
        }
      },
      "required": [
        "syncId"
      ],
      "title": "重投微信发货信息同步单请求",
      "type": "object"
    },
    "CommandsWholesaleCreate": {
      "additionalProperties": false,
      "description": "提交批发商品 SPU/SKU、阶梯价、起订步长、规格属性、初始库存与履约配置。",
      "properties": {
        "category": {
          "description": "商品所属平台标准类目编码。",
          "type": "string"
        },
        "deliveryFeeCents": {
          "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
          "items": {
            "$ref": "#/components/schemas/DeliveryMethod"
          },
          "type": "array",
          "uniqueItems": true
        },
        "description": {
          "description": "批发商品图文规格说明，或物流轨迹节点的详细事件描述。",
          "type": "string"
        },
        "fulfillmentMode": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/FulfillmentMode"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。"
        },
        "images": {
          "description": "商品实拍展示图片凭证 ID 列表（按展示顺序排列，首张作为主图）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "minOrderQty": {
          "description": "单品最低起订量（MOQ，正整数；未满足同店混批豁免时单 SKU 采购量不得低于此值）。",
          "format": "int32",
          "type": "integer"
        },
        "mixedGroupId": {
          "description": "绑定的同店混批门槛策略组 ID；为空字符串表示不参与跨 SKU 混批。",
          "type": "string"
        },
        "purchaseStep": {
          "description": "采购数量递增步长（正整数，如整手/整箱 `5` 件一加；即使混批豁免起订量仍须满足步长倍数）。",
          "format": "int32",
          "type": "integer"
        },
        "skuCode": {
          "description": "商家内部商品规格编码（SKU 条码或货号）。",
          "type": "string"
        },
        "specs": {
          "additionalProperties": {
            "type": "string"
          },
          "description": "批发商品的规格属性键值对字典（如 `{\"颜色\": \"藏青\", \"尺码\": \"XXL\"}`）。",
          "nullable": true,
          "type": "object"
        },
        "spuId": {
          "description": "批发标准产品编码（SPU），同一款式不同颜色尺码的多规格批发商品共享同一 `spuId`。",
          "type": "string"
        },
        "stock": {
          "description": "创建批发商品时初始化的本地可售在库件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "nullable": true,
          "type": "string"
        },
        "tiers": {
          "description": "按采购数量递增排列的批发阶梯单价档位列表。",
          "items": {
            "$ref": "#/components/schemas/WholesaleOfferTier"
          },
          "type": "array",
          "uniqueItems": false
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "unit": {
          "description": "商品销售与库存计量的中文单位名称（如 `件`、`批`、`台`、`箱`）。",
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "spuId",
        "skuCode",
        "title",
        "category",
        "unit",
        "minOrderQty",
        "purchaseStep",
        "tiers",
        "mixedGroupId",
        "deliveryMethods",
        "deliveryFeeCents",
        "description",
        "images",
        "stock"
      ],
      "title": "创建批发商品（SKU）请求",
      "type": "object"
    },
    "CommandsWholesaleRevise": {
      "additionalProperties": false,
      "description": "基于乐观锁版本修改批发商品标题、图文详情、运费与履约信息。",
      "properties": {
        "deliveryFeeCents": {
          "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
          "items": {
            "$ref": "#/components/schemas/DeliveryMethod"
          },
          "type": "array",
          "uniqueItems": true
        },
        "description": {
          "description": "批发商品图文规格说明，或物流轨迹节点的详细事件描述。",
          "type": "string"
        },
        "expectedVersion": {
          "description": "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。",
          "format": "int64",
          "type": "integer"
        },
        "fulfillmentMode": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/FulfillmentMode"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。"
        },
        "images": {
          "description": "商品实拍展示图片凭证 ID 列表（按展示顺序排列，首张作为主图）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "offerId": {
          "description": "批发商品聚合唯一 ID（`WholesaleOffer.id`）。",
          "type": "string"
        },
        "specs": {
          "additionalProperties": {
            "type": "string"
          },
          "description": "批发商品的规格属性键值对字典（如 `{\"颜色\": \"藏青\", \"尺码\": \"XXL\"}`）。",
          "nullable": true,
          "type": "object"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "nullable": true,
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "offerId",
        "expectedVersion",
        "title",
        "description",
        "images",
        "deliveryMethods",
        "deliveryFeeCents"
      ],
      "title": "修订批发商品资料请求",
      "type": "object"
    },
    "Delivery": {
      "additionalProperties": false,
      "description": "结算预览时提交的交付方式、快递收件人地址或所选门店自提网点信息。",
      "properties": {
        "address": {
          "description": "快递详细收货地址，或门店自提网点的详细街道门牌地址。",
          "nullable": true,
          "type": "string"
        },
        "method": {
          "allOf": [
            {
              "$ref": "#/components/schemas/DeliveryMethod"
            }
          ],
          "description": "本次订单或包裹采用的交付方式（`SHIP` 快递发货 / `PICKUP` 门店自提）。"
        },
        "phone": {
          "description": "收货人或提货人联系电话（平台列表及非买家/非商家读者自动脱敏中间四位）。",
          "type": "string"
        },
        "pickupPointHours": {
          "description": "订单成交瞬间固化的所选门店自提网点营业时间快照。",
          "nullable": true,
          "type": "string"
        },
        "pickupPointId": {
          "description": "商家线下门店自提网点唯一 ID。",
          "nullable": true,
          "type": "string"
        },
        "pickupPointName": {
          "description": "订单成交瞬间固化的所选门店自提网点名称快照。",
          "nullable": true,
          "type": "string"
        },
        "pickupPointPhone": {
          "description": "订单成交瞬间固化的所选门店自提网点联系电话快照。",
          "nullable": true,
          "type": "string"
        },
        "receiver": {
          "description": "收货人或提货联系人姓名（无订单运营权限的平台核款角色查看时自动遮盖为 `***`）。",
          "type": "string"
        }
      },
      "required": [
        "method",
        "receiver",
        "phone"
      ],
      "title": "订单收货或门店自提交付输入",
      "type": "object"
    },
    "DeliveryMethod": {
      "description": "交易商品支持的履约交付方式：`SHIP` 为快递物流发运，`PICKUP` 为买家凭 8 位提货码到指定直营/商家门店自提。\n\n可选枚举值：\n- `SHIP`（快递物流发货）：按买家收货地址通过快递或快运物流承运派送。\n- `PICKUP`（线下门店自提）：买家选择商家启用中的自提网点，备货完成后凭 8 位提货码到店核销提货。",
      "enum": [
        "SHIP",
        "PICKUP"
      ],
      "title": "订单交付方式",
      "type": "string",
      "x-apifox-enum": [
        {
          "description": "按买家收货地址通过快递或快运物流承运派送。",
          "name": "快递物流发货",
          "value": "SHIP"
        },
        {
          "description": "买家选择商家启用中的自提网点，备货完成后凭 8 位提货码到店核销提货。",
          "name": "线下门店自提",
          "value": "PICKUP"
        }
      ]
    },
    "DeliveryResponseDTO": {
      "additionalProperties": false,
      "description": "固化在订单或预览单中的快递收件信息（平台非订单岗自动脱敏）或门店自提网点快照。",
      "properties": {
        "address": {
          "description": "快递详细收货地址，或门店自提网点的详细街道门牌地址。",
          "type": "string"
        },
        "method": {
          "description": "本次订单或包裹采用的交付方式（`SHIP` 快递发货 / `PICKUP` 门店自提）。",
          "type": "string"
        },
        "phone": {
          "description": "收货人或提货人联系电话（平台列表及非买家/非商家读者自动脱敏中间四位）。",
          "type": "string"
        },
        "pickupPointHours": {
          "description": "订单成交瞬间固化的所选门店自提网点营业时间快照。",
          "type": "string"
        },
        "pickupPointId": {
          "description": "商家线下门店自提网点唯一 ID。",
          "type": "string"
        },
        "pickupPointName": {
          "description": "订单成交瞬间固化的所选门店自提网点名称快照。",
          "type": "string"
        },
        "pickupPointPhone": {
          "description": "订单成交瞬间固化的所选门店自提网点联系电话快照。",
          "type": "string"
        },
        "receiver": {
          "description": "收货人或提货联系人姓名（无订单运营权限的平台核款角色查看时自动遮盖为 `***`）。",
          "type": "string"
        }
      },
      "required": [
        "method",
        "receiver",
        "phone",
        "address",
        "pickupPointId",
        "pickupPointName",
        "pickupPointPhone",
        "pickupPointHours"
      ],
      "title": "订单交付地址或自提网点快照",
      "type": "object"
    },
    "Disclosure": {
      "additionalProperties": false,
      "description": "清仓商品必填的成色等级、已知瑕疵、出厂年份、所在地、实拍图及交接售后约定。",
      "properties": {
        "afterSalesTerms": {
          "description": "清仓特殊商品约定的验货期与售后退换边界说明。",
          "type": "string"
        },
        "condition": {
          "description": "清仓货物成色等级编码（如 `NEW_UNUSED` 全新尾货、`LIKE_NEW` 九五新、`GOOD` 正常使用痕迹、`DEFECTIVE` 瑕疵待修）。",
          "type": "string"
        },
        "defects": {
          "description": "清仓货物已知外观、功能或包装瑕疵的如实文字披露说明。",
          "type": "string"
        },
        "handoverTerms": {
          "description": "清仓货物提货装卸、物流费用承担与现场交接责任条款说明。",
          "type": "string"
        },
        "images": {
          "description": "商品实拍展示图片凭证 ID 列表（按展示顺序排列，首张作为主图）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "manufactureYear": {
          "description": "清仓设备或货物的出厂/生产年份（四位整数，未知时可为 `null`）。",
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "ownershipDeclaration": {
          "description": "卖家对清仓处置资产合法所有权及无权利瑕疵的承诺声明。",
          "nullable": true,
          "type": "string"
        },
        "policyVersion": {
          "description": "适用的平台清仓交易披露规范版本号。",
          "type": "string"
        },
        "publicLocation": {
          "description": "清仓货物当前存放的城市或仓库片区公开位置说明。",
          "type": "string"
        }
      },
      "required": [
        "condition",
        "defects",
        "publicLocation",
        "images",
        "handoverTerms",
        "afterSalesTerms",
        "policyVersion"
      ],
      "title": "企业清仓结构化瑕疵与交易条款披露输入",
      "type": "object"
    },
    "EnrichedAFTER_SALESBuyer": {
      "additionalProperties": false,
      "description": "在买家售后单基础上单次批量附带关联脱敏订单摘要（`_order`）与退款单摘要（`_refund`）。",
      "properties": {
        "_order": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/TradeOrderResponseDTO"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "列表 `enrich=true` 时批量附带的关联交易订单受控摘要（遵循当前读者的订单脱敏规则）。"
        },
        "_refund": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesRefundOrder"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "列表 `enrich=true` 时批量附带的关联退款单摘要（未生成退款单时为 `null`）。"
        },
        "allocation": {
          "allOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesAllocation"
            }
          ],
          "description": "售后单在各订单行及运费上冻结/核定的退款件数与金额分摊对象。"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "decisionReason": {
          "description": "商家售后初审或平台仲裁员做出的裁决理由说明。",
          "type": "string"
        },
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "legacyRestockSource": {
          "description": "历史清仓售后单经平台仲裁核定的库存来源类型标记。",
          "type": "boolean"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "returnCarrier": {
          "description": "买家退货寄回时填写的快递公司名称。",
          "nullable": true,
          "type": "string"
        },
        "returnTracking": {
          "description": "买家退货寄回时填写的退货物流运单号。",
          "nullable": true,
          "type": "string"
        },
        "reviewDeadline": {
          "description": "当前售后阶段等待商家响应或买家退货/申诉的超时截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "timeline": {
          "description": "售后单从发起、初审、申诉、退货、验货到完结的不可篡改操作时间线列表。",
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTimelineEntry"
          },
          "type": "array"
        },
        "type": {
          "description": "业务单据子类型标识。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "买家售后列表聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedAFTER_SALESStaff": {
      "additionalProperties": false,
      "description": "在售后单基础上按商家或独立平台仲裁权限附带订单、退款单及历史包裹/盘点核查候选项。",
      "properties": {
        "_historicalShipmentEvidenceOptions": {
          "additionalProperties": {
            "additionalProperties": {
              "format": "int64",
              "type": "integer"
            },
            "type": "object"
          },
          "description": "平台独立仲裁员查询售后 `enrich=true` 时，需要补充退款回单与承运凭证方可归属的包裹候选项。",
          "type": "object"
        },
        "_historicalShipmentOptions": {
          "additionalProperties": {
            "additionalProperties": {
              "format": "int64",
              "type": "integer"
            },
            "type": "object"
          },
          "description": "平台独立仲裁员查询售后 `enrich=true` 时，按行返回具备确定时间顺序的可归属包裹候选项。",
          "type": "object"
        },
        "_legacyStockReviews": {
          "additionalProperties": {
            "additionalProperties": false,
            "properties": {
              "countRequired": {
                "description": "该历史清仓库存项是否必须先执行仓内实物盘点登记（`inventory.recordLegacyStocktake`）。",
                "type": "boolean"
              },
              "onHand": {
                "description": "仓库当前物理在库总件数（包含已被未完结订单锁定的预占件数，非负整数）。",
                "format": "int64",
                "type": "integer"
              },
              "pendingOrders": {
                "description": "该清仓库存项下尚待逐笔核实实物去向的历史关联订单 ID 列表。",
                "items": {
                  "type": "string"
                },
                "type": "array"
              },
              "releaseLimit": {
                "description": "当前清仓售后行最多允许核实释放的历史返仓件数上限。",
                "format": "int64",
                "type": "integer"
              },
              "reserved": {
                "description": "当前已被待支付或待发货订单原子预占锁定的库存件数（非负整数）。",
                "format": "int64",
                "type": "integer"
              },
              "saleMode": {
                "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
                "type": "string"
              },
              "stockId": {
                "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
                "type": "string"
              },
              "version": {
                "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
                "format": "int64",
                "type": "integer"
              }
            },
            "type": "object"
          },
          "description": "平台独立仲裁员查询售后 `enrich=true` 时，按行返回的历史清仓实盘核查状态与待核订单列表。",
          "type": "object"
        },
        "_order": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/FinanceOrderResponseDTO"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "列表 `enrich=true` 时批量附带的关联交易订单受控摘要（遵循当前读者的订单脱敏规则）。"
        },
        "_refund": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesRefundOrder"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "列表 `enrich=true` 时批量附带的关联退款单摘要（未生成退款单时为 `null`）。"
        },
        "_refundSourceOptions": {
          "additionalProperties": {
            "additionalProperties": {
              "format": "int64",
              "type": "integer"
            },
            "type": "object"
          },
          "description": "平台独立仲裁员核定历史售后库存来源时可选的合法来源池列表。",
          "type": "object"
        },
        "allocation": {
          "allOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesAllocation"
            }
          ],
          "description": "售后单在各订单行及运费上冻结/核定的退款件数与金额分摊对象。"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "decisionReason": {
          "description": "商家售后初审或平台仲裁员做出的裁决理由说明。",
          "type": "string"
        },
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "legacyRestockSource": {
          "description": "历史清仓售后单经平台仲裁核定的库存来源类型标记。",
          "type": "boolean"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "returnCarrier": {
          "description": "买家退货寄回时填写的快递公司名称。",
          "nullable": true,
          "type": "string"
        },
        "returnTracking": {
          "description": "买家退货寄回时填写的退货物流运单号。",
          "nullable": true,
          "type": "string"
        },
        "reviewDeadline": {
          "description": "当前售后阶段等待商家响应或买家退货/申诉的超时截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "timeline": {
          "description": "售后单从发起、初审、申诉、退货、验货到完结的不可篡改操作时间线列表。",
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTimelineEntry"
          },
          "type": "array"
        },
        "type": {
          "description": "业务单据子类型标识。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "商家/平台售后列表聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedINVOICESStaff": {
      "additionalProperties": false,
      "description": "在开票申请记录基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），不暴露商家审核或 PII 字段。",
      "properties": {
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "bankAccount": {
          "description": "购方企业银行账号（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "bankName": {
          "description": "购方企业开户银行名称（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "buyerKind": {
          "description": "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。",
          "type": "string"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "email": {
          "description": "接收电子发票 PDF 交付通知的电子邮箱地址。",
          "type": "string"
        },
        "evidenceId": {
          "description": "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。",
          "type": "string"
        },
        "history": {
          "description": "该发票申请单下历次归档的蓝票与红字冲销发票文档记录列表。",
          "items": {
            "$ref": "#/components/schemas/ReadResponsesInvoiceDocument"
          },
          "type": "array"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "invoiceNo": {
          "description": "已开具的正式数电蓝字发票号码（全局唯一）。",
          "type": "string"
        },
        "invoiceType": {
          "description": "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。",
          "type": "string"
        },
        "issuedAt": {
          "description": "财务上传并开具蓝字电子发票的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "issuedBy": {
          "description": "上传并确认开具蓝字电子发票的平台财务人员账号 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "redAmountVerificationRequired": {
          "description": "历史无金额格式红冲记录是否仍需财务补录核实实际红冲金额是否足额。",
          "type": "boolean"
        },
        "redFlushEvidenceId": {
          "description": "财务上传的红字冲销电子发票 PDF 凭证 ID（可选）。",
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "description": "因订单退款冲销登记的正式红字发票号码。",
          "type": "string"
        },
        "redFlushReason": {
          "description": "触发发票待红冲的系统或业务原因说明（如关联订单发生退款成功）。",
          "type": "string"
        },
        "redFlushedAt": {
          "description": "财务完成红字发票冲销登记的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "redFlushedBy": {
          "description": "完成红字发票冲销登记的平台财务人员账号 ID。",
          "type": "string"
        },
        "registerAddress": {
          "description": "购方企业税务登记注册地址（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "registerPhone": {
          "description": "购方企业税务登记联系电话（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "rejectReason": {
          "description": "财务驳回开票申请时填写的具体原因说明。",
          "type": "string"
        },
        "state": {
          "description": "发票状态：`REQUESTED`、`ISSUED`、`REJECTED`、`RED_FLUSH_REQUIRED`、`RED_FLUSH_PENDING_VERIFICATION` 或 `RED_FLUSHED`。",
          "type": "string"
        },
        "taxId": {
          "description": "购方纳税人识别号（统一社会信用代码，企业开票必填）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "平台/商家自营开票列表聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedLISTINGSBuyer": {
      "additionalProperties": false,
      "description": "在挂牌记录基础上附带公开商品详情、商家名称与卖家身份标签。",
      "properties": {
        "_conditionReviewRequired": {
          "description": "清仓挂牌是否存在盘点找回件等待审核员人工复核成色披露（为 `true` 时禁止批量一键过审）。",
          "type": "boolean"
        },
        "_detail": {
          "anyOf": [
            {
              "anyOf": [
                {
                  "$ref": "#/components/schemas/CommandResponsesWholesaleOffer"
                },
                {
                  "$ref": "#/components/schemas/CommandResponsesClearanceLot"
                }
              ]
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "挂牌列表 `enrich=true` 时批量附带的对应清仓批次或批发商品详情。"
        },
        "_effectiveState": {
          "description": "服务端按当前时钟与关联批次快照动态派生的有效展示状态（如已到期清仓挂牌返回 `EXPIRED`，已过期或因批次修订/下架失效的议价单返回 `EXPIRED` / `INVALIDATED`；不改写持久化 `state`）。",
          "type": "string"
        },
        "_expired": {
          "description": "服务端按当前时钟判定的到期标记（清仓挂牌已过截止时间或未成交议价单/其所属清仓批次已过期时为 `true`）。",
          "type": "boolean"
        },
        "_inventory": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesInventoryItem"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "挂牌管理列表 `enrich=true` 且调用方具备库存读权限时附带的实时库存聚合快照。"
        },
        "_merchantActive": {
          "description": "列表 `enrich=true` 时附带的所属商家当前是否处于 `ACTIVE` 状态。",
          "type": "boolean"
        },
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "contentVersion": {
          "description": "商品挂牌内容修订版本号（每次修改披露、价格或盘点找回件时递增）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "publishedAt": {
          "description": "商品挂牌最近一次审核通过上架的时间（ISO-8601 UTC 时间戳；未上架过为 `null`）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "reviewReason": {
          "description": "商品挂牌最近一次平台审核通过或驳回的审核意见。",
          "type": "string"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        },
        "targetId": {
          "description": "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "买家侧挂牌聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedLISTINGSStaff": {
      "additionalProperties": false,
      "description": "在挂牌记录基础上批量附带商品详情、授权库存快照、店铺状态及清仓找回件成色复审标记。",
      "properties": {
        "_conditionReviewRequired": {
          "description": "清仓挂牌是否存在盘点找回件等待审核员人工复核成色披露（为 `true` 时禁止批量一键过审）。",
          "type": "boolean"
        },
        "_detail": {
          "anyOf": [
            {
              "anyOf": [
                {
                  "$ref": "#/components/schemas/CommandResponsesWholesaleOffer"
                },
                {
                  "$ref": "#/components/schemas/CommandResponsesClearanceLot"
                }
              ]
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "挂牌列表 `enrich=true` 时批量附带的对应清仓批次或批发商品详情。"
        },
        "_effectiveState": {
          "description": "服务端按当前时钟与关联批次快照动态派生的有效展示状态（如已到期清仓挂牌返回 `EXPIRED`，已过期或因批次修订/下架失效的议价单返回 `EXPIRED` / `INVALIDATED`；不改写持久化 `state`）。",
          "type": "string"
        },
        "_expired": {
          "description": "服务端按当前时钟判定的到期标记（清仓挂牌已过截止时间或未成交议价单/其所属清仓批次已过期时为 `true`）。",
          "type": "boolean"
        },
        "_inventory": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesInventoryItem"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "挂牌管理列表 `enrich=true` 且调用方具备库存读权限时附带的实时库存聚合快照。"
        },
        "_merchantActive": {
          "description": "列表 `enrich=true` 时附带的所属商家当前是否处于 `ACTIVE` 状态。",
          "type": "boolean"
        },
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "contentVersion": {
          "description": "商品挂牌内容修订版本号（每次修改披露、价格或盘点找回件时递增）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "publishedAt": {
          "description": "商品挂牌最近一次审核通过上架的时间（ISO-8601 UTC 时间戳；未上架过为 `null`）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "reviewReason": {
          "description": "商品挂牌最近一次平台审核通过或驳回的审核意见。",
          "type": "string"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        },
        "targetId": {
          "description": "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "商家/平台挂牌管理聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedMERCHANTSBuyer": {
      "additionalProperties": false,
      "description": "在商家档案基础上附带店铺主页名称、Logo、客服电话与启用中的自提网点计数。",
      "properties": {
        "_logoRef": {
          "description": "商家列表 `enrich=true` 时附带的店铺 Logo 凭证 ID。",
          "type": "string"
        },
        "_pickupAddress": {
          "description": "商家列表 `enrich=true` 时附带的店铺默认自提地址。",
          "type": "string"
        },
        "_pickupPointCount": {
          "description": "商家列表 `enrich=true` 时按授权页精确统计的该店 `ACTIVE` 启用自提网点数量。",
          "format": "int64",
          "type": "integer"
        },
        "_servicePhone": {
          "description": "商家列表 `enrich=true` 时附带的店铺客服电话。",
          "type": "string"
        },
        "_shopName": {
          "description": "商家列表 `enrich=true` 时附带的店铺名称。",
          "type": "string"
        },
        "_storefront": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesStorefront"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商家管理列表 `enrich=true` 时附带的店铺主页配置对象。"
        },
        "categories": {
          "description": "商家准入经营的商品类目编码列表，或店铺主营类目列表。",
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "legalName": {
          "description": "企业或个体工商户营业执照登记的法定主体全称。",
          "type": "string"
        },
        "members": {
          "additionalProperties": {
            "items": {
              "type": "string"
            },
            "type": "array"
          },
          "description": "商家内部成员账号 ID 到其所持商家角色编码列表的映射字典。",
          "type": "object"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "qualificationRef": {
          "description": "入驻商家上传的营业执照及相关行业资质凭证文件 ID。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "selfOperated": {
          "description": "是否为平台公司直营主体商家（与 `sellerType == SELF_OPERATED` 同步）。",
          "type": "boolean"
        },
        "sellerType": {
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "公开商家聚合增强视图",
      "type": "object"
    },
    "EnrichedMERCHANTSStaff": {
      "additionalProperties": false,
      "description": "面向平台审核员一次性返回商家准入档案、店铺配置详情及该店启用中的自提网点总数。",
      "properties": {
        "_logoRef": {
          "description": "商家列表 `enrich=true` 时附带的店铺 Logo 凭证 ID。",
          "type": "string"
        },
        "_pickupAddress": {
          "description": "商家列表 `enrich=true` 时附带的店铺默认自提地址。",
          "type": "string"
        },
        "_pickupPointCount": {
          "description": "商家列表 `enrich=true` 时按授权页精确统计的该店 `ACTIVE` 启用自提网点数量。",
          "format": "int64",
          "type": "integer"
        },
        "_servicePhone": {
          "description": "商家列表 `enrich=true` 时附带的店铺客服电话。",
          "type": "string"
        },
        "_shopName": {
          "description": "商家列表 `enrich=true` 时附带的店铺名称。",
          "type": "string"
        },
        "_storefront": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesStorefront"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "商家管理列表 `enrich=true` 时附带的店铺主页配置对象。"
        },
        "categories": {
          "description": "商家准入经营的商品类目编码列表，或店铺主营类目列表。",
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "legalName": {
          "description": "企业或个体工商户营业执照登记的法定主体全称。",
          "type": "string"
        },
        "members": {
          "additionalProperties": {
            "items": {
              "type": "string"
            },
            "type": "array"
          },
          "description": "商家内部成员账号 ID 到其所持商家角色编码列表的映射字典。",
          "type": "object"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "qualificationRef": {
          "description": "入驻商家上传的营业执照及相关行业资质凭证文件 ID。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "selfOperated": {
          "description": "是否为平台公司直营主体商家（与 `sellerType == SELF_OPERATED` 同步）。",
          "type": "boolean"
        },
        "sellerType": {
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "平台商家治理聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedPAYMENTSStaff": {
      "additionalProperties": false,
      "description": "在支付指令单基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营及停用历史商家且不暴露商家审核或 PII 字段。",
      "properties": {
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "paidAt": {
          "description": "渠道确认买家实际完成付款的时间（ISO-8601 UTC 时间戳；未付款时为 `null`）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "prepayRequestedAt": {
          "description": "最近一次发起微信预支付请求的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "providerTradeNo": {
          "description": "支付渠道（微信支付 `transaction_id` 或银行/测试通道）返回的唯一外部实收交易流水号。",
          "nullable": true,
          "type": "string"
        },
        "refundedCents": {
          "description": "累计已确认退回买家的金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "state": {
          "description": "支付单状态：`PENDING`（待支付/待核验）、`SUCCEEDED`（确认实收成功）或 `CLOSED`（确认未付关闭或关单后迟到收款留痕）。",
          "type": "string"
        },
        "verificationDeadlineAt": {
          "description": "买家上传水单后保留订单库存等待财务核验的保护截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        },
        "voucherDeadlineAt": {
          "description": "对公银行支付单允许买家上传水单的最晚截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        }
      },
      "title": "平台/商家收款单列表聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedQUOTESBuyer": {
      "additionalProperties": false,
      "description": "在议价单基础上附带对应清仓批次标题、计量单位及公开披露摘要。",
      "properties": {
        "_actionable": {
          "description": "清仓议价单当前是否仍可执行下一步有效业务操作（仅在未过期且关联批次版本一致、处于在售状态且未终结时为 `true`）。",
          "type": "boolean"
        },
        "_effectiveState": {
          "description": "服务端按当前时钟与关联批次快照动态派生的有效展示状态（如已到期清仓挂牌返回 `EXPIRED`，已过期或因批次修订/下架失效的议价单返回 `EXPIRED` / `INVALIDATED`；不改写持久化 `state`）。",
          "type": "string"
        },
        "_expired": {
          "description": "服务端按当前时钟判定的到期标记（清仓挂牌已过截止时间或未成交议价单/其所属清仓批次已过期时为 `true`）。",
          "type": "boolean"
        },
        "_invalidReason": {
          "description": "清仓议价单当前失效原因编码（`EXPIRED` 报价到期、`LOT_EXPIRED` 清仓批次到期、`LOT_REVISED` 批次已修订升版、`LOT_UNAVAILABLE` 批次已下架或不可售；有效或已完结/已撤回时为 `null`）。",
          "nullable": true,
          "type": "string"
        },
        "_lot": {
          "additionalProperties": false,
          "description": "清仓议价单列表 `enrich=true` 时附带的关联清仓批次公开披露或完整详情。",
          "nullable": true,
          "properties": {
            "assets": {
              "description": "企业清仓批次内包含的实物资产清单列表。",
              "items": {
                "$ref": "#/components/schemas/CommandResponsesAssetLine"
              },
              "type": "array"
            },
            "category": {
              "description": "商品所属平台标准类目编码。",
              "type": "string"
            },
            "deliveryFeeCents": {
              "description": "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。",
              "format": "int64",
              "type": "integer"
            },
            "deliveryMethods": {
              "description": "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。",
              "items": {
                "type": "string"
              },
              "type": "array"
            },
            "disclosure": {
              "allOf": [
                {
                  "$ref": "#/components/schemas/CommandResponsesDisclosure"
                }
              ],
              "description": "企业清仓商品强制填写的结构化实物成色、瑕疵与交接条款披露对象。"
            },
            "expiresAt": {
              "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
              "format": "date-time",
              "type": "string"
            },
            "fulfillmentMode": {
              "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。",
              "type": "string"
            },
            "id": {
              "description": "当前业务聚合或资源的全局唯一主键 ID。",
              "type": "string"
            },
            "merchantId": {
              "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
              "type": "string"
            },
            "negotiable": {
              "description": "清仓批次是否允许买家发起线上议价询单（`true` 允许议价，`false` 仅按标价直购）。",
              "type": "boolean"
            },
            "saleMode": {
              "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
              "type": "string"
            },
            "title": {
              "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
              "type": "string"
            },
            "unitOrLotPriceCents": {
              "description": "清仓商品价格（单位：人民币整数分；`saleMode=TAKE_ALL` 时为整批打包总价，`PIECE` 时为单件清仓价）。",
              "format": "int64",
              "type": "integer"
            },
            "version": {
              "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
              "format": "int64",
              "type": "integer"
            }
          },
          "type": "object"
        },
        "_lotTitle": {
          "description": "清仓议价单列表 `enrich=true` 时附带的清仓批次标题。",
          "type": "string"
        },
        "_lotUnit": {
          "description": "清仓议价单列表 `enrich=true` 时附带的清仓批次计量单位。",
          "type": "string"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "goodsTotalCents": {
          "description": "清仓议价单核定的商品货款总价（单位：人民币整数分，不含运费）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "lotVersion": {
          "description": "签发清仓报价时绑定的清仓批次版本号。",
          "format": "int64",
          "type": "integer"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "message": {
          "description": "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "nullable": true,
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int64",
          "type": "integer"
        },
        "saleMode": {
          "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "expiresAt"
      ],
      "title": "买家清仓议价单聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedQUOTESStaff": {
      "additionalProperties": false,
      "description": "面向商家报价员在议价单基础上批量附带关联清仓批次完整详情与单位。",
      "properties": {
        "_actionable": {
          "description": "清仓议价单当前是否仍可执行下一步有效业务操作（仅在未过期且关联批次版本一致、处于在售状态且未终结时为 `true`）。",
          "type": "boolean"
        },
        "_effectiveState": {
          "description": "服务端按当前时钟与关联批次快照动态派生的有效展示状态（如已到期清仓挂牌返回 `EXPIRED`，已过期或因批次修订/下架失效的议价单返回 `EXPIRED` / `INVALIDATED`；不改写持久化 `state`）。",
          "type": "string"
        },
        "_expired": {
          "description": "服务端按当前时钟判定的到期标记（清仓挂牌已过截止时间或未成交议价单/其所属清仓批次已过期时为 `true`）。",
          "type": "boolean"
        },
        "_invalidReason": {
          "description": "清仓议价单当前失效原因编码（`EXPIRED` 报价到期、`LOT_EXPIRED` 清仓批次到期、`LOT_REVISED` 批次已修订升版、`LOT_UNAVAILABLE` 批次已下架或不可售；有效或已完结/已撤回时为 `null`）。",
          "nullable": true,
          "type": "string"
        },
        "_lot": {
          "anyOf": [
            {
              "$ref": "#/components/schemas/CommandResponsesClearanceLot"
            },
            {
              "enum": [
                null
              ],
              "nullable": true,
              "type": "object"
            }
          ],
          "description": "清仓议价单列表 `enrich=true` 时附带的关联清仓批次公开披露或完整详情。"
        },
        "_lotTitle": {
          "description": "清仓议价单列表 `enrich=true` 时附带的清仓批次标题。",
          "type": "string"
        },
        "_lotUnit": {
          "description": "清仓议价单列表 `enrich=true` 时附带的清仓批次计量单位。",
          "type": "string"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "goodsTotalCents": {
          "description": "清仓议价单核定的商品货款总价（单位：人民币整数分，不含运费）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lotId": {
          "description": "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。",
          "type": "string"
        },
        "lotVersion": {
          "description": "签发清仓报价时绑定的清仓批次版本号。",
          "format": "int64",
          "type": "integer"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "message": {
          "description": "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "nullable": true,
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int64",
          "type": "integer"
        },
        "saleMode": {
          "description": "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。",
          "type": "string"
        },
        "state": {
          "description": "当前业务单据所处的生命周期状态码。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "expiresAt"
      ],
      "title": "商家清仓议价管理聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedRECONCILIATIONStaff": {
      "additionalProperties": false,
      "description": "在对账报告基础上单事务批量附带非敏感对账商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营及停用历史商家且不暴露商家审核或 PII 字段。",
      "properties": {
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "channel": {
          "description": "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。",
          "nullable": true,
          "type": "string"
        },
        "comparedPayments": {
          "description": "本次对账窗口内纳入核对的系统已确认收款笔数。",
          "format": "int64",
          "type": "integer"
        },
        "comparedRefunds": {
          "description": "本次对账窗口内纳入核对的系统已确认退款笔数。",
          "format": "int64",
          "type": "integer"
        },
        "comparedRows": {
          "description": "本次对账实际读取比对的外部账单总行数。",
          "format": "int64",
          "type": "integer"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "mismatches": {
          "description": "对账发现的金额不符、系统多账、渠道多账或状态不一致的逐条差异描述列表（平账时为空数组）。",
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "nullable": true,
          "type": "string"
        },
        "periodEnd": {
          "description": "资金对账窗口截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "periodStart": {
          "description": "资金对账窗口起始时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "sourceReference": {
          "description": "导入外部银行或微信对账单时的批次文件名或来源流水单号引用。",
          "type": "string"
        },
        "status": {
          "description": "对账结果状态：`MATCHED`（账实完全一致）或 `MISMATCH_DETECTED`（存在金额、笔数或状态差异）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "平台渠道对账记录聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedREFUNDSStaff": {
      "additionalProperties": false,
      "description": "在退款单基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营及停用历史商家且不暴露商家审核或 PII 字段。",
      "properties": {
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "nullable": true,
          "type": "string"
        },
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "authorizedAt": {
          "description": "独立财务人员复核授权执行退款的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "authorizedBy": {
          "description": "独立复核并执行该笔退款打款的第二名平台财务人员账号 ID。",
          "nullable": true,
          "type": "string"
        },
        "confirmedAt": {
          "description": "系统最终确认退款单完结的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        },
        "providerRefundNo": {
          "description": "微信支付或银行返回的唯一外部退款流水号。",
          "nullable": true,
          "type": "string"
        },
        "providerRefundedAt": {
          "description": "外部支付渠道确认退款成功到账的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "providerStatus": {
          "description": "外部支付渠道最近一次返回或回调的原始退款状态标识（如 `PROCESSING`、`SUCCESS`、`ABNORMAL`、`CLOSED`）。",
          "type": "string"
        },
        "requestedBy": {
          "description": "发起该笔退款单的商家人员或财务人员账号 ID（双人复核时禁止同一人执行确认）。",
          "type": "string"
        },
        "settlementChannel": {
          "description": "退款单实际执行的资金结算通道（`WECHAT` 原路退回、`BANK` 银行转账/异常线下收口或仅测试环境的 `TEST`）。",
          "type": "string"
        },
        "state": {
          "description": "退款单状态：`REQUESTED`（待独立财务复核执行）、`EXECUTING`（渠道退款受理处理中）、`UNKNOWN`（渠道网络异常待查单核实）、`ABNORMAL`（原路退款异常待线下收口）、`SUCCEEDED`（退款确认到账）或 `CANCELLED`（未执行已取消）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "平台/商家退款执行台账聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedROLE_BINDINGSStaff": {
      "additionalProperties": false,
      "description": "在角色绑定记录基础上单事务按页去重批量附带非 PII 成员登录账号名（`_ownerLogin`）与账号状态编码（`_ownerStatus`），仅覆盖当前已授权作用域下的绑定行且绝不暴露密码哈希、微信 OpenID、手机号或跨作用域平台角色。",
      "properties": {
        "_ownerLogin": {
          "description": "角色绑定列表 `enrich=true` 时单事务批量附带的被授权成员登录账号名（用户档案缺失或已自主注销时为 `null`，绝不含密码哈希、手机号或微信 OpenID 等 PII）。",
          "nullable": true,
          "type": "string"
        },
        "_ownerStatus": {
          "description": "角色绑定列表 `enrich=true` 时附带的被授权成员账号状态编码（`ACTIVE` 正常启用、`DISABLED` 管理员停用、`DELETED` 已自主注销，历史用户档案缺失时为 `null`）。",
          "nullable": true,
          "type": "string"
        },
        "enabled": {
          "description": "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。",
          "type": "boolean"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "roleId": {
          "description": "平台或商家自定义/预设角色定义唯一 ID。",
          "type": "string"
        },
        "scopeId": {
          "description": "当 `scopeType=MERCHANT` 时绑定的商家 ID；`PLATFORM` 级角色绑定为空字符串 `\"\"`。",
          "type": "string"
        },
        "scopeType": {
          "description": "角色或授权绑定的作用域层级：`PLATFORM`（全平台级）或 `MERCHANT`（单商家租户级）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "平台/商家角色绑定列表聚合增强视图（enrich=true）",
      "type": "object"
    },
    "EnrichedVOUCHERSStaff": {
      "additionalProperties": false,
      "description": "在对公银行转账水单基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），不暴露商家审核或 PII 字段。",
      "properties": {
        "_merchantName": {
          "description": "列表 `enrich=true` 时批量附带的所属商家名称。",
          "type": "string"
        },
        "_sellerType": {
          "description": "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。",
          "nullable": true,
          "type": "string"
        },
        "bankReference": {
          "description": "平台财务核验确认的对公银行进账唯一流水号。",
          "nullable": true,
          "type": "string"
        },
        "evidenceIds": {
          "description": "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。",
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payerNote": {
          "description": "买家上传对公转账银行水单时填写的汇款户名、尾号或附言说明。",
          "nullable": true,
          "type": "string"
        },
        "paymentId": {
          "description": "关联支付指令单唯一 ID（`PaymentOrder.id`）。",
          "type": "string"
        },
        "reviewedBy": {
          "description": "执行对公银行水单核验的平台财务人员账号 ID。",
          "nullable": true,
          "type": "string"
        },
        "state": {
          "description": "银行水单状态：`SUBMITTED`（待财务核验）、`VERIFIED`（核验实收通过）、`REJECTED`（核实未到账驳回）或 `CLOSED`（随支付单关闭）。",
          "type": "string"
        },
        "submittedAt": {
          "description": "买家提交对公银行转账水单的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "title": "平台对公银行水单列表聚合增强视图（enrich=true）",
      "type": "object"
    },
    "FinanceOrderLineResponseDTO": {
      "additionalProperties": false,
      "description": "面向授权商家、管理员或平台对账角色展示的订单行（按权限包含供应商与采购成本分）。",
      "properties": {
        "contentVersion": {
          "description": "商品挂牌内容修订版本号（每次修改披露、价格或盘点找回件时递增）。",
          "format": "int64",
          "type": "integer"
        },
        "disclosureSnapshot": {
          "description": "订单成交瞬间固化的商品公开披露或批发规格阶梯 JSON 字符串快照（商品后续改版下架不影响此历史凭证）。",
          "type": "string"
        },
        "fulfillmentMode": {
          "description": "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。",
          "type": "string"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "priceBasis": {
          "description": "固化在成交订单行中的可读计价依据摘要（如批发阶梯档位、混批豁免或清仓报价单号）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "quotationId": {
          "description": "清仓议价报价单唯一 ID；非议价直购时为空字符串或省略。",
          "nullable": true,
          "type": "string"
        },
        "stockId": {
          "description": "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。",
          "type": "string"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "lineId",
        "listingId",
        "stockId",
        "contentVersion",
        "title",
        "quantity",
        "goodsCents",
        "priceBasis",
        "disclosureSnapshot",
        "fulfillmentMode",
        "supplierId",
        "supplierSkuCode"
      ],
      "title": "商家/平台财务视角订单商品行",
      "type": "object"
    },
    "FinanceOrderResponseDTO": {
      "additionalProperties": false,
      "description": "商家工作台与平台财务/运营视角的交易订单详情（含代发行供应商字段与脱敏控制）。",
      "properties": {
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "delivery": {
          "allOf": [
            {
              "$ref": "#/components/schemas/DeliveryResponseDTO"
            }
          ],
          "description": "订单或结算预览的收货与自提交付信息对象。"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "freightCents": {
          "description": "订单或分摊核定的物流运费金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lines": {
          "description": "当前单据（订单、结算预览、派单、进货车分组或自提预览）包含的商品明细行列表。",
          "items": {
            "$ref": "#/components/schemas/FinanceOrderLineResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "paymentState": {
          "description": "交易订单的收款状态：`UNPAID`（未付）、`PAID`（已实付）、`CAPTURED_EXCEPTION`（关单后迟到收款待冲正）或 `REFUNDED_EXCEPTION`（迟到收款已全额冲正退回）。",
          "type": "string"
        },
        "received": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行累计已确认签收/核销的商品件数字典（键为 `lineId`，值为整数件数）。",
          "type": "object"
        },
        "refundBudget": {
          "allOf": [
            {
              "$ref": "#/components/schemas/RefundBudgetResponseDTO"
            }
          ],
          "description": "固化在订单聚合内的行级与运费级退款额度守恒账本对象。"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "sellerType": {
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。",
          "type": "string"
        },
        "shipped": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行累计已发出的商品件数字典（键为 `lineId`，值为整数件数）。",
          "type": "object"
        },
        "state": {
          "description": "交易订单主状态：`PENDING_PAYMENT`、`CLOSING`、`ACTIVE`、`COMPLETED`、`CANCELLED` 或 `PAYMENT_EXCEPTION`。",
          "type": "string"
        },
        "totalCents": {
          "description": "订单应付总金额，恒等于 `goodsCents + freightCents`（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "scene",
        "lines",
        "goodsCents",
        "freightCents",
        "totalCents",
        "delivery",
        "payeeRef",
        "state",
        "paymentState",
        "shipped",
        "received",
        "refundBudget",
        "createdAt",
        "expiresAt",
        "sellerType"
      ],
      "title": "商家/平台财务交易订单响应",
      "type": "object"
    },
    "FulfillmentMode": {
      "description": "区分商品库存与发货责任主体：`COMPANY_WAREHOUSE` 由商家自有仓或门店备货发出；`SUPPLIER_DROPSHIP` 在订单付款后拆分为隔离派单交由合作供应商一件代发。\n\n可选枚举值：\n- `COMPANY_WAREHOUSE`（商家自有仓/门店履约）：由商家自有仓库打包快递发运，或由商家线下自提网点备货核销。\n- `SUPPLIER_DROPSHIP`（合作供应商一件代发）：仅支持快递发运；订单实付后自动生成脱敏供应商派单，由供应商门户或开放 API 回传运单。",
      "enum": [
        "COMPANY_WAREHOUSE",
        "SUPPLIER_DROPSHIP"
      ],
      "title": "商品仓配履约模式",
      "type": "string",
      "x-apifox-enum": [
        {
          "description": "由商家自有仓库打包快递发运，或由商家线下自提网点备货核销。",
          "name": "商家自有仓/门店履约",
          "value": "COMPANY_WAREHOUSE"
        },
        {
          "description": "仅支持快递发运；订单实付后自动生成脱敏供应商派单，由供应商门户或开放 API 回传运单。",
          "name": "合作供应商一件代发",
          "value": "SUPPLIER_DROPSHIP"
        }
      ]
    },
    "LinePricingResponseDTO": {
      "additionalProperties": false,
      "description": "逐行披露命中的阶梯阈值、单价分、同店混批豁免状态及计价规则说明。",
      "properties": {
        "explanation": {
          "description": "服务端生成的人类可读单行计价说明文本。",
          "type": "string"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "matchedTierThreshold": {
          "description": "本次计价实际命中的批发阶梯起批数量阈值（未命中阶梯或清仓场景为 `0`）。",
          "format": "int32",
          "type": "integer"
        },
        "minOrderQty": {
          "description": "单品最低起订量（MOQ，正整数；未满足同店混批豁免时单 SKU 采购量不得低于此值）。",
          "format": "int32",
          "type": "integer"
        },
        "mixedGroupId": {
          "description": "绑定的同店混批门槛策略组 ID；为空字符串表示不参与跨 SKU 混批。",
          "type": "string"
        },
        "purchaseStep": {
          "description": "采购数量递增步长（正整数，如整手/整箱 `5` 件一加；即使混批豁免起订量仍须满足步长倍数）。",
          "format": "int32",
          "type": "integer"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "ruleCode": {
          "description": "服务端计价引擎命中的规则编码（如 `WHOLESALE_TIER`、`WHOLESALE_MIXED_WAIVED`、`CLEARANCE_LOT`、`CLEARANCE_QUOTATION`）。",
          "type": "string"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "unitPriceCents": {
          "description": "命中的单件成交批发价或阶梯单价（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "waiveSkuMinimum": {
          "description": "达成同店混批门槛且选购至少 2 个同组 SKU 时，是否豁免单个 SKU 的最低起订量（`minOrderQty`）。",
          "type": "boolean"
        }
      },
      "required": [
        "lineId",
        "listingId",
        "scene",
        "ruleCode",
        "quantity",
        "minOrderQty",
        "purchaseStep",
        "matchedTierThreshold",
        "unitPriceCents",
        "goodsCents",
        "mixedGroupId",
        "waiveSkuMinimum",
        "explanation"
      ],
      "title": "结算行计价依据明细",
      "type": "object"
    },
    "MarketScene": {
      "description": "平台双核心交易板块：一笔订单严格归属单一板块，不可跨板块混单结算。\n\n可选枚举值：\n- `CLEARANCE`（企业清仓板块）：面向尾货、临期或闲置企业资产，强制结构化瑕疵成色披露，支持整批一口价、按件拆零及线上议价转单。\n- `WHOLESALE`（常规批发板块）：面向标准化货源 SKU，支持多规格阶梯批发价、起订量（MOQ）、加购步长、进货车与同店混批门槛。",
      "enum": [
        "CLEARANCE",
        "WHOLESALE"
      ],
      "title": "B2B 交易板块场景",
      "type": "string",
      "x-apifox-enum": [
        {
          "description": "面向尾货、临期或闲置企业资产，强制结构化瑕疵成色披露，支持整批一口价、按件拆零及线上议价转单。",
          "name": "企业清仓板块",
          "value": "CLEARANCE"
        },
        {
          "description": "面向标准化货源 SKU，支持多规格阶梯批发价、起订量（MOQ）、加购步长、进货车与同店混批门槛。",
          "name": "常规批发板块",
          "value": "WHOLESALE"
        }
      ]
    },
    "ReadResponsesAfterSalesLinePool": {
      "additionalProperties": false,
      "description": "精确披露单个订单行在整单剩余、已签收池、未发货池及各在途包裹中的可退件数上限与必选来源标记。",
      "properties": {
        "blockedCode": {
          "description": "若该订单行当前整体禁止新增售后则返回对应业务错误码（如 `NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS`），否则为空字符串。",
          "type": "string"
        },
        "inTransitByShipment": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按在途快递包裹 ID 映射的剩余可退件数字典（已扣除签收、在途已退、冻结及进行中在途售后占额）。",
          "type": "object"
        },
        "postReceiptAvailable": {
          "description": "该订单行已签收池（`POST_RECEIPT` 或退货退款）当前实际剩余可申请件数（已扣除进行中售后与已退款件数）。",
          "format": "int32",
          "type": "integer"
        },
        "postReceiptOccupied": {
          "description": "该订单行已签收商品中已被进行中售后占用或已完成退款的累计件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "preReceiptAutoAvailable": {
          "description": "选择未签收商品（`PRE_RECEIPT`）且未指定单个包裹时当前允许申请的最大可退件数（单在途包裹时含顺延额度）。",
          "format": "int32",
          "type": "integer"
        },
        "preReceiptHistoricalBlocked": {
          "description": "是否因存在待核实的历史多包裹在途退款而暂不允许自动扣减未签收池。",
          "type": "boolean"
        },
        "received": {
          "description": "该订单行累计已确认签收或门店核销的商品件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        },
        "requiresPoolSelection": {
          "description": "是否同时存在已签收与未签收可退商品（为 `true` 时仅退款须显式指定 `refundPool` 或 `shipmentId`）。",
          "type": "boolean"
        },
        "requiresShipmentSelection": {
          "description": "是否存在多个仍有可退余量的在途快递包裹（为 `true` 时退在途商品须显式指定 `shipmentId`）。",
          "type": "boolean"
        },
        "unshippedAvailable": {
          "description": "该订单行未发货池（门店自提订单含待提包裹）扣除进行中售后与冻结后当前剩余可退件数。",
          "format": "int32",
          "type": "integer"
        },
        "wholeRemaining": {
          "description": "该订单行扣除进行中售后冻结与已退款件数后的整单剩余可退件数（非负整数）。",
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "wholeRemaining",
        "received",
        "postReceiptAvailable",
        "postReceiptOccupied",
        "unshippedAvailable",
        "inTransitByShipment",
        "preReceiptAutoAvailable",
        "requiresPoolSelection",
        "requiresShipmentSelection",
        "preReceiptHistoricalBlocked",
        "blockedCode"
      ],
      "title": "单个订单行各售后来源池可退容量明细",
      "type": "object"
    },
    "ReadResponsesAfterSalesPools": {
      "additionalProperties": false,
      "description": "按后端权威策略 `RefundTargetPolicy` 实时计算的订单行级各来源池剩余可退数量（已扣除进行中售后与已退款件数）。",
      "properties": {
        "lines": {
          "additionalProperties": {
            "$ref": "#/components/schemas/ReadResponsesAfterSalesLinePool"
          },
          "description": "按订单行号映射的来源池剩余可退容量字典（键为 `lineId`）。",
          "type": "object"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "lines"
      ],
      "title": "订单售后各来源池可退上限快照",
      "type": "object"
    },
    "ReadResponsesAuditEntry": {
      "additionalProperties": false,
      "description": "每次写命令在事务内原子落库的审计记录，含命令名、操作人、目标聚合与幂等键摘要。",
      "properties": {
        "command": {
          "description": "审计日志记录的写命令名称（如 `order.place`、`payment.verifyBank`）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "occurredAt": {
          "description": "业务事件、审计记录、时间线动作或外部流水实际发生时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "requestKey": {
          "description": "写命令审计日志中记录的幂等键标识或外部业务单号摘要。",
          "type": "string"
        },
        "targetId": {
          "description": "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。",
          "type": "string"
        },
        "targetType": {
          "description": "审计或审核记录指向的目标聚合类型名称（如 `MERCHANT`、`CLEARANCE_LISTING`、`WHOLESALE_LISTING`）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "command",
        "targetType",
        "targetId",
        "requestKey",
        "occurredAt"
      ],
      "title": "不可篡改操作审计日志条目",
      "type": "object"
    },
    "ReadResponsesDispatchLine": {
      "additionalProperties": false,
      "description": "下发给合作供应商的待发商品行（供应商视角自动隐藏内部采购结算单价）。",
      "properties": {
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "listingId": {
          "description": "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。",
          "type": "string"
        },
        "quantity": {
          "description": "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。",
          "format": "int32",
          "type": "integer"
        },
        "supplierCostCents": {
          "description": "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierSkuCode": {
          "description": "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        }
      },
      "required": [
        "lineId",
        "listingId",
        "title",
        "supplierSkuCode",
        "quantity",
        "supplierCostCents"
      ],
      "title": "代发派单商品明细行",
      "type": "object"
    },
    "ReadResponsesFulfillmentDispatch": {
      "additionalProperties": false,
      "description": "订单付款后按代发供应商拆分生成的隔离履约单，含实时可发余量与在途待归属件数。",
      "properties": {
        "address": {
          "description": "快递详细收货地址，或门店自提网点的详细街道门牌地址。",
          "type": "string"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lines": {
          "description": "当前单据（订单、结算预览、派单、进货车分组或自提预览）包含的商品明细行列表。",
          "items": {
            "$ref": "#/components/schemas/ReadResponsesDispatchLine"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "pendingAttributionQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "历史多包裹退款尚未完成具体包裹归属前暂时冻结的待核定件数。",
          "type": "object"
        },
        "pendingUnshippedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "代发派单或对账行中当前处于未发货售后冻结中的件数。",
          "type": "object"
        },
        "phone": {
          "description": "收货人或提货人联系电话（平台列表及非买家/非商家读者自动脱敏中间四位）。",
          "type": "string"
        },
        "receiver": {
          "description": "收货人或提货联系人姓名（无订单运营权限的平台核款角色查看时自动遮盖为 `***`）。",
          "type": "string"
        },
        "refunded": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "代发派单中按订单行统计的归属本派单已退件数字典（键为 `lineId`）。",
          "type": "object"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "shippableQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "代发派单各行扣除已发、已退与冻结后当前实际可发出的剩余件数字典（或对账行中的可发件数）。",
          "type": "object"
        },
        "shipped": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行累计已发出的商品件数字典（键为 `lineId`，值为整数件数）。",
          "type": "object"
        },
        "state": {
          "description": "代发派单状态：`PENDING`（待发货）、`PARTIALLY_SHIPPED`（部分发货）、`SHIPPED`（已发齐）或 `CANCELLED`（未发全额退款关闭）。",
          "type": "string"
        },
        "supplierId": {
          "description": "合作一件代发供应商唯一 ID。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "orderId",
        "supplierId",
        "scene",
        "lines",
        "receiver",
        "phone",
        "address",
        "shipped",
        "state",
        "createdAt",
        "refunded",
        "pendingAttributionQty",
        "pendingUnshippedQty",
        "shippableQty"
      ],
      "title": "合作供应商代发派单详情",
      "type": "object"
    },
    "ReadResponsesInboxEntry": {
      "additionalProperties": false,
      "description": "由 Outbox 可靠投递生成的用户站内业务事件通知记录。",
      "properties": {
        "eventType": {
          "description": "领域事件或站内收件箱通知的事件类型编码（如 `OrderPaid`、`ShipmentCreated`）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "occurredAt": {
          "description": "业务事件、审计记录、时间线动作或外部流水实际发生时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "targetId": {
          "description": "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "eventType",
        "targetId",
        "occurredAt"
      ],
      "title": "本地异步通知收件箱条目",
      "type": "object"
    },
    "ReadResponsesInvoice": {
      "additionalProperties": false,
      "description": "包含当前发票申请状态、红冲金额待核实标记及历次蓝票/红票归档文档列表。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "type": "integer"
        },
        "bankAccount": {
          "description": "购方企业银行账号（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "bankName": {
          "description": "购方企业开户银行名称（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "buyerKind": {
          "description": "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。",
          "type": "string"
        },
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "email": {
          "description": "接收电子发票 PDF 交付通知的电子邮箱地址。",
          "type": "string"
        },
        "evidenceId": {
          "description": "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。",
          "type": "string"
        },
        "history": {
          "description": "该发票申请单下历次归档的蓝票与红字冲销发票文档记录列表。",
          "items": {
            "$ref": "#/components/schemas/ReadResponsesInvoiceDocument"
          },
          "type": "array",
          "uniqueItems": false
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "invoiceNo": {
          "description": "已开具的正式数电蓝字发票号码（全局唯一）。",
          "type": "string"
        },
        "invoiceType": {
          "description": "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。",
          "type": "string"
        },
        "issuedAt": {
          "description": "财务上传并开具蓝字电子发票的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "issuedBy": {
          "description": "上传并确认开具蓝字电子发票的平台财务人员账号 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "orderId": {
          "description": "关联交易订单唯一 ID（`TradeOrder.id`）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "redAmountVerificationRequired": {
          "description": "历史无金额格式红冲记录是否仍需财务补录核实实际红冲金额是否足额。",
          "type": "boolean"
        },
        "redFlushEvidenceId": {
          "description": "财务上传的红字冲销电子发票 PDF 凭证 ID（可选）。",
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "description": "因订单退款冲销登记的正式红字发票号码。",
          "type": "string"
        },
        "redFlushReason": {
          "description": "触发发票待红冲的系统或业务原因说明（如关联订单发生退款成功）。",
          "type": "string"
        },
        "redFlushedAt": {
          "description": "财务完成红字发票冲销登记的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "redFlushedBy": {
          "description": "完成红字发票冲销登记的平台财务人员账号 ID。",
          "type": "string"
        },
        "registerAddress": {
          "description": "购方企业税务登记注册地址（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "registerPhone": {
          "description": "购方企业税务登记联系电话（申请增值税专用发票时必填）。",
          "type": "string"
        },
        "rejectReason": {
          "description": "财务驳回开票申请时填写的具体原因说明。",
          "type": "string"
        },
        "state": {
          "description": "发票状态：`REQUESTED`、`ISSUED`、`REJECTED`、`RED_FLUSH_REQUIRED` 或 `RED_FLUSHED`。",
          "type": "string"
        },
        "taxId": {
          "description": "购方纳税人识别号（统一社会信用代码，企业开票必填）。",
          "type": "string"
        },
        "title": {
          "description": "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。",
          "type": "string"
        },
        "updatedAt": {
          "description": "业务单据最后更新时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "orderId",
        "amountCents",
        "invoiceType",
        "buyerKind",
        "title",
        "taxId",
        "email",
        "bankName",
        "bankAccount",
        "registerAddress",
        "registerPhone",
        "state",
        "invoiceNo",
        "evidenceId",
        "issuedBy",
        "issuedAt",
        "rejectReason",
        "redFlushReason",
        "redFlushInvoiceNo",
        "redFlushEvidenceId",
        "redFlushedBy",
        "redFlushedAt",
        "createdAt",
        "updatedAt",
        "redAmountVerificationRequired",
        "history"
      ],
      "title": "自营订单发票查询详情（含红蓝票归档历史）",
      "type": "object"
    },
    "ReadResponsesInvoiceDocument": {
      "additionalProperties": false,
      "description": "单张已归档电子蓝票或红字冲销发票的票号、金额分、PDF 凭证 ID 与核验时间。",
      "properties": {
        "amountCents": {
          "description": "业务发生金额（单位：人民币整数分，大于 0）。",
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "blueInvoiceNo": {
          "description": "红字冲销发票所指向冲销的原蓝字发票号码（本身为蓝票时为空）。",
          "type": "string"
        },
        "evidenceId": {
          "description": "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。",
          "type": "string"
        },
        "number": {
          "description": "归档发票文档的正式票面号码（蓝票号或红字票号）。",
          "type": "string"
        },
        "registeredAt": {
          "description": "归档发票文档登记入库的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "verifiedAt": {
          "description": "归档红字发票完成足额冲销核验的时间（ISO-8601 UTC 时间戳；待核验时为 `null`）。",
          "format": "date-time",
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "number",
        "blueInvoiceNo",
        "evidenceId",
        "amountCents",
        "registeredAt",
        "verifiedAt"
      ],
      "title": "归档电子发票文档条目",
      "type": "object"
    },
    "ReadResponsesLoginResult": {
      "additionalProperties": false,
      "description": "包含当前用户唯一 ID、平台级角色集合及后续请求携带的 Bearer 会话令牌。",
      "properties": {
        "platformRoles": {
          "description": "用户持有的平台级内置角色编码列表（如 `ADMIN`、`REVIEWER`、`FINANCE`、`SUPPORT`）。",
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "token": {
          "description": "服务端签发的 Bearer 会话访问令牌，后续请求置于 `Authorization: Bearer <token>`。",
          "type": "string"
        },
        "userId": {
          "description": "目标平台用户账号唯一 ID。",
          "type": "string"
        }
      },
      "required": [
        "token",
        "userId",
        "platformRoles"
      ],
      "title": "登录或注册会话签发响应",
      "type": "object"
    },
    "ReadResponsesOutboxEvent": {
      "additionalProperties": false,
      "description": "与领域状态同事务写入的异步领域事件记录，仅向超级管理员暴露脱敏接收人载荷。",
      "properties": {
        "actorId": {
          "description": "执行本次业务操作的认证账号或供应商主体标识。",
          "type": "string"
        },
        "aggregateId": {
          "description": "产生领域事件的源业务聚合唯一 ID。",
          "type": "string"
        },
        "aggregateType": {
          "description": "产生领域事件的源业务聚合类型编码。",
          "type": "string"
        },
        "aggregateVersion": {
          "description": "触发该领域事件时源聚合所处的版本号。",
          "format": "int64",
          "type": "integer"
        },
        "attempts": {
          "description": "异步投递或微信发货同步累计已尝试执行的次数。",
          "format": "int32",
          "type": "integer"
        },
        "eventType": {
          "description": "领域事件或站内收件箱通知的事件类型编码（如 `OrderPaid`、`ShipmentCreated`）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "nextAttemptAt": {
          "description": "异步事件或微信发货同步下一次退避重试的计划时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "occurredAt": {
          "description": "业务事件、审计记录、时间线动作或外部流水实际发生时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "payload": {
          "additionalProperties": {
            "type": "string"
          },
          "description": "发件箱事件的最小化路由载荷字典（仅投影脱敏后的必要键如 `ownerId`）。",
          "type": "object"
        },
        "state": {
          "description": "发件箱投递状态：`NEW`（待投递）或 `SENT`（已完成投递）。",
          "type": "string"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "merchantId",
        "eventType",
        "aggregateType",
        "aggregateId",
        "aggregateVersion",
        "actorId",
        "occurredAt",
        "payload",
        "state",
        "attempts",
        "nextAttemptAt"
      ],
      "title": "事务性可靠事件发件箱条目（仅 ADMIN）",
      "type": "object"
    },
    "ReadResponsesPrepay": {
      "additionalProperties": false,
      "description": "供小程序前端直接传入 `wx.requestPayment` 的签名时间戳、随机串与预付包参数。",
      "properties": {
        "nonceStr": {
          "description": "微信小程序调起支付的随机字符串。",
          "type": "string"
        },
        "packageValue": {
          "description": "微信预下单返回的 `prepay_id=...` 扩展字段值（对应 `wx.requestPayment` 的 `package` 参数）。",
          "type": "string"
        },
        "paySign": {
          "description": "服务端使用商户 API 私钥对小程序调起参数计算的 Base64-RSA 签名值。",
          "type": "string"
        },
        "signType": {
          "description": "微信小程序支付签名算法类型（APIv3 固定为 `RSA`）。",
          "type": "string"
        },
        "timeStamp": {
          "description": "微信小程序调起支付的秒级时间戳字符串。",
          "type": "string"
        }
      },
      "required": [
        "timeStamp",
        "nonceStr",
        "packageValue",
        "signType",
        "paySign"
      ],
      "title": "微信小程序 JSAPI 调起支付参数响应",
      "type": "object"
    },
    "ReadResponsesReviewRecord": {
      "additionalProperties": false,
      "description": "固化保存每次商家准入、卖家类型调整及商品挂牌审核的结论、原因与当时业务快照 JSON。",
      "properties": {
        "decision": {
          "description": "固化在审核记录中的审批结论（如 `APPROVED`、`REJECTED`、`SUSPENDED`、`RESTORED`）。",
          "type": "string"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "reason": {
          "description": "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。",
          "type": "string"
        },
        "reviewedAt": {
          "description": "平台审核员提交准入或商品审核结论的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "snapshotJson": {
          "description": "审核发生瞬间固化的目标聚合受控字段 JSON 字符串快照。",
          "type": "string"
        },
        "targetId": {
          "description": "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。",
          "type": "string"
        },
        "targetType": {
          "description": "审计或审核记录指向的目标聚合类型名称（如 `MERCHANT`、`CLEARANCE_LISTING`、`WHOLESALE_LISTING`）。",
          "type": "string"
        },
        "targetVersion": {
          "description": "生成审核记录时目标聚合所处的版本号。",
          "format": "int64",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "targetType",
        "targetId",
        "targetVersion",
        "decision",
        "reason",
        "snapshotJson",
        "reviewedAt"
      ],
      "title": "平台准入与商品独立审核记录",
      "type": "object"
    },
    "ReadResponsesTrackingEvent": {
      "additionalProperties": false,
      "description": "单次揽收、分拨中转、派件或签收事件的发生时间、所在地点、状态码与描述。",
      "properties": {
        "description": {
          "description": "批发商品图文规格说明，或物流轨迹节点的详细事件描述。",
          "type": "string"
        },
        "location": {
          "description": "物流轨迹节点所在的城市或分拨网点名称。",
          "type": "string"
        },
        "status": {
          "description": "系统探针健康状态（`UP`/`DEGRADED`）、对账状态或物流事件状态标识。",
          "type": "string"
        },
        "time": {
          "description": "物流轨迹节点在承运商侧记录的发生时间字符串。",
          "format": "date-time",
          "type": "string"
        }
      },
      "required": [
        "time",
        "status",
        "description",
        "location"
      ],
      "title": "物流轨迹时间轴单条节点",
      "type": "object"
    },
    "ReadResponsesTrackingResult": {
      "additionalProperties": false,
      "description": "汇总包裹运单号、承运商编码、数据源通道、当前物流状态及轨迹节点列表。",
      "properties": {
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "type": "string"
        },
        "events": {
          "description": "按时间排列的物流轨迹流转事件节点列表。",
          "items": {
            "$ref": "#/components/schemas/ReadResponsesTrackingEvent"
          },
          "type": "array",
          "uniqueItems": false
        },
        "fetchedAt": {
          "description": "服务端向物流轨迹网关抓取轨迹数据的时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "provider": {
          "description": "当前实际响应请求的物流轨迹或电子面单外部适配器标识（如 `HTTP_JSON`、`SIMULATOR`）。",
          "type": "string"
        },
        "state": {
          "description": "物流轨迹综合状态：如 `IN_TRANSIT`（运输中）、`DELIVERED`（已签收）等网关标准状态。",
          "type": "string"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        }
      },
      "required": [
        "provider",
        "carrierCode",
        "trackingNo",
        "state",
        "events",
        "fetchedAt"
      ],
      "title": "包裹物流轨迹查询结果",
      "type": "object"
    },
    "ReadResponsesWaybillResult": {
      "additionalProperties": false,
      "description": "返回外部面单网关或沙箱分配的真实运单号、面单单据 ID 及热敏标签打印原始内容。",
      "properties": {
        "carrierCode": {
          "description": "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。",
          "type": "string"
        },
        "printPayload": {
          "description": "电子面单网关返回的热敏面单打印原始模板载荷（如 ZPL 指令或云打印 JSON 字符串）。",
          "type": "string"
        },
        "provider": {
          "description": "当前实际响应请求的物流轨迹或电子面单外部适配器标识（如 `HTTP_JSON`、`SIMULATOR`）。",
          "type": "string"
        },
        "trackingNo": {
          "description": "快递承运商真实物流运单号。",
          "type": "string"
        },
        "waybillId": {
          "description": "电子面单网关返回的电子面单单据唯一标识。",
          "type": "string"
        }
      },
      "required": [
        "provider",
        "waybillId",
        "carrierCode",
        "trackingNo",
        "printPayload"
      ],
      "title": "电子面单取号与热敏打印载荷响应",
      "type": "object"
    },
    "RecordLegacyStocktakeOriginalUnit": {
      "additionalProperties": false,
      "description": "记录盘点找回批次原件的资产号、入库凭证核验结果及成色/来源判定。",
      "properties": {
        "assetRef": {
          "description": "清仓批次内单类资产的内部台账编号或序列号标识。",
          "type": "string"
        },
        "batchReceiptVerified": {
          "description": "盘点找回件是否已与原始仓库入库单据核对一致。",
          "type": "boolean"
        },
        "disposition": {
          "description": "找回件来源判定：`ORIGINAL_UNSOLD`（核实从未售出）或 `SOURCE_UNRESOLVED`（归属本批次但单件来源待定，须复审成色）。",
          "type": "string"
        },
        "originalEvidenceId": {
          "description": "清仓批次找回件核对时引用的原始仓库入库单凭证 ID（`WAREHOUSE_RECEIPT` 用途）。",
          "type": "string"
        },
        "physicalUnitRef": {
          "description": "仓内单件清仓实物粘贴的唯一防伪盘点标签或机身序列号。",
          "type": "string"
        },
        "unitNumber": {
          "description": "订单行或清仓资产行内的从 1 开始的单件序号（用于逐件实物溯源）。",
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "assetRef",
        "unitNumber",
        "physicalUnitRef",
        "originalEvidenceId",
        "disposition",
        "batchReceiptVerified"
      ],
      "title": "清仓批次原始找回件盘点核实项",
      "type": "object"
    },
    "RecordLegacyStocktakeUnit": {
      "additionalProperties": false,
      "description": "记录单件历史售后实物的原售后单、订单行、件序号、实物标签及核定去向。",
      "properties": {
        "afterSalesId": {
          "description": "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。",
          "type": "string"
        },
        "disposition": {
          "description": "单件核定分类：`PREVIOUSLY_BOOKED`（已有历史入账）、`NEW_RETURN`（本次新确认返仓）或 `REFUND_CREDIT`（对应已退额度实物）。",
          "type": "string"
        },
        "lineId": {
          "description": "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。",
          "type": "string"
        },
        "physicalUnitRef": {
          "description": "仓内单件清仓实物粘贴的唯一防伪盘点标签或机身序列号。",
          "type": "string"
        },
        "unitNumber": {
          "description": "订单行或清仓资产行内的从 1 开始的单件序号（用于逐件实物溯源）。",
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "afterSalesId",
        "lineId",
        "unitNumber",
        "physicalUnitRef",
        "disposition"
      ],
      "title": "历史售后返仓单件盘点核实项",
      "type": "object"
    },
    "RefundBudgetResponseDTO": {
      "additionalProperties": false,
      "description": "按订单行与运费维度实时记录申请冻结中及已退金额/件数，严防并发或分批超额退款。",
      "properties": {
        "freightHeld": {
          "description": "退款预算账本中当前被进行中售后冻结的运费金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "freightPaid": {
          "description": "退款预算账本中累计已确认退还给买家的运费金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "frozenByShipment": {
          "additionalProperties": {
            "additionalProperties": {
              "format": "int32",
              "type": "integer"
            },
            "type": "object"
          },
          "description": "按包裹 ID 与订单行号二级映射的在途包裹冻结退货件数（防止同一包裹并发超退）。",
          "type": "object"
        },
        "frozenUnshippedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "退款预算账本中冻结在未发货池的按行件数字典（键为 `lineId`）。",
          "type": "object"
        },
        "heldCents": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "description": "退款预算账本中各订单行当前被进行中售后冻结的货款金额字典（键为 `lineId`，值为人民币整数分）。",
          "type": "object"
        },
        "heldQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "退款预算账本中各订单行当前被进行中售后冻结的件数字典（键为 `lineId`）。",
          "type": "object"
        },
        "inTransitRefundedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按包裹 ID 与订单行号二级映射的已完成在途包裹退款件数。",
          "type": "object"
        },
        "paidCents": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "description": "对账流水行中的实收金额，或退款预算账本中各订单行已确认退出的货款金额字典（单位：人民币整数分）。",
          "type": "object"
        },
        "paidQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "退款预算账本中各订单行累计已完成退款的件数字典（键为 `lineId`）。",
          "type": "object"
        },
        "unshippedRefundedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "退款预算账本中已从待发货余量中直接退掉的按行件数字典（键为 `lineId`），发货时自动扣减应发量。",
          "type": "object"
        }
      },
      "required": [
        "heldQty",
        "paidQty",
        "heldCents",
        "paidCents",
        "freightHeld",
        "freightPaid",
        "unshippedRefundedQty",
        "inTransitRefundedQty",
        "frozenUnshippedQty",
        "frozenByShipment"
      ],
      "title": "订单退款预算守恒账本",
      "type": "object"
    },
    "SellerType": {
      "description": "经平台准入审核核定的卖家商业主体标签，直接决定公开商城标签展示、对公收款专户开放边界及首期自营开票资格。\n\n可选枚举值：\n- `SELF_OPERATED`（平台公司自营）：公司主体直营销售，支持平台统一收款专户对公转账及自营订单数电发票申请。\n- `FACTORY`（源头实力工厂）：经生产制造资质核验的源头工厂入驻卖家。\n- `MERCHANT`（品牌与实力商行）：经营业执照核验的批发贸易商或品牌授权经销商。",
      "enum": [
        "SELF_OPERATED",
        "FACTORY",
        "MERCHANT"
      ],
      "title": "商家卖家身份类型",
      "type": "string",
      "x-apifox-enum": [
        {
          "description": "公司主体直营销售，支持平台统一收款专户对公转账及自营订单数电发票申请。",
          "name": "平台公司自营",
          "value": "SELF_OPERATED"
        },
        {
          "description": "经生产制造资质核验的源头工厂入驻卖家。",
          "name": "源头实力工厂",
          "value": "FACTORY"
        },
        {
          "description": "经营业执照核验的批发贸易商或品牌授权经销商。",
          "name": "品牌与实力商行",
          "value": "MERCHANT"
        }
      ]
    },
    "TradeOrderResponseDTO": {
      "additionalProperties": false,
      "description": "买家视角完整交易订单（含订单状态、支付状态、行级已发/已收件数及退款预算）。",
      "properties": {
        "createdAt": {
          "description": "业务单据创建时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "delivery": {
          "allOf": [
            {
              "$ref": "#/components/schemas/DeliveryResponseDTO"
            }
          ],
          "description": "订单或结算预览的收货与自提交付信息对象。"
        },
        "expiresAt": {
          "description": "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。",
          "format": "date-time",
          "type": "string"
        },
        "freightCents": {
          "description": "订单或分摊核定的物流运费金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "goodsCents": {
          "description": "不含运费的商品货款金额（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "description": "当前业务聚合或资源的全局唯一主键 ID。",
          "type": "string"
        },
        "lines": {
          "description": "当前单据（订单、结算预览、派单、进货车分组或自提预览）包含的商品明细行列表。",
          "items": {
            "$ref": "#/components/schemas/BuyerOrderLineResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "description": "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。",
          "type": "string"
        },
        "ownerId": {
          "description": "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。",
          "type": "string"
        },
        "payeeRef": {
          "description": "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。",
          "type": "string"
        },
        "paymentState": {
          "description": "交易订单的收款状态：`UNPAID`（未付）、`PAID`（已实付）、`CAPTURED_EXCEPTION`（关单后迟到收款待冲正）或 `REFUNDED_EXCEPTION`（迟到收款已全额冲正退回）。",
          "type": "string"
        },
        "received": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行累计已确认签收/核销的商品件数字典（键为 `lineId`，值为整数件数）。",
          "type": "object"
        },
        "refundBudget": {
          "allOf": [
            {
              "$ref": "#/components/schemas/RefundBudgetResponseDTO"
            }
          ],
          "description": "固化在订单聚合内的行级与运费级退款额度守恒账本对象。"
        },
        "scene": {
          "description": "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。",
          "type": "string"
        },
        "sellerType": {
          "description": "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。",
          "type": "string"
        },
        "shipped": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "description": "按订单行累计已发出的商品件数字典（键为 `lineId`，值为整数件数）。",
          "type": "object"
        },
        "state": {
          "description": "交易订单主状态：`PENDING_PAYMENT`（待支付）、`CLOSING`（超时关单核实中）、`ACTIVE`（已付款履约中）、`COMPLETED`（已完成）、`CANCELLED`（已取消关闭）或 `PAYMENT_EXCEPTION`（迟到收款待冲正）。",
          "type": "string"
        },
        "totalCents": {
          "description": "订单应付总金额，恒等于 `goodsCents + freightCents`（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        },
        "version": {
          "description": "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "id",
        "version",
        "ownerId",
        "merchantId",
        "scene",
        "lines",
        "goodsCents",
        "freightCents",
        "totalCents",
        "delivery",
        "payeeRef",
        "state",
        "paymentState",
        "shipped",
        "received",
        "refundBudget",
        "createdAt",
        "expiresAt",
        "sellerType"
      ],
      "title": "买家交易订单详情响应",
      "type": "object"
    },
    "WholesaleOfferTier": {
      "additionalProperties": false,
      "description": "定义达到指定起批数量阈值时生效的单件批发价格（整数分）。",
      "properties": {
        "threshold": {
          "description": "批发阶梯价生效的最低采购件数阈值（正整数，如满 `50` 件享二档价）。",
          "format": "int32",
          "type": "integer"
        },
        "unitPriceCents": {
          "description": "命中的单件成交批发价或阶梯单价（单位：人民币整数分）。",
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "threshold",
        "unitPriceCents"
      ],
      "title": "批发阶梯单价输入项",
      "type": "object"
    }
  }
};
