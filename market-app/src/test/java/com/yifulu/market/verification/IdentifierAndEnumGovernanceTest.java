package com.yifulu.market.verification;

import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.JobLeaseCoordinator;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesReturnDisposition;
import com.yifulu.market.domain.aftersales.model.valobj.RefundSourcePool;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.valobj.LegacyOriginalUnitDisposition;
import com.yifulu.market.domain.inventory.model.valobj.LegacyUnitDisposition;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.operations.model.valobj.AuditAction;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.operations.model.valobj.StatementEntryType;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.wholesale.model.valobj.MixedThresholdType;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Phase 3 FINAL-02 守护测试：验证领域枚举受控错误码、权限常量完整性、命令标识/事件标识唯一定义及零裸字符串泄漏。
 */
class IdentifierAndEnumGovernanceTest {
    private static final Pattern RAW_PERMISSION_LITERAL = Pattern
            .compile("\"((?:platform|merchant)\\.[a-z]+\\.[a-zA-Z]+)\"");
    private static final Pattern RAW_COMMAND_SPEC = Pattern.compile("CommandSpec\\.of\\(\\s*\"([^\"]+)\"");
    private static final Pattern RAW_KERNEL_WRITE = Pattern
            .compile("\\.(?:write|writeWithIdentity|receiptIdentity)\\s*\\(\\s*[A-Za-z0-9_.]+\\s*,\\s*\"([^\"]+)\"");
    private static final Pattern RAW_EVENT_EMIT = Pattern
            .compile("\\.\\s*emit\\s*\\(\\s*[^,]+,\\s*[^,]+,\\s*\"([A-Za-z0-9_]+)\"");

    @Test
    void domainEnumsExposeTypedCodedEnumErrorsAndParseFiniteValues() {
        List<CodedEnum> codedSamples = List.of(
                FulfillmentDispatchState.PENDING,
                ShipmentState.SHIPPED,
                WechatShippingSyncState.PENDING,
                PaymentChannel.WECHAT,
                PaymentOrderState.PENDING,
                PaymentVoucherState.SUBMITTED,
                RefundOrderState.REQUESTED,
                AfterSalesReturnDisposition.ACCEPT_RETURN,
                RefundSourcePool.PRE_RECEIPT,
                LegacyUnitDisposition.REFUND_CREDIT,
                LegacyOriginalUnitDisposition.ORIGINAL_UNSOLD,
                MixedThresholdType.QUANTITY,
                StatementEntryType.SUMMARY);
        for (CodedEnum sample : codedSamples) {
            assertNotNull(sample.invalidError(), sample.getClass().getSimpleName());
            assertEquals(sample.invalidError().code(), sample.invalidCode());
        }

        assertNull(RefundSourcePool.parseNullable(null));
        assertSame(RefundSourcePool.PRE_RECEIPT, RefundSourcePool.parseNullable("PRE_RECEIPT"));
        assertSame(RefundSourcePool.POST_RECEIPT, RefundSourcePool.parseNullable("POST_RECEIPT"));
        for (String invalidPool : List.of("", "  ", "PRE_RECEIPT ", "UNKNOWN")) {
            BusinessException badPool = assertThrows(BusinessException.class,
                    () -> RefundSourcePool.parseNullable(invalidPool));
            assertSame(AfterSalesErrorCode.INVALID_REFUND_POOL, badPool.errorCode().orElseThrow());
        }

        assertSame(LegacyUnitDisposition.REFUND_CREDIT, LegacyUnitDisposition.tryParse("REFUND_CREDIT").orElseThrow());
        assertSame(LegacyUnitDisposition.PREVIOUSLY_BOOKED,
                LegacyUnitDisposition.tryParse("PREVIOUSLY_BOOKED").orElseThrow());
        assertSame(LegacyUnitDisposition.NEW_RETURN, LegacyUnitDisposition.tryParse("NEW_RETURN").orElseThrow());
        assertTrue(LegacyUnitDisposition.tryParse(null).isEmpty());
        assertTrue(LegacyUnitDisposition.tryParse("UNKNOWN").isEmpty());

        assertSame(LegacyOriginalUnitDisposition.ORIGINAL_UNSOLD,
                LegacyOriginalUnitDisposition.tryParse("ORIGINAL_UNSOLD").orElseThrow());
        assertSame(LegacyOriginalUnitDisposition.SOURCE_UNRESOLVED,
                LegacyOriginalUnitDisposition.tryParse("SOURCE_UNRESOLVED").orElseThrow());
        assertTrue(LegacyOriginalUnitDisposition.tryParse(null).isEmpty());
        assertTrue(LegacyOriginalUnitDisposition.tryParse("UNKNOWN").isEmpty());

        assertTrue(PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT.isPersistenceContention());
        assertFalse(PersistenceErrorCode.INVALID_AGGREGATE_VERSION.isPersistenceContention());
        assertTrue(JobLeaseCoordinator.isLeaseContention(
                new BusinessException(PersistenceErrorCode.DUPLICATE_OR_BAD_INSERT)));

        Instant t0 = Instant.parse("2026-12-04T00:00:00Z");
        SchedulerLease leased = SchedulerLease.initial("lease:test", "holder-1", t0.plusSeconds(60), t0);
        assertFalse(leased.isIdle());
        assertTrue(leased.release(t0.plusSeconds(1)).isIdle());

        assertFalse(CaseSupport.isDefiniteActionRejection(new BusinessException("REQUEST_TIMEOUT")));
        assertFalse(CaseSupport.isDefiniteActionRejection(new BusinessException("INTERNAL_ERROR")));

        assertSame(AfterSalesReturnDisposition.REQUIRE_RESHIP, AfterSalesReturnDisposition.parse("REQUIRE_RESHIP"));
        BusinessException badDisp = assertThrows(BusinessException.class,
                () -> AfterSalesReturnDisposition.parse("UNKNOWN"));
        assertSame(AfterSalesErrorCode.INVALID_RETURN_DISPOSITION, badDisp.errorCode().orElseThrow());

        assertSame(MixedThresholdType.AMOUNT, MixedThresholdType.parse("AMOUNT"));
        BusinessException badMix = assertThrows(BusinessException.class, () -> MixedThresholdType.parse("WEIGHT"));
        assertSame(WholesaleErrorCode.INVALID_MIXED_THRESHOLD, badMix.errorCode().orElseThrow());

        assertSame(StatementEntryType.SUMMARY, StatementEntryType.parseOrDefaultSummary(null));
        assertSame(StatementEntryType.SUMMARY, StatementEntryType.parseOrDefaultSummary("   "));
        assertSame(StatementEntryType.PAYMENT, StatementEntryType.parseOrDefaultSummary("payment"));
        BusinessException badEntry = assertThrows(BusinessException.class,
                () -> StatementEntryType.parseOrDefaultSummary("CHARGEBACK"));
        assertSame(OperationsErrorCode.INVALID_STATEMENT_ENTRY_TYPE, badEntry.errorCode().orElseThrow());
    }

    @Test
    void permissionCatalogConstantsMatchAuthoritativeSetAndCaseLayerHasZeroRawPermissionStrings()
            throws IllegalAccessException, IOException {
        Set<String> declaredConstants = new HashSet<>();
        for (Field field : PermissionCatalog.class.getDeclaredFields()) {
            int mods = field.getModifiers();
            if (Modifier.isPublic(mods) && Modifier.isStatic(mods) && Modifier.isFinal(mods)
                    && field.getType() == String.class
                    && (field.getName().startsWith("PLATFORM_") || field.getName().startsWith("MERCHANT_"))) {
                declaredConstants.add((String) field.get(null));
            }
        }
        assertEquals(26, declaredConstants.size());
        assertEquals(PermissionCatalog.ALL, declaredConstants);

        Path repoRoot = resolveRepoRoot();
        List<String> rawLiterals = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(repoRoot.resolve("market-case/src/main/java"))) {
            for (Path file : walk.filter(p -> p.toString().endsWith(".java")).toList()) {
                String clean = stripComments(Files.readString(file));
                Matcher m = RAW_PERMISSION_LITERAL.matcher(clean);
                while (m.find()) {
                    rawLiterals.add(repoRoot.relativize(file) + " -> \"" + m.group(1) + "\"");
                }
            }
        }
        assertEquals(List.of(), rawLiterals, "market-case must reference PermissionCatalog constants");
    }

    @Test
    void commandIdsOutboxEventsAndAuditActionsAreBijectiveAndZeroRawStringsRemain() throws IOException {
        Set<String> receiptActions = new HashSet<>();
        Set<String> httpNames = new HashSet<>();
        for (CommandId cmd : CommandId.values()) {
            assertTrue(receiptActions.add(cmd.receiptAction()), "Duplicate receiptAction: " + cmd.receiptAction());
            assertSame(cmd, CommandId.findByReceiptAction(cmd.receiptAction()).orElseThrow());
            if (cmd.httpName() != null) {
                assertTrue(httpNames.add(cmd.httpName()), "Duplicate httpName: " + cmd.httpName());
                assertSame(cmd, CommandId.findByHttpName(cmd.httpName()).orElseThrow());
            } else {
                assertThrows(IllegalStateException.class, cmd::requireHttpName);
            }
        }
        assertEquals(83, receiptActions.size());
        assertEquals(81, httpNames.size());

        Set<String> eventCodes = new HashSet<>();
        for (OutboxEventType ev : OutboxEventType.values()) {
            assertTrue(eventCodes.add(ev.eventCode()), "Duplicate eventCode: " + ev.eventCode());
            assertSame(ev, OutboxEventType.tryParse(ev.eventCode()).orElseThrow());
        }
        assertTrue(eventCodes.size() >= 100);

        Set<String> auditCodes = new HashSet<>();
        for (AuditAction action : AuditAction.values()) {
            assertTrue(auditCodes.add(action.code()), "Duplicate AuditAction: " + action.code());
        }

        Path repoRoot = resolveRepoRoot();
        List<String> rawViolations = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(repoRoot.resolve("market-trigger/src/main/java"))) {
            for (Path file : walk.filter(p -> p.getFileName().toString().endsWith("CommandRegistry.java")).toList()) {
                Matcher m = RAW_COMMAND_SPEC.matcher(stripComments(Files.readString(file)));
                while (m.find()) {
                    rawViolations.add(repoRoot.relativize(file) + " -> CommandSpec.of(\"" + m.group(1) + "\")");
                }
            }
        }
        try (Stream<Path> walk = Files.walk(repoRoot.resolve("market-case/src/main/java"))) {
            for (Path file : walk.filter(p -> p.toString().endsWith(".java")).toList()) {
                String name = file.getFileName().toString();
                if (Set.of("CaseSupport.java", "CommandKernel.java", "EventJournal.java").contains(name)) {
                    continue;
                }
                String clean = stripComments(Files.readString(file));
                Matcher mw = RAW_KERNEL_WRITE.matcher(clean);
                while (mw.find()) {
                    rawViolations.add(repoRoot.relativize(file) + " -> write(\"" + mw.group(1) + "\")");
                }
                Matcher me = RAW_EVENT_EMIT.matcher(clean);
                while (me.find()) {
                    rawViolations.add(repoRoot.relativize(file) + " -> emit(\"" + me.group(1) + "\")");
                }
            }
        }
        assertEquals(List.of(), rawViolations, "Commands and Outbox events must use CommandId / OutboxEventType");
    }

    @Test
    void wave1BlindspotConstantsMatchPersistedAndWireValuesVerbatimAndStayClean() throws IOException {
        // Verbatim compatibility lock for persisted role bindings, scopes, lifecycle queries, receipts, and error codes.
        assertEquals("ADMIN", PermissionCatalog.ROLE_ADMIN);
        assertEquals("REVIEWER", PermissionCatalog.ROLE_REVIEWER);
        assertEquals("FINANCE", PermissionCatalog.ROLE_FINANCE);
        assertEquals("SUPPORT", PermissionCatalog.ROLE_SUPPORT);
        assertEquals("PLATFORM", RoleScopeType.PLATFORM.name());
        assertEquals("MERCHANT", RoleScopeType.MERCHANT.name());
        assertEquals("platform.", RoleScopeType.PLATFORM.permissionPrefix());
        assertEquals("merchant.", RoleScopeType.MERCHANT.permissionPrefix());
        assertEquals("ACTIVE", SupplierState.ACTIVE.name());
        assertEquals("ACTIVE", AccountLifecycleState.ACTIVE.name());
        assertEquals("IssueInvoice", CommandId.INVOICE_ISSUE.receiptAction());
        assertEquals("MarkInvoiceRedFlushed", CommandId.INVOICE_MARK_RED_FLUSHED.receiptAction());
        assertEquals("INVALID_CREDENTIALS", CommonErrorCode.INVALID_CREDENTIALS.code());
        assertEquals("ACCOUNT_DISABLED", CommonErrorCode.ACCOUNT_DISABLED.code());
        assertEquals("UNAUTHORIZED", CommonErrorCode.UNAUTHORIZED.code());
        assertEquals("INVALID_PICKUP_CODE", FulfillmentErrorCode.INVALID_PICKUP_CODE.code());

        Path repoRoot = resolveRepoRoot();
        String rateLimiters = stripComments(Files.readString(
                repoRoot.resolve("market-trigger/src/main/java/com/yifulu/market/trigger/ApiRateLimiters.java")));
        for (String rawCode : List.of("INVALID_CREDENTIALS", "ACCOUNT_DISABLED", "UNAUTHORIZED",
                "INVALID_PICKUP_CODE")) {
            assertFalse(rateLimiters.contains("\"" + rawCode + "\""),
                    "ApiRateLimiters must reference controlled ErrorCode instead of raw \"" + rawCode + "\"");
        }

        List<String> cleanedRoleFiles = List.of(
                "market-case/src/main/java/com/yifulu/market/cases/AccessPolicy.java",
                "market-case/src/main/java/com/yifulu/market/cases/AuthorizationCases.java",
                "market-case/src/main/java/com/yifulu/market/cases/IdentityCases.java",
                "market-case/src/main/java/com/yifulu/market/cases/MerchantOnboardingCases.java",
                "market-case/src/main/java/com/yifulu/market/cases/PlatformMaintenanceCases.java",
                "market-case/src/main/java/com/yifulu/market/cases/ReadAccessPolicy.java",
                "market-case/src/main/java/com/yifulu/market/cases/ResourceMaskingPolicy.java");
        for (String relPath : cleanedRoleFiles) {
            String clean = stripComments(Files.readString(repoRoot.resolve(relPath)));
            assertFalse(clean.contains("\"ADMIN\""), relPath + " must use PermissionCatalog.ROLE_ADMIN");
        }

        String invoiceBindings = stripComments(Files.readString(
                repoRoot.resolve("market-case/src/main/java/com/yifulu/market/cases/InvoiceDocumentBindings.java")));
        assertFalse(invoiceBindings.contains("\"IssueInvoice\""),
                "InvoiceDocumentBindings must use CommandId.INVOICE_ISSUE.receiptAction()");
        assertFalse(invoiceBindings.contains("\"MarkInvoiceRedFlushed\""),
                "InvoiceDocumentBindings must use CommandId.INVOICE_MARK_RED_FLUSHED.receiptAction()");
    }

    private static Path resolveRepoRoot() {
        Path current = Path.of("").toAbsolutePath();
        while (current != null && !Files.exists(current.resolve("market-domain/pom.xml"))) {
            current = current.getParent();
        }
        assertNotNull(current);
        return current;
    }

    private static String stripComments(String src) {
        return src.replaceAll("(?s)/\\*.*?\\*/", " ").replaceAll("(?m)//.*$", "");
    }
}
