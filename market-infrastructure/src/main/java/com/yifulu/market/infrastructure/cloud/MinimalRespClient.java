package com.yifulu.market.infrastructure.cloud;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * 纯 JDK 17 原生 TCP RESP2 协议精简客户端（兼容阿里云 Tair 与 Redis）。
 *
 * <p>零第三方依赖，仅实现生产限流所需的最小命令帧编解码与会话初始化（{@code AUTH} / {@code SELECT} /
 * {@code PING} / {@code EVAL} / {@code INCR} / {@code PEXPIRE} / {@code PTTL}），
 * 且在配置摘要与异常消息中严禁暴露 Redis 访问密码。
 */
public final class MinimalRespClient {

    /** 单条 RESP 批量字符串最大安全字节上限（1 MiB），防止恶意响应导致 OOM。 */
    private static final int MAX_BULK_BYTES = 1024 * 1024;

    /** 单条 RESP 文本行最大安全字节上限（64 KiB），防止缺失 CRLF 的异常流引发 OOM。 */
    private static final int MAX_LINE_BYTES = 64 * 1024;

    /** 单条 RESP 数组最大安全元素数上限。 */
    private static final int MAX_ARRAY_ELEMENTS = 1024;

    /** Redis/Tair 端点连接配置（{@link #toString()} 彻底隐藏密码）。 */
    public record EndpointConfig(
            String host,
            int port,
            String password,
            int database,
            Duration connectTimeout,
            Duration readTimeout) {

        public EndpointConfig {
            if (host == null || host.isBlank()) {
                throw new IllegalArgumentException("Redis host 不能为空");
            }
            host = host.strip();
            if (port < 1 || port > 65535) {
                throw new IllegalArgumentException("Redis port 超出合法范围: " + port);
            }
            if (database < 0 || database > 15) {
                throw new IllegalArgumentException("Redis database 必须在 0 到 15 之间");
            }
            Objects.requireNonNull(connectTimeout, "connectTimeout");
            Objects.requireNonNull(readTimeout, "readTimeout");
            if (connectTimeout.isZero() || connectTimeout.isNegative()) {
                throw new IllegalArgumentException("connectTimeout 必须大于 0");
            }
            if (readTimeout.isZero() || readTimeout.isNegative()) {
                throw new IllegalArgumentException("readTimeout 必须大于 0");
            }
        }

        @Override
        public String toString() {
            return "EndpointConfig{"
                    + "host='" + host + '\''
                    + ", port=" + port
                    + ", password='***'"
                    + ", database=" + database
                    + ", connectTimeout=" + connectTimeout
                    + ", readTimeout=" + readTimeout
                    + '}';
        }
    }

    /** RESP2 通信与协议异常（绝不携带认证密码）。 */
    public static final class RespException extends RuntimeException {
        private final boolean serverError;

        public RespException(String message, boolean serverError) {
            super(message);
            this.serverError = serverError;
        }

        public RespException(String message, Throwable cause) {
            super(message, cause);
            this.serverError = false;
        }

        public boolean isServerError() {
            return serverError;
        }
    }

    /** 已完成鉴权与切库的单次 RESP2 连接会话。 */
    public interface RespSession {
        Object send(String... commandArgs) throws IOException;
    }

    /** 在单次已认证会话上执行组合命令的回调接口。 */
    @FunctionalInterface
    public interface SessionAction<T> {
        T execute(RespSession session) throws IOException;
    }

    private final EndpointConfig config;

    public MinimalRespClient(EndpointConfig config) {
        this.config = Objects.requireNonNull(config, "config");
    }

    public EndpointConfig config() {
        return config;
    }

    /** 建立短连接、执行可选 {@code AUTH}/{@code SELECT} 并发送单条命令。 */
    public Object execute(String... commandArgs) {
        return withSession(session -> session.send(commandArgs));
    }

    /** 在同一条已认证连接上执行一组命令，结束后自动关闭连接。 */
    public <T> T withSession(SessionAction<T> action) {
        Objects.requireNonNull(action, "action");
        try (Socket socket = openConnectedSocket()) {
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            BufferedOutputStream out = new BufferedOutputStream(socket.getOutputStream());
            RespSession session = args -> sendAndRead(out, in, args);
            initializeSession(session);
            return action.execute(session);
        } catch (RespException e) {
            throw sanitizeRespException(e);
        } catch (IOException e) {
            throw new RespException("Redis RESP2 通信失败: " + e.getClass().getSimpleName(), e);
        }
    }

    private RespException sanitizeRespException(RespException original) {
        String password = config.password();
        String message = original.getMessage();
        if (password == null || password.isEmpty() || message == null || !message.contains(password)) {
            return original;
        }
        return new RespException(message.replace(password, "***"), original.isServerError());
    }

    /** 发送 {@code PING} 探测连通与鉴权状态。 */
    public boolean ping() {
        try {
            Object reply = execute("PING");
            return "PONG".equalsIgnoreCase(String.valueOf(reply));
        } catch (RuntimeException e) {
            return false;
        }
    }

    private Socket openConnectedSocket() throws IOException {
        Socket socket = new Socket();
        socket.setTcpNoDelay(true);
        socket.setSoTimeout((int) Math.min(Integer.MAX_VALUE, config.readTimeout().toMillis()));
        socket.connect(
                new InetSocketAddress(config.host(), config.port()),
                (int) Math.min(Integer.MAX_VALUE, config.connectTimeout().toMillis()));
        return socket;
    }

    private void initializeSession(RespSession session) throws IOException {
        if (config.password() != null && !config.password().isEmpty()) {
            session.send("AUTH", config.password());
        }
        if (config.database() > 0) {
            session.send("SELECT", Integer.toString(config.database()));
        }
    }

    private static Object sendAndRead(
            BufferedOutputStream out,
            BufferedInputStream in,
            String... args) throws IOException {
        writeRespArray(out, args);
        out.flush();
        return readRespValue(in);
    }

    /** 将命令参数编码为标准 RESP2 Array 帧。 */
    static void writeRespArray(BufferedOutputStream out, String... args) throws IOException {
        if (args == null || args.length == 0) {
            throw new IllegalArgumentException("RESP 命令参数不能为空");
        }
        writeAscii(out, "*" + args.length + "\r\n");
        for (String arg : args) {
            byte[] payload = (arg == null ? "" : arg).getBytes(StandardCharsets.UTF_8);
            writeAscii(out, "$" + payload.length + "\r\n");
            out.write(payload);
            writeAscii(out, "\r\n");
        }
    }

    /** 读取并解码单条 RESP2 响应帧。 */
    static Object readRespValue(BufferedInputStream in) throws IOException {
        int prefix = in.read();
        if (prefix < 0) {
            throw new EOFException("RESP 连接被对端提前关闭");
        }
        return switch (prefix) {
            case '+' -> readLine(in);
            case '-' -> throw new RespException("Redis 服务端返回错误: " + readLine(in), true);
            case ':' -> Long.parseLong(readLine(in));
            case '$' -> readBulkString(in);
            case '*' -> readArray(in);
            default -> throw new RespException("未知的 RESP2 类型前缀字节: " + prefix, false);
        };
    }

    private static String readBulkString(BufferedInputStream in) throws IOException {
        int len = Integer.parseInt(readLine(in));
        if (len == -1) {
            return null;
        }
        if (len < 0 || len > MAX_BULK_BYTES) {
            throw new RespException("非法 RESP 批量字符串长度: " + len, false);
        }
        byte[] data = in.readNBytes(len);
        if (data.length != len) {
            throw new EOFException("RESP 批量字符串读取不完整");
        }
        consumeCrlf(in);
        return new String(data, StandardCharsets.UTF_8);
    }

    private static List<Object> readArray(BufferedInputStream in) throws IOException {
        int count = Integer.parseInt(readLine(in));
        if (count == -1) {
            return null;
        }
        if (count < 0 || count > MAX_ARRAY_ELEMENTS) {
            throw new RespException("非法 RESP 数组长度: " + count, false);
        }
        List<Object> items = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            items.add(readRespValue(in));
        }
        return items;
    }

    private static String readLine(BufferedInputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(64);
        int prev = -1;
        while (true) {
            int cur = in.read();
            if (cur < 0) {
                throw new EOFException("读取 RESP 行结束符前连接关闭");
            }
            if (prev == '\r' && cur == '\n') {
                byte[] all = buffer.toByteArray();
                return new String(all, 0, all.length - 1, StandardCharsets.UTF_8);
            }
            if (buffer.size() >= MAX_LINE_BYTES) {
                throw new RespException("RESP 响应单行长度超过安全上限", false);
            }
            buffer.write(cur);
            prev = cur;
        }
    }

    private static void consumeCrlf(BufferedInputStream in) throws IOException {
        int cr = in.read();
        int lf = in.read();
        if (cr != '\r' || lf != '\n') {
            throw new RespException("RESP 帧尾缺失 CRLF", false);
        }
    }

    private static void writeAscii(BufferedOutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.US_ASCII));
    }
}
