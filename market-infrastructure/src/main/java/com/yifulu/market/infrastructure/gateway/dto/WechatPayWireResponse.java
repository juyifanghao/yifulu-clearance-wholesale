package com.yifulu.market.infrastructure.gateway.dto;

import java.util.Map;

public record WechatPayWireResponse(int status, Map<String, String> headers, String body) {}
