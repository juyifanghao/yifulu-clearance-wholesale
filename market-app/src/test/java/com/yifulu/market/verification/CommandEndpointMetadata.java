package com.yifulu.market.verification;

import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceReviseRequestDTO;
import com.yifulu.market.api.dto.catalog.RepriceRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleReviseRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantSellerTypeChangeRequestDTO;
import com.yifulu.market.api.dto.trade.PlaceOrderRequestDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.trigger.http.AfterSalesCommandController;
import com.yifulu.market.trigger.http.AuthController;
import com.yifulu.market.trigger.http.BulkCatalogImportController;
import com.yifulu.market.trigger.http.BuyerFrequentItemsController;
import com.yifulu.market.trigger.http.BuyerPreferenceController;
import com.yifulu.market.trigger.http.CommandEndpoint;
import com.yifulu.market.trigger.http.CommerceCommandController;
import com.yifulu.market.trigger.http.FulfillmentCommandController;
import com.yifulu.market.trigger.http.GovernanceCommandController;
import com.yifulu.market.trigger.http.InvoiceCommandController;
import com.yifulu.market.trigger.http.ListingCommandController;
import com.yifulu.market.trigger.http.MerchantCommandController;
import com.yifulu.market.trigger.http.OrderDocumentController;
import com.yifulu.market.trigger.http.PaymentCommandController;
import com.yifulu.market.trigger.http.PlatformOpsController;
import com.yifulu.market.trigger.http.PublicCatalogController;
import com.yifulu.market.trigger.http.QueryResourceController;
import com.yifulu.market.trigger.http.SupplierCommandController;
import com.yifulu.market.trigger.http.WechatLogisticsController;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;

/** 直接从 14 个原生 Spring MVC 控制器反射收集 80 条写命令与专用端点元数据，零依赖旧 {@code CommandCatalog}。 */
public final class CommandEndpointMetadata {
    public static final List<Class<?>> COMMAND_CONTROLLERS = List.of(
            AfterSalesCommandController.class,
            BulkCatalogImportController.class,
            BuyerPreferenceController.class,
            CommerceCommandController.class,
            FulfillmentCommandController.class,
            GovernanceCommandController.class,
            InvoiceCommandController.class,
            ListingCommandController.class,
            MerchantCommandController.class,
            PaymentCommandController.class,
            SupplierCommandController.class);

    public static final List<Class<?>> DEDICATED_CONTROLLERS = List.of(
            AuthController.class,
            BuyerFrequentItemsController.class,
            BuyerPreferenceController.class,
            PublicCatalogController.class,
            QueryResourceController.class,
            OrderDocumentController.class,
            WechatLogisticsController.class,
            PlatformOpsController.class);

    private static final Map<Class<?>, Class<?>> DUAL_CONTRACT_PUBLISHED_TYPES = Map.of(
            MerchantReviewRequestDTO.class, Commands.MerchantReview.class,
            MerchantSellerTypeChangeRequestDTO.class, Commands.MerchantSellerTypeChange.class,
            CategorySaveRequestDTO.class, Commands.CategorySave.class,
            ClearanceCreateRequestDTO.class, Commands.ClearanceCreate.class,
            ClearanceReviseRequestDTO.class, Commands.ClearanceRevise.class,
            WholesaleCreateRequestDTO.class, Commands.WholesaleCreate.class,
            WholesaleReviseRequestDTO.class, Commands.WholesaleRevise.class,
            RepriceRequestDTO.class, Commands.Reprice.class,
            PreviewRequestDTO.class, Commands.Preview.class,
            PlaceOrderRequestDTO.class, Commands.PlaceOrder.class);

    private static final Map<String, String> HISTORICAL_PUBLISHED_NAME_ALIASES = Map.of(
            "merchant.suspend", "MerchantSuspend",
            "merchant.restore", "MerchantRestore",
            "quotation.request", "QuoteRequest");

    public record CommandEntry(String name, Class<?> type, Class<?> publishedType) {
        public String publishedName() {
            String aliased = HISTORICAL_PUBLISHED_NAME_ALIASES.get(name);
            if (aliased != null) {
                return aliased;
            }
            String simpleName = publishedType.getSimpleName();
            if (simpleName.endsWith("RequestDTO")) {
                return simpleName.substring(0, simpleName.length() - "RequestDTO".length());
            }
            return simpleName;
        }
    }

    private CommandEndpointMetadata() {
    }

    public static List<CommandEntry> allCommands() {
        var entries = new LinkedHashMap<String, CommandEntry>();
        for (Class<?> controller : COMMAND_CONTROLLERS) {
            RequestMapping classMapping = controller.getAnnotation(RequestMapping.class);
            String prefix = classMapping != null && classMapping.value().length > 0 ? classMapping.value()[0] : "";
            for (Method method : controller.getDeclaredMethods()) {
                CommandEndpoint endpoint = method.getAnnotation(CommandEndpoint.class);
                PostMapping post = method.getAnnotation(PostMapping.class);
                if (endpoint == null || post == null) {
                    continue;
                }
                String relPath = post.value().length > 0
                        ? post.value()[0]
                        : (post.path().length > 0 ? post.path()[0] : "");
                String fullPath = prefix + relPath;
                if (!fullPath.startsWith("/api/commands/")) {
                    throw new IllegalStateException("Unexpected command path: " + fullPath);
                }
                String name = fullPath.substring("/api/commands/".length());
                if (!endpoint.value().isBlank() && !endpoint.value().equals(name)) {
                    throw new IllegalStateException("Mismatched @CommandEndpoint vs @PostMapping: "
                            + endpoint.value() + " vs " + name);
                }
                Class<?> requestType = null;
                for (Parameter p : method.getParameters()) {
                    if (p.isAnnotationPresent(RequestBody.class)) {
                        requestType = p.getType();
                        break;
                    }
                }
                if (requestType == null) {
                    throw new IllegalStateException("Missing @RequestBody parameter on command endpoint: " + name);
                }
                Class<?> publishedType = DUAL_CONTRACT_PUBLISHED_TYPES.getOrDefault(requestType, requestType);
                if (entries.putIfAbsent(name, new CommandEntry(name, requestType, publishedType)) != null) {
                    throw new IllegalStateException("Duplicate @CommandEndpoint registration: " + name);
                }
            }
        }
        var sorted = new ArrayList<>(entries.values());
        sorted.sort(Comparator.comparing(CommandEntry::name));
        return List.copyOf(sorted);
    }

    public static Set<String> allDedicatedPostPaths() {
        var paths = new TreeSet<String>();
        for (Class<?> controller : DEDICATED_CONTROLLERS) {
            RequestMapping classMapping = controller.getAnnotation(RequestMapping.class);
            String prefix = classMapping != null && classMapping.value().length > 0 ? classMapping.value()[0] : "";
            for (Method method : controller.getDeclaredMethods()) {
                PostMapping post = method.getAnnotation(PostMapping.class);
                if (post == null || method.isAnnotationPresent(CommandEndpoint.class)) {
                    continue;
                }
                String[] rawPaths = post.value().length > 0 ? post.value() : post.path();
                for (String p : rawPaths) {
                    paths.add(prefix + p);
                }
            }
        }
        return Set.copyOf(paths);
    }
}
