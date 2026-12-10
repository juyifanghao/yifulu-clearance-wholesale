package com.yifulu.market.cases;

import com.yifulu.market.cases.operations.CommandReceiptQueryService;
import com.yifulu.market.cases.shared.CommandId;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * 锁定 {@link CommandReceiptQueryService} 内部状态枚举线协议名称逐字等价与遗留魔法串清零。
 */
class CommandReceiptQueryServiceTest {
    @Test
    void receiptAndQuoteStatusEnumsMatchWireStringsVerbatim() {
        assertEquals(
                List.of("COMMITTED", "NOT_FOUND"),
                Stream.of(CommandReceiptQueryService.ReceiptStatus.values())
                        .map(Enum::name)
                        .toList());
        assertEquals(
                List.of("ACTIVE", "CLAIMED", "EXPIRED_UNCLAIMED", "UNKNOWN"),
                Stream.of(CommandReceiptQueryService.QuoteStatus.values())
                        .map(Enum::name)
                        .toList());
        assertEquals("ADMIN", PermissionCatalog.ROLE_ADMIN);
        assertEquals("order.place", CommandId.ORDER_PLACE.requireHttpName());
    }

    @Test
    void commandReceiptQueryServiceContainsZeroLegacyAdminOrOrderPlaceLiterals() throws IOException {
        Path repoRoot = Path.of("").toAbsolutePath();
        while (repoRoot != null && !Files.exists(repoRoot.resolve("market-case/pom.xml"))) {
            repoRoot = repoRoot.getParent();
        }
        assertNotNull(repoRoot);
        String source = Files.readString(repoRoot.resolve(
                "market-case/src/main/java/com/yifulu/market/cases/operations/CommandReceiptQueryService.java"));
        String withoutComments = source.replaceAll("(?s)/\\*.*?\\*/", " ").replaceAll("(?m)//.*$", "");
        assertFalse(withoutComments.contains("\"ADMIN\""), "Use PermissionCatalog.ROLE_ADMIN");
        assertFalse(withoutComments.contains("\"order.place\""), "Use CommandId.ORDER_PLACE.requireHttpName()");
    }
}
