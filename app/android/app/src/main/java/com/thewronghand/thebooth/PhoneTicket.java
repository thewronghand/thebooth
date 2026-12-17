package com.thewronghand.thebooth;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** PC 앱이 QR에 적은 링크. 폰 기본 카메라로 찍어도 이 앱이 열린다. 쓰는 쪽은 app/src/shared/phoneSend.ts다. 사설 IPv4가 아닌 주소가 하나라도 있으면 받지 않는다. */
final class PhoneTicket {

    static final String SCHEME = "thebooth";

    private static final Pattern ANY_VERSION = Pattern.compile("thebooth://send/(\\d{1,4})/.*", Pattern.DOTALL);
    private static final Pattern VERSION_1 = Pattern.compile(
        "thebooth://send/1/(\\d{1,12})/([A-Za-z0-9_-]{43})/([A-Za-z0-9_-]{22,64})((?:/[0-9.]{7,15}:\\d{4,5}){1,8})"
    );
    private static final Pattern OCTET = Pattern.compile("0|[1-9]\\d{0,2}");
    private static final int MIN_PORT = 1024;
    private static final int MAX_PORT = 65535;

    final long size;
    final byte[] sha256;
    final String token;
    final List<InetSocketAddress> hosts;

    private PhoneTicket(long size, byte[] sha256, String token, List<InetSocketAddress> hosts) {
        this.size = size;
        this.sha256 = sha256;
        this.token = token;
        this.hosts = hosts;
    }

    static PhoneTicket parse(String text, long maxBytes) throws IOException {
        Matcher any = ANY_VERSION.matcher(text == null ? "" : text);
        if (!any.matches()) throw new SongStore.Rejected("foreign");
        if (Integer.parseInt(any.group(1)) > 1) throw new SongStore.Rejected("newer");
        Matcher found = VERSION_1.matcher(text);
        if (!found.matches()) throw new SongStore.Rejected("foreign");
        long size = Long.parseLong(found.group(1));
        if (size == 0) throw new SongStore.Rejected("foreign");
        if (size > maxBytes) throw new SongStore.Rejected("large");
        List<InetSocketAddress> hosts = new ArrayList<>();
        for (String host : found.group(4).substring(1).split("/")) hosts.add(privateHost(host));
        return new PhoneTicket(size, Base64.getUrlDecoder().decode(found.group(2)), found.group(3), hosts);
    }

    private static InetSocketAddress privateHost(String host) throws IOException {
        int colon = host.indexOf(':');
        String[] parts = host.substring(0, colon).split("\\.", -1);
        int port = Integer.parseInt(host.substring(colon + 1));
        byte[] address = new byte[4];
        boolean valid = parts.length == 4 && port >= MIN_PORT && port <= MAX_PORT;
        for (int index = 0; valid && index < 4; index++) {
            valid = OCTET.matcher(parts[index]).matches() && Integer.parseInt(parts[index]) <= 255;
            if (valid) address[index] = (byte) Integer.parseInt(parts[index]);
        }
        // 127.0.0.1·169.254.x.x는 isSiteLocalAddress가 거짓이다. 참인 것은 10/8, 172.16/12, 192.168/16뿐이다.
        if (!valid || !InetAddress.getByAddress(address).isSiteLocalAddress()) throw new SongStore.Rejected("foreign");
        return new InetSocketAddress(InetAddress.getByAddress(address), port);
    }

    static boolean sameSubnet(InetAddress own, int prefix, InetAddress other) {
        byte[] left = own.getAddress();
        byte[] right = other.getAddress();
        if (left.length != right.length) return false;
        for (int bit = 0; bit < prefix; bit++) {
            if (((left[bit / 8] ^ right[bit / 8]) & (0x80 >> (bit % 8))) != 0) return false;
        }
        return true;
    }
}
