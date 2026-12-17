package com.thewronghand.thebooth;

import java.io.File;
import java.io.FileOutputStream;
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
 * 바꿔치기하므로, 도중에 앱이 죽어도 목록에는 온전한 곡만 남는다. 읽을 수 없는 기록은 없는 곡으로 보고, 그런 기록과
 * 기록이 가리키지 않는 파일은 다음 실행 때 지운다.
 */
final class SongStore {

    /** 받지 않는 파일. problem은 웹 쪽이 안내 문구를 고르는 이름이다. */
    static final class Rejected extends IOException {

        final String problem;

        Rejected(String problem) {
            super(problem);
            this.problem = problem;
        }
    }

    private static final Pattern PROJECT_ID = Pattern.compile("[0-9a-f]{32}");
    private static final String RECORD = ".json";
    private static final byte[] ZIP_HEAD = { 'P', 'K', 3, 4 };

    private final File songs;
    private final File incoming;
    private final long maxBytes;

    SongStore(File songs, File incoming, long maxBytes) {
        this.songs = songs;
        this.incoming = incoming;
        this.maxBytes = maxBytes;
    }

    /** declaredSize는 파일을 준 앱이 알려 준 크기다. 모르면 0이고, 틀릴 수 있어 복사하면서 다시 센다. */
    File receive(InputStream source, long declaredSize) throws IOException {
        if (declaredSize > maxBytes) throw new Rejected("large");
        byte[] buffer = new byte[64 * 1024];
        int filled = fillHead(source, buffer);
        Files.createDirectories(incoming.toPath());
        File target = new File(incoming, UUID.randomUUID().toString());
        try (FileOutputStream output = new FileOutputStream(target)) {
            long total = 0;
            for (int count = filled; count != -1; count = source.read(buffer)) {
                total += count;
                if (total > maxBytes) throw new Rejected("large");
                output.write(buffer, 0, count);
            }
            output.getFD().sync();
        } catch (IOException | RuntimeException error) {
            Files.deleteIfExists(target.toPath());
            throw error;
        }
        return target;
    }

    /** 이미 있던 곡을 바꿨으면 true다. */
    boolean save(String token, JSONObject song) throws IOException, JSONException {
        File received = received(token);
        File record = record(song.getString("id"));
        Files.createDirectories(songs.toPath());
        JSONObject previous = readable(record);
        File kept = new File(songs, received.getName() + ".boothplay");
        JSONObject saved = new JSONObject(song.toString()).put("file", kept.getName());
        Files.move(received.toPath(), kept.toPath());
        File draft = new File(songs, record.getName() + ".part");
        try {
            try (FileOutputStream output = new FileOutputStream(draft)) {
                output.write(saved.toString().getBytes(StandardCharsets.UTF_8));
                output.getFD().sync();
            }
            Files.move(draft.toPath(), record.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException | RuntimeException error) {
            kept.delete();
            draft.delete();
            throw error;
        }
        if (previous == null) return false;
        fileOf(previous).delete();
        return true;
    }

    void discard(String token) throws IOException {
        Files.deleteIfExists(received(token).toPath());
    }

    void remove(String id) throws IOException {
        File record = record(id);
        JSONObject song = readable(record);
        Files.deleteIfExists(record.toPath());
        if (song != null) fileOf(song).delete();
    }

    List<JSONObject> list() throws IOException, JSONException {
        List<JSONObject> found = new ArrayList<>();
        for (File record : recordsIn(filesIn(songs))) {
            JSONObject song = readable(record);
            if (song != null && fileOf(song).exists()) found.add(song.put("path", fileOf(song).getPath()));
        }
        return found;
    }

    /** 폴더나 기록을 읽다가 입출력 오류가 나면 무엇이 쓰이는지 알 수 없으므로 아무것도 지우지 않는다. */
    void clean() throws IOException {
        for (File file : filesIn(incoming)) file.delete();
        File[] files = filesIn(songs);
        Set<String> used = new HashSet<>();
        for (File record : recordsIn(files)) {
            try {
                used.add(fileOf(read(record)).getName());
                used.add(record.getName());
            } catch (JSONException broken) {
                // 깨진 기록은 남기지 않는다.
            }
        }
        for (File file : files) {
            if (!used.contains(file.getName())) file.delete();
        }
    }

    private int fillHead(InputStream source, byte[] buffer) throws IOException {
        int filled = 0;
        while (filled < ZIP_HEAD.length) {
            int count = source.read(buffer, filled, buffer.length - filled);
            if (count == -1) throw new Rejected("other");
            filled += count;
        }
        for (int index = 0; index < ZIP_HEAD.length; index++) {
            if (buffer[index] != ZIP_HEAD[index]) throw new Rejected("other");
        }
        return filled;
    }

    private File received(String token) throws IOException {
        return new File(incoming, UUID.fromString(token).toString());
    }

    private File record(String id) throws IOException {
        if (id == null || !PROJECT_ID.matcher(id).matches()) throw new IOException("프로젝트 ID가 올바르지 않습니다.");
        return new File(songs, id + RECORD);
    }

    private File fileOf(JSONObject song) {
        return new File(songs, song.optString("file"));
    }

    private static JSONObject readable(File record) {
        try {
            return read(record);
        } catch (IOException | JSONException error) {
            return null;
        }
    }

    private static JSONObject read(File record) throws IOException, JSONException {
        JSONObject song = new JSONObject(new String(Files.readAllBytes(record.toPath()), StandardCharsets.UTF_8));
        for (String field : new String[] { "id", "title", "file" }) song.getString(field);
        song.getDouble("duration");
        return song;
    }

    private static List<File> recordsIn(File[] files) {
        List<File> records = new ArrayList<>();
        for (File file : files) {
            if (file.getName().endsWith(RECORD)) records.add(file);
        }
        return records;
    }

    private static File[] filesIn(File folder) throws IOException {
        File[] files = folder.listFiles();
        if (files != null) return files;
        if (folder.exists()) throw new IOException("폴더를 읽지 못했습니다: " + folder.getName());
        return new File[0];
    }
}
