package com.yifulu.market.trigger.http;

import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 统一写命令入口控制器（映射全部已注册业务命令及幂等事务信封）。 */
@RestController
@RequestMapping("/api/commands")
public class CommandController {
    private final ApiRouter router;
    private final SpringHttpAdapter adapter;

    public CommandController(ApiRouter router, SpringHttpAdapter adapter) {
        this.router = router;
        this.adapter = adapter;
    }

    @PostMapping("/{commandName}")
    public ResponseEntity<byte[]> execute(
            @PathVariable String commandName, HttpServletRequest request) throws IOException {
        return adapter.executeAuthenticated(request, (actor, ctx) -> router.executeCommand(commandName, actor, ctx));
    }
}
