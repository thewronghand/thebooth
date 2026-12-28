"""가사 에디터는 직접 만든 짧은 예문과 임시 곡만 사용한다."""

import json
from pathlib import Path

import pytest

from tests.test_pipeline import _song
from tests.test_server import HEADERS, client_for
from tests.test_song_library import make_library
from thebooth import lyrics, lyrics_editor


def test_parse_sections_notes_and_invalid_blocks() -> None:
    result = lyrics_editor.parse(
        "[Verse 1]\n星ほしが[1]\n호시가\n별\n\n空そらへ\n소라에\n\n夢ゆめ\n", "ja"
    )
    assert result["removed_sections"] == 1 and result["removed_notes"] == 1
    assert len(result["blocks"]) == 3
    assert result["blocks"][0]["original"] == "星ほしが"
    assert result["blocks"][1]["translation"] is None
    # 발음 있는 블록 사이의 원문만 블록은 섞을 수 없다
    assert "발음" in str(result["blocks"][2]["error"])
    assert lyrics_editor.parse("[Chorus]\n空そら\n소라\n\n星ほし\n호시\n빛\n추가", "ja")["blocks"][
        1
    ]["error"]


def test_ruby_inference_unique_ambiguous_mismatch_and_small_kana() -> None:
    # 발음 음절이 가나 음절과 같으면 한자 읽기가 이미 가나(루비)로 들어 있다.
    unique, count, target = lyrics_editor.infer_ruby("星あ", "아")
    assert unique[0]["selected"] == 1 and not unique[0]["uncertain"]
    assert unique[0]["candidates"] == [0, 1] and count == target == 1
    # 발음 음절이 남으면 루비 없는 한자로 본다(한 글자 약 1.7음절).
    no_ruby, count, _ = lyrics_editor.infer_ruby("星あ", "아아")
    assert no_ruby[0]["selected"] == 0 and no_ruby[0]["reading"] == 2 and count == 3
    # 루비 길이는 한자 수의 1.5배(반올림), 뒤에 가나가 더 있으면 경계가 불확실하다.
    groups, count, target = lyrics_editor.infer_ruby("星ほしが", "호시가")
    assert groups[0]["selected"] == 2 and groups[0]["uncertain"]
    assert groups[0]["candidates"] == [0, 1, 2, 3] and count == target == 3
    # 작은 가나와 っ·ん·ー는 따로 세지 않는다.
    small, count, target = lyrics_editor.infer_ruby("星きゃる", "캬루")
    assert small[0]["selected"] == 2 and count == target == 2
    _, count, target = lyrics_editor.infer_ruby("星ほしが", "아")
    assert count != target
    # 어느 묶음이 루비 없는 한자인지 갈리면 두 묶음 모두 불확실로 남긴다.
    many, _, _ = lyrics_editor.infer_ruby("星あ空い", "가나다")
    assert all(group["uncertain"] for group in many)
    assert [group["candidates"] for group in many] == [[0, 1], [0, 1]]
    # 루비 없는 한자(가나가 뒤따르지 않음)는 묶음이 아니고 읽기 추정치만 보탠다.
    lone, count, _ = lyrics_editor.infer_ruby("夜空", "요조라")
    assert lone == [] and count == 3


def test_save_roundtrip_and_recovery_of_old_songs(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    text = "[Verse 1]\n星ほしが[1]\n호시가\n별\n\n空そらへ\n소라에"
    saved = lib.save_editor(song.id, text, "ja", [[2], [2]], ruby=True)
    lines, units = lib._load_lyrics(saved)
    assert lines == ["星が", "空へ"]
    assert [unit.weights for unit in units] == [(2, 1), (2, 1)]
    state = lib.editor(song.id)
    assert state["text"] == text and state["blocks"] == [{"ruby": [2]}, {"ruby": [2]}]
    folder = lib.folder(song.id) / "lyrics"
    (folder / "editor.json").unlink()
    restored = lib.editor(song.id)
    assert restored["blocks"] == [{"ruby": [2]}, {"ruby": [2]}] and restored["ruby"] is True
    lib.save_editor(
        song.id, restored["text"], "ja", [row["ruby"] for row in restored["blocks"]], ruby=True
    )
    assert lib._load_lyrics(lib.read(song.id))[0] == lines
    main_only = tmp_path / "plain.txt"
    main_only.write_text("星が\n空へ\n", encoding="utf-8")
    lib.set_lyrics(song.id, main_only, None, "ja")
    # 원문만 있는 가사는 한 줄이 한 블록인 형식으로 복원한다
    restored_plain = lib.editor(song.id)
    assert restored_plain["text"] == "星が\n空へ"
    assert restored_plain["format"] == "lines"
    assert restored_plain["blocks"] == [{"ruby": []}, {"ruby": []}]
    assert not lib.read(song.id).has_lyrics_extra


def test_invalid_decisions_do_not_modify_files(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    text = "星ほしが\n호시가"
    lib.save_editor(song.id, text, "ja", [[2]], ruby=True)
    folder = lib.folder(song.id)
    before = {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()}
    invalid: list[list[list[int]]] = [[], [[9]], [[True]]]
    for decisions in invalid:
        with pytest.raises(ValueError):
            lib.save_editor(song.id, text, "ja", decisions, ruby=True)
    assert {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()} == before
    # 원문만 블록은 루비 묶음이 없으므로 경계를 보내면 개수가 맞지 않는다
    with pytest.raises(ValueError, match="루비 경계"):
        lib.save_editor(song.id, "星ほしが", "ja", [[2]], ruby=True)


def test_atomic_lyrics_rollback_if_metadata_write_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "星ほしが\n호시가", "ja", [[2]], ruby=True)
    folder = lib.folder(song.id)
    before = {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()}
    before_song = (folder / "song.json").read_bytes()

    def fail(_song: object) -> None:
        raise OSError("저장 실패")

    monkeypatch.setattr(lib, "save", fail)
    with pytest.raises(OSError):
        lib.save_editor(song.id, "空そらへ\n소라에", "ja", [[2]], ruby=True)
    assert {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()} == before
    assert json.loads((folder / "song.json").read_text(encoding="utf-8")) == json.loads(before_song)
    assert not (folder / ".lyrics-transaction.json").exists()


def test_ruby_expected_matches_load(tmp_path: Path) -> None:
    original = "星きゃる"
    groups, _, _ = lyrics_editor.infer_ruby(original, "캬루")
    plain, expected = lyrics_editor.plain_and_expected(original, groups, [2])
    main, extra = tmp_path / "a.txt", tmp_path / "b.txt"
    main.write_text(plain, encoding="utf-8")
    extra.write_text(original + "\n캬루", encoding="utf-8")
    assert lyrics.load(main, extra)[1][0].weights == expected == (1, 1)


def test_lyrics_only_blocks_and_mixing(tmp_path: Path) -> None:
    # 발음 줄 없는 가사(원문만)는 보조 파일 없이 저장하고, 발음 있는 블록과 섞으면 막는다.
    only = lyrics_editor.parse("Hello there\n\nGood night", "en")
    assert [block["error"] for block in only["blocks"]] == [None, None]
    mixed = lyrics_editor.parse("星ほしが\n호시가\n\nGood night", "ja")
    assert mixed["blocks"][1]["error"] and "발음" in mixed["blocks"][1]["error"]
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    saved = lib.save_editor(song.id, "星が\n\n空へ", "ja", [[], []])
    assert saved.has_lyrics and not saved.has_lyrics_extra
    assert lib._load_lyrics(saved)[0] == ["星が", "空へ"]


def test_empty_save_clears_lyrics_and_bad_restore_falls_back(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "星ほしが\n호시가", "ja", [[2]], ruby=True)
    cleared = lib.save_editor(song.id, "", "ja", [])
    assert not cleared.has_lyrics and lib.editor(song.id)["text"] == ""
    lib.save_editor(song.id, "星ほしが\n호시가", "ja", [[2]], ruby=True)
    folder = lib.folder(song.id) / "lyrics"
    (folder / "editor.json").write_text('{"version": 1}', encoding="utf-8")
    restored = lib.editor(song.id)
    assert isinstance(restored["text"], str) and isinstance(restored["blocks"], list)


def test_non_japanese_lyrics_are_one_block_per_line(tmp_path: Path) -> None:
    text = "[Verse 1]\n첫 줄 가사\n둘째 줄 가사\n셋째 줄\n\n[Chorus]\n후렴[1]\n"
    parsed = lyrics_editor.parse(text, "ko")
    assert [block["original"] for block in parsed["blocks"]] == [
        "첫 줄 가사",
        "둘째 줄 가사",
        "셋째 줄",
        "후렴",
    ]
    assert all(block["error"] is None and not block["pronunciation"] for block in parsed["blocks"])
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    saved = lib.save_editor(song.id, "Hello there\nGood night\n\nSee you", "en", [[], [], []])
    assert saved.has_lyrics and not saved.has_lyrics_extra
    assert lib._load_lyrics(saved)[0] == ["Hello there", "Good night", "See you"]


def test_ruby_is_opt_in_and_japanese_format_is_detected() -> None:
    namu = "星ほしが\n호시가\n별\n\n空そらへ\n소라에"
    off = lyrics_editor.parse(namu, "ja")
    assert off["format"] == "three_line" and off["ruby"] is False
    assert all(block["ruby"] == [] for block in off["blocks"])
    on = lyrics_editor.parse(namu, "ja", ruby=True)
    assert on["ruby"] is True and on["blocks"][0]["ruby"][0]["selected"] == 2
    # 둘째 줄이 한글이 아니면 일본어도 한 줄이 한 블록인 가사
    plain = lyrics_editor.parse("星が光る\n夜の空\n\n君と", "ja", ruby=True)
    assert plain["format"] == "lines" and plain["ruby"] is False
    assert [block["original"] for block in plain["blocks"]] == ["星が光る", "夜の空", "君と"]


def test_explicit_japanese_format_and_other_languages() -> None:
    ambiguous = "星\n호시\n별\n\n空\n소라"
    auto = lyrics_editor.parse(ambiguous, "ja")
    lines = lyrics_editor.parse(ambiguous, "ja", ruby=True, format="lines")
    assert auto["format"] == "three_line" and len(auto["blocks"]) == 2
    assert lines["format"] == "lines" and len(lines["blocks"]) == 5
    assert lines["ruby"] is False
    romanized = "星\nhoshi\nstar\n\n空\nsora"
    assert lyrics_editor.parse(romanized, "ja")["format"] == "lines"
    forced = lyrics_editor.parse(romanized, "ja", format="three_line")
    assert forced["format"] == "three_line" and len(forced["blocks"]) == 2
    assert forced["blocks"][0]["pronunciation"] == "hoshi"
    assert forced["blocks"][0]["translation"] == "star"
    assert lyrics_editor.parse("星\n\n空", "ja", format="three_line")["blocks"][0]["error"]
    for language in ("ko", "en", "zh"):
        parsed = lyrics_editor.parse(ambiguous, language, ruby=True, format="three_line")
        assert parsed["format"] == "lines" and len(parsed["blocks"]) == 5
        assert parsed["ruby"] is False


@pytest.mark.parametrize("format", ["auto", "three_line", "lines"])
def test_editor_preserves_selected_format(
    tmp_path: Path, format: lyrics_editor.LyricsFormat
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    text = "星\n호시\n별"
    decisions: list[list[int]] = [[], [], []] if format == "lines" else [[]]
    lib.save_editor(song.id, text, "ja", decisions, format=format)
    state = lib.editor(song.id)
    assert state["format"] == format and state["blocks"] == [{"ruby": row} for row in decisions]
    disk = json.loads((lib.folder(song.id) / "lyrics" / "editor.json").read_text(encoding="utf-8"))
    assert disk["format"] == format
    assert len(lib._load_lyrics(lib.read(song.id))[1]) == len(decisions)


def test_legacy_editor_decisions_with_changed_block_count_are_not_restored(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "星\n호시", "ja", [[]])
    editor_path = lib.folder(song.id) / "lyrics" / "editor.json"
    legacy = {"version": 1, "text": "星\nhoshi", "language": "ja", "blocks": [{"ruby": []}]}
    editor_path.write_text(json.dumps(legacy, ensure_ascii=False), encoding="utf-8")
    state = lib.editor(song.id)
    assert state["format"] == "auto" and state["blocks"] == []
    assert state["text"] == legacy["text"]
    assert json.loads(editor_path.read_text(encoding="utf-8")) == legacy
    assert lib._load_lyrics(lib.read(song.id))[0] == ["星"]


def test_legacy_extra_count_mismatch_does_not_infer_ruby(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    saved = lib.save_editor(song.id, "星ほし\n호시\n\n空そら\n소라", "ja", [[2], [2]], ruby=True)
    (lib.folder(song.id) / "lyrics" / "editor.json").unlink()
    lines, units = lib._load_lyrics(saved)
    monkeypatch.setattr(lib, "_load_lyrics", lambda _song: (lines, units))
    monkeypatch.setattr(lyrics, "_extra_units", lambda _path: [["星ほし", "호시"]])
    restored = lib.editor(song.id)
    assert restored["ruby"] is False and restored["blocks"] == []
    assert restored["format"] == "three_line"


def test_lyrics_file_read_api(tmp_path: Path) -> None:
    plain, marked = tmp_path / "가사.txt", tmp_path / "bom.txt"
    plain.write_bytes("[Verse 1]\r\n星ほしが\n\n호시가\n".encode())
    marked.write_bytes("첫 줄".encode("utf-8-sig"))
    broken = tmp_path / "euckr.txt"
    broken.write_bytes("첫 줄".encode("euc-kr"))
    with client_for(tmp_path) as client:

        def read(path: Path | str) -> tuple[int, dict[str, str]]:
            response = client.post("/lyrics/read", headers=HEADERS, json={"path": str(path)})
            return response.status_code, response.json()

        assert read(plain) == (200, {"text": "[Verse 1]\n星ほしが\n\n호시가\n"})
        assert read(marked) == (200, {"text": "첫 줄"})
        status, body = read(broken)
        assert status == 400
        assert body["error"].startswith("가사 파일을 UTF-8로 읽을 수 없습니다")
        for unreadable in (tmp_path / "missing.txt", tmp_path):
            status, body = read(unreadable)
            assert status == 400
            assert body["error"] == f"가사 파일을 읽을 수 없습니다: {unreadable}"


def test_lyrics_file_read_api_rejects_bad_requests(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    (tmp_path / "lyrics.txt").write_text("첫 줄", encoding="utf-8")
    path = str(tmp_path / "lyrics.txt")
    with client_for(tmp_path) as client:
        for body in ({"path": "lyrics.txt"}, {}, {"path": path, "encoding": "euc-kr"}):
            assert client.post("/lyrics/read", headers=HEADERS, json=body).status_code == 400
        assert client.post("/lyrics/read", json={"path": path}).status_code == 401
