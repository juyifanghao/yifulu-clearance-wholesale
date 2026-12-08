package com.yifulu.market.app.cloud;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 轻量级纯 JDK 本地 TCP RESP2 Redis 仿真服务端（支持 {@code AUTH}/{@code SELECT}/{@code PING}/{@code EVAL}/{@code INCR}/{@code PEXPIRE}/{@code PTTL}）。
 */
final class LocalRespSimulatorServer implements AutoCloseable {

    private final ServerSocket serverSocket;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final String requiredPassword;
    private final AtomicBoolean running = new AtomicBoolean(true);
    private final AtomicBoolean rejectEvalAsUnknown = new AtomicBoolean(false);
    private final ConcurrentHashMap<String, CounterEntry> store = new ConcurrentHashMap<>();
    private final CopyOnWriteArrayList<String> receivedCommands = new CopyOnWriteArrayList<>();

    private static final class CounterEntry {
        long value;
        long expireAtMillis;
    }

    LocalRespSimulatorServer(String requiredPassword) throws IOException {
        this.requiredPassword = requiredPassword;
        this.serverSocket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        this.executor.submit(this::acceptLoop);
    }

    int port() {
        return serverSocket.getLocalPort();
    }

    void setRejectEvalAsUnknown(boolean reject) {
        rejectEvalAsUnknown.set(reject);
    }

    List<String> receivedCommands() {
        return List.copyOf(receivedCommands);
    }

    @Override
    public void close() throws IOException {
        running.set(false);
        serverSocket.close();
        executor.shutdownNow();
    }

    private void acceptLoop() {
        while (running.get()) {
            try {
                Socket client = serverSocket.accept();
                executor.submit(() -> handleClient(client));
            } catch (IOException ignored) {
                if (!running.get()) {
                    return;
                }
            }
        }
    }

    private void handleClient(Socket socket) {
        try (socket) {
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            BufferedOutputStream out = new BufferedOutputStream(socket.getOutputStream());
            boolean authenticated = requiredPassword == null || requiredPassword.isEmpty();
            int selectedDb = 0;

            while (running.get()) {
                List<String> args = readRespArray(in);
                if (args == null || args.isEmpty()) {
                    return;
                }
                String cmd = args.get(0).toUpperCase(Locale.ROOT);
                receivedCommands.add(cmd);

                if ("AUTH".equals(cmd)) {
                    if (args.size() >= 2 && args.get(1).equals(requiredPassword)) {
                        authenticated = true;
                        writeAscii(out, "+OK\r\n");
                    } else {
                        writeAscii(out, "-WRONGPASS invalid username-password pair\r\n");
                    }
                    out.flush();
                    continue;
                }
                if (!authenticated) {
                    writeAscii(out, "-NOAUTH Authentication required.\r\n");
                    out.flush();
                    continue;
                }
                selectedDb = dispatchCommand(cmd, args, selectedDb, out);
                out.flush();
            }
        } catch (IOException ignored) {
            // 客户端正常断开
        }
    }

    private int dispatchCommand(
            String cmd,
            List<String> args,
            int selectedDb,
            BufferedOutputStream out) throws IOException {
        switch (cmd) {
            case "PING" -> writeAscii(out, "+PONG\r\n");
            case "SELECT" -> {
                int db = Integer.parseInt(args.get(1));
                writeAscii(out, "+OK\r\n");
                return db;
            }
            case "EVAL" -> handleEval(args, selectedDb, out);
            case "INCR" -> handleIncr(selectedDb + ":" + args.get(1), out);
            case "PEXPIRE" -> handlePexpire(selectedDb + ":" + args.get(1), Long.parseLong(args.get(2)), out);
            case "PTTL" -> handlePttl(selectedDb + ":" + args.get(1), out);
            default -> writeAscii(out, "-ERR unknown command '" + cmd + "'\r\n");
        }
        return selectedDb;
    }

    private void handleEval(List<String> args, int selectedDb, BufferedOutputStream out) throws IOException {
        if (rejectEvalAsUnknown.get()) {
            writeAscii(out, "-ERR unknown command 'EVAL'\r\n");
            return;
        }
        String key = selectedDb + ":" + args.get(3);
        long windowMs = Long.parseLong(args.get(4));
        long now = System.currentTimeMillis();
        long[] result = new long[2];
        store.compute(key, (k, entry) -> {
            CounterEntry target = (entry == null || (entry.expireAtMillis > 0 && entry.expireAtMillis <= now))
                    ? new CounterEntry()
                    : entry;
            target.value++;
            if (target.value == 1L || target.expireAtMillis <= now) {
                target.expireAtMillis = now + windowMs;
            }
            result[0] = target.value;
            result[1] = Math.max(1L, target.expireAtMillis - now);
            return target;
        });
        writeAscii(out, "*2\r\n:" + result[0] + "\r\n:" + result[1] + "\r\n");
    }

    private void handleIncr(String key, BufferedOutputStream out) throws IOException {
        long now = System.currentTimeMillis();
        long[] val = new long[1];
        store.compute(key, (k, entry) -> {
            CounterEntry target = (entry == null || (entry.expireAtMillis > 0 && entry.expireAtMillis <= now))
                    ? new CounterEntry()
                    : entry;
            target.value++;
            val[0] = target.value;
            return target;
        });
        writeAscii(out, ":" + val[0] + "\r\n");
    }

    private void handlePexpire(String key, long ttlMs, BufferedOutputStream out) throws IOException {
        long now = System.currentTimeMillis();
        store.computeIfPresent(key, (k, entry) -> {
            entry.expireAtMillis = now + ttlMs;
            return entry;
        });
        writeAscii(out, ":1\r\n");
    }

    private void handlePttl(String key, BufferedOutputStream out) throws IOException {
        long now = System.currentTimeMillis();
        CounterEntry entry = store.get(key);
        if (entry == null || entry.expireAtMillis <= 0L) {
            writeAscii(out, ":-1\r\n");
            return;
        }
        long remaining = entry.expireAtMillis - now;
        writeAscii(out, ":" + (remaining > 0L ? remaining : -2L) + "\r\n");
    }

    private static List<String> readRespArray(BufferedInputStream in) throws IOException {
        int prefix = in.read();
        if (prefix < 0) {
            return null;
        }
        if (prefix != '*') {
            throw new IOException("Expected RESP array prefix '*', got " + prefix);
        }
        int count = Integer.parseInt(readLine(in));
        List<String> args = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            int bulkPrefix = in.read();
            if (bulkPrefix != '$') {
                throw new IOException("Expected RESP bulk prefix '$', got " + bulkPrefix);
            }
            int len = Integer.parseInt(readLine(in));
            byte[] payload = in.readNBytes(len);
            if (payload.length != len) {
                throw new EOFException("Unexpected EOF in bulk string");
            }
            in.read();
            in.read();
            args.add(new String(payload, StandardCharsets.UTF_8));
        }
        return args;
    }

    private static String readLine(BufferedInputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(32);
        int prev = -1;
        while (true) {
            int cur = in.read();
            if (cur < 0) {
                throw new EOFException();
            }
            if (prev == '\r' && cur == '\n') {
                byte[] bytes = buf.toByteArray();
                return new String(bytes, 0, bytes.length - 1, StandardCharsets.UTF_8);
            }
            buf.write(cur);
            prev = cur;
        }
    }

    private static void writeAscii(BufferedOutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.US_ASCII));
    }
}
