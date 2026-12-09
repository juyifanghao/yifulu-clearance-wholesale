package com.yifulu.market.api.dto;

/** 退出登录响应（对应 {@code POST /api/auth/logout}）。 */
public record LogoutResponseDTO(boolean loggedOut) implements HttpData {}
