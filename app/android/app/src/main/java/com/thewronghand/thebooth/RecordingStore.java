package com.thewronghand.thebooth;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.util.UUID;
import java.util.regex.Pattern;

/** 내보내기 전의 녹음. 앱 캐시의 폴더 하나에 조각을 이어 쓰고, 버리거나 앱을 다시 열면 지운다. */
final class RecordingStore {

    private static final Pattern NAME = Pattern.compile("[a-z0-9-]{1,40}\\.(s16|mp3)");

    private final File root;

    RecordingStore(File root) {
        this.root = root;
    }

    File start() throws IOException {
        File folder = new File(root, UUID.randomUUID().toString());
        if (!folder.mkdirs()) throw new IOException("녹음 폴더를 만들지 못했습니다.");
        return folder;
    }

    /** 첫 조각이면 파일을 만든다. */
    File append(String id, String name, byte[] part) throws IOException {
        File file = file(id, name);
        try (FileOutputStream output = new FileOutputStream(file, true)) {
            output.write(part);
        }
        return file;
    }

    File file(String id, String name) throws IOException {
        File folder = folder(id);
        if (!folder.isDirectory()) throw new FileNotFoundException("녹음이 없습니다.");
        if (name == null || !NAME.matcher(name).matches()) throw new IOException("파일 이름이 올바르지 않습니다.");
        return new File(folder, name);
    }

    /** 녹음은 두고 만들다 만 파일만 지운다. 이미 버린 녹음이면 할 일이 없다. */
    void remove(String id, String name) throws IOException {
        if (folder(id).isDirectory()) Files.deleteIfExists(file(id, name).toPath());
    }

    void discard(String id) throws IOException {
        delete(folder(id));
    }

    void clean() {
        File[] folders = root.listFiles();
        if (folders == null) return;
        for (File folder : folders) delete(folder);
    }

    private File folder(String id) throws IOException {
        try {
            return new File(root, UUID.fromString(String.valueOf(id)).toString());
        } catch (IllegalArgumentException error) {
            throw new IOException("녹음 ID가 올바르지 않습니다.", error);
        }
    }

    private static void delete(File folder) {
        File[] files = folder.listFiles();
        if (files != null) for (File file : files) file.delete();
        folder.delete();
    }
}
