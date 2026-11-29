package com.yifulu.market.verification;

import com.yifulu.market.cases.ReadView;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.trigger.ReadContracts;
import com.yifulu.market.trigger.SpecialContract;
import java.util.*;

/** Export the runtime shape choices separately for each view, before OpenAPI combines them. */
public final class ResponseCoverageInventory {
    public static void main(String[] args) {
        var codec = new RecordJsonCodec();
        var contracts = new ReadContracts(codec);
        var views = new TreeMap<String, Object>();
        for (var view : ReadView.values()) {
            var detail = new LinkedHashSet<>();
            var list = new LinkedHashSet<>();
            for (boolean buyer : List.of(true, false)) {
                detail.add(contracts.resource(view, buyer).schema(ApiSchemaExporter::schema));
                for (boolean enrich : List.of(true, false))
                    list.add(contracts.row(view, buyer, enrich).schema(ApiSchemaExporter::schema));
            }
            views.put(view.view(), Map.of("detail", detail, "list", list));
        }
        var special = new TreeMap<String, Object>();
        for (var endpoint : SpecialContract.values())
            special.put(endpoint.method + " " + endpoint.path, endpoint.response.schema(ApiSchemaExporter::schema));
        System.out.println(codec.encode(Map.of("views", views, "special", special)));
    }
}
