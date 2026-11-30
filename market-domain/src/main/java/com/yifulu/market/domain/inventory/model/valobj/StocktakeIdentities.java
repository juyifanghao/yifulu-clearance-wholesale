package com.yifulu.market.domain.inventory.model.valobj;

import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** Quantity-only sales cannot identify a serial. Each departure bounds the surviving members
 * of the shelf at that instant. A later signed count separates the survivors it actually found. */
public record StocktakeIdentities(Set<String> shelf, List<Balance> balances, int anonymousReserved,
        boolean conditionReviewPending, int initialBooked, int originalLimit, Set<String> originals, Set<String> historicalIntakes, Set<String> bookedReturns, Map<String, Set<String>> distinctReturns) {
    public record Balance(Set<String> identities, int remaining) {
        public Balance {
            identities = Set.copyOf(identities);
            require(remaining >= 0 && remaining < identities.size(), "INVENTORY_INVARIANT");
        }
    }

    public StocktakeIdentities {
        shelf = Set.copyOf(shelf);
        balances = List.copyOf(balances);
        originals = Set.copyOf(originals);
        historicalIntakes = Set.copyOf(historicalIntakes);
        bookedReturns = Set.copyOf(bookedReturns);
        var distinct = new TreeMap<String, Set<String>>();
        distinctReturns.forEach((unit, returns) -> distinct.put(unit, Set.copyOf(returns)));
        distinctReturns = Map.copyOf(distinct);
        require(anonymousReserved >= 0 && originalLimit >= 0 && initialBooked >= 0, "INVENTORY_INVARIANT");
    }

    public static StocktakeIdentities initial(int initialBooked, int originalLimit) {
        return new StocktakeIdentities(Set.of(), List.of(), 0, false, initialBooked, originalLimit, Set.of(), Set.of(), Set.of(), Map.of());
    }

    private static Set<String> union(Set<String> first, Set<String> second) {
        var result = new TreeSet<>(first);
        result.addAll(second);
        return result;
    }

    public StocktakeIdentities recount(Set<String> found, Set<String> original, Set<String> historical,
            long historicalLimit, int protectedReservations, Set<String> returned) {
        var allOriginal = union(originals, original);
        var allHistorical = union(historicalIntakes, historical);
        require(allOriginal.stream().filter(id -> !id.startsWith("U:")).count() <= originalLimit
                && (long) allHistorical.size() + allOriginal.size() <= initialBooked
                && allHistorical.size() <= historicalLimit,
                "LEGACY_STOCKTAKE_LIMIT");
        // A batch-only recovery might itself be the absent refund unit. Two tags observed together
        // prove distinct pieces and that evidence survives later sale or removal of either one.
        var distinct = new TreeMap<>(distinctReturns);
        for (String unit : allOriginal) {
            if (!unit.startsWith("U:"))
                continue;
            var separated = distinct.getOrDefault(unit, Set.of());
            if (found.contains(unit))
                distinct.put(unit, union(separated, returned));
            else
                require(separated.containsAll(returned), "LEGACY_STOCKTAKE_LIMIT");
        }
        var limits = new ArrayList<Balance>();
        for (var balance : balances) {
            var absent = new TreeSet<>(balance.identities());
            absent.removeAll(found);
            int identified = balance.identities().size() - absent.size();
            require(identified <= balance.remaining(), "LEGACY_STOCKTAKE_LIMIT");
            if (!absent.isEmpty())
                limits.add(new Balance(absent, balance.remaining() - identified));
        }
        return new StocktakeIdentities(found, limits, protectedReservations, conditionReviewPending || original.stream()
                .anyMatch(id -> id.startsWith("U:") && !shelf.contains(id)), initialBooked, originalLimit, allOriginal,
                allHistorical, bookedReturns, distinct);
    }

    public StocktakeIdentities approveCondition() {
        return new StocktakeIdentities(shelf, balances, anonymousReserved, false, initialBooked, originalLimit,
                originals, historicalIntakes, bookedReturns, distinctReturns);
    }

    public StocktakeIdentities intake(Set<String> returns) {
        require(Collections.disjoint(bookedReturns, returns), "LEGACY_STOCKTAKE_LIMIT");
        return new StocktakeIdentities(union(shelf, returns), balances, anonymousReserved, conditionReviewPending, initialBooked, originalLimit, originals,
                historicalIntakes, union(bookedReturns, returns), distinctReturns);
    }

    public StocktakeIdentities depart(int remainingNamed, int remainingAnonymous) {
        var limits = new ArrayList<>(balances);
        if (remainingNamed < shelf.size()) {
            limits.removeIf(balance -> balance.identities().equals(shelf));
            limits.add(new Balance(shelf, remainingNamed));
        }
        return new StocktakeIdentities(shelf, limits, remainingAnonymous, conditionReviewPending, initialBooked, originalLimit, originals,
                historicalIntakes, bookedReturns, distinctReturns);
    }
}
