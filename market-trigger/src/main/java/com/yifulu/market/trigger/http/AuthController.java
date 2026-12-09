package com.yifulu.market.trigger.http;

import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 账号注册、登录、微信登录与会话登出控制器。 */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final ApiRouter router;
    private final SpringHttpAdapter adapter;

    public AuthController(ApiRouter router, SpringHttpAdapter adapter) {
        this.router = router;
        this.adapter = adapter;
    }

    @PostMapping("/register")
    public ResponseEntity<byte[]> register(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::register);
    }

    @PostMapping("/login")
    public ResponseEntity<byte[]> login(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::login);
    }

    @PostMapping("/wechat")
    public ResponseEntity<byte[]> wechatLogin(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::wechatLogin);
    }

    @PostMapping("/logout")
    public ResponseEntity<byte[]> logout(HttpServletRequest request) throws IOException {
        return adapter.executePublic(request, router::logout);
    }
}
