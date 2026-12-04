package com.yifulu.market.domain.aftersales.service;

import com.yifulu.market.domain.trade.service.RefundSourceCapacity;

import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.PendingLine;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.BusinessException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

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
            // An original parcel binding survives loss of its counter. Split its units from the
            // flexible remainder so neither a missing counter nor another parcel's capacity can move them.
            for (var booking : claim.booked().entrySet()) {
                String id = booking.getKey();
                int bound = booking.getValue() - claim.reviewed().getOrDefault(id, 0);
                if (bound <= 0)
                    continue;
                if (bound > demand)
                    return TransitRefundBalance.unresolved(missing, remaining);
                demand -= bound;
                expected.merge(id, bound, Math::addExact);
                demands.put(new Claim(claim.caseId(), bound, false, Map.of(id, bound),
                        claim.possible().contains(id) ? Set.of(id) : Set.of(),
                        claim.proven().contains(id) ? Set.of(id) : Set.of(), Map.of()), bound);
            }
            if (demand > 0)
                demands.put(new Claim(claim.caseId(), demand, claim.mixedPools(), Map.of(),
                        claim.possible(), claim.proven(), Map.of()), demand);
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
        var claims = new LinkedHashMap<Claim, PendingLine>();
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
            claims.put(claim, new PendingLine(entry.getValue(), edges));
        }
        // Only these spare parcel units may go unused. Consequently all booked and non-transit slots must fill.
        int spare = remaining.values().stream().mapToInt(Integer::intValue).sum() - missing;
        var proven = new TreeMap<String, Map<String, Integer>>();
        var possible = new TreeMap<String, Map<String, Integer>>();
        for (var claim : demands.keySet()) {
            var others = new ArrayList<>(claims.values());
            var subject = claims.get(claim);
            others.remove(subject);
            if (spare > 0)
                others.add(new PendingLine(spare, remaining));
            RefundSourceCapacity.Range range;
            try {
                range = new RefundSourceCapacity(slots, others).range(subject.quantity(), subject.sources());
            } catch (BusinessException ex) {
                if (!TradeErrorCode.INCONSISTENT_HISTORICAL_REFUND.code().equals(ex.code()))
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
                var caseOptions = possible.computeIfAbsent(claim.caseId(), ignored -> new TreeMap<>());
                candidates.forEach((id, max) -> caseOptions.merge(id, max, Math::addExact));
                var caseProven = proven.computeIfAbsent(claim.caseId(), ignored -> new TreeMap<>());
                allowed.forEach((id, max) -> caseProven.merge(id, max, Math::addExact));
            }
        }
        possible.replaceAll((id, limits) -> Map.copyOf(limits));
        proven.replaceAll((id, limits) -> Map.copyOf(limits));
        return new TransitRefundBalance(missing, remaining, proven, possible, false);
    }
}
