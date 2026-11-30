package com.yifulu.market.verification;

import com.yifulu.market.domain.trade.model.valobj.RefundBudget.PendingLine;
import com.yifulu.market.domain.trade.service.RefundSourceCapacity;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RefundSourceCapacityOracleTest {
    private static final List<String> SOURCES = List.of("UNSHIPPED", "parcel-A", "parcel-B");

    @Test
    void integralRangesAgreeWithEverySmallPhysicalAssignment() {
        int cases = 0;
        for (int stock = 0; stock < 27; stock++) {
            int[] units = {stock % 3, stock / 3 % 3, stock / 9};
            for (int left = 1; left <= 7; left++) {
                for (int right = 1; right <= 7; right++) {
                    for (int subject = 1; subject <= 7; subject++) {
                        for (int quantity = 1; quantity <= 2; quantity++) {
                            check(units, List.of(new PendingLine(1, candidates(left, 1)),
                                    new PendingLine(1, candidates(right, 1))), quantity, candidates(subject, 2));
                            cases++;
                        }
                    }
                }
            }
            // Shared middle source, a two-unit hold, and unequal per-claim edge limits.
            check(units, List.of(new PendingLine(2, Map.of("UNSHIPPED", 2, "parcel-A", 1)),
                    new PendingLine(1, Map.of("parcel-A", 1, "parcel-B", 1))),
                    2, Map.of("UNSHIPPED", 1, "parcel-A", 2, "parcel-B", 2));
        }
        assertEquals(18522, cases);
    }

    private static Map<String, Integer> candidates(int mask, int limit) {
        var eligible = new TreeMap<String, Integer>();
        for (int index = 0; index < SOURCES.size(); index++)
            if ((mask & (1 << index)) != 0)
                eligible.put(SOURCES.get(index), limit);
        return eligible;
    }

    private static void check(int[] units, List<PendingLine> claims, int quantity, Map<String, Integer> candidates) {
        var subject = new PendingLine(quantity, candidates);
        var all = new ArrayList<>(claims);
        all.add(subject);
        var assignments = new ArrayList<int[]>();
        enumerate(units.clone(), all, 0, all.get(0).quantity(), new int[3], assignments);
        var physical = new TreeMap<String, Integer>();
        for (int i = 0; i < SOURCES.size(); i++)
            physical.put(SOURCES.get(i), units[i]);
        var capacity = new RefundSourceCapacity(physical, claims);
        String example = physical + " claims=" + claims + " subject=" + subject;
        if (assignments.isEmpty()) {
            var error = assertThrows(BusinessException.class, () -> capacity.range(quantity, candidates), example);
            assertEquals("INCONSISTENT_HISTORICAL_REFUND", error.code(), example);
            return;
        }
        var actual = capacity.range(quantity, candidates);
        if (candidates.equals(candidates(7, 2))) {
            // All sources are eligible for this pre-receipt claim; prefer spare stock at parcel-B.
            var chosen = capacity.consumePreReceipt(quantity, SOURCES, Map.of("UNSHIPPED", 2, "parcel-A", 1));
            int[] counts = SOURCES.stream().mapToInt(id -> chosen.getOrDefault(id, 0)).toArray();
            assertTrue(assignments.stream().anyMatch(row -> Arrays.equals(counts, row)), example);
        }
        for (int i = 0; i < SOURCES.size(); i++) {
            final int source = i;
            var expected = assignments.stream().mapToInt(row -> row[source]).summaryStatistics();
            assertEquals(expected.getMin(), actual.minimum(SOURCES.get(i)), example);
            assertEquals(expected.getMax(), actual.maximum(SOURCES.get(i)), example);
        }
    }

    // Place one physical unit at a time, undo it, and visit the next legal placement.
    // Only the last claim's complete assignment contributes to the expected extrema.
    private static void enumerate(int[] free, List<PendingLine> claims, int index, int remaining, int[] used,
            List<int[]> results) {
        if (remaining == 0) {
            if (index + 1 == claims.size())
                results.add(used.clone());
            else
                enumerate(free, claims, index + 1, claims.get(index + 1).quantity(), new int[3], results);
            return;
        }
        for (int i = 0; i < SOURCES.size(); i++) {
            if (free[i] == 0 || used[i] >= claims.get(index).sources().getOrDefault(SOURCES.get(i), 0))
                continue;
            free[i]--;
            used[i]++;
            enumerate(free, claims, index, remaining - 1, used, results);
            used[i]--;
            free[i]++;
        }
    }
}
