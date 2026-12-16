package com.thewronghand.thebooth;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 곡마다 기록(&lt;ID&gt;.json) 하나와 그 기록이 가리키는 연습 파일 하나를 둔다. 새 파일을 먼저 옮기고 기록을 한 번에
 * 바꿔치기하므로, 도중에 앱이 죽어도 목록에는 온전한 곡만 남는다. 기록이 가리키지 않는 파일은 다음 실행 때 지운다.
 */
final class SongStore {

    private static final Pattern PROJECT_ID = Pattern.compile("[0-9a-f]{32}");
    private static final String RECORD = ".json";

    private final File songs;
    private final File incoming;

    SongStore(File songs, File incoming) {
        this.songs = songs;
        this.incoming = incoming;
    }

    File receive(InputStream source) throws IOException {
        Files.createDirectories(incoming.toPath());
        File target = new File(incoming, UUID.randomUUID().toString());
        try {
            Files.copy(source, target.toPath());
        } catch (IOException | RuntimeException error) {
            Files.deleteIfExists(target.toPath());
            throw error;
        }
        return target;
    }

    void save(String token, JSONObject song) throws IOException, JSONException {
        File received = received(token);
        File record = record(song.getString("id"));
        Files.createDirectories(songs.toPath());
        String previous = record.exists() ? read(record).getString("file") : null;
        File kept = new File(songs, received.getName() + ".boothplay");
        JSONObject saved = new JSONObject(song.toString()).put("file", kept.getName());
        Files.move(received.toPath(), kept.toPath());
        File draft = new File(songs, record.getName() + ".part");
        Files.write(draft.toPath(), saved.toString().getBytes(StandardCharsets.UTF_8));
        Files.move(draft.toPath(), record.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        if (previous != null) Files.deleteIfExists(new File(songs, previous).toPath());
    }

    void discard(String token) throws IOException {
        Files.deleteIfExists(received(token).toPath());
    }

    void remove(String id) throws IOException, JSONException {
        File record = record(id);
        if (!record.exists()) return;
        File kept = new File(songs, read(record).getString("file"));
        Files.delete(record.toPath());
        Files.deleteIfExists(kept.toPath());
    }

    List<JSONObject> list() throws IOException, JSONException {
        List<JSONObject> found = new ArrayList<>();
        for (File file : filesIn(songs)) {
            if (!file.getName().endsWith(RECORD)) continue;
            JSONObject song = read(file);
            File kept = new File(songs, song.getString("file"));
            if (kept.exists()) found.add(song.put("path", kept.getPath()));
        }
        return found;
    }

    void clean() {
        for (File file : filesIn(incoming)) file.delete();
        try {
            Set<String> used = new HashSet<>();
            for (JSONObject song : list()) used.add(song.getString("file"));
            for (File file : filesIn(songs)) {
                if (!file.getName().endsWith(RECORD) && !used.contains(file.getName())) file.delete();
            }
        } catch (IOException | JSONException error) {
            com.getcapacitor.Logger.error("곡 폴더를 정리하지 못함", error);
        }
    }

    private File received(String token) throws IOException {
        return new File(incoming, UUID.fromString(token).toString());
    }

    private File record(String id) throws IOException {
        if (id == null || !PROJECT_ID.matcher(id).matches()) throw new IOException("프로젝트 ID가 올바르지 않습니다.");
        return new File(songs, id + RECORD);
    }

    private static JSONObject read(File record) throws IOException, JSONException {
        return new JSONObject(new String(Files.readAllBytes(record.toPath()), StandardCharsets.UTF_8));
    }

    private static File[] filesIn(File folder) {
        File[] files = folder.listFiles();
        return files == null ? new File[0] : files;
    }
}
