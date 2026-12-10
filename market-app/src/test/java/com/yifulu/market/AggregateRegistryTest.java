package com.yifulu.market;

import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaModifier;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.infrastructure.persistence.AggregateTypes;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Every concrete {@link Aggregate} must carry a stable {@code @AggregateCode} and be registered in
 * {@link AggregateTypes#ALL}. Snapshot extraction, receipts and encryption AAD resolve types by code;
 * an unregistered or uncoded aggregate fails only at runtime.
 */
class AggregateRegistryTest {

    @Test
    void everyConcreteAggregateHasAStableCodeAndIsRegistered() {
        JavaClasses classes = new ClassFileImporter()
                .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
                .importPackages("com.yifulu.market.domain");
        List<String> problems = new ArrayList<>();
        Set<Class<?>> nonPersistedProjections = Set.of(CheckoutQuote.class, Listing.class);
        for (JavaClass candidate : classes) {
            if (candidate.isInterface() || candidate.getModifiers().contains(JavaModifier.ABSTRACT)
                    || candidate.isAnonymousClass() || candidate.isLocalClass()) {
                continue;
            }
            if (!candidate.isAssignableTo(Aggregate.class)) {
                continue;
            }
            Class<?> type = candidate.reflect();
            try {
                String code = Aggregate.typeCode(type);
                if (code == null || code.isBlank()) {
                    problems.add(candidate.getName() + " has a blank @AggregateCode");
                }
            } catch (RuntimeException ex) {
                problems.add(candidate.getName() + " is missing @AggregateCode");
            }
            if (!nonPersistedProjections.contains(type) && !AggregateTypes.ALL.contains(type)) {
                problems.add(candidate.getName() + " is missing from AggregateTypes.ALL");
            }
        }
        assertTrue(problems.isEmpty(), "Aggregate registry problems: " + problems);
    }

    @Test
    void registryCodesAreUniqueAndResolvable() {
        assertEquals(AggregateTypes.ALL.size(), new HashSet<>(AggregateTypes.ALL).size(),
                "AggregateTypes.ALL contains duplicate class entries");
        Set<String> codes = new HashSet<>();
        for (Class<? extends Aggregate> type : AggregateTypes.ALL) {
            String code = Aggregate.typeCode(type);
            assertTrue(codes.add(code), "Duplicate aggregate code: " + code);
            assertEquals(type, AggregateTypes.type(code), "AggregateTypes.type(code) does not round-trip for " + code);
        }
    }
}
