package com.thewronghand.thebooth;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class SongStoreTest {

    private static final int LIMIT = 200_000;
    private static final String FIRST = "a".repeat(32);
    private static final String SECOND = "b".repeat(32);

    @Rule
    public final TemporaryFolder root = new TemporaryFolder();

    private File songs;
    private File incoming;
    private SongStore store;

    @Before
    public void open() {
        songs = new File(root.getRoot(), "songs");
        incoming = new File(root.getRoot(), "incoming");
        store = new SongStore(songs, incoming, LIMIT);
    }

    @Test
    public void 같은_곡을_다시_저장하면_새_파일로_바뀌고_옛_파일은_없어진다() throws Exception {
        assertFalse(register(FIRST, "옛 판", zip(10)));
        assertFalse(register(SECOND, "다른 곡", zip(20)));
        assertTrue(register(FIRST, "새 판", zip(30)));

        assertEquals(List.of("다른 곡", "새 판"), titles());
        assertArrayEquals(zip(30), Files.readAllBytes(new File(song("새 판").getString("path")).toPath()));
        assertEquals(4, names(songs).size());
        assertEquals(List.of(), names(incoming));
    }

    @Test
    public void 지우면_기록과_파일이_함께_없어지고_다른_곡은_남는다() throws Exception {
        register(FIRST, "지울 곡", zip(10));
        register(SECOND, "남길 곡", zip(20));
        store.remove(FIRST);
        store.remove(FIRST);

        assertEquals(List.of("남길 곡"), titles());
        assertEquals(2, names(songs).size());
    }

    @Test
    public void 중단되어_남은_파일만_정리한다() throws Exception {
        register(FIRST, "온전한 곡", zip(10));
        write(new File(songs, "옮기다 만 파일.boothplay"), "PK");
        write(new File(songs, SECOND + ".json.part"), "{");
        store.receive(new ByteArrayInputStream(zip(5)), 0);
        store.clean();

        assertEquals(List.of("온전한 곡"), titles());
        assertEquals(2, names(songs).size());
        assertEquals(List.of(), names(incoming));
    }

    @Test
    public void 깨진_기록이_있어도_다른_곡은_보이고_정리할_때_함께_지운다() throws Exception {
        register(FIRST, "온전한 곡", zip(10));
        register(SECOND, "깨질 곡", zip(20));
        for (String broken : List.of("", "{\"id\":\"bb", "{}", "\0\0\0\0")) {
            write(recordOf(SECOND), broken);
            assertEquals(List.of("온전한 곡"), titles());
        }
        store.clean();

        assertEquals(List.of("온전한 곡"), titles());
        assertEquals(2, names(songs).size());
    }

    @Test
    public void 기록이_깨진_곡도_다시_등록하거나_지울_수_있다() throws Exception {
        register(FIRST, "깨질 곡", zip(10));
        write(recordOf(FIRST), "{\"id\":");
        register(FIRST, "다시 등록한 곡", zip(20));
        assertEquals(List.of("다시 등록한 곡"), titles());

        write(recordOf(FIRST), "{\"id\":");
        store.remove(FIRST);
        store.clean();
        assertEquals(List.of(), names(songs));
    }

    @Test
    public void 읽을_수_없는_기록이_있으면_곡_파일을_정리하지_않는다() throws Exception {
        register(FIRST, "온전한 곡", zip(10));
        Files.createDirectory(recordOf(SECOND).toPath());
        write(new File(songs, "주인을 모르는 파일.boothplay"), "PK");

        assertThrows(IOException.class, store::clean);
        assertEquals(4, names(songs).size());
        assertEquals(List.of("온전한 곡"), titles());
    }

    @Test
    public void 곡_폴더를_한_번_읽지_못해도_곡을_지우지_않는다() throws Exception {
        register(FIRST, "온전한 곡", zip(10));
        File flaky = new File(songs.getPath()) {
            private boolean failed;

            @Override
            public File[] listFiles() {
                if (failed) return super.listFiles();
                failed = true;
                return null;
            }
        };

        assertThrows(IOException.class, new SongStore(flaky, incoming, LIMIT)::clean);
        assertEquals(List.of("온전한 곡"), titles());
    }

    @Test
    public void 기록을_쓰지_못하면_새_파일만_지우고_이전_곡은_그대로_둔다() throws Exception {
        register(FIRST, "이전 판", zip(10));
        File blocked = new File(songs, FIRST + ".json.part");
        Files.createDirectory(blocked.toPath());

        assertThrows(IOException.class, () -> register(FIRST, "새 판", zip(30)));
        blocked.delete();
        assertEquals(List.of("이전 판"), titles());
        assertArrayEquals(zip(10), Files.readAllBytes(new File(song("이전 판").getString("path")).toPath()));
        assertEquals(2, names(songs).size());
    }

    @Test
    public void 크기가_상한을_넘는다고_하면_읽지_않고_거절한다() {
        InputStream unread = new InputStream() {
            @Override
            public int read() {
                throw new AssertionError("읽으면 안 된다");
            }
        };
        assertRejected("large", unread, LIMIT + 1);
    }

    @Test
    public void 크기를_속여도_상한에서_멈추고_쓰다_만_파일을_지운다() throws Exception {
        assertRejected("large", new ByteArrayInputStream(zip(LIMIT + 1)), 10);
        assertEquals(List.of(), names(incoming));
        assertEquals(LIMIT, store.receive(new ByteArrayInputStream(zip(LIMIT)), LIMIT).length());
    }

    @Test
    public void 압축_파일이_아니면_복사하지_않는다() {
        for (byte[] content : List.of(new byte[0], new byte[] { 'P', 'K' }, "연습 파일이 아닙니다".getBytes(StandardCharsets.UTF_8))) {
            assertRejected("other", new ByteArrayInputStream(content), content.length);
        }
        assertEquals(List.of(), names(incoming));
    }

    @Test
    public void 조금씩_주는_스트림도_그대로_복사한다() throws Exception {
        InputStream slow = new ByteArrayInputStream(zip(1000)) {
            @Override
            public synchronized int read(byte[] buffer, int offset, int length) {
                return super.read(buffer, offset, Math.min(length, 3));
            }
        };
        assertArrayEquals(zip(1000), Files.readAllBytes(store.receive(slow, 0).toPath()));
    }

    @Test
    public void 읽다가_끊기면_쓰다_만_파일을_지운다() {
        InputStream cut = new ByteArrayInputStream(zip(1000)) {
            private boolean started;

            @Override
            public synchronized int read(byte[] buffer, int offset, int length) {
                if (started) throw new IllegalStateException("끊김");
                started = true;
                return super.read(buffer, offset, 100);
            }
        };
        assertThrows(IllegalStateException.class, () -> store.receive(cut, 1000));
        assertEquals(List.of(), names(incoming));
    }

    private boolean register(String id, String title, byte[] content) throws Exception {
        String token = store.receive(new ByteArrayInputStream(content), content.length).getName();
        return store.save(token, new JSONObject().put("id", id).put("title", title).put("artist", JSONObject.NULL).put("duration", 10));
    }

    private void assertRejected(String problem, InputStream source, long size) {
        assertEquals(problem, assertThrows(SongStore.Rejected.class, () -> store.receive(source, size)).problem);
    }

    private JSONObject song(String title) throws Exception {
        return store.list().stream().filter((song) -> title.equals(song.optString("title"))).findFirst().orElseThrow();
    }

    private List<String> titles() throws Exception {
        return store.list().stream().map((song) -> song.optString("title")).sorted().collect(Collectors.toList());
    }

    private File recordOf(String id) {
        return new File(songs, id + ".json");
    }

    private static List<String> names(File folder) {
        String[] names = folder.list();
        return names == null ? List.of() : Arrays.asList(names);
    }

    private static byte[] zip(int length) {
        byte[] content = new byte[length];
        for (int index = 0; index < length; index++) content[index] = (byte) index;
        System.arraycopy(new byte[] { 'P', 'K', 3, 4 }, 0, content, 0, 4);
        return content;
    }

    private static void write(File file, String text) throws IOException {
        Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }
}
