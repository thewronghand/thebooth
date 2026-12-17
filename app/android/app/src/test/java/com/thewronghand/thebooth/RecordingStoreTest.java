package com.thewronghand.thebooth;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class RecordingStoreTest {

    private static final String INPUT = "input.s16";

    @Rule
    public final TemporaryFolder temporary = new TemporaryFolder();

    private File root;
    private RecordingStore store;

    @Before
    public void open() {
        root = new File(temporary.getRoot(), "recordings");
        store = new RecordingStore(root);
    }

    @Test
    public void 조각을_온_순서대로_이어_쓴다() throws Exception {
        String id = store.start().getName();
        store.append(id, INPUT, new byte[] { 1, 2 });
        File file = store.append(id, INPUT, new byte[] { 3 });
        assertArrayEquals(new byte[] { 1, 2, 3 }, Files.readAllBytes(file.toPath()));
    }

    @Test
    public void 버리면_그_녹음만_지우고_뒤늦은_조각은_받지_않는다() throws Exception {
        String dropped = store.start().getName();
        File kept = store.append(store.start().getName(), INPUT, new byte[] { 1 });
        store.append(dropped, INPUT, new byte[] { 1 });
        store.discard(dropped);
        assertThrows(IOException.class, () -> store.append(dropped, INPUT, new byte[] { 2 }));
        assertFalse(new File(root, dropped).exists());
        assertTrue(kept.exists());
    }

    @Test
    public void 만들다_만_파일만_지우고_녹음은_남긴다() throws Exception {
        String id = store.start().getName();
        File input = store.append(id, INPUT, new byte[] { 1 });
        File part = store.append(id, "sound-1.mp3", new byte[] { 1 });
        store.remove(id, "sound-1.mp3");
        store.remove(id, "sound-1.mp3");
        assertFalse(part.exists());
        assertTrue(input.exists());
        store.discard(id);
        store.remove(id, "sound-1.mp3");
    }

    @Test
    public void 앱을_다시_열면_남은_녹음을_모두_지운다() throws Exception {
        store.append(store.start().getName(), INPUT, new byte[] { 1 });
        store.append(store.start().getName(), "sound-1.mp3", new byte[] { 1 });
        new RecordingStore(root).clean();
        assertEquals(0, root.list().length);
    }

    @Test
    public void 녹음_폴더_밖을_가리키는_이름은_받지_않는다() throws Exception {
        String id = store.start().getName();
        for (String name : new String[] { "../input.s16", "a/b.mp3", "", null, "input.txt" }) {
            assertThrows(IOException.class, () -> store.append(id, name, new byte[] { 1 }));
        }
        for (String other : new String[] { "..", "../songs", null }) assertThrows(IOException.class, () -> store.discard(other));
        assertEquals(0, new File(root, id).list().length);
    }
}
