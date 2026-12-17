package com.thewronghand.thebooth;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.function.LongConsumer;
import java.util.regex.Pattern;

/**
 * QR에 적힌 주소를 차례로 불러 연습 파일 하나를 받는다. 200 응답 하나만 알아듣는 작은 HTTP 요청이라 리다이렉트나 다른 주소로
 * 옮겨 갈 길이 없다. 크기와 sha256이 QR과 같을 때만 파일이 남고, 그때 confirm으로 PC에 다 받았다고 알린다.
 */
final class TicketDownload {

    /** 그 주소로 나갈, 아직 연결하지 않은 소켓을 만든다. */
    interface Sockets {
        Socket to(InetAddress address) throws IOException;
    }

    private static final int CONNECT_TIMEOUT_MS = 4_000;
    private static final int SPARE_CONNECT_TIMEOUT_MS = 2_500;
    private static final int ANSWER_TIMEOUT_MS = 5_000;
    private static final int BODY_TIMEOUT_MS = 15_000;
    private static final int MAX_HEAD_BYTES = 8 * 1024;
    private static final Pattern OK = Pattern.compile("HTTP/1\\.[01] 200(?: .*)?");

    private final PhoneTicket ticket;
    private final Sockets sockets;
    private final LongConsumer progress;
    private Socket socket;
    private InetSocketAddress source;
    private boolean cancelled = false;

    TicketDownload(PhoneTicket ticket, Sockets sockets, LongConsumer progress) {
        this.ticket = ticket;
        this.sockets = sockets;
        this.progress = progress;
    }

    File run(SongStore store) throws IOException {
        try {
            File received = store.receive(new Checked(firstAnswer()), ticket.size);
            if (!isCancelled()) return received;
            store.discard(received.getName());
            throw new SongStore.Rejected("cancelled");
        } catch (IOException error) {
            if (isCancelled()) throw new SongStore.Rejected("cancelled");
            throw error;
        } finally {
            use(null);
        }
    }

    /** run이 파일을 돌려준 뒤에만 부른다. 알리지 못해도 받은 파일은 그대로 쓰고, PC에는 QR이 남는다. */
    void confirm() {
        try (Socket opened = sockets.to(source.getAddress())) {
            opened.connect(source, CONNECT_TIMEOUT_MS);
            opened.setSoTimeout(ANSWER_TIMEOUT_MS);
            opened.getOutputStream().write(request("POST", source));
            head(opened.getInputStream());
        } catch (IOException ignored) {
            // 받은 파일에는 영향이 없다.
        }
    }

    synchronized void cancel() {
        cancelled = true;
        close(socket);
    }

    private synchronized boolean isCancelled() {
        return cancelled;
    }

    private InputStream firstAnswer() throws IOException {
        String problem = "unreachable";
        for (InetSocketAddress host : ticket.hosts) {
            try {
                Socket opened = sockets.to(host.getAddress());
                use(opened);
                // 거부한 기기가 그 PC라는 보장은 없어 남은 주소도 본다. 이미 쓴 QR일 때가 많아 짧게 기다리되,
                // 패킷 하나를 잃어도 닿도록 TCP 첫 재전송(보통 1초 뒤)보다는 길게 둔다.
                opened.connect(host, problem.equals("unreachable") ? CONNECT_TIMEOUT_MS : SPARE_CONNECT_TIMEOUT_MS);
                opened.setSoTimeout(ANSWER_TIMEOUT_MS);
                opened.getOutputStream().write(request("GET", host));
                InputStream body = new BufferedInputStream(opened.getInputStream(), 64 * 1024);
                String[] head = head(body);
                if (!OK.matcher(head[0]).matches()) {
                    if (problem.equals("unreachable")) problem = "expired";
                    continue;
                }
                if (length(head) == ticket.size) {
                    opened.setSoTimeout(BODY_TIMEOUT_MS);
                    source = host;
                    return body;
                }
                problem = "damaged";
            } catch (IOException error) {
                if (isCancelled()) throw error;
                if (problem.equals("unreachable") && isRefused(error)) problem = "expired";
            }
        }
        throw new SongStore.Rejected(problem);
    }

    /** 기기에는 닿았는데 그 포트가 닫혀 있다. 망에 닿지 못한 것도 ConnectException이라 이유까지 본다. */
    private static boolean isRefused(IOException error) {
        return error instanceof ConnectException && String.valueOf(error.getMessage()).toLowerCase(Locale.ROOT).contains("refused");
    }

    /** 앞에 쓰던 소켓을 닫고 바꾼다. 이미 취소했으면 새 소켓도 바로 닫아 연결이 실패하게 한다. */
    private synchronized void use(Socket next) {
        close(socket);
        socket = next;
        if (cancelled) close(socket);
    }

    private byte[] request(String method, InetSocketAddress host) {
        String name = host.getAddress().getHostAddress() + ":" + host.getPort();
        return (method + " /" + ticket.token + " HTTP/1.1\r\nHost: " + name + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII);
    }

    private static String[] head(InputStream source) throws IOException {
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int next = source.read();
            if (next == -1 || head.size() == MAX_HEAD_BYTES) throw new IOException("응답을 알 수 없습니다.");
            head.write(next);
            matched = next == "\r\n\r\n".charAt(matched) ? matched + 1 : next == '\r' ? 1 : 0;
        }
        String[] lines = head.toString("US-ASCII").split("\r\n");
        if (lines.length == 0) throw new IOException("응답을 알 수 없습니다.");
        return lines;
    }

    private static long length(String[] head) {
        for (String line : head) {
            if (!line.toLowerCase(Locale.ROOT).startsWith("content-length:")) continue;
            try {
                return Long.parseLong(line.substring(line.indexOf(':') + 1).trim());
            } catch (NumberFormatException error) {
                return -1;
            }
        }
        return -1;
    }

    private static void close(Socket socket) {
        try {
            if (socket != null) socket.close();
        } catch (IOException ignored) {
            // 닫다가 난 오류로는 할 일이 없다.
        }
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    /** QR에 적힌 크기만큼만 읽는다. 모자라면 끊긴 것이고, 다 읽은 뒤 해시가 다르면 손상된 것이다. */
    private final class Checked extends InputStream {

        private final InputStream source;
        private final MessageDigest digest = sha256();
        private long read = 0;

        Checked(InputStream source) {
            this.source = source;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) == -1 ? -1 : one[0] & 0xff;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (read == ticket.size) return -1;
            int count = fromNetwork(buffer, offset, (int) Math.min(length, ticket.size - read));
            digest.update(buffer, offset, count);
            read += count;
            if (read == ticket.size && !MessageDigest.isEqual(digest.digest(), ticket.sha256)) throw new SongStore.Rejected("damaged");
            progress.accept(read);
            return count;
        }

        private int fromNetwork(byte[] buffer, int offset, int length) throws IOException {
            int count;
            try {
                count = source.read(buffer, offset, length);
            } catch (IOException error) {
                throw new SongStore.Rejected("interrupted");
            }
            if (count == -1) throw new SongStore.Rejected("interrupted");
            return count;
        }
    }
}
