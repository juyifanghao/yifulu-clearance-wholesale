> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 写命令与返回模型

逐项匹配 Trigger 注册器、Case 方法和生成契约。73 条入参可对照生成契约。28 种返回类型取自 Case 方法签名，基线 OpenAPI 的成功 data 没有定义这些字段；实际 HTTP 披露必须另验。

| 命令 | 入参 | 执行方法 | 返回类型 |
|---|---|---|---|
| aftersales.open | Commands.AfterSalesOpen | [AfterSalesCases L20](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L20) · open | AfterSalesCase |
| aftersales.review | Commands.AfterSalesReview | [AfterSalesCases L77](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L77) · review | AfterSalesCase |
| aftersales.dispute | Commands.AfterSalesDispute | [AfterSalesCases L119](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L119) · dispute | AfterSalesCase |
| aftersales.withdraw | Commands.AfterSalesId | [AfterSalesCases L133](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L133) · withdraw | AfterSalesCase |
| aftersales.return | Commands.ReturnGoods | [AfterSalesCases L149](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L149) · returnGoods | AfterSalesCase |
| aftersales.inspect | Commands.ReturnInspect | [AfterSalesCases L162](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L162) · inspect | AfterSalesCase |
| refund.request | Commands.AfterSalesId | [AfterSalesCases L179](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L179) · requestRefund | RefundOrder |
| refund.confirm | Commands.RefundConfirm | [AfterSalesCases L238](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L238) · confirmRefund | RefundOrder |
| cart.change | Commands.CartChange | [CartCases L23](../../../../market-case/src/main/java/com/yifulu/market/cases/CartCases.java#L23) · cart | Cart |
| cart.batchChange | Commands.CartBatchChange | [CartCases L102](../../../../market-case/src/main/java/com/yifulu/market/cases/CartCases.java#L102) · batchCart | Cart |
| quotation.request | Commands.QuoteRequest | [QuotationCases L17](../../../../market-case/src/main/java/com/yifulu/market/cases/QuotationCases.java#L17) · requestQuote | Quotation |
| quotation.issue | Commands.QuoteIssue | [QuotationCases L50](../../../../market-case/src/main/java/com/yifulu/market/cases/QuotationCases.java#L50) · issueQuote | Quotation |
| quotation.accept | Commands.QuoteId | [QuotationCases L81](../../../../market-case/src/main/java/com/yifulu/market/cases/QuotationCases.java#L81) · acceptQuote | Quotation |
| quotation.withdraw | Commands.QuoteId | [QuotationCases L103](../../../../market-case/src/main/java/com/yifulu/market/cases/QuotationCases.java#L103) · withdrawQuote | Quotation |
| appointment.request | Commands.AppointmentCreate | [AppointmentCases L20](../../../../market-case/src/main/java/com/yifulu/market/cases/AppointmentCases.java#L20) · appointment | Appointment |
| appointment.reply | Commands.AppointmentReply | [AppointmentCases L51](../../../../market-case/src/main/java/com/yifulu/market/cases/AppointmentCases.java#L51) · appointmentReply | Appointment |
| appointment.cancel | Commands.AppointmentId | [AppointmentCases L86](../../../../market-case/src/main/java/com/yifulu/market/cases/AppointmentCases.java#L86) · cancelAppointment | Appointment |
| checkout.preview | Commands.Preview | [CheckoutCases L20](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L20) · preview | CheckoutQuote |
| order.place | Commands.PlaceOrder | [CheckoutCases L213](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L213) · place | TradeOrder |
| shipment.create | Commands.Ship | [FulfillmentCases L38](../../../../market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L38) · ship | Shipment |
| shipment.receive | Commands.Receive | [FulfillmentCases L254](../../../../market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L254) · receive | Shipment |
| shipment.pickup | Commands.Pickup | [FulfillmentCases L380](../../../../market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L380) · pickup | Shipment |
| shipment.correctTracking | Commands.CorrectTracking | [FulfillmentCases L150](../../../../market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L150) · correctTracking | Shipment |
| dispatch.ship | Commands.DispatchShip | [FulfillmentCases L46](../../../../market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L46) · dispatchShip | Shipment |
| wechatShipping.retry | Commands.WechatShippingRetry | [WechatShippingSyncCases L145](../../../../market-case/src/main/java/com/yifulu/market/cases/WechatShippingSyncCases.java#L145) · retry | WechatShippingSync |
| evidence.upload | Commands.EvidenceUpload | [OperationsCases L23](../../../market-case/src/main/java/com/yifulu/market/cases/OperationsCases.java#L23) · upload | Evidence |
| finance.reconcile | Commands.Reconcile | [OperationsCases L203](../../../market-case/src/main/java/com/yifulu/market/cases/OperationsCases.java#L203) · reconcile | Reconciliation |
| platform.roles | Commands.RoleChange | [IdentityCases L132](../../../../market-case/src/main/java/com/yifulu/market/cases/IdentityCases.java#L132) · grant | UserAccount |
| platform.userStatus | Commands.UserStatusChange | [IdentityCases L145](../../../../market-case/src/main/java/com/yifulu/market/cases/IdentityCases.java#L145) · changeStatus | UserAccount |
| identity.deleteAccount | Commands.AccountDelete | [IdentityCases L159](../../../../market-case/src/main/java/com/yifulu/market/cases/IdentityCases.java#L159) · deleteAccount | UserAccount |
| role.create | Commands.RoleCreate | [AuthorizationCases L17](../../../../market-case/src/main/java/com/yifulu/market/cases/AuthorizationCases.java#L17) · create | RoleDefinition |
| role.update | Commands.RoleUpdate | [AuthorizationCases L58](../../../../market-case/src/main/java/com/yifulu/market/cases/AuthorizationCases.java#L58) · update | RoleDefinition |
| role.binding | Commands.RoleBindingChange | [AuthorizationCases L77](../../../../market-case/src/main/java/com/yifulu/market/cases/AuthorizationCases.java#L77) · bind | RoleBinding |
| invoice.profileSave | Commands.InvoiceProfileSave | [InvoiceCases L24](../../../../market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java#L24) · saveProfile | InvoiceProfile |
| invoice.profileDelete | Commands.InvoiceProfileDelete | [InvoiceCases L47](../../../../market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java#L47) · deleteProfile | InvoiceProfile |
| invoice.request | Commands.InvoiceRequestCreate | [InvoiceCases L59](../../../../market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java#L59) · request | InvoiceRequest |
| invoice.issue | Commands.InvoiceIssue | [InvoiceCases L132](../../../../market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java#L132) · issue | InvoiceRequest |
| invoice.reject | Commands.InvoiceReject | [InvoiceCases L159](../../../../market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java#L159) · reject | InvoiceRequest |
| invoice.markRedFlushed | Commands.InvoiceMarkRedFlushed | [InvoiceCases L172](../../../../market-case/src/main/java/com/yifulu/market/cases/InvoiceCases.java#L172) · markRedFlushed | InvoiceRequest |
| clearance.create | Commands.ClearanceCreate | [ListingLifecycleCases L22](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L22) · clearance | ClearanceLot |
| clearance.revise | Commands.ClearanceRevise | [ListingLifecycleCases L315](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L315) · reviseClearance | ClearanceLot |
| wholesale.create | Commands.WholesaleCreate | [ListingLifecycleCases L114](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L114) · wholesale | WholesaleOffer |
| wholesale.revise | Commands.WholesaleRevise | [ListingLifecycleCases L391](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L391) · reviseWholesale | WholesaleOffer |
| wholesale.mixed | Commands.MixedCreate | [ListingLifecycleCases L86](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L86) · mixed | MixedBatchPolicy |
| wholesale.reprice | Commands.Reprice | [ListingLifecycleCases L275](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L275) · reprice | WholesaleOffer |
| listing.review | Commands.ListingReview | [ListingLifecycleCases L193](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L193) · reviewListing | Listing |
| listing.suspend | Commands.ListingSuspend | [ListingLifecycleCases L234](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L234) · suspendListing | Listing |
| listing.resubmit | Commands.ListingResubmit | [ListingLifecycleCases L253](../../../../market-case/src/main/java/com/yifulu/market/cases/ListingLifecycleCases.java#L253) · resubmitListing | Listing |
| inventory.adjust | Commands.StockAdjust | [InventoryCases L16](../../../../market-case/src/main/java/com/yifulu/market/cases/InventoryCases.java#L16) · stock | InventoryItem |
| merchant.apply | Commands.MerchantApply | [MerchantOnboardingCases L24](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L24) · apply | Merchant |
| merchant.review | Commands.MerchantReview | [MerchantOnboardingCases L59](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L59) · reviewMerchant | Merchant |
| merchant.sellerType | Commands.MerchantSellerTypeChange | [MerchantOnboardingCases L105](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L105) · changeSellerType | Merchant |
| merchant.resubmit | Commands.MerchantResubmit | [MerchantOnboardingCases L130](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L130) · resubmitMerchant | Merchant |
| merchant.suspend | Commands.MerchantSuspend | [MerchantOnboardingCases L155](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L155) · suspendMerchant | Merchant |
| merchant.restore | Commands.MerchantRestore | [MerchantOnboardingCases L179](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L179) · restoreMerchant | Merchant |
| merchant.storefront | Commands.StorefrontSave | [MerchantOnboardingCases L204](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L204) · saveStorefront | Storefront |
| merchant.pickupPointCreate | Commands.PickupPointCreate | [MerchantOnboardingCases L246](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L246) · createPickupPoint | PickupPoint |
| merchant.pickupPointUpdate | Commands.PickupPointUpdate | [MerchantOnboardingCases L277](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L277) · updatePickupPoint | PickupPoint |
| merchant.member | Commands.MemberChange | [MerchantOnboardingCases L343](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L343) · member | Merchant |
| category.save | Commands.CategorySave | [MerchantOnboardingCases L308](../../../../market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java#L308) · saveCategory | Category |
| order.cancel | Commands.OrderId | [PaymentCases L285](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L285) · cancel | TradeOrder |
| payment.create | Commands.PaymentCreate | [PaymentCases L27](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L27) · create | PaymentOrder |
| payment.voucher | Commands.VoucherSubmit | [PaymentCases L66](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L66) · voucher | PaymentVoucher |
| payment.verifyBank | Commands.BankVerify | [PaymentCases L147](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L147) · verifyBank | PaymentVoucher |
| payment.claimBank | Commands.BankClaim | [PaymentCases L186](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L186) · claimBank | PaymentOrder |
| payment.testConfirm | Commands.TestPayment | [PaymentCases L238](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L238) · testConfirm | PaymentOrder |
| payment.closeUnpaid | Commands.CloseUnpaid | [PaymentCases L304](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L304) · confirmUnpaid | TradeOrder |
| payment.reverseLate | Commands.LatePaymentRefund | [AfterSalesCases L212](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L212) · resolveLatePayment | RefundOrder |
| supplier.create | Commands.SupplierCreate | [SupplierCases L20](../../../../market-case/src/main/java/com/yifulu/market/cases/SupplierCases.java#L20) · create | Supplier |
| supplier.update | Commands.SupplierUpdate | [SupplierCases L34](../../../../market-case/src/main/java/com/yifulu/market/cases/SupplierCases.java#L34) · update | Supplier |
| supplier.setState | Commands.SupplierStateChange | [SupplierCases L48](../../../../market-case/src/main/java/com/yifulu/market/cases/SupplierCases.java#L48) · setState | Supplier |
| supplier.setMembers | Commands.SupplierMembersSet | [SupplierCases L63](../../../../market-case/src/main/java/com/yifulu/market/cases/SupplierCases.java#L63) · setMembers | Supplier |
| supplier.revokeApiKey | Commands.SupplierId | [SupplierCases L87](../../../../market-case/src/main/java/com/yifulu/market/cases/SupplierCases.java#L87) · revokeApiKey | Supplier |
