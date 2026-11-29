package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.ReadView;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.ReadContracts;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.verification.CoreVerification.*;

/** Every command result must have a closed wire type, including collection elements and map values. */
final class CommandContractVerification {
    static void verifyEnrichedQuoteExpiry(Fixture f) {
        var lot = f.lot("PIECE", 5);
        var request = new ScalarRequests.QuoteRequest(lot.id(), 1, "询价");
        var pending = f.quotations.requestQuote(BUYER, f.key(), request);
        var second = f.quotations.requestQuote(BUYER, f.key(), request);
        Instant deadline = f.time.instant().plusSeconds(3600);
        var issued = f.quotations.issueQuote(SELLER, f.key(),
                new ScalarRequests.QuoteIssue(second.id(), 1000, deadline));
        var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                f.commands);
        for (var actor : List.of(BUYER, SELLER)) {
            boolean buyer = actor.equals(BUYER);
            String token = f.s.security.token();
            f.db.transact(tx -> {
                tx.save(new Session(f.s.security.hash(token), 0, actor.userId(), deadline, false), -1);
                return null;
            });
            var response = router.handle(new Request("GET", "/api/query",
                    Map.of("view", "quotes", "enrich", "true", "scope", buyer ? "buyer" : "merchant",
                            "merchantId", lot.merchantId()),
                    Map.of("authorization", "Bearer " + token), "", "local"));
            eq(response.status(), 200);
            var body = (Map<?, ?>) f.json.parse(new String(response.body(), StandardCharsets.UTF_8));
            var page = (Map<?, ?>) body.get("data");
            var expiries = new HashMap<Object, Object>();
            for (var item : (List<?>) page.get("items")) {
                var row = (Map<?, ?>) item;
                yes(row.containsKey("expiresAt"));
                expiries.put(row.get("id"), row.get("expiresAt"));
            }
            eq(expiries.keySet(), Set.of(pending.id(), issued.id()));
            eq(expiries.get(pending.id()), null);
            eq(expiries.get(issued.id()), deadline.toString());

            var schema = (Map<?, ?>) new ReadContracts(f.json).row(ReadView.QUOTES, buyer, true)
                    .schema(ApiSchemaExporter::schema);
            var properties = (Map<?, ?>) schema.get("properties");
            eq(properties.get("expiresAt"), Map.of("type", "string", "format", "date-time", "nullable", true));
            yes(((List<?>) schema.get("required")).contains("expiresAt"));
        }
    }

    static void verifyType(Type type) {
        if (type instanceof ParameterizedType parameterized) {
            Type[] args = parameterized.getActualTypeArguments();
            if (parameterized.getRawType() == Map.class && args[0] == String.class) {
                verifyType(args[1]);
                return;
            }
            if (parameterized.getRawType() == List.class || parameterized.getRawType() == Set.class) {
                verifyType(args[0]);
                return;
            }
        }
        if (type instanceof Class<?> c) {
            if (Set.of(String.class, Instant.class, long.class, int.class, boolean.class,
                    Long.class, Integer.class, Boolean.class).contains(c)) {
                return;
            }
            if (c.isRecord() && c.getPackageName().equals("com.yifulu.market.api.dto")) {
                for (var component : c.getRecordComponents()) {
                    verifyType(component.getGenericType());
                }
                return;
            }
        }
        throw new AssertionError("Unpublished HTTP response type: " + type);
    }
}
