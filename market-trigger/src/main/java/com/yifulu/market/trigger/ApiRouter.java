package com.yifulu.market.trigger;
import com.yifulu.market.api.Transport.*;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
/** 无框架路由内核；Spring MVC 与 JDK 验收服务器使用同一鉴权、命令和查询实现。 */
public final class ApiRouter {
    @FunctionalInterface interface Invoker{Object apply(Actor actor,String key,Object body);}
    record Handler(Class<?>type,Invoker invoke){}
    private final CaseSupport s;private final IdentityCases identity;private final AuthorizationCases authorization;private final CatalogCases catalog;private final CheckoutCases checkout;private final PaymentCases payments;private final FulfillmentCases fulfillment;private final AfterSalesCases afterSales;private final OperationsCases operations;private final QueryCases queries;private final ReliabilityJobs jobs;
    private WechatPaymentCases wechat;public void enableWechat(WechatPaymentCases service){this.wechat=service;}
    public record PaymentReference(String paymentId){}public record RefundReference(String refundId){}
    private final Map<String,Handler> handlers=new LinkedHashMap<>();private final ConcurrentHashMap<String,Window>authLimits=new ConcurrentHashMap<>();
    private record Window(long minute,int count){}
    public record Credentials(String login,String password){}
    public record WechatCode(String code){}
    public ApiRouter(CaseSupport s,IdentityCases identity,AuthorizationCases authorization,CatalogCases catalog,CheckoutCases checkout,PaymentCases payments,FulfillmentCases fulfillment,AfterSalesCases afterSales,OperationsCases operations,QueryCases queries,ReliabilityJobs jobs){
        this.s=s;this.identity=identity;this.authorization=authorization;this.catalog=catalog;this.checkout=checkout;this.payments=payments;this.fulfillment=fulfillment;this.afterSales=afterSales;this.operations=operations;this.queries=queries;this.jobs=jobs;
        add("merchant.apply",Commands.MerchantApply.class,(a,k,c)->catalog.apply(a,k,(Commands.MerchantApply)c));
        add("merchant.review",Commands.MerchantReview.class,(a,k,c)->catalog.reviewMerchant(a,k,(Commands.MerchantReview)c));
        add("merchant.resubmit",Commands.MerchantResubmit.class,(a,k,c)->catalog.resubmitMerchant(a,k,(Commands.MerchantResubmit)c));
        add("merchant.suspend",Commands.MerchantSuspend.class,(a,k,c)->catalog.suspendMerchant(a,k,(Commands.MerchantSuspend)c));
        add("merchant.restore",Commands.MerchantRestore.class,(a,k,c)->catalog.restoreMerchant(a,k,(Commands.MerchantRestore)c));
        add("merchant.storefront",Commands.StorefrontSave.class,(a,k,c)->catalog.saveStorefront(a,k,(Commands.StorefrontSave)c));
        add("merchant.member",Commands.MemberChange.class,(a,k,c)->catalog.member(a,k,(Commands.MemberChange)c));
        add("category.save",Commands.CategorySave.class,(a,k,c)->catalog.saveCategory(a,k,(Commands.CategorySave)c));
        add("clearance.create",Commands.ClearanceCreate.class,(a,k,c)->catalog.clearance(a,k,(Commands.ClearanceCreate)c));
        add("clearance.revise",Commands.ClearanceRevise.class,(a,k,c)->catalog.reviseClearance(a,k,(Commands.ClearanceRevise)c));
        add("wholesale.revise",Commands.WholesaleRevise.class,(a,k,c)->catalog.reviseWholesale(a,k,(Commands.WholesaleRevise)c));
        add("wholesale.create",Commands.WholesaleCreate.class,(a,k,c)->catalog.wholesale(a,k,(Commands.WholesaleCreate)c));
        add("wholesale.mixed",Commands.MixedCreate.class,(a,k,c)->catalog.mixed(a,k,(Commands.MixedCreate)c));
        add("wholesale.reprice",Commands.Reprice.class,(a,k,c)->catalog.reprice(a,k,(Commands.Reprice)c));
        add("listing.review",Commands.ListingReview.class,(a,k,c)->catalog.reviewListing(a,k,(Commands.ListingReview)c));
        add("listing.suspend",Commands.ListingSuspend.class,(a,k,c)->catalog.suspendListing(a,k,(Commands.ListingSuspend)c));
        add("listing.resubmit",Commands.ListingResubmit.class,(a,k,c)->catalog.resubmitListing(a,k,(Commands.ListingResubmit)c));
        add("inventory.adjust",Commands.StockAdjust.class,(a,k,c)->catalog.stock(a,k,(Commands.StockAdjust)c));
        add("cart.change",Commands.CartChange.class,(a,k,c)->catalog.cart(a,k,(Commands.CartChange)c));
        add("quotation.request",Commands.QuoteRequest.class,(a,k,c)->catalog.requestQuote(a,k,(Commands.QuoteRequest)c));
        add("quotation.issue",Commands.QuoteIssue.class,(a,k,c)->catalog.issueQuote(a,k,(Commands.QuoteIssue)c));
        add("quotation.accept",Commands.QuoteId.class,(a,k,c)->catalog.acceptQuote(a,k,(Commands.QuoteId)c));
        add("quotation.withdraw",Commands.QuoteId.class,(a,k,c)->catalog.withdrawQuote(a,k,(Commands.QuoteId)c));
        add("appointment.request",Commands.AppointmentCreate.class,(a,k,c)->catalog.appointment(a,k,(Commands.AppointmentCreate)c));
        add("appointment.reply",Commands.AppointmentReply.class,(a,k,c)->catalog.appointmentReply(a,k,(Commands.AppointmentReply)c));
        add("checkout.preview",Commands.Preview.class,(a,k,c)->checkout.preview(a,k,(Commands.Preview)c));
        add("order.place",Commands.PlaceOrder.class,(a,k,c)->checkout.place(a,k,(Commands.PlaceOrder)c));
        add("order.cancel",Commands.OrderId.class,(a,k,c)->payments.cancel(a,k,(Commands.OrderId)c));
        add("payment.create",Commands.PaymentCreate.class,(a,k,c)->payments.create(a,k,(Commands.PaymentCreate)c));
        add("payment.voucher",Commands.VoucherSubmit.class,(a,k,c)->payments.voucher(a,k,(Commands.VoucherSubmit)c));
        add("payment.verifyBank",Commands.BankVerify.class,(a,k,c)->payments.verifyBank(a,k,(Commands.BankVerify)c));
        add("payment.testConfirm",Commands.TestPayment.class,(a,k,c)->payments.testConfirm(a,k,(Commands.TestPayment)c));
        add("payment.closeUnpaid",Commands.CloseUnpaid.class,(a,k,c)->payments.confirmUnpaid(a,k,(Commands.CloseUnpaid)c));
        add("payment.reverseLate",Commands.LatePaymentRefund.class,(a,k,c)->afterSales.resolveLatePayment(a,k,(Commands.LatePaymentRefund)c));
        add("shipment.create",Commands.Ship.class,(a,k,c)->fulfillment.ship(a,k,(Commands.Ship)c));
        add("shipment.receive",Commands.Receive.class,(a,k,c)->fulfillment.receive(a,k,(Commands.Receive)c));
        add("shipment.pickup",Commands.Pickup.class,(a,k,c)->fulfillment.pickup(a,k,(Commands.Pickup)c));
        add("aftersales.open",Commands.AfterSalesOpen.class,(a,k,c)->afterSales.open(a,k,(Commands.AfterSalesOpen)c));
        add("aftersales.review",Commands.AfterSalesReview.class,(a,k,c)->afterSales.review(a,k,(Commands.AfterSalesReview)c));
        add("aftersales.dispute",Commands.AfterSalesDispute.class,(a,k,c)->afterSales.dispute(a,k,(Commands.AfterSalesDispute)c));
        add("aftersales.withdraw",Commands.AfterSalesId.class,(a,k,c)->afterSales.withdraw(a,k,(Commands.AfterSalesId)c));
        add("aftersales.return",Commands.ReturnGoods.class,(a,k,c)->afterSales.returnGoods(a,k,(Commands.ReturnGoods)c));
        add("aftersales.inspect",Commands.ReturnInspect.class,(a,k,c)->afterSales.inspect(a,k,(Commands.ReturnInspect)c));
        add("refund.request",Commands.AfterSalesId.class,(a,k,c)->afterSales.requestRefund(a,k,(Commands.AfterSalesId)c));
        add("refund.confirm",Commands.RefundConfirm.class,(a,k,c)->afterSales.confirmRefund(a,k,(Commands.RefundConfirm)c));
        add("evidence.upload",Commands.EvidenceUpload.class,(a,k,c)->operations.upload(a,k,(Commands.EvidenceUpload)c));
        add("finance.reconcile",Commands.Reconcile.class,(a,k,c)->operations.reconcile(a,k,(Commands.Reconcile)c));
        add("platform.roles",Commands.RoleChange.class,(a,k,c)->identity.grant(a,k,(Commands.RoleChange)c));
        add("platform.userStatus",Commands.UserStatusChange.class,(a,k,c)->identity.changeStatus(a,k,(Commands.UserStatusChange)c));
        add("buyer.organization.create",Commands.BuyerOrganizationCreate.class,(a,k,c)->authorization.createBuyerOrganization(a,k,(Commands.BuyerOrganizationCreate)c));
        add("role.create",Commands.RoleCreate.class,(a,k,c)->authorization.create(a,k,(Commands.RoleCreate)c));
        add("role.update",Commands.RoleUpdate.class,(a,k,c)->authorization.update(a,k,(Commands.RoleUpdate)c));
        add("role.binding",Commands.RoleBindingChange.class,(a,k,c)->authorization.bind(a,k,(Commands.RoleBindingChange)c));
    }
    private void add(String name,Class<?>type,Invoker invoker){handlers.put(name,new Handler(type,invoker));}
    public Map<String,Class<?>> commandTypes(){var types=new TreeMap<String,Class<?>>();handlers.forEach((k,v)->types.put(k,v.type()));return types;}
    public Response handle(Request r){String requestId=UUID.randomUUID().toString();try{
        if(r.body()!=null&&r.body().length()>4_000_000)return error(413,"REQUEST_TOO_LARGE",requestId);
        if(r.method().equals("POST")&&r.path().startsWith("/api/wechat/notify/")){if(wechat==null)throw new BusinessException("WECHAT_PAY_NOT_CONFIGURED");wechat.notification(r.path().substring(19),r.headers(),r.body());return new Response(204,"application/json",new byte[0],Map.of());}
        if(r.path().startsWith("/api/auth/")){
            rateLimit(r.remoteAddress());Object result;
            if(r.method().equals("POST")&&r.path().equals("/api/auth/register")){var c=s.codec.decode(r.body(),Credentials.class);result=identity.register(c.login(),c.password());}
            else if(r.method().equals("POST")&&r.path().equals("/api/auth/login")){var c=s.codec.decode(r.body(),Credentials.class);result=identity.login(c.login(),c.password());}
            else if(r.method().equals("POST")&&r.path().equals("/api/auth/wechat")){result=identity.wechat(s.codec.decode(r.body(),WechatCode.class).code());}
            else if(r.method().equals("POST")&&r.path().equals("/api/auth/logout")){identity.logout(token(r));result=Map.of("loggedOut",true);}
            else throw new BusinessException("NOT_FOUND");return ok(result,requestId);
        }
        if(r.method().equals("GET")&&r.path().equals("/api/health"))return ok(Map.of("status","UP","liveMode",s.settings.liveMode(),"testPayments",s.settings.testPaymentEnabled(),"bankTransfer",s.settings.bankTransferEnabled(),"wechatPayments",wechat!=null),requestId);
        if(r.method().equals("GET")&&r.path().equals("/api/categories"))return ok(queries.categories(r.query().get("scene")),requestId);
        if(r.method().equals("GET")&&r.path().startsWith("/api/shops/"))return ok(queries.shop(r.path().substring("/api/shops/".length())),requestId);
        if(r.method().equals("GET")&&r.path().equals("/api/catalog"))return ok(queries.catalog(r.query().get("scene"),r.query().get("category"),r.query().get("saleMode"),r.query().get("spuId"),r.query().get("q"),r.query().get("merchantId"),r.query().get("cursor")),requestId);
        if(r.method().equals("GET")&&r.path().startsWith("/api/catalog/"))return ok(queries.detail(r.path().substring("/api/catalog/".length())),requestId);
        if(r.method().equals("GET")&&r.path().startsWith("/api/media/")){String[] parts=r.path().substring(11).split("/");if(parts.length!=2)throw new BusinessException("NOT_FOUND");var e=operations.publicProductEvidence(parts[0],parts[1]);return new Response(200,e.mediaType(),operations.readBlob(e),Map.of("Cache-Control","no-store","X-Content-Type-Options","nosniff"));}
        Actor actor=identity.authenticate(token(r));
        if(r.method().equals("POST")&&r.path().startsWith("/api/wechat/")){if(wechat==null)throw new BusinessException("WECHAT_PAY_NOT_CONFIGURED");Object result;switch(r.path()){
            case "/api/wechat/prepay"->result=wechat.prepare(actor,s.codec.decode(r.body(),PaymentReference.class).paymentId());
            case "/api/wechat/query"->result=wechat.query(actor,s.codec.decode(r.body(),PaymentReference.class).paymentId());
            case "/api/wechat/close"->result=wechat.close(actor,s.codec.decode(r.body(),PaymentReference.class).paymentId());
            case "/api/wechat/refund"->result=wechat.executeRefund(actor,s.codec.decode(r.body(),RefundReference.class).refundId());
            default->throw new BusinessException("NOT_FOUND");}return ok(result,requestId);}
        if(r.method().equals("GET")&&r.path().equals("/api/me"))return ok(queries.me(actor),requestId);
        if(r.method().equals("GET")&&r.path().equals("/api/dashboard"))return ok(queries.dashboard(actor,r.query().get("scope"),r.query().get("merchantId"),r.query().get("window")),requestId);
        if(r.method().equals("GET")&&r.path().equals("/api/cart"))return ok(queries.cartView(actor),requestId);
        if(r.method().equals("GET")&&r.path().equals("/api/query"))return ok(queries.list(actor,r.query().getOrDefault("view","orders"),r.query().getOrDefault("scope","buyer"),r.query().get("merchantId"),r.query().get("cursor"),r.query().get("state")),requestId);
        if(r.method().equals("GET")&&r.path().startsWith("/api/resources/")){String[] parts=r.path().substring(15).split("/");if(parts.length!=2)throw new BusinessException("NOT_FOUND");return ok(queries.resource(actor,parts[0],parts[1]),requestId);}
        if(r.method().equals("GET")&&r.path().startsWith("/api/pickup-code/"))return ok(Map.of("code",fulfillment.pickupCode(actor,r.path().substring(17))),requestId);
        if(r.method().equals("GET")&&r.path().startsWith("/api/order-media/")){String[] parts=r.path().substring("/api/order-media/".length()).split("/");if(parts.length!=2)throw new BusinessException("NOT_FOUND");var file=operations.orderProductEvidence(actor,parts[0],parts[1]);return new Response(200,file.mediaType(),operations.readBlob(file),Map.of("Cache-Control","private, no-store","X-Content-Type-Options","nosniff"));}
        if(r.method().equals("GET")&&r.path().startsWith("/api/evidence/")){var evidence=operations.authorizedEvidence(actor,r.path().substring(14));return new Response(200,evidence.mediaType(),operations.readBlob(evidence),Map.of("Cache-Control","no-store","X-Content-Type-Options","nosniff"));}
        if(r.method().equals("POST")&&r.path().startsWith("/api/commands/")){var handler=handlers.get(r.path().substring(14));if(handler==null)throw new BusinessException("NOT_FOUND");Object payload=s.codec.decode(r.body(),handler.type());return ok(handler.invoke().apply(actor,r.headers().get("idempotency-key"),payload),requestId);}
        if(r.method().equals("POST")&&r.path().equals("/api/admin/run-jobs")){s.uow.transact(tx->{s.role(tx,actor,"ADMIN");return null;});return ok(Map.of("expiredOrders",jobs.expire(),"deliveredEvents",jobs.dispatch()),requestId);}
        throw new BusinessException("NOT_FOUND");
    }catch(BusinessException e){return error(status(e.code()),e.code(),requestId);}catch(IllegalArgumentException|NullPointerException|ArithmeticException e){return error(400,"INVALID_REQUEST",requestId);}catch(RuntimeException e){System.err.println("request="+requestId+" internal="+e.getClass().getSimpleName());return error(500,"INTERNAL_ERROR",requestId);}}
    private String token(Request r){String auth=r.headers().getOrDefault("authorization","");if(!auth.startsWith("Bearer "))throw new BusinessException("UNAUTHORIZED");return auth.substring(7);}
    private void rateLimit(String remote){long minute=s.clock.instant().getEpochSecond()/60;if(authLimits.size()>10000)authLimits.entrySet().removeIf(e->e.getValue().minute()<minute-1);var limit=authLimits.compute(remote,(k,v)->v==null||v.minute()!=minute?new Window(minute,1):new Window(minute,v.count()+1));if(limit.count()>60)throw new BusinessException("RATE_LIMITED");}
    private Response ok(Object value,String id){return json(200,Map.of("requestId",id,"data",sanitize(s.codec.parse(s.codec.encode(value)))));}
    private Object sanitize(Object value){if(value instanceof Map<?,?>map){var result=new LinkedHashMap<String,Object>();map.forEach((k,v)->{if(!Set.of("passwordHash","openId","pickupHash","storageKey","resultJson").contains(k))result.put((String)k,sanitize(v));});return result;}if(value instanceof List<?>list)return list.stream().map(this::sanitize).toList();return value;}
    private Response error(int status,String code,String id){return json(status,Map.of("requestId",id,"code",code,"message",code));}
    private Response json(int status,Object value){return new Response(status,"application/json; charset=utf-8",s.codec.encode(value).getBytes(StandardCharsets.UTF_8),Map.of("Cache-Control","no-store","X-Content-Type-Options","nosniff"));}
    private int status(String code){if(code.equals("RATE_LIMITED"))return 429;if(Set.of("UNAUTHORIZED","INVALID_CREDENTIALS").contains(code))return 401;if(code.equals("NOT_FOUND"))return 404;if(code.contains("FORBIDDEN")||code.equals("MAKER_CHECKER_REQUIRED")||code.equals("ACCOUNT_DISABLED"))return 403;if(code.contains("CONFLICT")||code.contains("REPREVIEW")||code.equals("OUT_OF_STOCK")||code.equals("IDEMPOTENCY_CONFLICT"))return 409;if(code.endsWith("NOT_CONFIGURED")||code.endsWith("NOT_ENABLED")||code.equals("PAYMENT_CHANNEL_NOT_ENABLED"))return 503;return 422;}
}
