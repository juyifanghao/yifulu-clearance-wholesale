package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.trade.OrderProcurementDocumentResponseDTO;
import com.yifulu.market.cases.trade.OrderProcurementDocumentQueryService;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.Objects;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** 标准化企业采购单据（《采购订单确认单》）只读权威控制器。 */
@RestController
public class OrderDocumentController {
    private final OrderProcurementDocumentQueryService documents;

    public OrderDocumentController(OrderProcurementDocumentQueryService documents) {
        this.documents = Objects.requireNonNull(documents, "documents");
    }

    @GetMapping("/api/orders/{orderId}/document")
    public OrderProcurementDocumentResponseDTO orderDocument(Actor actor, @PathVariable String orderId) {
        if (orderId == null || orderId.isBlank() || orderId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return documents.document(actor, orderId);
    }
}
