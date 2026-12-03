package com.yifulu.market.domain.trade.service;

import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.PendingLine;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** Physical units available for one order line after fixed holds, and claims whose source is still flexible. */
public record RefundSourceCapacity(Map<String, Integer> physical, List<PendingLine> claims) {
    public RefundSourceCapacity {
        physical = Map.copyOf(physical);
        claims = List.copyOf(claims);
    }

    public Range range(int quantity, Map<String, Integer> candidates) {
        return new Range(physical, claims, quantity, candidates);
    }

    public record HistoricalSplit(Map<String, Integer> certain, Optional<PendingLine> pending) {}

    public HistoricalSplit split(int quantity) {
        return split(quantity, physical);
    }

    public HistoricalSplit split(int quantity, Map<String, Integer> candidates) {
        var range = range(quantity, candidates);
        var certain = new TreeMap<String, Integer>();
        var disputed = new TreeMap<String, Integer>();
        int unresolved = quantity;
        for (var entry : candidates.entrySet()) {
            String id = entry.getKey();
            int maximum = range.maximum(id);
            if (maximum == 0)
                continue;
            int minimum = range.minimum(id);
            if (minimum > 0) {
                certain.put(id, minimum);
                unresolved -= minimum;
            }
            if (maximum > minimum) {
                // A later case can share this source. Keep its physical ceiling even for a one-unit claim.
                int ceiling = maximum == quantity ? entry.getValue() : maximum;
                disputed.put(id, ceiling - minimum);
            }
        }
        return new HistoricalSplit(Map.copyOf(certain),
                unresolved == 0 ? Optional.empty() : Optional.of(new PendingLine(unresolved, disputed)));
    }

    public Map<String, Integer> options(PendingLine pending) {
        var range = range(pending.quantity(), pending.sources());
        var options = new TreeMap<String, Integer>();
        for (String id : pending.sources().keySet()) {
            int possible = range.maximum(id);
            if (possible > 0)
                options.put(id, possible);
        }
        return options;
    }

    /** Consume the reserved pre-receipt quantity in the established source order. Use undisputed units first.
     * Every chosen quantity must leave a complete assignment for all remaining claims. */
    public Map<String, Integer> consumePreReceipt(int quantity, List<String> eligible, Map<String, Integer> frozen) {
        var remainingStock = new TreeMap<>(physical);
        var candidates = new LinkedHashMap<String, Integer>();
        eligible.forEach(id -> candidates.put(id, physical.getOrDefault(id, 0)));
        var cancelled = new TreeMap<String, Integer>();
        int remaining = quantity;
        for (boolean freeOnly : List.of(true, false)) {
            for (var entry : candidates.entrySet()) {
                if (remaining == 0)
                    return cancelled;
                String id = entry.getKey();
                int available = entry.getValue() - (freeOnly ? frozen.getOrDefault(id, 0) : 0);
                if (available <= 0)
                    continue;
                var range = new Range(remainingStock, claims, remaining, candidates);
                int take = Math.min(available, range.maximum(id));
                if (take > 0) {
                    remaining -= take;
                    remainingStock.merge(id, -take, Integer::sum);
                    entry.setValue(entry.getValue() - take);
                    cancelled.merge(id, take, Math::addExact);
                }
            }
        }
        require(remaining == 0, TradeErrorCode.REFUND_HOLD_MISMATCH);
        return cancelled;
    }

    /** Integral flow assigns each claim to physical units once. In a full assignment,
     * changing a case-to-source edge requires a residual path back around that edge. */
    public static final class Range {
        private final Residual graph = new Residual();
        private final int start = graph.node();
        private final int end = graph.node();
        private final int subject = graph.node();
        private final Map<String, Integer> sources = new TreeMap<>();

        private Range(Map<String, Integer> physical, List<PendingLine> claims, int quantity,
                Map<String, Integer> candidates) {
            physical.forEach((source, count) -> {
                int node = graph.node();
                sources.put(source, node);
                graph.edge(node, end, count);
            });
            int demand = quantity;
            for (var claim : claims) {
                addClaim(graph.node(), claim.quantity(), claim.sources());
                demand = Math.addExact(demand, claim.quantity());
            }
            addClaim(subject, quantity, candidates);
            require(graph.send(start, end, demand) == demand, TradeErrorCode.INCONSISTENT_HISTORICAL_REFUND);
        }

        private void addClaim(int node, int quantity, Map<String, Integer> candidates) {
            graph.edge(start, node, quantity);
            candidates.forEach((id, cap) -> {
                if (sources.containsKey(id))
                    graph.edge(node, sources.get(id), Math.min(quantity, cap));
            });
        }

        public int minimum(String id) {
            Integer node = sources.get(id);
            if (node == null)
                return 0;
            int used = graph.capacity(node, subject);
            return used - graph.alternative(subject, node, used);
        }

        public int maximum(String id) {
            Integer node = sources.get(id);
            if (node == null)
                return 0;
            int used = graph.capacity(node, subject);
            return used + graph.alternative(node, subject, graph.capacity(subject, node));
        }
    }

    private static final class Residual {
        private final List<Map<Integer, Integer>> edges = new ArrayList<>();

        int node() {
            edges.add(new HashMap<>());
            return edges.size() - 1;
        }

        void edge(int from, int to, int capacity) {
            if (capacity > 0)
                edges.get(from).put(to, capacity);
        }

        int capacity(int from, int to) {
            return edges.get(from).getOrDefault(to, 0);
        }

        int alternative(int from, int to, int limit) {
            if (limit == 0)
                return 0;
            var copy = new Residual();
            edges.forEach(row -> copy.edges.add(new HashMap<>(row)));
            copy.edges.get(from).remove(to);
            copy.edges.get(to).remove(from);
            return copy.send(from, to, limit);
        }

        int send(int from, int to, int limit) {
            int total = 0;
            while (total < limit) {
                var parent = new int[edges.size()];
                Arrays.fill(parent, -1);
                var queue = new ArrayDeque<Integer>();
                queue.add(from);
                parent[from] = from;
                while (!queue.isEmpty() && parent[to] < 0) {
                    int node = queue.remove();
                    for (var edge : edges.get(node).entrySet()) {
                        int next = edge.getKey();
                        if (edge.getValue() > 0 && parent[next] < 0) {
                            parent[next] = node;
                            queue.add(next);
                        }
                    }
                }
                if (parent[to] < 0)
                    break;
                int delta = limit - total;
                for (int node = to; node != from; node = parent[node])
                    delta = Math.min(delta, capacity(parent[node], node));
                for (int node = to; node != from; node = parent[node]) {
                    edges.get(parent[node]).merge(node, -delta, Integer::sum);
                    edges.get(node).merge(parent[node], delta, Integer::sum);
                }
                total += delta;
            }
            return total;
        }
    }
}
