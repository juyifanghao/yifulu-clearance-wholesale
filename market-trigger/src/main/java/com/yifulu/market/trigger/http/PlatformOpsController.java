package com.yifulu.market.trigger.http;

import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 平台运维与敏感数据密钥轮转管理控制器（仅 ADMIN 可调用）。 */
@RestController
@RequestMapping("/api/admin")
public class PlatformOpsController {
    private final ApiRouter router;
    private final SpringHttpAdapter adapter;

    public PlatformOpsController(ApiRouter router, SpringHttpAdapter adapter) {
        this.router = router;
        this.adapter = adapter;
    }

    @PostMapping("/run-jobs")
    public ResponseEntity<byte[]> runJobs(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::adminRunJobs);
    }

    @GetMapping("/pii-encryption-status")
    public ResponseEntity<byte[]> piiEncryptionStatus(HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, router::adminPiiEncryptionStatus);
    }

    @PostMapping("/reencrypt-pii")
    public ResponseEntity<byte[]> reencryptPii(
            @RequestParam(required = false) String batchLimit, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request,
                (actor, ctx) -> router.adminReencryptPii(actor, batchLimit, ctx));
    }
}
