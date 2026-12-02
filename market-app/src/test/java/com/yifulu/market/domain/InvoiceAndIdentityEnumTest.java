package com.yifulu.market.domain;

import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.MerchantScope;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.model.valobj.SupplierScope;
import com.yifulu.market.domain.identity.model.valobj.WorkspaceType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceBuyerKind;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceProfileState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceType;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class InvoiceAndIdentityEnumTest {
    private static final Instant NOW = Instant.parse("2026-12-02T09:00:00Z");
    private static final String VALID_TAX_ID = "91310000123456789A";

    private static void assertRejects(String expectedCode, Runnable action) {
        BusinessException exception = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, exception.code());
    }

    @Test
    void invoiceProfileStateParsesAllValidValuesAndRejectsInvalidInputs() {
        for (InvoiceProfileState value : InvoiceProfileState.values()) {
            assertSame(value, InvoiceProfileState.parse(value.name()));
            assertSame(value, InvoiceProfileState.parse("  " + value.name() + "  "));
            assertEquals("INVALID_INVOICE_PROFILE_STATE", value.invalidCode());
        }
        assertTrue(InvoiceProfileState.ACTIVE.isActive());
        assertFalse(InvoiceProfileState.ACTIVE.isDeleted());
        assertFalse(InvoiceProfileState.DELETED.isActive());
        assertTrue(InvoiceProfileState.DELETED.isDeleted());

        for (String invalid : new String[]{null, "", "   ", "active", "DISABLED", "ARCHIVED"}) {
            assertRejects("INVALID_INVOICE_PROFILE_STATE", () -> InvoiceProfileState.parse(invalid));
        }
    }

    @Test
    void invoiceTypeParsesAllValidValuesAndRejectsInvalidInputs() {
        for (InvoiceType value : InvoiceType.values()) {
            assertSame(value, InvoiceType.parse(value.name()));
            assertSame(value, InvoiceType.parse(" " + value.name() + " "));
            assertEquals("INVALID_INVOICE_TYPE", value.invalidCode());
        }
        assertTrue(InvoiceType.NORMAL.isNormal());
        assertFalse(InvoiceType.NORMAL.isSpecial());
        assertFalse(InvoiceType.SPECIAL.isNormal());
        assertTrue(InvoiceType.SPECIAL.isSpecial());

        for (String invalid : new String[]{null, "", "   ", "normal", "VAT_SPECIAL", "E_INVOICE"}) {
            assertRejects("INVALID_INVOICE_TYPE", () -> InvoiceType.parse(invalid));
        }
    }

    @Test
    void invoiceBuyerKindParsesAllValidValuesAndRejectsInvalidInputs() {
        for (InvoiceBuyerKind value : InvoiceBuyerKind.values()) {
            assertSame(value, InvoiceBuyerKind.parse(value.name()));
            assertSame(value, InvoiceBuyerKind.parse("\t" + value.name() + "\n"));
            assertEquals("INVALID_INVOICE_BUYER_KIND", value.invalidCode());
        }
        assertTrue(InvoiceBuyerKind.ENTERPRISE.isEnterprise());
        assertFalse(InvoiceBuyerKind.ENTERPRISE.isPersonal());
        assertFalse(InvoiceBuyerKind.PERSONAL.isEnterprise());
        assertTrue(InvoiceBuyerKind.PERSONAL.isPersonal());

        for (String invalid : new String[]{null, "", "   ", "personal", "ORGANIZATION", "COMPANY"}) {
            assertRejects("INVALID_INVOICE_BUYER_KIND", () -> InvoiceBuyerKind.parse(invalid));
        }
    }

    @Test
    void invoiceRequestStateExhaustivelyCoversPredicatesAndRejectsInvalidInputs() {
        assertEquals(6, InvoiceRequestState.values().length);
        for (InvoiceRequestState value : InvoiceRequestState.values()) {
            assertSame(value, InvoiceRequestState.parse(value.name()));
            assertSame(value, InvoiceRequestState.parse(" " + value.name() + " "));
            assertEquals("INVALID_INVOICE_STATE", value.invalidCode());
        }

        // In-progress states
        assertFalse(InvoiceRequestState.REQUESTED.isTerminal());
        assertTrue(InvoiceRequestState.REQUESTED.isRequested());
        assertFalse(InvoiceRequestState.REQUESTED.hasIssuedBlueInvoice());
        assertFalse(InvoiceRequestState.REQUESTED.isRedFlushPhase());
        assertFalse(InvoiceRequestState.REQUESTED.hasRedFlushDocument());
        assertFalse(InvoiceRequestState.REQUESTED.canRequireRedFlush());

        assertFalse(InvoiceRequestState.RED_FLUSH_REQUIRED.isTerminal());
        assertTrue(InvoiceRequestState.RED_FLUSH_REQUIRED.isRedFlushRequired());
        assertTrue(InvoiceRequestState.RED_FLUSH_REQUIRED.hasIssuedBlueInvoice());
        assertTrue(InvoiceRequestState.RED_FLUSH_REQUIRED.isRedFlushPhase());
        assertFalse(InvoiceRequestState.RED_FLUSH_REQUIRED.hasRedFlushDocument());
        assertTrue(InvoiceRequestState.RED_FLUSH_REQUIRED.canRequireRedFlush());

        assertFalse(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.isTerminal());
        assertTrue(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.isRedFlushPendingVerification());
        assertTrue(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.hasIssuedBlueInvoice());
        assertTrue(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.isRedFlushPhase());
        assertTrue(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.hasRedFlushDocument());
        assertFalse(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION.canRequireRedFlush());

        // Round-settled terminal states
        assertTrue(InvoiceRequestState.ISSUED.isTerminal());
        assertTrue(InvoiceRequestState.ISSUED.isIssued());
        assertTrue(InvoiceRequestState.ISSUED.hasIssuedBlueInvoice());
        assertFalse(InvoiceRequestState.ISSUED.isRedFlushPhase());
        assertFalse(InvoiceRequestState.ISSUED.hasRedFlushDocument());
        assertTrue(InvoiceRequestState.ISSUED.canRequireRedFlush());

        assertTrue(InvoiceRequestState.REJECTED.isTerminal());
        assertTrue(InvoiceRequestState.REJECTED.isRejected());
        assertFalse(InvoiceRequestState.REJECTED.hasIssuedBlueInvoice());
        assertFalse(InvoiceRequestState.REJECTED.isRedFlushPhase());
        assertFalse(InvoiceRequestState.REJECTED.hasRedFlushDocument());
        assertFalse(InvoiceRequestState.REJECTED.canRequireRedFlush());

        assertTrue(InvoiceRequestState.RED_FLUSHED.isTerminal());
        assertTrue(InvoiceRequestState.RED_FLUSHED.isRedFlushed());
        assertTrue(InvoiceRequestState.RED_FLUSHED.hasIssuedBlueInvoice());
        assertTrue(InvoiceRequestState.RED_FLUSHED.isRedFlushPhase());
        assertTrue(InvoiceRequestState.RED_FLUSHED.hasRedFlushDocument());
        assertFalse(InvoiceRequestState.RED_FLUSHED.canRequireRedFlush());

        for (String invalid : new String[]{null, "", "   ", "issued", "RED_FLUSH_PENDING", "CANCELLED"}) {
            assertRejects("INVALID_INVOICE_STATE", () -> InvoiceRequestState.parse(invalid));
        }
    }

    @Test
    void roleScopeTypeAndAccountLifecycleStateCoverPredicatesAndCounterexamples() {
        for (RoleScopeType value : RoleScopeType.values()) {
            assertSame(value, RoleScopeType.parse(value.name()));
            assertSame(value, RoleScopeType.parse(" " + value.name() + " "));
            assertEquals("INVALID_ROLE_SCOPE", value.invalidCode());
        }
        assertTrue(RoleScopeType.PLATFORM.isPlatform());
        assertFalse(RoleScopeType.PLATFORM.isMerchant());
        assertEquals("platform.", RoleScopeType.PLATFORM.permissionPrefix());
        assertEquals("", RoleScopeType.PLATFORM.normalizeScopeId("ignored-scope"));

        assertFalse(RoleScopeType.MERCHANT.isPlatform());
        assertTrue(RoleScopeType.MERCHANT.isMerchant());
        assertEquals("merchant.", RoleScopeType.MERCHANT.permissionPrefix());
        assertEquals("mer_01", RoleScopeType.MERCHANT.normalizeScopeId(" mer_01 "));
        assertRejects("INVALID_ROLE_SCOPE_ID", () -> RoleScopeType.MERCHANT.normalizeScopeId("  "));
        assertRejects("INVALID_ROLE_SCOPE_ID", () -> RoleScopeType.MERCHANT.normalizeScopeId(null));

        for (String invalid : new String[]{null, "", "   ", "platform", "SUPPLIER", "BUYER"}) {
            assertRejects("INVALID_ROLE_SCOPE", () -> RoleScopeType.parse(invalid));
        }

        assertSame(AccountLifecycleState.ACTIVE, AccountLifecycleState.fromEnabled(true));
        assertSame(AccountLifecycleState.DISABLED, AccountLifecycleState.fromEnabled(false));
        assertTrue(AccountLifecycleState.ACTIVE.isActive());
        assertTrue(AccountLifecycleState.ACTIVE.isEnabled());
        assertFalse(AccountLifecycleState.ACTIVE.isDisabled());
        assertTrue(AccountLifecycleState.DISABLED.isDisabled());
        assertFalse(AccountLifecycleState.DISABLED.isActive());
        assertFalse(AccountLifecycleState.DISABLED.isEnabled());
        assertEquals(Optional.of(AccountLifecycleState.ACTIVE), AccountLifecycleState.tryParse(" ACTIVE "));
        assertEquals(Optional.of(AccountLifecycleState.DISABLED), AccountLifecycleState.tryParse("DISABLED"));
        assertSame(AccountLifecycleState.ACTIVE, AccountLifecycleState.parse("ACTIVE"));
        assertSame(AccountLifecycleState.DISABLED, AccountLifecycleState.parse(" DISABLED "));
        for (String invalid : new String[]{null, "", "   ", "active", "DELETED"}) {
            assertEquals(Optional.empty(), AccountLifecycleState.tryParse(invalid));
            assertThrows(IllegalArgumentException.class, () -> AccountLifecycleState.parse(invalid));
        }
    }

    @Test
    void invoiceProfileValidatesThroughEnumsAndExposesTypedAccessors() {
        var profile = new InvoiceProfile(
                "invp_1", 0, "usr_buyer", " SPECIAL ", " ENTERPRISE ", "示例公司", VALID_TAX_ID,
                "fin@example.com", "工商银行", "62220001", "上海市浦东新区", "021-55556666", " ACTIVE ", NOW);
        assertEquals("SPECIAL", profile.invoiceType());
        assertEquals("ENTERPRISE", profile.buyerKind());
        assertEquals("ACTIVE", profile.state());
        assertSame(InvoiceType.SPECIAL, profile.invoiceTypeEnum());
        assertSame(InvoiceBuyerKind.ENTERPRISE, profile.buyerKindEnum());
        assertSame(InvoiceProfileState.ACTIVE, profile.stateEnum());
        assertTrue(profile.isActive());

        var updated = profile.update("NORMAL", "PERSONAL", "张三", "", "", "", "", "", "", NOW.plusSeconds(10));
        assertSame(InvoiceType.NORMAL, updated.invoiceTypeEnum());
        assertSame(InvoiceBuyerKind.PERSONAL, updated.buyerKindEnum());
        assertSame(InvoiceProfileState.ACTIVE, updated.stateEnum());

        var deleted = updated.delete(NOW.plusSeconds(20));
        assertSame(InvoiceProfileState.DELETED, deleted.stateEnum());
        assertEquals("DELETED", deleted.state());
        assertFalse(deleted.isActive());
        assertRejects("INVOICE_PROFILE_DELETED", () -> deleted.delete(NOW.plusSeconds(30)));

        assertRejects("INVALID_INVOICE_TYPE", () -> new InvoiceProfile(
                "invp_bad_type", 0, "usr_buyer", "UNKNOWN", "PERSONAL", "张三", "", "", "", "", "", "", "ACTIVE", NOW));
        assertRejects("INVALID_INVOICE_BUYER_KIND", () -> new InvoiceProfile(
                "invp_bad_kind", 0, "usr_buyer", "NORMAL", "UNKNOWN", "张三", "", "", "", "", "", "", "ACTIVE", NOW));
        assertRejects("SPECIAL_INVOICE_REQUIRES_ENTERPRISE", () -> new InvoiceProfile(
                "invp_bad_combo", 0, "usr_buyer", "SPECIAL", "PERSONAL", "张三", VALID_TAX_ID, "",
                "工商银行", "6222", "地址", "1380000", "ACTIVE", NOW));
        assertRejects("INVALID_INVOICE_PROFILE_STATE", () -> new InvoiceProfile(
                "invp_bad_state", 0, "usr_buyer", "NORMAL", "PERSONAL", "张三", "", "", "", "", "", "", "UNKNOWN", NOW));
        assertRejects("INVALID_INVOICE_PROFILE_STATE", () -> new InvoiceProfile(
                "invp_null_state", 0, "usr_buyer", "NORMAL", "PERSONAL", "张三", "", "", "", "", "", "", null, NOW));
    }

    @Test
    void invoiceRequestLifecycleAndLegacyObligationMatchEnumSemantics() {
        var requested = InvoiceRequest.create(
                "inv_ord_1", "usr_buyer", "mer_self", "ord_1", 10_000L,
                "NORMAL", "ENTERPRISE", "示例企业", VALID_TAX_ID, "a@b.com", "", "", "", "", NOW);
        assertSame(InvoiceRequestState.REQUESTED, requested.stateEnum());
        assertSame(InvoiceType.NORMAL, requested.invoiceTypeEnum());
        assertSame(InvoiceBuyerKind.ENTERPRISE, requested.buyerKindEnum());
        assertTrue(requested.hasPendingObligation());

        var issued = requested.issue("BLUE-001", "ev_blue_1", "usr_fin", NOW.plusSeconds(5));
        assertSame(InvoiceRequestState.ISSUED, issued.stateEnum());
        assertFalse(issued.hasPendingObligation());

        var redRequired = issued.requireRedFlush("售后退款", NOW.plusSeconds(10));
        assertSame(InvoiceRequestState.RED_FLUSH_REQUIRED, redRequired.stateEnum());
        assertTrue(redRequired.hasPendingObligation());

        var pendingVerification = redRequired.markRedFlushed("RED-001", "ev_red_1", null, "usr_fin",
                NOW.plusSeconds(15));
        assertSame(InvoiceRequestState.RED_FLUSH_PENDING_VERIFICATION, pendingVerification.stateEnum());
        assertTrue(pendingVerification.requiresRedAmountVerification());
        assertTrue(pendingVerification.hasPendingObligation());

        var flushed = pendingVerification.markRedFlushed("RED-001", "", 10_000L, "usr_fin", NOW.plusSeconds(20));
        assertSame(InvoiceRequestState.RED_FLUSHED, flushed.stateEnum());
        assertFalse(flushed.requiresRedAmountVerification());
        assertFalse(flushed.hasPendingObligation());

        // Legacy snapshot in RED_FLUSHED without verified red document history still blocks account deletion.
        var legacyUnverified = new InvoiceRequest(
                flushed.id(), flushed.version(), flushed.ownerId(), flushed.merchantId(), flushed.orderId(),
                flushed.amountCents(), flushed.invoiceType(), flushed.buyerKind(), flushed.title(), flushed.taxId(),
                flushed.email(), flushed.bankName(), flushed.bankAccount(), flushed.registerAddress(),
                flushed.registerPhone(), "RED_FLUSHED", flushed.invoiceNo(), flushed.evidenceId(), flushed.issuedBy(),
                flushed.issuedAt(), "", flushed.redFlushReason(), flushed.redFlushInvoiceNo(),
                flushed.redFlushEvidenceId(), flushed.redFlushedBy(), flushed.redFlushedAt(), flushed.createdAt(),
                flushed.updatedAt(), List.of(), false);
        assertSame(InvoiceRequestState.RED_FLUSHED, legacyUnverified.stateEnum());
        assertTrue(legacyUnverified.requiresRedAmountVerification());
        assertTrue(legacyUnverified.hasPendingObligation());

        var resubmitted = flushed.resubmit(5_000L, "NORMAL", "PERSONAL", "张三", "", "", "", "", "", "",
                NOW.plusSeconds(25));
        assertSame(InvoiceRequestState.REQUESTED, resubmitted.stateEnum());
        assertSame(InvoiceBuyerKind.PERSONAL, resubmitted.buyerKindEnum());

        var rejected = resubmitted.reject("抬头有误", NOW.plusSeconds(30));
        assertSame(InvoiceRequestState.REJECTED, rejected.stateEnum());
        assertFalse(rejected.hasPendingObligation());

        assertRejects("INVALID_INVOICE_STATE", () -> new InvoiceRequest(
                "inv_bad", 0, "usr_buyer", "mer_self", "ord_2", 1_000L,
                "NORMAL", "PERSONAL", "张三", "", "", "", "", "", "",
                "RED_FLUSH_PENDING", "", "", "", null, "", "", "", "", "", null, NOW, NOW, List.of(), true));
        assertRejects("INVOICE_NOT_REQUESTED", () -> issued.issue("BLUE-002", "ev_blue_2", "usr_fin", NOW));
        assertRejects("INVOICE_NOT_ISSUED", () -> requested.requireRedFlush("reason", NOW));
        assertRejects("INVOICE_NOT_RED_FLUSH_REQUIRED",
                () -> issued.markRedFlushed("RED-002", "", 10_000L, "usr_fin", NOW));
    }

    @Test
    void identityAggregatesAndAccessContextValidateScopesAndStates() {
        var platformRevision = new PermissionRevision("PLATFORM", 0, " PLATFORM ", "ignored", 1, NOW);
        assertSame(RoleScopeType.PLATFORM, platformRevision.scopeTypeEnum());
        assertEquals("PLATFORM", platformRevision.scopeType());
        assertEquals("", platformRevision.scopeId());
        assertEquals("", platformRevision.merchantId());
        assertEquals("PLATFORM", PermissionRevision.keyOf(RoleScopeType.PLATFORM, "ignored"));
        assertEquals("PLATFORM", PermissionRevision.keyOf("PLATFORM", ""));

        var merchantRevision = new PermissionRevision("MERCHANT:mer_1", 0, "MERCHANT", " mer_1 ", 2, NOW);
        assertSame(RoleScopeType.MERCHANT, merchantRevision.scopeTypeEnum());
        assertEquals("mer_1", merchantRevision.scopeId());
        assertEquals("mer_1", merchantRevision.merchantId());
        assertEquals("MERCHANT:mer_1", PermissionRevision.keyOf(RoleScopeType.MERCHANT, "mer_1"));
        assertEquals("MERCHANT:mer_1", PermissionRevision.keyOf("MERCHANT", "mer_1"));
        assertRejects("INVALID_ROLE_SCOPE", () -> PermissionRevision.keyOf("SUPPLIER", "sup_1"));
        assertRejects("INVALID_ROLE_SCOPE", () -> PermissionRevision.keyOf((RoleScopeType) null, ""));
        assertRejects("INVALID_ROLE_SCOPE", () -> new PermissionRevision("rev_bad", 0, "SUPPLIER", "sup_1", 1, NOW));
        assertRejects("TIMESTAMP_REQUIRED", () -> new PermissionRevision("PLATFORM", 0, "PLATFORM", "", 1, null));

        var roleDef = new RoleDefinition("role_1", 0, "MERCHANT", "mer_1", "OPS_LEAD", "运营主管",
                Set.of("merchant.order.read"), true);
        assertSame(RoleScopeType.MERCHANT, roleDef.scopeTypeEnum());
        assertSame(AccountLifecycleState.ACTIVE, roleDef.stateEnum());
        assertEquals("ACTIVE", roleDef.state());
        assertEquals("mer_1", roleDef.merchantId());
        var disabledRole = roleDef.update("运营主管", Set.of("merchant.order.read"), false);
        assertSame(AccountLifecycleState.DISABLED, disabledRole.stateEnum());
        assertEquals("DISABLED", disabledRole.state());
        assertRejects("INVALID_ROLE_SCOPE", () -> new RoleDefinition(
                "role_bad", 0, "BUYER", "", "OPS_LEAD", "运营主管", Set.of(), true));

        var binding = new RoleBinding("bind_1", 0, "usr_1", "PLATFORM", "ignored", "role_admin", true);
        assertSame(RoleScopeType.PLATFORM, binding.scopeTypeEnum());
        assertEquals("", binding.scopeId());
        assertEquals("", binding.merchantId());
        assertSame(AccountLifecycleState.ACTIVE, binding.stateEnum());
        assertEquals("ACTIVE", binding.state());
        assertSame(AccountLifecycleState.DISABLED, binding.enable(false).stateEnum());
        assertEquals("DISABLED", binding.enable(false).state());
        assertRejects("INVALID_ROLE_SCOPE", () -> new RoleBinding(
                "bind_bad", 0, "usr_1", "UNKNOWN", "", "role_1", true));

        var user = new UserAccount("usr_1", 0, "alice", "hash", "", Set.of(), true);
        assertSame(AccountLifecycleState.ACTIVE, user.stateEnum());
        assertEquals("ACTIVE", user.state());
        assertFalse(user.isAnonymizedDeleted());
        var disabledUser = user.disable();
        assertSame(AccountLifecycleState.DISABLED, disabledUser.stateEnum());
        assertEquals("DISABLED", disabledUser.state());
        var deletedUser = user.anonymizeDeleted();
        assertTrue(deletedUser.isAnonymizedDeleted());
        assertSame(AccountLifecycleState.DISABLED, deletedUser.stateEnum());

        assertTrue(PermissionCatalog.isPreset(RoleScopeType.PLATFORM, "ADMIN"));
        assertTrue(PermissionCatalog.isPreset(RoleScopeType.MERCHANT, "CATALOG"));
        assertFalse(PermissionCatalog.isPreset(RoleScopeType.PLATFORM, "CATALOG"));
        assertEquals(PermissionCatalog.preset("MERCHANT", "FULFILLMENT"),
                PermissionCatalog.preset(RoleScopeType.MERCHANT, "FULFILLMENT"));
        assertRejects("INVALID_ROLE_SCOPE", () -> PermissionCatalog.isPreset("INVALID", "ADMIN"));

        var activeSupplier = new SupplierScope("sup_1", "mer_1", "源头工厂", "ACTIVE");
        var disabledSupplier = new SupplierScope("sup_2", "mer_1", "停用工厂", "DISABLED");
        assertTrue(activeSupplier.isActive());
        assertFalse(disabledSupplier.isActive());

        var merchantScope = new MerchantScope("mer_1", "示例店", "ACTIVE", false, Set.of("CATALOG"),
                Set.of("merchant.order.read"), 1L);
        var context = new AccessContext("usr_1", "alice", false, Set.of("FINANCE"),
                Set.of("platform.payment.verify"), 1L,
                Map.of("mer_1", merchantScope),
                Map.of("sup_1", activeSupplier, "sup_2", disabledSupplier));
        assertTrue(context.hasPermission(RoleScopeType.PLATFORM, "", "platform.payment.verify"));
        assertFalse(context.hasPermission(RoleScopeType.PLATFORM, "", "platform.role.manage"));
        assertTrue(context.hasPermission(RoleScopeType.MERCHANT, "mer_1", "merchant.order.read"));
        assertFalse(context.hasPermission(RoleScopeType.MERCHANT, "mer_2", "merchant.order.read"));
        assertFalse(context.hasPermission(null, "", "platform.payment.verify"));
        assertTrue(context.hasActiveSupplier("sup_1"));
        assertFalse(context.hasActiveSupplier("sup_2"));
        assertEquals(Set.of(WorkspaceType.BUYER, WorkspaceType.PLATFORM, WorkspaceType.MERCHANT,
                WorkspaceType.SUPPLIER), context.availableWorkspaces());
    }
}
