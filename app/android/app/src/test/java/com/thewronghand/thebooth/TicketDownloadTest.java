package com.thewronghand.thebooth;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** 시험 서버는 127.0.0.1에만 열고, QR에 적힌 사설 주소로 가는 연결을 그리로 돌린다. */
public class TicketDownloadTest {

    private static final long MAX = 64L * 1024 * 1024;
    private static final int NO_ROUTE = 1024;
    private static final int NO_ANSWER = 1025;
    private static final String TOKEN = "t".repeat(32);

    private interface Answer {
        void to(Socket client, OutputStream output) throws Exception;
    }

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private final List<ServerSocket> servers = new ArrayList<>();
    private final List<String> requests = Collections.synchronizedList(new ArrayList<>());
    private final List<Long> progress = Collections.synchronizedList(new ArrayList<>());
    private final List<Integer> timeouts = new ArrayList<>();
    private final byte[] song = new byte[2 * 1024 * 1024];
    private SongStore store;
    private File incoming;

    @Before
    public void prepare() {
        new Random(7).nextBytes(song);
        System.arraycopy(new byte[] { 'P', 'K', 3, 4 }, 0, song, 0, 4);
        incoming = new File(folder.getRoot(), "incoming");
        store = new SongStore(new File(folder.getRoot(), "songs"), incoming, MAX);
    }

    @After
    public void close() throws IOException {
        for (ServerSocket server : servers) server.close();
    }

    private int serve(Answer answer) throws IOException {
        ServerSocket server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        servers.add(server);
        Thread thread = new Thread(() -> {
            while (true) {
                try (Socket client = server.accept()) {
                    BufferedReader reader = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                    StringBuilder request = new StringBuilder();
                    for (String line = reader.readLine(); line != null && !line.isEmpty(); line = reader.readLine()) request.append(line).append('\n');
                    requests.add(request.toString());
                    answer.to(client, client.getOutputStream());
                } catch (Exception error) {
                    if (server.isClosed()) return;
                }
            }
        });
        thread.setDaemon(true);
        thread.start();
        return server.getLocalPort();
    }

    private int closedPort() throws IOException {
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            return server.getLocalPort();
        }
    }

    private static void head(OutputStream output, String status, String... headers) throws IOException {
        output.write(("HTTP/1.1 " + status + "\r\n" + String.join("\r\n", headers) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
    }

    private Answer whole() {
        return (client, output) -> {
            head(output, "200 OK", "content-length: " + song.length);
            output.write(song);
        };
    }

    private TicketDownload download(int... ports) throws Exception {
        String hash = Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(song));
        StringBuilder text = new StringBuilder("thebooth://send/1/" + song.length + "/" + hash + "/" + TOKEN);
        for (int port : ports) text.append("/192.168.0.2:").append(port);
        return new TicketDownload(PhoneTicket.parse(text.toString(), MAX), (address) -> new Socket() {
            @Override
            public void connect(SocketAddress target, int timeout) throws IOException {
                timeouts.add(timeout);
                int port = ((InetSocketAddress) target).getPort();
                if (port == NO_ROUTE) throw new ConnectException("connect failed: ENETUNREACH (Network is unreachable)");
                if (port == NO_ANSWER) throw new SocketTimeoutException("failed to connect after " + timeout + "ms");
                super.connect(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), timeout);
            }
        }, progress::add);
    }

    private String problem(TicketDownload download) {
        String problem = assertThrows(SongStore.Rejected.class, () -> download.run(store)).problem;
        String[] left = incoming.list();
        assertEquals("쓰다 만 파일이 남음: " + Arrays.toString(left), 0, left == null ? 0 : left.length);
        return problem;
    }

    @Test
    public void 받은_파일을_등록_전_자리에_둔다() throws Exception {
        int port = serve(whole());
        File received = download(port).run(store);
        assertArrayEquals(song, Files.readAllBytes(received.toPath()));
        assertEquals(incoming, received.getParentFile());
        assertEquals("GET /" + TOKEN + " HTTP/1.1\nHost: 192.168.0.2:" + port + "\nContent-Length: 0\nConnection: close\n", requests.get(0));
        assertEquals(song.length, (long) progress.get(progress.size() - 1));
    }

    @Test
    public void 안_되는_주소는_건너뛰고_다음_주소를_쓴다() throws Exception {
        int other = serve((client, output) -> head(output, "404 Not Found", "Content-Length: 0"));
        int silent = serve((client, output) -> {});
        assertEquals(song.length, download(closedPort(), other, silent, serve(whole())).run(store).length());
    }

    @Test
    public void 연결되지_않음과_닫힌_QR을_나눠_알린다() throws Exception {
        assertEquals("unreachable", problem(download(NO_ROUTE, NO_ANSWER)));
        assertEquals("expired", problem(download(closedPort(), NO_ANSWER)));
        assertEquals("expired", problem(download(NO_ANSWER, closedPort())));
        assertEquals("expired", problem(download(closedPort(), serve((client, output) -> head(output, "404 Not Found", "Content-Length: 0")))));
    }

    @Test
    public void 거부한_주소가_있어도_다른_주소에서_받고_남은_주소는_짧게만_기다린다() throws Exception {
        assertEquals(song.length, download(closedPort(), NO_ANSWER, serve(whole())).run(store).length());
        assertEquals(List.of(4_000, 1_000, 1_000), timeouts);
    }

    @Test
    public void 리다이렉트를_따라가지_않는다() throws Exception {
        int target = serve(whole());
        int port = serve((client, output) -> head(output, "302 Found", "Location: http://127.0.0.1:" + target + "/" + TOKEN, "Content-Length: " + song.length));
        assertEquals("expired", problem(download(port)));
        assertEquals(1, requests.size());
    }

    @Test
    public void 크기나_해시가_QR과_다르면_버린다() throws Exception {
        assertEquals("damaged", problem(download(serve((client, output) -> head(output, "200 OK", "Content-Length: " + (song.length + 1))))));
        assertEquals("damaged", problem(download(serve((client, output) -> head(output, "200 OK")))));
        byte[] changed = song.clone();
        changed[changed.length - 1] ^= 1;
        assertEquals("damaged", problem(download(serve((client, output) -> {
            head(output, "200 OK", "Content-Length: " + changed.length);
            output.write(changed);
        }))));
    }

    @Test
    public void 적힌_크기보다_더_보내도_그만큼만_읽는다() throws Exception {
        File received = download(serve((client, output) -> {
            head(output, "200 OK", "Content-Length: " + song.length);
            output.write(song);
            output.write(song);
        })).run(store);
        assertEquals(song.length, received.length());
    }

    @Test
    public void 중간에_끊기면_지운다() throws Exception {
        assertEquals("interrupted", problem(download(serve((client, output) -> {
            head(output, "200 OK", "Content-Length: " + song.length);
            output.write(song, 0, song.length / 2);
        }))));
        assertTrue(progress.get(progress.size() - 1) > 0);
    }

    @Test
    public void 빈_머리말은_알_수_없는_응답으로_보고_다음_주소를_쓴다() throws Exception {
        Answer empty = (client, output) -> output.write("\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        assertEquals("unreachable", problem(download(serve(empty))));
        assertEquals(song.length, download(serve(empty), serve(whole())).run(store).length());
    }

    @Test
    public void 다_받은_뒤에만_받은_주소로_알린다() throws Exception {
        int port = serve(whole());
        TicketDownload download = download(closedPort(), port);
        download.run(store);
        assertEquals(1, requests.size());
        // 화면이 닫히며 온 취소가 알림을 막지 않는다.
        download.cancel();
        download.confirm();
        assertEquals("POST /" + TOKEN + " HTTP/1.1\nHost: 192.168.0.2:" + port + "\nContent-Length: 0\nConnection: close\n", requests.get(1));
    }

    @Test
    public void 알리지_못해도_받은_파일은_남는다() throws Exception {
        TicketDownload download = download(serve(whole()));
        File received = download.run(store);
        for (ServerSocket server : servers) server.close();
        download.confirm();
        assertArrayEquals(song, Files.readAllBytes(received.toPath()));
    }

    @Test
    public void 끝없는_머리말은_읽다_만다() throws Exception {
        assertEquals("unreachable", problem(download(serve((client, output) -> output.write(new byte[64 * 1024])))));
    }

    @Test
    public void 받다가_취소하면_바로_멈추고_지운다() throws Exception {
        CountDownLatch half = new CountDownLatch(1);
        TicketDownload download = download(serve((client, output) -> {
            head(output, "200 OK", "Content-Length: " + song.length);
            output.write(song, 0, song.length / 2);
            output.flush();
            half.countDown();
            Thread.sleep(10_000);
        }));
        new Thread(() -> {
            try {
                half.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
                // 바로 취소한다.
            }
            download.cancel();
        }).start();
        long started = System.nanoTime();
        assertEquals("cancelled", problem(download));
        assertTrue(System.nanoTime() - started < 3_000_000_000L);
    }

    @Test
    public void 시작하기_전에_취소해도_받지_않는다() throws Exception {
        TicketDownload download = download(serve(whole()));
        download.cancel();
        assertEquals("cancelled", problem(download));
        assertNotEquals(1, requests.size());
    }
}
