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
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "offlineReference": {
          "type": "string"
        },
        "refundId": {
          "type": "string"
        },
        "refundedAt": {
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
      "type": "object"
    },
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
    "ApiRouterReencryptPiiRequest": {
      "additionalProperties": false,
      "properties": {
        "batchLimit": {
          "format": "int32",
          "nullable": true,
          "type": "integer"
        }
      },
      "required": [],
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
    "ApiRouterSimulatedPayment": {
      "additionalProperties": false,
      "properties": {
        "outcome": {
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        }
      },
      "required": [
        "paymentId",
        "outcome"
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
    "BuyerOrderLineResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "contentVersion": {
          "format": "int64",
          "type": "integer"
        },
        "disclosureSnapshot": {
          "type": "string"
        },
        "fulfillmentMode": {
          "type": "string"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "lineId": {
          "type": "string"
        },
        "listingId": {
          "type": "string"
        },
        "priceBasis": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "quotationId": {
          "nullable": true,
          "type": "string"
        },
        "stockId": {
          "type": "string"
        },
        "title": {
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
      "type": "object"
    },
    "CheckoutPreviewResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "boundVersions": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "type": "object"
        },
        "delivery": {
          "$ref": "#/components/schemas/DeliveryResponseDTO"
        },
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "freightCents": {
          "format": "int64",
          "type": "integer"
        },
        "fromCart": {
          "type": "boolean"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "lines": {
          "items": {
            "$ref": "#/components/schemas/BuyerOrderLineResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "pricingBreakdown": {
          "items": {
            "$ref": "#/components/schemas/LinePricingResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "scene": {
          "type": "string"
        },
        "totalCents": {
          "format": "int64",
          "type": "integer"
        },
        "version": {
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
    "CommandResponsesAfterSalesCase": {
      "additionalProperties": false,
      "properties": {
        "allocation": {
          "$ref": "#/components/schemas/CommandResponsesAllocation"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "decisionReason": {
          "type": "string"
        },
        "evidenceIds": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "id": {
          "type": "string"
        },
        "legacyRestockSource": {
          "type": "boolean"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "returnCarrier": {
          "nullable": true,
          "type": "string"
        },
        "returnTracking": {
          "nullable": true,
          "type": "string"
        },
        "reviewDeadline": {
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "timeline": {
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTimelineEntry"
          },
          "type": "array",
          "uniqueItems": false
        },
        "type": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesAllocation": {
      "additionalProperties": false,
      "properties": {
        "cents": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "type": "object"
        },
        "freightCents": {
          "format": "int64",
          "type": "integer"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        }
      },
      "required": [
        "quantities",
        "cents",
        "freightCents"
      ],
      "type": "object"
    },
    "CommandResponsesAppointment": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string"
        },
        "lotId": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "reply": {
          "type": "string"
        },
        "requestedAt": {
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesAssetLine": {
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
    "CommandResponsesCart": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string"
        },
        "items": {
          "items": {
            "$ref": "#/components/schemas/CommandResponsesItem"
          },
          "type": "array",
          "uniqueItems": false
        },
        "ownerId": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesCategory": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        },
        "enabled": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "parentCode": {
          "type": "string"
        },
        "scenes": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "sortOrder": {
          "format": "int32",
          "type": "integer"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesClearanceLot": {
      "additionalProperties": false,
      "properties": {
        "assets": {
          "items": {
            "$ref": "#/components/schemas/CommandResponsesAssetLine"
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
          "$ref": "#/components/schemas/CommandResponsesDisclosure"
        },
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "fulfillmentMode": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "negotiable": {
          "type": "boolean"
        },
        "saleMode": {
          "type": "string"
        },
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "type": "string"
        },
        "supplierSkuCode": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "unitOrLotPriceCents": {
          "format": "int64",
          "type": "integer"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesDisclosure": {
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
        "ownershipDeclaration": {
          "nullable": true,
          "type": "string"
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
    "CommandResponsesEvidence": {
      "additionalProperties": false,
      "properties": {
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "mediaType": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "purpose": {
          "type": "string"
        },
        "sha256": {
          "type": "string"
        },
        "sizeBytes": {
          "format": "int64",
          "type": "integer"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesInventoryItem": {
      "additionalProperties": false,
      "properties": {
        "frozenLegacyRestockQuota": {
          "format": "int32",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "onHand": {
          "format": "int32",
          "type": "integer"
        },
        "refundRestockQuota": {
          "format": "int32",
          "type": "integer"
        },
        "replenishable": {
          "type": "boolean"
        },
        "reserved": {
          "format": "int32",
          "type": "integer"
        },
        "sold": {
          "format": "int32",
          "type": "integer"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesInvoiceProfile": {
      "additionalProperties": false,
      "properties": {
        "bankAccount": {
          "type": "string"
        },
        "bankName": {
          "type": "string"
        },
        "buyerKind": {
          "type": "string"
        },
        "email": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "invoiceType": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "registerAddress": {
          "type": "string"
        },
        "registerPhone": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "taxId": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "updatedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesInvoiceRequest": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "bankAccount": {
          "type": "string"
        },
        "bankName": {
          "type": "string"
        },
        "buyerKind": {
          "type": "string"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "email": {
          "type": "string"
        },
        "evidenceId": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "invoiceNo": {
          "type": "string"
        },
        "invoiceType": {
          "type": "string"
        },
        "issuedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "issuedBy": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "redFlushEvidenceId": {
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "type": "string"
        },
        "redFlushReason": {
          "type": "string"
        },
        "redFlushedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "redFlushedBy": {
          "type": "string"
        },
        "registerAddress": {
          "type": "string"
        },
        "registerPhone": {
          "type": "string"
        },
        "rejectReason": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "taxId": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "updatedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesItem": {
      "additionalProperties": false,
      "properties": {
        "listingId": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "seenVersion": {
          "format": "int64",
          "type": "integer"
        },
        "selected": {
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
      "type": "object"
    },
    "CommandResponsesListing": {
      "additionalProperties": false,
      "properties": {
        "contentVersion": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "publishedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "reviewReason": {
          "type": "string"
        },
        "scene": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "stockId": {
          "type": "string"
        },
        "targetId": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesMerchant": {
      "additionalProperties": false,
      "properties": {
        "categories": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "id": {
          "type": "string"
        },
        "legalName": {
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
          "type": "object"
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "qualificationRef": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "selfOperated": {
          "type": "boolean"
        },
        "sellerType": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesMixedBatchPolicy": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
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
        "version": {
          "format": "int64",
          "type": "integer"
        },
        "waiveSkuMinimum": {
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
      "type": "object"
    },
    "CommandResponsesPaymentOrder": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "channel": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "paidAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "prepayRequestedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "providerTradeNo": {
          "nullable": true,
          "type": "string"
        },
        "refundedCents": {
          "format": "int64",
          "type": "integer"
        },
        "state": {
          "type": "string"
        },
        "verificationDeadlineAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        },
        "voucherDeadlineAt": {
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
      "type": "object"
    },
    "CommandResponsesPaymentVoucher": {
      "additionalProperties": false,
      "properties": {
        "bankReference": {
          "nullable": true,
          "type": "string"
        },
        "evidenceIds": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "payerNote": {
          "nullable": true,
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        },
        "reviewedBy": {
          "nullable": true,
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "submittedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesPickupPoint": {
      "additionalProperties": false,
      "properties": {
        "address": {
          "type": "string"
        },
        "businessHours": {
          "type": "string"
        },
        "contactPhone": {
          "type": "string"
        },
        "enabled": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "updatedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesQuotation": {
      "additionalProperties": false,
      "properties": {
        "expiresAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "goodsTotalCents": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "lotId": {
          "type": "string"
        },
        "lotVersion": {
          "format": "int64",
          "type": "integer"
        },
        "merchantId": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "orderId": {
          "nullable": true,
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "saleMode": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesReconciliation": {
      "additionalProperties": false,
      "properties": {
        "channel": {
          "nullable": true,
          "type": "string"
        },
        "comparedPayments": {
          "format": "int32",
          "type": "integer"
        },
        "comparedRefunds": {
          "format": "int32",
          "type": "integer"
        },
        "comparedRows": {
          "format": "int32",
          "type": "integer"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "mismatches": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": false
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "nullable": true,
          "type": "string"
        },
        "periodEnd": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "periodStart": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "sourceReference": {
          "type": "string"
        },
        "status": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesRefundOrder": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "nullable": true,
          "type": "string"
        },
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "authorizedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "authorizedBy": {
          "nullable": true,
          "type": "string"
        },
        "confirmedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        },
        "providerRefundNo": {
          "nullable": true,
          "type": "string"
        },
        "providerRefundedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "providerStatus": {
          "type": "string"
        },
        "requestedBy": {
          "type": "string"
        },
        "settlementChannel": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesRoleBinding": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "roleId": {
          "type": "string"
        },
        "scopeId": {
          "type": "string"
        },
        "scopeType": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesRoleDefinition": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        },
        "enabled": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "permissions": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "scopeId": {
          "type": "string"
        },
        "scopeType": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesShipment": {
      "additionalProperties": false,
      "properties": {
        "carrier": {
          "nullable": true,
          "type": "string"
        },
        "carrierCode": {
          "type": "string"
        },
        "dispatchId": {
          "type": "string"
        },
        "externalShipmentNo": {
          "type": "string"
        },
        "fulfillmentMode": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "inTransitRefunded": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "merchantId": {
          "type": "string"
        },
        "method": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "pickupExpiresAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "pickupLocation": {
          "nullable": true,
          "type": "string"
        },
        "previousCarrier": {
          "type": "string"
        },
        "previousTrackingNo": {
          "type": "string"
        },
        "quantities": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "received": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "state": {
          "type": "string"
        },
        "supplierId": {
          "type": "string"
        },
        "trackingCorrectionCount": {
          "format": "int32",
          "type": "integer"
        },
        "trackingNo": {
          "nullable": true,
          "type": "string"
        },
        "trackingSource": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesStorefront": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string"
        },
        "intro": {
          "type": "string"
        },
        "logoRef": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "pickupAddress": {
          "type": "string"
        },
        "servicePhone": {
          "type": "string"
        },
        "shopName": {
          "type": "string"
        },
        "updatedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesSupplier": {
      "additionalProperties": false,
      "properties": {
        "apiKeyPrefix": {
          "type": "string"
        },
        "contactName": {
          "type": "string"
        },
        "contactPhone": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "memberUserIds": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "merchantId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "note": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesTier": {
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
    },
    "CommandResponsesTimelineEntry": {
      "additionalProperties": false,
      "properties": {
        "action": {
          "type": "string"
        },
        "actorId": {
          "type": "string"
        },
        "actorRole": {
          "type": "string"
        },
        "note": {
          "type": "string"
        },
        "occurredAt": {
          "format": "date-time",
          "type": "string"
        },
        "targetState": {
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
      "type": "object"
    },
    "CommandResponsesUserAccount": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
        "login": {
          "type": "string"
        },
        "platformRoles": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesWechatShippingSync": {
      "additionalProperties": false,
      "properties": {
        "attempts": {
          "format": "int32",
          "type": "integer"
        },
        "buyerUserId": {
          "type": "string"
        },
        "expressCompany": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "lastError": {
          "type": "string"
        },
        "logisticsType": {
          "format": "int32",
          "type": "integer"
        },
        "merchantId": {
          "type": "string"
        },
        "nextAttemptAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "paymentId": {
          "type": "string"
        },
        "providerTraceId": {
          "type": "string"
        },
        "shipmentId": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "syncedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "trackingNo": {
          "type": "string"
        },
        "transactionId": {
          "type": "string"
        },
        "updatedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandResponsesWholesaleOffer": {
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
        "fulfillmentMode": {
          "type": "string"
        },
        "id": {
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
        "specs": {
          "additionalProperties": {
            "type": "string"
          },
          "nullable": true,
          "type": "object"
        },
        "spuId": {
          "type": "string"
        },
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "type": "string"
        },
        "supplierSkuCode": {
          "type": "string"
        },
        "tiers": {
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTier"
          },
          "type": "array",
          "uniqueItems": false
        },
        "title": {
          "type": "string"
        },
        "unit": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "CommandsAccountDelete": {
      "additionalProperties": false,
      "properties": {
        "confirmation": {
          "type": "string"
        }
      },
      "required": [
        "confirmation"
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
        "refundPool": {
          "nullable": true,
          "type": "string"
        },
        "shipmentId": {
          "nullable": true,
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
        },
        "returnDisposition": {
          "nullable": true,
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
    "CommandsAppointmentId": {
      "additionalProperties": false,
      "properties": {
        "appointmentId": {
          "type": "string"
        }
      },
      "required": [
        "appointmentId"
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
    "CommandsAttributeHistoricalRefund": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "nullable": true,
          "type": "string"
        },
        "carrierEvidenceId": {
          "nullable": true,
          "type": "string"
        },
        "lineId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "reason": {
          "type": "string"
        },
        "refundReceiptEvidenceId": {
          "nullable": true,
          "type": "string"
        },
        "shipmentId": {
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "lineId",
        "quantity",
        "reason"
      ],
      "type": "object"
    },
    "CommandsAttributeRefundSource": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "evidenceId": {
          "type": "string"
        },
        "lineId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "reason": {
          "type": "string"
        },
        "source": {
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
      "type": "object"
    },
    "CommandsBankClaim": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "bankReference": {
          "type": "string"
        },
        "note": {
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "receivedAt": {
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
        "note": {
          "nullable": true,
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "receivedAt": {
          "format": "date-time",
          "nullable": true,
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
        "payeeRef"
      ],
      "type": "object"
    },
    "CommandsCartBatchChange": {
      "additionalProperties": false,
      "properties": {
        "expectedVersion": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "items": {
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
      "type": "object"
    },
    "CommandsCartChange": {
      "additionalProperties": false,
      "properties": {
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "listingId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "selected": {
          "nullable": true,
          "type": "boolean"
        }
      },
      "required": [
        "listingId",
        "quantity",
        "expectedVersion"
      ],
      "type": "object"
    },
    "CommandsCartItemMutation": {
      "additionalProperties": false,
      "properties": {
        "delta": {
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "listingId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "nullable": true,
          "type": "integer"
        },
        "selected": {
          "nullable": true,
          "type": "boolean"
        }
      },
      "required": [
        "listingId"
      ],
      "type": "object"
    },
    "CommandsCategorySave": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        },
        "enabled": {
          "type": "boolean"
        },
        "name": {
          "type": "string"
        },
        "parentCode": {
          "type": "string"
        },
        "scenes": {
          "items": {
            "$ref": "#/components/schemas/MarketScene"
          },
          "type": "array",
          "uniqueItems": true
        },
        "sortOrder": {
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
            "$ref": "#/components/schemas/DeliveryMethod"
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
        "fulfillmentMode": {
          "$ref": "#/components/schemas/FulfillmentMode",
          "nullable": true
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
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "nullable": true,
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
            "$ref": "#/components/schemas/DeliveryMethod"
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
        "fulfillmentMode": {
          "$ref": "#/components/schemas/FulfillmentMode",
          "nullable": true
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
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "nullable": true,
          "type": "string"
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
    "CommandsCorrectTracking": {
      "additionalProperties": false,
      "properties": {
        "carrier": {
          "type": "string"
        },
        "carrierCode": {
          "nullable": true,
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "shipmentId": {
          "type": "string"
        },
        "trackingNo": {
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "carrier",
        "trackingNo",
        "reason"
      ],
      "type": "object"
    },
    "CommandsDispatchShip": {
      "additionalProperties": false,
      "properties": {
        "carrier": {
          "type": "string"
        },
        "carrierCode": {
          "nullable": true,
          "type": "string"
        },
        "dispatchId": {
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
        "dispatchId",
        "quantities",
        "carrier",
        "trackingNo"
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
    "CommandsExtendPickup": {
      "additionalProperties": false,
      "properties": {
        "pickupExpiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "shipmentId": {
          "type": "string"
        }
      },
      "required": [
        "shipmentId",
        "pickupExpiresAt",
        "reason"
      ],
      "type": "object"
    },
    "CommandsInvoiceIssue": {
      "additionalProperties": false,
      "properties": {
        "evidenceId": {
          "type": "string"
        },
        "invoiceId": {
          "type": "string"
        },
        "invoiceNo": {
          "type": "string"
        }
      },
      "required": [
        "invoiceId",
        "invoiceNo",
        "evidenceId"
      ],
      "type": "object"
    },
    "CommandsInvoiceMarkRedFlushed": {
      "additionalProperties": false,
      "properties": {
        "actualRedAmountCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "invoiceId": {
          "type": "string"
        },
        "redFlushEvidenceId": {
          "nullable": true,
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "type": "string"
        }
      },
      "required": [
        "invoiceId",
        "redFlushInvoiceNo"
      ],
      "type": "object"
    },
    "CommandsInvoiceProfileDelete": {
      "additionalProperties": false,
      "properties": {
        "profileId": {
          "type": "string"
        }
      },
      "required": [
        "profileId"
      ],
      "type": "object"
    },
    "CommandsInvoiceProfileSave": {
      "additionalProperties": false,
      "properties": {
        "bankAccount": {
          "nullable": true,
          "type": "string"
        },
        "bankName": {
          "nullable": true,
          "type": "string"
        },
        "buyerKind": {
          "type": "string"
        },
        "email": {
          "nullable": true,
          "type": "string"
        },
        "invoiceType": {
          "type": "string"
        },
        "profileId": {
          "nullable": true,
          "type": "string"
        },
        "registerAddress": {
          "nullable": true,
          "type": "string"
        },
        "registerPhone": {
          "nullable": true,
          "type": "string"
        },
        "taxId": {
          "nullable": true,
          "type": "string"
        },
        "title": {
          "type": "string"
        }
      },
      "required": [
        "invoiceType",
        "buyerKind",
        "title"
      ],
      "type": "object"
    },
    "CommandsInvoiceReject": {
      "additionalProperties": false,
      "properties": {
        "invoiceId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "invoiceId",
        "reason"
      ],
      "type": "object"
    },
    "CommandsInvoiceRequestCreate": {
      "additionalProperties": false,
      "properties": {
        "bankAccount": {
          "nullable": true,
          "type": "string"
        },
        "bankName": {
          "nullable": true,
          "type": "string"
        },
        "buyerKind": {
          "nullable": true,
          "type": "string"
        },
        "email": {
          "nullable": true,
          "type": "string"
        },
        "invoiceType": {
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "profileId": {
          "nullable": true,
          "type": "string"
        },
        "registerAddress": {
          "nullable": true,
          "type": "string"
        },
        "registerPhone": {
          "nullable": true,
          "type": "string"
        },
        "taxId": {
          "nullable": true,
          "type": "string"
        },
        "title": {
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "orderId"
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
    "CommandsMerchantRestore": {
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
        },
        "sellerType": {
          "$ref": "#/components/schemas/SellerType",
          "nullable": true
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
    "CommandsMerchantSellerTypeChange": {
      "additionalProperties": false,
      "properties": {
        "merchantId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "sellerType": {
          "$ref": "#/components/schemas/SellerType"
        }
      },
      "required": [
        "merchantId",
        "sellerType",
        "reason"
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
    "CommandsPickupLookup": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "code"
      ],
      "type": "object"
    },
    "CommandsPickupPointCreate": {
      "additionalProperties": false,
      "properties": {
        "address": {
          "type": "string"
        },
        "businessHours": {
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "name",
        "address",
        "contactPhone"
      ],
      "type": "object"
    },
    "CommandsPickupPointUpdate": {
      "additionalProperties": false,
      "properties": {
        "address": {
          "type": "string"
        },
        "businessHours": {
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "type": "string"
        },
        "enabled": {
          "nullable": true,
          "type": "boolean"
        },
        "name": {
          "type": "string"
        },
        "pickupPointId": {
          "type": "string"
        }
      },
      "required": [
        "pickupPointId",
        "name",
        "address",
        "contactPhone"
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
        "fromCart": {
          "nullable": true,
          "type": "boolean"
        },
        "pickupPointId": {
          "nullable": true,
          "type": "string"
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
        "channel": {
          "nullable": true,
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "payeeRef": {
          "nullable": true,
          "type": "string"
        },
        "periodEnd": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "periodStart": {
          "format": "date-time",
          "nullable": true,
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
    "CommandsRecordLegacyStocktake": {
      "additionalProperties": false,
      "properties": {
        "countedOnHand": {
          "format": "int32",
          "type": "integer"
        },
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "originalUnits": {
          "items": {
            "$ref": "#/components/schemas/RecordLegacyStocktakeOriginalUnit"
          },
          "nullable": true,
          "type": "array",
          "uniqueItems": false
        },
        "physicalEvidenceId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "stockId": {
          "type": "string"
        },
        "units": {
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
      "type": "object"
    },
    "CommandsRefundCancel": {
      "additionalProperties": false,
      "properties": {
        "reason": {
          "type": "string"
        },
        "refundId": {
          "type": "string"
        }
      },
      "required": [
        "refundId",
        "reason"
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
        },
        "refundedAt": {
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
        "approved": {
          "nullable": true,
          "type": "boolean"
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
    "CommandsRoleBindingChange": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "roleId": {
          "type": "string"
        },
        "scopeId": {
          "type": "string"
        },
        "scopeType": {
          "type": "string"
        },
        "userId": {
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
    "CommandsRoleCreate": {
      "additionalProperties": false,
      "properties": {
        "code": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "permissions": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "scopeId": {
          "type": "string"
        },
        "scopeType": {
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
      "type": "object"
    },
    "CommandsRoleUpdate": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "name": {
          "type": "string"
        },
        "permissions": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "roleId": {
          "type": "string"
        }
      },
      "required": [
        "roleId",
        "name",
        "permissions",
        "enabled"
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
        "carrierCode": {
          "nullable": true,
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
          "nullable": true,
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
        "pickupExpiresAt"
      ],
      "type": "object"
    },
    "CommandsStatementRow": {
      "additionalProperties": false,
      "properties": {
        "channel": {
          "nullable": true,
          "type": "string"
        },
        "entryType": {
          "nullable": true,
          "type": "string"
        },
        "occurredAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "paidCents": {
          "format": "int64",
          "type": "integer"
        },
        "payeeRef": {
          "nullable": true,
          "type": "string"
        },
        "providerRefundNo": {
          "nullable": true,
          "type": "string"
        },
        "providerTradeNo": {
          "nullable": true,
          "type": "string"
        },
        "refundedCents": {
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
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
    "CommandsStorefrontSave": {
      "additionalProperties": false,
      "properties": {
        "intro": {
          "type": "string"
        },
        "logoRef": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "pickupAddress": {
          "type": "string"
        },
        "servicePhone": {
          "type": "string"
        },
        "shopName": {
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
      "type": "object"
    },
    "CommandsSupplierApiShip": {
      "additionalProperties": false,
      "properties": {
        "carrier": {
          "type": "string"
        },
        "carrierCode": {
          "nullable": true,
          "type": "string"
        },
        "dispatchId": {
          "type": "string"
        },
        "externalShipmentNo": {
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
        "dispatchId",
        "externalShipmentNo",
        "quantities",
        "carrier",
        "trackingNo"
      ],
      "type": "object"
    },
    "CommandsSupplierCreate": {
      "additionalProperties": false,
      "properties": {
        "contactName": {
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "nullable": true,
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "note": {
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "merchantId",
        "name"
      ],
      "type": "object"
    },
    "CommandsSupplierId": {
      "additionalProperties": false,
      "properties": {
        "supplierId": {
          "type": "string"
        }
      },
      "required": [
        "supplierId"
      ],
      "type": "object"
    },
    "CommandsSupplierMembersSet": {
      "additionalProperties": false,
      "properties": {
        "memberUserIds": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "supplierId": {
          "type": "string"
        }
      },
      "required": [
        "supplierId",
        "memberUserIds"
      ],
      "type": "object"
    },
    "CommandsSupplierStateChange": {
      "additionalProperties": false,
      "properties": {
        "reason": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "supplierId": {
          "type": "string"
        }
      },
      "required": [
        "supplierId",
        "state",
        "reason"
      ],
      "type": "object"
    },
    "CommandsSupplierUpdate": {
      "additionalProperties": false,
      "properties": {
        "contactName": {
          "nullable": true,
          "type": "string"
        },
        "contactPhone": {
          "nullable": true,
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "note": {
          "nullable": true,
          "type": "string"
        },
        "supplierId": {
          "type": "string"
        }
      },
      "required": [
        "supplierId",
        "name"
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
    "CommandsUserStatusChange": {
      "additionalProperties": false,
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "reason": {
          "type": "string"
        },
        "userId": {
          "type": "string"
        }
      },
      "required": [
        "userId",
        "enabled",
        "reason"
      ],
      "type": "object"
    },
    "CommandsVerifyLegacyFulfillment": {
      "additionalProperties": false,
      "properties": {
        "expectedVersion": {
          "format": "int64",
          "type": "integer"
        },
        "orderId": {
          "type": "string"
        },
        "physicalEvidenceId": {
          "type": "string"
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
        "orderId",
        "physicalEvidenceId",
        "reason"
      ],
      "type": "object"
    },
    "CommandsVerifyLegacyRestockUnit": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "lineId": {
          "type": "string"
        },
        "physicalEvidenceId": {
          "type": "string"
        },
        "physicalUnitRef": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "unitNumber": {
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
    "CommandsWaybillIssue": {
      "additionalProperties": false,
      "properties": {
        "carrierCode": {
          "type": "string"
        },
        "dispatchId": {
          "nullable": true,
          "type": "string"
        },
        "merchantId": {
          "nullable": true,
          "type": "string"
        },
        "orderId": {
          "nullable": true,
          "type": "string"
        },
        "supplierId": {
          "nullable": true,
          "type": "string"
        }
      },
      "required": [
        "carrierCode"
      ],
      "type": "object"
    },
    "CommandsWechatShippingRetry": {
      "additionalProperties": false,
      "properties": {
        "syncId": {
          "type": "string"
        }
      },
      "required": [
        "syncId"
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
            "$ref": "#/components/schemas/DeliveryMethod"
          },
          "type": "array",
          "uniqueItems": true
        },
        "description": {
          "type": "string"
        },
        "fulfillmentMode": {
          "$ref": "#/components/schemas/FulfillmentMode",
          "nullable": true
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
        "specs": {
          "additionalProperties": {
            "type": "string"
          },
          "nullable": true,
          "type": "object"
        },
        "spuId": {
          "type": "string"
        },
        "stock": {
          "format": "int32",
          "type": "integer"
        },
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "nullable": true,
          "type": "string"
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
            "$ref": "#/components/schemas/DeliveryMethod"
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
        "fulfillmentMode": {
          "$ref": "#/components/schemas/FulfillmentMode",
          "nullable": true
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
        "specs": {
          "additionalProperties": {
            "type": "string"
          },
          "nullable": true,
          "type": "object"
        },
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "nullable": true,
          "type": "string"
        },
        "supplierSkuCode": {
          "nullable": true,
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
          "nullable": true,
          "type": "string"
        },
        "method": {
          "$ref": "#/components/schemas/DeliveryMethod"
        },
        "phone": {
          "type": "string"
        },
        "pickupPointHours": {
          "nullable": true,
          "type": "string"
        },
        "pickupPointId": {
          "nullable": true,
          "type": "string"
        },
        "pickupPointName": {
          "nullable": true,
          "type": "string"
        },
        "pickupPointPhone": {
          "nullable": true,
          "type": "string"
        },
        "receiver": {
          "type": "string"
        }
      },
      "required": [
        "method",
        "receiver",
        "phone"
      ],
      "type": "object"
    },
    "DeliveryMethod": {
      "enum": [
        "SHIP",
        "PICKUP"
      ],
      "type": "string"
    },
    "DeliveryResponseDTO": {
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
        "pickupPointHours": {
          "type": "string"
        },
        "pickupPointId": {
          "type": "string"
        },
        "pickupPointName": {
          "type": "string"
        },
        "pickupPointPhone": {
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
        "address",
        "pickupPointId",
        "pickupPointName",
        "pickupPointPhone",
        "pickupPointHours"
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
        "ownershipDeclaration": {
          "nullable": true,
          "type": "string"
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
    "EnrichedAFTER_SALESBuyer": {
      "additionalProperties": false,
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
          ]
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
          ]
        },
        "allocation": {
          "$ref": "#/components/schemas/CommandResponsesAllocation"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "decisionReason": {
          "type": "string"
        },
        "evidenceIds": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "type": "string"
        },
        "legacyRestockSource": {
          "type": "boolean"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "returnCarrier": {
          "nullable": true,
          "type": "string"
        },
        "returnTracking": {
          "nullable": true,
          "type": "string"
        },
        "reviewDeadline": {
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "timeline": {
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTimelineEntry"
          },
          "type": "array"
        },
        "type": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "type": "object"
    },
    "EnrichedAFTER_SALESStaff": {
      "additionalProperties": false,
      "properties": {
        "_historicalShipmentEvidenceOptions": {
          "additionalProperties": {
            "additionalProperties": {
              "format": "int64",
              "type": "integer"
            },
            "type": "object"
          },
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
          "type": "object"
        },
        "_legacyStockReviews": {
          "additionalProperties": {
            "additionalProperties": false,
            "properties": {
              "countRequired": {
                "type": "boolean"
              },
              "onHand": {
                "format": "int64",
                "type": "integer"
              },
              "pendingOrders": {
                "items": {
                  "type": "string"
                },
                "type": "array"
              },
              "releaseLimit": {
                "format": "int64",
                "type": "integer"
              },
              "reserved": {
                "format": "int64",
                "type": "integer"
              },
              "saleMode": {
                "type": "string"
              },
              "stockId": {
                "type": "string"
              },
              "version": {
                "format": "int64",
                "type": "integer"
              }
            },
            "type": "object"
          },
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
          ]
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
          ]
        },
        "_refundSourceOptions": {
          "additionalProperties": {
            "additionalProperties": {
              "format": "int64",
              "type": "integer"
            },
            "type": "object"
          },
          "type": "object"
        },
        "allocation": {
          "$ref": "#/components/schemas/CommandResponsesAllocation"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "decisionReason": {
          "type": "string"
        },
        "evidenceIds": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "type": "string"
        },
        "legacyRestockSource": {
          "type": "boolean"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "returnCarrier": {
          "nullable": true,
          "type": "string"
        },
        "returnTracking": {
          "nullable": true,
          "type": "string"
        },
        "reviewDeadline": {
          "format": "date-time",
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "timeline": {
          "items": {
            "$ref": "#/components/schemas/CommandResponsesTimelineEntry"
          },
          "type": "array"
        },
        "type": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "type": "object"
    },
    "EnrichedLISTINGSBuyer": {
      "additionalProperties": false,
      "properties": {
        "_conditionReviewRequired": {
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
          ]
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
          ]
        },
        "_merchantActive": {
          "type": "boolean"
        },
        "_merchantName": {
          "type": "string"
        },
        "_sellerType": {
          "nullable": true,
          "type": "string"
        },
        "contentVersion": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "publishedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "reviewReason": {
          "type": "string"
        },
        "scene": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "stockId": {
          "type": "string"
        },
        "targetId": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "type": "object"
    },
    "EnrichedLISTINGSStaff": {
      "additionalProperties": false,
      "properties": {
        "_conditionReviewRequired": {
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
          ]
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
          ]
        },
        "_merchantActive": {
          "type": "boolean"
        },
        "_merchantName": {
          "type": "string"
        },
        "_sellerType": {
          "nullable": true,
          "type": "string"
        },
        "contentVersion": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "publishedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "reviewReason": {
          "type": "string"
        },
        "scene": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "stockId": {
          "type": "string"
        },
        "targetId": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "type": "object"
    },
    "EnrichedMERCHANTSBuyer": {
      "additionalProperties": false,
      "properties": {
        "_logoRef": {
          "type": "string"
        },
        "_pickupAddress": {
          "type": "string"
        },
        "_pickupPointCount": {
          "format": "int64",
          "type": "integer"
        },
        "_servicePhone": {
          "type": "string"
        },
        "_shopName": {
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
          ]
        },
        "categories": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "type": "string"
        },
        "legalName": {
          "type": "string"
        },
        "members": {
          "additionalProperties": {
            "items": {
              "type": "string"
            },
            "type": "array"
          },
          "type": "object"
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "qualificationRef": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "selfOperated": {
          "type": "boolean"
        },
        "sellerType": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "type": "object"
    },
    "EnrichedMERCHANTSStaff": {
      "additionalProperties": false,
      "properties": {
        "_logoRef": {
          "type": "string"
        },
        "_pickupAddress": {
          "type": "string"
        },
        "_pickupPointCount": {
          "format": "int64",
          "type": "integer"
        },
        "_servicePhone": {
          "type": "string"
        },
        "_shopName": {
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
          ]
        },
        "categories": {
          "items": {
            "type": "string"
          },
          "type": "array"
        },
        "id": {
          "type": "string"
        },
        "legalName": {
          "type": "string"
        },
        "members": {
          "additionalProperties": {
            "items": {
              "type": "string"
            },
            "type": "array"
          },
          "type": "object"
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "qualificationRef": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "selfOperated": {
          "type": "boolean"
        },
        "sellerType": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "type": "object"
    },
    "EnrichedQUOTESBuyer": {
      "additionalProperties": false,
      "properties": {
        "_lot": {
          "additionalProperties": false,
          "nullable": true,
          "properties": {
            "assets": {
              "items": {
                "$ref": "#/components/schemas/CommandResponsesAssetLine"
              },
              "type": "array"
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
              "type": "array"
            },
            "disclosure": {
              "$ref": "#/components/schemas/CommandResponsesDisclosure"
            },
            "expiresAt": {
              "format": "date-time",
              "type": "string"
            },
            "fulfillmentMode": {
              "type": "string"
            },
            "id": {
              "type": "string"
            },
            "merchantId": {
              "type": "string"
            },
            "negotiable": {
              "type": "boolean"
            },
            "saleMode": {
              "type": "string"
            },
            "title": {
              "type": "string"
            },
            "unitOrLotPriceCents": {
              "format": "int64",
              "type": "integer"
            },
            "version": {
              "format": "int64",
              "type": "integer"
            }
          },
          "type": "object"
        },
        "_lotTitle": {
          "type": "string"
        },
        "_lotUnit": {
          "type": "string"
        },
        "expiresAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "goodsTotalCents": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "lotId": {
          "type": "string"
        },
        "lotVersion": {
          "format": "int64",
          "type": "integer"
        },
        "merchantId": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "orderId": {
          "nullable": true,
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "quantity": {
          "format": "int64",
          "type": "integer"
        },
        "saleMode": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "expiresAt"
      ],
      "type": "object"
    },
    "EnrichedQUOTESStaff": {
      "additionalProperties": false,
      "properties": {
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
          ]
        },
        "_lotTitle": {
          "type": "string"
        },
        "_lotUnit": {
          "type": "string"
        },
        "expiresAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "goodsTotalCents": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "lotId": {
          "type": "string"
        },
        "lotVersion": {
          "format": "int64",
          "type": "integer"
        },
        "merchantId": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "orderId": {
          "nullable": true,
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "quantity": {
          "format": "int64",
          "type": "integer"
        },
        "saleMode": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "version": {
          "format": "int64",
          "type": "integer"
        }
      },
      "required": [
        "expiresAt"
      ],
      "type": "object"
    },
    "FinanceOrderLineResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "contentVersion": {
          "format": "int64",
          "type": "integer"
        },
        "disclosureSnapshot": {
          "type": "string"
        },
        "fulfillmentMode": {
          "type": "string"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "lineId": {
          "type": "string"
        },
        "listingId": {
          "type": "string"
        },
        "priceBasis": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "quotationId": {
          "nullable": true,
          "type": "string"
        },
        "stockId": {
          "type": "string"
        },
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierId": {
          "type": "string"
        },
        "supplierSkuCode": {
          "type": "string"
        },
        "title": {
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
      "type": "object"
    },
    "FinanceOrderResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "delivery": {
          "$ref": "#/components/schemas/DeliveryResponseDTO"
        },
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "freightCents": {
          "format": "int64",
          "type": "integer"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "lines": {
          "items": {
            "$ref": "#/components/schemas/FinanceOrderLineResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "paymentState": {
          "type": "string"
        },
        "received": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "refundBudget": {
          "$ref": "#/components/schemas/RefundBudgetResponseDTO"
        },
        "scene": {
          "type": "string"
        },
        "sellerType": {
          "type": "string"
        },
        "shipped": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "state": {
          "type": "string"
        },
        "totalCents": {
          "format": "int64",
          "type": "integer"
        },
        "version": {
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
      "type": "object"
    },
    "FulfillmentMode": {
      "enum": [
        "COMPANY_WAREHOUSE",
        "SUPPLIER_DROPSHIP"
      ],
      "type": "string"
    },
    "LinePricingResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "explanation": {
          "type": "string"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "lineId": {
          "type": "string"
        },
        "listingId": {
          "type": "string"
        },
        "matchedTierThreshold": {
          "format": "int32",
          "type": "integer"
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
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "ruleCode": {
          "type": "string"
        },
        "scene": {
          "type": "string"
        },
        "unitPriceCents": {
          "format": "int64",
          "type": "integer"
        },
        "waiveSkuMinimum": {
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
      "type": "object"
    },
    "MarketScene": {
      "enum": [
        "CLEARANCE",
        "WHOLESALE"
      ],
      "type": "string"
    },
    "ReadResponsesAuditEntry": {
      "additionalProperties": false,
      "properties": {
        "command": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "occurredAt": {
          "format": "date-time",
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "requestKey": {
          "type": "string"
        },
        "targetId": {
          "type": "string"
        },
        "targetType": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "ReadResponsesDispatchLine": {
      "additionalProperties": false,
      "properties": {
        "lineId": {
          "type": "string"
        },
        "listingId": {
          "type": "string"
        },
        "quantity": {
          "format": "int32",
          "type": "integer"
        },
        "supplierCostCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "supplierSkuCode": {
          "type": "string"
        },
        "title": {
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
      "type": "object"
    },
    "ReadResponsesFulfillmentDispatch": {
      "additionalProperties": false,
      "properties": {
        "address": {
          "type": "string"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "lines": {
          "items": {
            "$ref": "#/components/schemas/ReadResponsesDispatchLine"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "pendingAttributionQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "pendingUnshippedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "phone": {
          "type": "string"
        },
        "receiver": {
          "type": "string"
        },
        "refunded": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "scene": {
          "type": "string"
        },
        "shippableQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "shipped": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "state": {
          "type": "string"
        },
        "supplierId": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "ReadResponsesInboxEntry": {
      "additionalProperties": false,
      "properties": {
        "eventType": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "occurredAt": {
          "format": "date-time",
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "targetId": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "ReadResponsesInvoice": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "type": "integer"
        },
        "bankAccount": {
          "type": "string"
        },
        "bankName": {
          "type": "string"
        },
        "buyerKind": {
          "type": "string"
        },
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "email": {
          "type": "string"
        },
        "evidenceId": {
          "type": "string"
        },
        "history": {
          "items": {
            "$ref": "#/components/schemas/ReadResponsesInvoiceDocument"
          },
          "type": "array",
          "uniqueItems": false
        },
        "id": {
          "type": "string"
        },
        "invoiceNo": {
          "type": "string"
        },
        "invoiceType": {
          "type": "string"
        },
        "issuedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "issuedBy": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "orderId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "redAmountVerificationRequired": {
          "type": "boolean"
        },
        "redFlushEvidenceId": {
          "type": "string"
        },
        "redFlushInvoiceNo": {
          "type": "string"
        },
        "redFlushReason": {
          "type": "string"
        },
        "redFlushedAt": {
          "format": "date-time",
          "nullable": true,
          "type": "string"
        },
        "redFlushedBy": {
          "type": "string"
        },
        "registerAddress": {
          "type": "string"
        },
        "registerPhone": {
          "type": "string"
        },
        "rejectReason": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "taxId": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "updatedAt": {
          "format": "date-time",
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "ReadResponsesInvoiceDocument": {
      "additionalProperties": false,
      "properties": {
        "amountCents": {
          "format": "int64",
          "nullable": true,
          "type": "integer"
        },
        "blueInvoiceNo": {
          "type": "string"
        },
        "evidenceId": {
          "type": "string"
        },
        "number": {
          "type": "string"
        },
        "registeredAt": {
          "format": "date-time",
          "type": "string"
        },
        "verifiedAt": {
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
      "type": "object"
    },
    "ReadResponsesLoginResult": {
      "additionalProperties": false,
      "properties": {
        "platformRoles": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "uniqueItems": true
        },
        "token": {
          "type": "string"
        },
        "userId": {
          "type": "string"
        }
      },
      "required": [
        "token",
        "userId",
        "platformRoles"
      ],
      "type": "object"
    },
    "ReadResponsesOutboxEvent": {
      "additionalProperties": false,
      "properties": {
        "actorId": {
          "type": "string"
        },
        "aggregateId": {
          "type": "string"
        },
        "aggregateType": {
          "type": "string"
        },
        "aggregateVersion": {
          "format": "int64",
          "type": "integer"
        },
        "attempts": {
          "format": "int32",
          "type": "integer"
        },
        "eventType": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "nextAttemptAt": {
          "format": "date-time",
          "type": "string"
        },
        "occurredAt": {
          "format": "date-time",
          "type": "string"
        },
        "payload": {
          "additionalProperties": {
            "type": "string"
          },
          "type": "object"
        },
        "state": {
          "type": "string"
        },
        "version": {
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
      "type": "object"
    },
    "ReadResponsesPrepay": {
      "additionalProperties": false,
      "properties": {
        "nonceStr": {
          "type": "string"
        },
        "packageValue": {
          "type": "string"
        },
        "paySign": {
          "type": "string"
        },
        "signType": {
          "type": "string"
        },
        "timeStamp": {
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
      "type": "object"
    },
    "ReadResponsesReviewRecord": {
      "additionalProperties": false,
      "properties": {
        "decision": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "merchantId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "reviewedAt": {
          "format": "date-time",
          "type": "string"
        },
        "snapshotJson": {
          "type": "string"
        },
        "targetId": {
          "type": "string"
        },
        "targetType": {
          "type": "string"
        },
        "targetVersion": {
          "format": "int64",
          "type": "integer"
        },
        "version": {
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
      "type": "object"
    },
    "ReadResponsesTrackingEvent": {
      "additionalProperties": false,
      "properties": {
        "description": {
          "type": "string"
        },
        "location": {
          "type": "string"
        },
        "status": {
          "type": "string"
        },
        "time": {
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
      "type": "object"
    },
    "ReadResponsesTrackingResult": {
      "additionalProperties": false,
      "properties": {
        "carrierCode": {
          "type": "string"
        },
        "events": {
          "items": {
            "$ref": "#/components/schemas/ReadResponsesTrackingEvent"
          },
          "type": "array",
          "uniqueItems": false
        },
        "fetchedAt": {
          "format": "date-time",
          "type": "string"
        },
        "provider": {
          "type": "string"
        },
        "state": {
          "type": "string"
        },
        "trackingNo": {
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
      "type": "object"
    },
    "ReadResponsesWaybillResult": {
      "additionalProperties": false,
      "properties": {
        "carrierCode": {
          "type": "string"
        },
        "printPayload": {
          "type": "string"
        },
        "provider": {
          "type": "string"
        },
        "trackingNo": {
          "type": "string"
        },
        "waybillId": {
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
      "type": "object"
    },
    "RecordLegacyStocktakeOriginalUnit": {
      "additionalProperties": false,
      "properties": {
        "assetRef": {
          "type": "string"
        },
        "batchReceiptVerified": {
          "type": "boolean"
        },
        "disposition": {
          "type": "string"
        },
        "originalEvidenceId": {
          "type": "string"
        },
        "physicalUnitRef": {
          "type": "string"
        },
        "unitNumber": {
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
      "type": "object"
    },
    "RecordLegacyStocktakeUnit": {
      "additionalProperties": false,
      "properties": {
        "afterSalesId": {
          "type": "string"
        },
        "disposition": {
          "type": "string"
        },
        "lineId": {
          "type": "string"
        },
        "physicalUnitRef": {
          "type": "string"
        },
        "unitNumber": {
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
      "type": "object"
    },
    "RefundBudgetResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "freightHeld": {
          "format": "int64",
          "type": "integer"
        },
        "freightPaid": {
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
          "type": "object"
        },
        "frozenUnshippedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "heldCents": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "type": "object"
        },
        "heldQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "inTransitRefundedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "paidCents": {
          "additionalProperties": {
            "format": "int64",
            "type": "integer"
          },
          "type": "object"
        },
        "paidQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "unshippedRefundedQty": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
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
      "type": "object"
    },
    "SellerType": {
      "enum": [
        "SELF_OPERATED",
        "FACTORY",
        "MERCHANT"
      ],
      "type": "string"
    },
    "TradeOrderResponseDTO": {
      "additionalProperties": false,
      "properties": {
        "createdAt": {
          "format": "date-time",
          "type": "string"
        },
        "delivery": {
          "$ref": "#/components/schemas/DeliveryResponseDTO"
        },
        "expiresAt": {
          "format": "date-time",
          "type": "string"
        },
        "freightCents": {
          "format": "int64",
          "type": "integer"
        },
        "goodsCents": {
          "format": "int64",
          "type": "integer"
        },
        "id": {
          "type": "string"
        },
        "lines": {
          "items": {
            "$ref": "#/components/schemas/BuyerOrderLineResponseDTO"
          },
          "type": "array",
          "uniqueItems": false
        },
        "merchantId": {
          "type": "string"
        },
        "ownerId": {
          "type": "string"
        },
        "payeeRef": {
          "type": "string"
        },
        "paymentState": {
          "type": "string"
        },
        "received": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "refundBudget": {
          "$ref": "#/components/schemas/RefundBudgetResponseDTO"
        },
        "scene": {
          "type": "string"
        },
        "sellerType": {
          "type": "string"
        },
        "shipped": {
          "additionalProperties": {
            "format": "int32",
            "type": "integer"
          },
          "type": "object"
        },
        "state": {
          "type": "string"
        },
        "totalCents": {
          "format": "int64",
          "type": "integer"
        },
        "version": {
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
