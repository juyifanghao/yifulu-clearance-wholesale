window.MARKET_CONTRACTS = {
  "commands": {
    "aftersales.dispute": {
      "javaType": "com.yifulu.market.cases.Commands$AfterSalesDispute",
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesDispute"
      }
    },
    "aftersales.inspect": {
      "javaType": "com.yifulu.market.cases.Commands$ReturnInspect",
      "schema": {
        "$ref": "#/components/schemas/CommandsReturnInspect"
      }
    },
    "aftersales.open": {
      "javaType": "com.yifulu.market.cases.Commands$AfterSalesOpen",
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesOpen"
      }
    },
    "aftersales.return": {
      "javaType": "com.yifulu.market.cases.Commands$ReturnGoods",
      "schema": {
        "$ref": "#/components/schemas/CommandsReturnGoods"
      }
    },
    "aftersales.review": {
      "javaType": "com.yifulu.market.cases.Commands$AfterSalesReview",
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesReview"
      }
    },
    "aftersales.withdraw": {
      "javaType": "com.yifulu.market.cases.Commands$AfterSalesId",
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesId"
      }
    },
    "appointment.reply": {
      "javaType": "com.yifulu.market.cases.Commands$AppointmentReply",
      "schema": {
        "$ref": "#/components/schemas/CommandsAppointmentReply"
      }
    },
    "appointment.request": {
      "javaType": "com.yifulu.market.cases.Commands$AppointmentCreate",
      "schema": {
        "$ref": "#/components/schemas/CommandsAppointmentCreate"
      }
    },
    "cart.change": {
      "javaType": "com.yifulu.market.cases.Commands$CartChange",
      "schema": {
        "$ref": "#/components/schemas/CommandsCartChange"
      }
    },
    "checkout.preview": {
      "javaType": "com.yifulu.market.cases.Commands$Preview",
      "schema": {
        "$ref": "#/components/schemas/CommandsPreview"
      }
    },
    "clearance.create": {
      "javaType": "com.yifulu.market.cases.Commands$ClearanceCreate",
      "schema": {
        "$ref": "#/components/schemas/CommandsClearanceCreate"
      }
    },
    "clearance.revise": {
      "javaType": "com.yifulu.market.cases.Commands$ClearanceRevise",
      "schema": {
        "$ref": "#/components/schemas/CommandsClearanceRevise"
      }
    },
    "evidence.upload": {
      "javaType": "com.yifulu.market.cases.Commands$EvidenceUpload",
      "schema": {
        "$ref": "#/components/schemas/CommandsEvidenceUpload"
      }
    },
    "finance.reconcile": {
      "javaType": "com.yifulu.market.cases.Commands$Reconcile",
      "schema": {
        "$ref": "#/components/schemas/CommandsReconcile"
      }
    },
    "inventory.adjust": {
      "javaType": "com.yifulu.market.cases.Commands$StockAdjust",
      "schema": {
        "$ref": "#/components/schemas/CommandsStockAdjust"
      }
    },
    "listing.resubmit": {
      "javaType": "com.yifulu.market.cases.Commands$ListingResubmit",
      "schema": {
        "$ref": "#/components/schemas/CommandsListingResubmit"
      }
    },
    "listing.review": {
      "javaType": "com.yifulu.market.cases.Commands$ListingReview",
      "schema": {
        "$ref": "#/components/schemas/CommandsListingReview"
      }
    },
    "listing.suspend": {
      "javaType": "com.yifulu.market.cases.Commands$ListingSuspend",
      "schema": {
        "$ref": "#/components/schemas/CommandsListingSuspend"
      }
    },
    "merchant.apply": {
      "javaType": "com.yifulu.market.cases.Commands$MerchantApply",
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantApply"
      }
    },
    "merchant.member": {
      "javaType": "com.yifulu.market.cases.Commands$MemberChange",
      "schema": {
        "$ref": "#/components/schemas/CommandsMemberChange"
      }
    },
    "merchant.resubmit": {
      "javaType": "com.yifulu.market.cases.Commands$MerchantResubmit",
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantResubmit"
      }
    },
    "merchant.review": {
      "javaType": "com.yifulu.market.cases.Commands$MerchantReview",
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantReview"
      }
    },
    "merchant.suspend": {
      "javaType": "com.yifulu.market.cases.Commands$MerchantSuspend",
      "schema": {
        "$ref": "#/components/schemas/CommandsMerchantSuspend"
      }
    },
    "order.cancel": {
      "javaType": "com.yifulu.market.cases.Commands$OrderId",
      "schema": {
        "$ref": "#/components/schemas/CommandsOrderId"
      }
    },
    "order.place": {
      "javaType": "com.yifulu.market.cases.Commands$PlaceOrder",
      "schema": {
        "$ref": "#/components/schemas/CommandsPlaceOrder"
      }
    },
    "payment.closeUnpaid": {
      "javaType": "com.yifulu.market.cases.Commands$CloseUnpaid",
      "schema": {
        "$ref": "#/components/schemas/CommandsCloseUnpaid"
      }
    },
    "payment.create": {
      "javaType": "com.yifulu.market.cases.Commands$PaymentCreate",
      "schema": {
        "$ref": "#/components/schemas/CommandsPaymentCreate"
      }
    },
    "payment.reverseLate": {
      "javaType": "com.yifulu.market.cases.Commands$LatePaymentRefund",
      "schema": {
        "$ref": "#/components/schemas/CommandsLatePaymentRefund"
      }
    },
    "payment.testConfirm": {
      "javaType": "com.yifulu.market.cases.Commands$TestPayment",
      "schema": {
        "$ref": "#/components/schemas/CommandsTestPayment"
      }
    },
    "payment.verifyBank": {
      "javaType": "com.yifulu.market.cases.Commands$BankVerify",
      "schema": {
        "$ref": "#/components/schemas/CommandsBankVerify"
      }
    },
    "payment.voucher": {
      "javaType": "com.yifulu.market.cases.Commands$VoucherSubmit",
      "schema": {
        "$ref": "#/components/schemas/CommandsVoucherSubmit"
      }
    },
    "platform.roles": {
      "javaType": "com.yifulu.market.cases.Commands$RoleChange",
      "schema": {
        "$ref": "#/components/schemas/CommandsRoleChange"
      }
    },
    "quotation.accept": {
      "javaType": "com.yifulu.market.cases.Commands$QuoteId",
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteId"
      }
    },
    "quotation.issue": {
      "javaType": "com.yifulu.market.cases.Commands$QuoteIssue",
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteIssue"
      }
    },
    "quotation.request": {
      "javaType": "com.yifulu.market.cases.Commands$QuoteRequest",
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteRequest"
      }
    },
    "quotation.withdraw": {
      "javaType": "com.yifulu.market.cases.Commands$QuoteId",
      "schema": {
        "$ref": "#/components/schemas/CommandsQuoteId"
      }
    },
    "refund.confirm": {
      "javaType": "com.yifulu.market.cases.Commands$RefundConfirm",
      "schema": {
        "$ref": "#/components/schemas/CommandsRefundConfirm"
      }
    },
    "refund.request": {
      "javaType": "com.yifulu.market.cases.Commands$AfterSalesId",
      "schema": {
        "$ref": "#/components/schemas/CommandsAfterSalesId"
      }
    },
    "shipment.create": {
      "javaType": "com.yifulu.market.cases.Commands$Ship",
      "schema": {
        "$ref": "#/components/schemas/CommandsShip"
      }
    },
    "shipment.pickup": {
      "javaType": "com.yifulu.market.cases.Commands$Pickup",
      "schema": {
        "$ref": "#/components/schemas/CommandsPickup"
      }
    },
    "shipment.receive": {
      "javaType": "com.yifulu.market.cases.Commands$Receive",
      "schema": {
        "$ref": "#/components/schemas/CommandsReceive"
      }
    },
    "wholesale.create": {
      "javaType": "com.yifulu.market.cases.Commands$WholesaleCreate",
      "schema": {
        "$ref": "#/components/schemas/CommandsWholesaleCreate"
      }
    },
    "wholesale.mixed": {
      "javaType": "com.yifulu.market.cases.Commands$MixedCreate",
      "schema": {
        "$ref": "#/components/schemas/CommandsMixedCreate"
      }
    },
    "wholesale.reprice": {
      "javaType": "com.yifulu.market.cases.Commands$Reprice",
      "schema": {
        "$ref": "#/components/schemas/CommandsReprice"
      }
    },
    "wholesale.revise": {
      "javaType": "com.yifulu.market.cases.Commands$WholesaleRevise",
      "schema": {
        "$ref": "#/components/schemas/CommandsWholesaleRevise"
      }
    }
  },
  "schemas": {
    "ApiRouterCredentials": {
      "additionalProperties": false,
      "properties": {
        "login": {
          "type": "string"
        },
        "password": {
          "type": "string"
        }
      },
      "required": [
        "login",
        "password"
      ],
      "type": "object"
    },
    "ApiRouterPaymentReference": {
      "additionalProperties": false,
      "properties": {
        "paymentId": {
          "type": "string"
        }
      },
      "required": [
        "paymentId"
      ],
      "type": "object"
    },
    "ApiRouterRefundReference": {
      "additionalProperties": false,
      "properties": {
        "refundId": {
          "type": "string"
        }
      },
      "required": [
        "refundId"
      ],
      "type": "object"
    },
    "ApiRouterWechatCode": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        }
      },
      "required": [
        "code"
      ],
      "type": "object"
    },
    "ClearanceLotAssetLine": {
      "additionalProperties": false,
      "properties": {
        "assetRef": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "unit": {
          "type": "string"
        }
      },
      "required": [
        "assetRef",
        "name",
        "quantity",
        "unit"
      ],
      "type": "object"
    },
    "CommandsAfterSalesDispute": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "reason"
      ],
      "type": "object"
    },
    "CommandsAfterSalesId": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        }
      },
      "required": [
        "afterSalesId"
      ],
      "type": "object"
    },
    "CommandsAfterSalesOpen": {
      "additionalProperties": false,
      "properties": {
        "evidenceIds": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "includeFreight": {
          "type": "boolean"
        },
        "orderId": {
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "reason": {
          "type": "string"
        },
        "type": {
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
      "type": "object"
    },
    "CommandsAfterSalesReview": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "approve": {
          "type": "boolean"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "approve",
        "reason"
      ],
      "type": "object"
    },
    "CommandsAppointmentCreate": {
      "additionalProperties": false,
      "properties": {
        "lotId": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "requestedAt": {
          "format": "date-time",
          "type": "string"
        }
      },
      "required": [
        "lotId",
        "requestedAt",
        "message"
      ],
      "type": "object"
    },
    "CommandsAppointmentReply": {
      "additionalProperties": false,
      "properties": {
        "accept": {
          "type": "boolean"
        },
        "appointmentId": {
          "type": "string"
        },
        "reply": {
          "type": "string"
        }
      },
      "required": [
        "appointmentId",
        "reply",
        "accept"
      ],
      "type": "object"
    },
    "CommandsBankVerify": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "approve": {
          "type": "boolean"
        },
        "bankReference": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "receivedAt": {
          "format": "date-time",
          "type": "string"
        },
        "voucherId": {
          "type": "string"
        }
      },
      "required": [
        "voucherId",
        "approve",
        "bankReference",
        "amountCents",
        "payeeRef",
        "receivedAt"
      ],
      "type": "object"
    },
    "CommandsCartChange": {
      "additionalProperties": false,
      "properties": {
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "offerId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "offerId",
        "quantity",
        "expectedVersion"
      ],
      "type": "object"
    },
    "CommandsClearanceCreate": {
      "additionalProperties": false,
      "properties": {
        "assets": {
          "items": {
            "$ref": "#/components/schemas/ClearanceLotAssetLine"
          },
          "type": "array",
          "uniqueItems": false
        },
        "category": {
          "type": "string"
        },
        "deliveryFeeCents": {
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "disclosure": {
          "$ref": "#/components/schemas/Disclosure"
        },
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "negotiable": {
          "type": "boolean"
        },
        "priceCents": {
          "format": "int64",
          "type": "integer"
        },
        "saleMode": {
          "type": "string"
        },
        "title": {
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
      "type": "object"
    },
    "CommandsClearanceRevise": {
      "additionalProperties": false,
      "properties": {
        "deliveryFeeCents": {
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "disclosure": {
          "$ref": "#/components/schemas/Disclosure"
        },
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "lotId": {
          "type": "string"
        },
        "negotiable": {
          "type": "boolean"
        },
        "priceCents": {
          "format": "int64",
          "type": "integer"
        },
        "title": {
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
      "type": "object"
    },
    "CommandsCloseUnpaid": {
      "additionalProperties": false,
      "properties": {
        "bankCheckReference": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "paymentId",
        "bankCheckReference"
      ],
      "type": "object"
    },
    "CommandsEvidenceUpload": {
      "additionalProperties": false,
      "properties": {
        "base64": {
          "type": "string"
        },
        "mediaType": {
          "type": "string"
        },
        "purpose": {
          "type": "string"
        }
      },
      "required": [
        "mediaType",
        "base64",
        "purpose"
      ],
      "type": "object"
    },
    "CommandsLatePaymentRefund": {
      "additionalProperties": false,
      "properties": {
        "orderId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "reason"
      ],
      "type": "object"
    },
    "CommandsListingResubmit": {
      "additionalProperties": false,
      "properties": {
        "listingId": {
          "type": "string"
        }
      },
      "required": [
        "listingId"
      ],
      "type": "object"
    },
    "CommandsListingReview": {
      "additionalProperties": false,
      "properties": {
        "approve": {
          "type": "boolean"
        },
        "expectedContentVersion": {
          "format": "int64",
          "type": "integer"
        },
        "listingId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "listingId",
        "expectedContentVersion",
        "approve",
        "reason"
      ],
      "type": "object"
    },
    "CommandsListingSuspend": {
      "additionalProperties": false,
      "properties": {
        "listingId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "listingId",
        "reason"
      ],
      "type": "object"
    },
    "CommandsMemberChange": {
      "additionalProperties": false,
      "properties": {
        "merchantId": {
          "type": "string"
        },
        "roles": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "userId": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "userId",
        "roles"
      ],
      "type": "object"
    },
    "CommandsMerchantApply": {
      "additionalProperties": false,
      "properties": {
        "categories": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "legalName": {
          "type": "string"
        },
        "qualificationRef": {
          "type": "string"
        }
      },
      "required": [
        "legalName",
        "qualificationRef",
        "categories"
      ],
      "type": "object"
    },
    "CommandsMerchantResubmit": {
      "additionalProperties": false,
      "properties": {
        "categories": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "merchantId": {
          "type": "string"
        },
        "qualificationRef": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "qualificationRef",
        "categories"
      ],
      "type": "object"
    },
    "CommandsMerchantReview": {
      "additionalProperties": false,
      "properties": {
        "approve": {
          "type": "boolean"
        },
        "merchantId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "approve",
        "reason",
        "payeeRef"
      ],
      "type": "object"
    },
    "CommandsMerchantSuspend": {
      "additionalProperties": false,
      "properties": {
        "merchantId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "reason"
      ],
      "type": "object"
    },
    "CommandsMixedCreate": {
      "additionalProperties": false,
      "properties": {
        "merchantId": {
          "type": "string"
        },
        "minimum": {
          "format": "int64",
          "type": "integer"
        },
        "quantityUnit": {
          "type": "string"
        },
        "thresholdType": {
          "type": "string"
        },
        "waiveSkuMinimum": {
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
      "type": "object"
    },
    "CommandsOrderId": {
      "additionalProperties": false,
      "properties": {
        "orderId": {
          "type": "string"
        }
      },
      "required": [
        "orderId"
      ],
      "type": "object"
    },
    "CommandsPaymentCreate": {
      "additionalProperties": false,
      "properties": {
        "channel": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "channel"
      ],
      "type": "object"
    },
    "CommandsPickup": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        },
        "shipmentId": {
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "code"
      ],
      "type": "object"
    },
    "CommandsPlaceOrder": {
      "additionalProperties": false,
      "properties": {
        "checkoutQuoteId": {
          "type": "string"
        }
      },
      "required": [
        "checkoutQuoteId"
      ],
      "type": "object"
    },
    "CommandsPreview": {
      "additionalProperties": false,
      "properties": {
        "delivery": {
          "$ref": "#/components/schemas/Delivery"
        },
        "selections": {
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
      "type": "object"
    },
    "CommandsQuoteId": {
      "additionalProperties": false,
      "properties": {
        "quotationId": {
          "nullable": true,
          "type": "string"
        }
      },
      "required": [],
      "type": "object"
    },
    "CommandsQuoteIssue": {
      "additionalProperties": false,
      "properties": {
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "quotationId": {
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "goodsCents",
        "expiresAt"
      ],
      "type": "object"
    },
    "CommandsQuoteRequest": {
      "additionalProperties": false,
      "properties": {
        "lotId": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        }
      },
      "required": [
        "lotId",
        "quantity",
        "message"
      ],
      "type": "object"
    },
    "CommandsReceive": {
      "additionalProperties": false,
      "properties": {
        "cumulative": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "shipmentId": {
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "cumulative"
      ],
      "type": "object"
    },
    "CommandsReconcile": {
      "additionalProperties": false,
      "properties": {
        "merchantId": {
          "type": "string"
        },
        "rows": {
          "items": {
            "$ref": "#/components/schemas/CommandsStatementRow"
          },
          "type": "array",
          "uniqueItems": false
        },
        "sourceReference": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "sourceReference",
        "rows"
      ],
      "type": "object"
    },
    "CommandsRefundConfirm": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "externalReference": {
          "type": "string"
        },
        "refundId": {
          "type": "string"
        }
      },
      "required": [
        "refundId",
        "externalReference",
        "amountCents"
      ],
      "type": "object"
    },
    "CommandsReprice": {
      "additionalProperties": false,
      "properties": {
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "minOrderQty": {
          "format": "int32",
          "type": "integer"
        },
        "offerId": {
          "type": "string"
        },
        "purchaseStep": {
          "format": "int32",
          "type": "integer"
        },
        "tiers": {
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
      "type": "object"
    },
    "CommandsReturnGoods": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "carrier": {
          "type": "string"
        },
        "trackingNo": {
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "carrier",
        "trackingNo"
      ],
      "type": "object"
    },
    "CommandsReturnInspect": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "note": {
          "type": "string"
        }
      },
      "required": [
        "afterSalesId",
        "note"
      ],
      "type": "object"
    },
    "CommandsRoleChange": {
      "additionalProperties": false,
      "properties": {
        "roles": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "userId": {
          "type": "string"
        }
      },
      "required": [
        "userId",
        "roles"
      ],
      "type": "object"
    },
    "CommandsSelection": {
      "additionalProperties": false,
      "properties": {
        "listingId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "quotationId": {
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "listingId",
        "quantity"
      ],
      "type": "object"
    },
    "CommandsShip": {
      "additionalProperties": false,
      "properties": {
        "carrier": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "pickupExpiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "pickupLocation": {
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "trackingNo": {
          "type": "string"
        }
      },
      "required": [
        "orderId",
        "quantities",
        "carrier",
        "trackingNo",
        "pickupLocation",
        "pickupExpiresAt"
      ],
      "type": "object"
    },
    "CommandsStatementRow": {
      "additionalProperties": false,
      "properties": {
        "paidCents": {
          "format": "int64",
          "type": "integer"
        },
        "providerTradeNo": {
          "type": "string"
        },
        "refundedCents": {
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "providerTradeNo",
        "paidCents",
        "refundedCents"
      ],
      "type": "object"
    },
    "CommandsStockAdjust": {
      "additionalProperties": false,
      "properties": {
        "delta": {
          "format": "int32",
          "type": "integer"
        },
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "reason": {
          "type": "string"
        },
        "stockId": {
          "type": "string"
        }
      },
      "required": [
        "stockId",
        "expectedVersion",
        "delta",
        "reason"
      ],
      "type": "object"
    },
    "CommandsTestPayment": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "payeeRef": {
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        },
        "providerTradeNo": {
          "type": "string"
        }
      },
      "required": [
        "paymentId",
        "amountCents",
        "payeeRef",
        "providerTradeNo"
      ],
      "type": "object"
    },
    "CommandsVoucherSubmit": {
      "additionalProperties": false,
      "properties": {
        "evidenceIds": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "payerNote": {
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        }
      },
      "required": [
        "paymentId",
        "evidenceIds",
        "payerNote"
      ],
      "type": "object"
    },
    "CommandsWholesaleCreate": {
      "additionalProperties": false,
      "properties": {
        "category": {
          "type": "string"
        },
        "deliveryFeeCents": {
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "description": {
          "type": "string"
        },
        "images": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "type": "string"
        },
        "minOrderQty": {
          "format": "int32",
          "type": "integer"
        },
        "mixedGroupId": {
          "type": "string"
        },
        "purchaseStep": {
          "format": "int32",
          "type": "integer"
        },
        "skuCode": {
          "type": "string"
        },
        "spuId": {
          "type": "string"
        },
        "stock": {
          "format": "int32",
          "type": "integer"
        },
        "tiers": {
          "items": {
            "$ref": "#/components/schemas/WholesaleOfferTier"
          },
          "type": "array",
          "uniqueItems": false
        },
        "title": {
          "type": "string"
        },
        "unit": {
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
      "type": "object"
    },
    "CommandsWholesaleRevise": {
      "additionalProperties": false,
      "properties": {
        "deliveryFeeCents": {
          "format": "int64",
          "type": "integer"
        },
        "deliveryMethods": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "description": {
          "type": "string"
        },
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "images": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "offerId": {
          "type": "string"
        },
        "title": {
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
      "type": "object"
    },
    "Delivery": {
      "additionalProperties": false,
      "properties": {
        "address": {
          "type": "string"
        },
        "method": {
          "type": "string"
        },
        "phone": {
          "type": "string"
        },
        "receiver": {
          "type": "string"
        }
      },
      "required": [
        "method",
        "receiver",
        "phone",
        "address"
      ],
      "type": "object"
    },
    "Disclosure": {
      "additionalProperties": false,
      "properties": {
        "afterSalesTerms": {
          "type": "string"
        },
        "condition": {
          "type": "string"
        },
        "defects": {
          "type": "string"
        },
        "handoverTerms": {
          "type": "string"
        },
        "images": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "manufactureYear": {
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "policyVersion": {
          "type": "string"
        },
        "publicLocation": {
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
      "type": "object"
    },
    "WholesaleOfferTier": {
      "additionalProperties": false,
      "properties": {
        "threshold": {
          "format": "int32",
          "type": "integer"
        },
        "unitPriceCents": {
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "threshold",
        "unitPriceCents"
      ],
      "type": "object"
    }
  }
};
