package com.thewronghand.thebooth;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import org.json.JSONObject;
import org.junit.Test;

public class PhoneTicketTest {

    private static final long MAX = 1024L * 1024 * 1024;
    private static final String HASH = "A".repeat(43);
    private static final String TOKEN = "t".repeat(32);

    private static String ticket(Object version, Object size, String hash, String token, String... hosts) {
        return "thebooth://send/" + version + "/" + size + "/" + hash + "/" + token + "/" + String.join("/", hosts);
    }

    private static String problem(String text) {
        return assertThrows(text, SongStore.Rejected.class, () -> PhoneTicket.parse(text, MAX)).problem;
    }

    @Test
    public void PC_앱이_적은_QR을_그대로_읽는다() throws Exception {
        JSONObject written = new JSONObject(new String(Files.readAllBytes(Paths.get("../../tests/fixtures/phoneTicket.json")), StandardCharsets.UTF_8));
        PhoneTicket ticket = PhoneTicket.parse(written.getString("text"), MAX);
        assertEquals(written.getLong("size"), ticket.size);
        assertEquals(written.getString("token"), ticket.token);
        byte[] counting = new byte[32];
        for (int index = 0; index < 32; index++) counting[index] = (byte) index;
        assertArrayEquals(counting, ticket.sha256);
        assertEquals(2, ticket.hosts.size());
        assertEquals(new InetSocketAddress(InetAddress.getByName("192.168.0.12"), 54321), ticket.hosts.get(0));
        assertEquals(new InetSocketAddress(InetAddress.getByName("10.0.0.5"), 49152), ticket.hosts.get(1));
    }

    @Test
    public void 사설_IPv4가_아닌_주소가_하나라도_있으면_받지_않는다() throws Exception {
        for (String host : new String[] { "10.0.0.1", "172.16.0.1", "172.31.255.1", "192.168.1.1" }) {
            assertEquals(1, PhoneTicket.parse(ticket(1, 10, HASH, TOKEN, host + ":5000"), MAX).hosts.size());
        }
        for (String host : new String[] { "8.8.8.8", "127.0.0.1", "0.0.0.0", "169.254.1.1", "172.15.0.1", "172.32.0.1", "192.169.0.1", "100.64.0.1", "224.0.0.1", "255.255.255.255" }) {
            assertEquals("foreign", problem(ticket(1, 10, HASH, TOKEN, host + ":5000")));
            assertEquals("foreign", problem(ticket(1, 10, HASH, TOKEN, "192.168.0.2:5000", host + ":5000")));
        }
    }

    @Test
    public void 이_앱이_만든_형식이_아니면_받지_않는다() {
        String host = "192.168.0.2:5000";
        for (String text : new String[] {
            null, "", "https://example.com", "http://192.168.0.2:5000/a", "thebooth://send", "thebooth://send/1", "thebooth://other/1/a", "theboothsend/1/a", " " + ticket(1, 10, HASH, TOKEN, host), ticket(1, 10, HASH, TOKEN, host) + "\n",
            ticket(0, 10, HASH, TOKEN, host), ticket(1, 0, HASH, TOKEN, host), ticket(1, -1, HASH, TOKEN, host), ticket(1, 10, HASH.substring(1), TOKEN, host), ticket(1, 10, HASH, "짧음", host),
            ticket(1, 10, HASH, "t".repeat(21), host), ticket(1, 10, HASH, TOKEN), ticket(1, 10, HASH, TOKEN, "example.com:5000"), ticket(1, 10, HASH, TOKEN, "192.168.0.2"), ticket(1, 10, HASH, TOKEN, "192.168.0.2:80"),
            ticket(1, 10, HASH, TOKEN, "192.168.0.2:70000"), ticket(1, 10, HASH, TOKEN, "192.168.0.256:5000"), ticket(1, 10, HASH, TOKEN, "192.168.000.2:5000"), ticket(1, 10, HASH, TOKEN, "192.168.0:5000"),
            ticket(1, 10, HASH, TOKEN, "user@192.168.0.2:5000"), ticket(1, 10, HASH, TOKEN + "\r\nX: 1", host)
        }) assertEquals("foreign", problem(text));
    }

    @Test
    public void 새_형식과_너무_큰_파일은_따로_알린다() {
        assertEquals("newer", problem("thebooth://send/2/무엇이든"));
        assertEquals("large", problem(ticket(1, MAX + 1, HASH, TOKEN, "192.168.0.2:5000")));
    }

    @Test
    public void 같은_망인지_본다() throws Exception {
        InetAddress own = InetAddress.getByName("192.168.0.17");
        assertTrue(PhoneTicket.sameSubnet(own, 24, InetAddress.getByName("192.168.0.200")));
        assertFalse(PhoneTicket.sameSubnet(own, 24, InetAddress.getByName("192.168.1.200")));
        assertTrue(PhoneTicket.sameSubnet(own, 23, InetAddress.getByName("192.168.1.200")));
        assertFalse(PhoneTicket.sameSubnet(InetAddress.getByName("fe80::1"), 0, InetAddress.getByName("192.168.0.200")));
    }
}
