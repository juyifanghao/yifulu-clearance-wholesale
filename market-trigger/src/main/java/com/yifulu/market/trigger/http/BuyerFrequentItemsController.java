package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.trade.FrequentPurchaseListResponseDTO;
import com.yifulu.market.cases.commerce.FrequentPurchaseQueryService;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.Objects;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 买家常购清单与一键补货查询控制器（GET /api/frequent-items）。 */
@RestController
public class BuyerFrequentItemsController {
    private final FrequentPurchaseQueryService frequentPurchases;

    public BuyerFrequentItemsController(FrequentPurchaseQueryService frequentPurchases) {
        this.frequentPurchases = Objects.requireNonNull(frequentPurchases, "frequentPurchases");
    }

    @GetMapping("/api/frequent-items")
    public FrequentPurchaseListResponseDTO frequentItems(
            Actor actor,
            @RequestParam(required = false) String scene,
            @RequestParam(required = false) Integer limit) {
        return frequentPurchases.query(actor, scene, limit);
    }
}
