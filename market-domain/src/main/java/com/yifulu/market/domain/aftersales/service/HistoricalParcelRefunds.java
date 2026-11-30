package com.yifulu.market.domain.aftersales.service;

import com.yifulu.market.domain.trade.service.RefundSourceCapacity;

import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.PendingLine;
import com.yifulu.market.types.BusinessException;
import java.util.*;

/** Match the entire line: each confirmed transit unit is either already booked or still missing once. */
public final class HistoricalParcelRefunds {
    public record Claim(String caseId, int quantity, boolean mixedPools, Map<String, Integer> booked,
            Set<String> possible, Set<String> proven, Map<String, Integer> reviewed) {}

    private HistoricalParcelRefunds() {
    }

    public static TransitRefundBalance balance(int missing, Map<String, Integer> remaining,
            Map<String, Integer> attributed, List<Claim> cases) {
        var observed = new TreeMap<>(attributed);
        var expected = new HashMap<String, Integer>();
        var demands = new LinkedHashMap<Claim, Integer>();
        for (var claim : cases) {
            claim.reviewed().forEach((id, qty) -> observed.merge(id, -qty, Math::addExact));
            int demand = claim.quantity() - claim.reviewed().values().stream().mapToInt(Integer::intValue).sum();
            if (demand < 0)
                return TransitRefundBalance.unresolved(missing, remaining);
            if (demand == 0)
                continue;
            demands.put(claim, demand);
            claim.booked().forEach((id, qty) -> expected.merge(id, Math.min(qty, demand), Math::addExact));
        }
        int otherPools = demands.values().stream().mapToInt(Integer::intValue).sum()
                - observed.values().stream().mapToInt(Integer::intValue).sum() - missing;
        if (otherPools < 0 || observed.values().stream().anyMatch(q -> q < 0))
            return TransitRefundBalance.unresolved(missing, remaining);
        var slots = new TreeMap<>(remaining);
        slots.put("other-pools", otherPools);
        observed.forEach((id, quantity) -> {
            int anchored = Math.min(quantity, expected.getOrDefault(id, 0));
            slots.put("booked/" + id, anchored);
            slots.put("unbound/" + id, quantity - anchored);
        });
        var claims = new LinkedHashMap<String, PendingLine>();
        for (var entry : demands.entrySet()) {
            var claim = entry.getKey();
            var edges = new HashMap<String, Integer>();
            for (String id : claim.possible()) {
                edges.put(id, remaining.getOrDefault(id, 0));
                edges.put("unbound/" + id, slots.getOrDefault("unbound/" + id, 0));
            }
            claim.booked().forEach((id, qty) -> edges.put("booked/" + id,
                    Math.min(qty, slots.getOrDefault("booked/" + id, 0))));
            if (claim.mixedPools())
                edges.put("other-pools", otherPools);
            edges.values().removeIf(q -> q == 0);
            if (edges.values().stream().mapToLong(Integer::longValue).sum() < entry.getValue())
                return TransitRefundBalance.unresolved(missing, remaining);
            claims.put(claim.caseId(), new PendingLine(entry.getValue(), edges));
        }
        // Only these spare parcel units may go unused. Consequently all booked and non-transit slots must fill.
        int spare = remaining.values().stream().mapToInt(Integer::intValue).sum() - missing;
        var proven = new TreeMap<String, Map<String, Integer>>();
        var possible = new TreeMap<String, Map<String, Integer>>();
        for (var claim : demands.keySet()) {
            var others = new ArrayList<>(claims.values());
            var subject = claims.get(claim.caseId());
            others.remove(subject);
            if (spare > 0)
                others.add(new PendingLine(spare, remaining));
            RefundSourceCapacity.Range range;
            try {
                range = new RefundSourceCapacity(slots, others).range(subject.quantity(), subject.sources());
            } catch (BusinessException ex) {
                if (!ex.code().equals("INCONSISTENT_HISTORICAL_REFUND"))
                    throw ex;
                return TransitRefundBalance.unresolved(missing, remaining);
            }
            boolean mixed = claim.mixedPools() && range.minimum("other-pools") < range.maximum("other-pools");
            var allowed = new TreeMap<String, Integer>();
            var candidates = new TreeMap<String, Integer>();
            for (String id : claim.possible()) {
                int max = range.maximum(id);
                if (max > 0) {
                    candidates.put(id, max);
                    if (!mixed && claim.proven().contains(id))
                        allowed.put(id, max);
                }
            }
            if (!candidates.isEmpty()) {
                possible.put(claim.caseId(), Map.copyOf(candidates));
                proven.put(claim.caseId(), Map.copyOf(allowed));
            }
        }
        return new TransitRefundBalance(missing, remaining, proven, possible, false);
    }
}
