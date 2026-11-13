"""가사 에디터는 직접 만든 짧은 예문과 임시 곡만 사용한다."""

import json
from pathlib import Path

import pytest

from tests.test_pipeline import _song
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
    assert "발음" in result["blocks"][2]["error"]
    assert lyrics_editor.parse("[Chorus]\n空そら\n소라\n\n星ほし\n호시\n빛\n추가", "ja")["blocks"][
        1
    ]["error"]


def test_ruby_inference_unique_ambiguous_mismatch_and_small_kana() -> None:
    # 발음 음절이 가나 음절과 같으면 한자 읽기가 이미 가나(루비)로 들어 있다.
    unique, count, target = lyrics_editor.infer_ruby("星あ", "아")
    assert unique[0].selected == 1 and not unique[0].uncertain
    assert unique[0].candidates == [0, 1] and count == target == 1
    # 발음 음절이 남으면 루비 없는 한자로 본다(한 글자 약 1.7음절).
    no_ruby, count, _ = lyrics_editor.infer_ruby("星あ", "아아")
    assert no_ruby[0].selected == 0 and no_ruby[0].reading == 2 and count == 3
    # 루비 길이는 한자 수의 1.5배(반올림), 뒤에 가나가 더 있으면 경계가 불확실하다.
    groups, count, target = lyrics_editor.infer_ruby("星ほしが", "호시가")
    assert groups[0].selected == 2 and groups[0].uncertain
    assert groups[0].candidates == [0, 1, 2, 3] and count == target == 3
    # 작은 가나와 っ·ん·ー는 따로 세지 않는다.
    small, count, target = lyrics_editor.infer_ruby("星きゃる", "캬루")
    assert small[0].selected == 2 and count == target == 2
    _, count, target = lyrics_editor.infer_ruby("星ほしが", "아")
    assert count != target
    # 어느 묶음이 루비 없는 한자인지 갈리면 두 묶음 모두 불확실로 남긴다.
    many, _, _ = lyrics_editor.infer_ruby("星あ空い", "가나다")
    assert all(group.uncertain for group in many)
    assert [group.candidates for group in many] == [[0, 1], [0, 1]]
    # 루비 없는 한자(가나가 뒤따르지 않음)는 묶음이 아니고 읽기 추정치만 보탠다.
    lone, count, _ = lyrics_editor.infer_ruby("夜空", "요조라")
    assert lone == [] and count == 3


def test_save_roundtrip_and_recovery_of_old_songs(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    text = "[Verse 1]\n星ほしが[1]\n호시가\n별\n\n空そらへ\n소라에"
    saved = lib.save_editor(song.id, text, "ja", [[2], [2]])
    lines, units = lib._load_lyrics(saved)
    assert lines == ["星が", "空へ"]
    assert [unit.weights for unit in units] == [(2, 1), (2, 1)]
    state = lib.editor(song.id)
    assert state["text"] == text and state["blocks"] == [{"ruby": [2]}, {"ruby": [2]}]
    folder = lib.folder(song.id) / "lyrics"
    (folder / "editor.json").unlink()
    restored = lib.editor(song.id)
    assert restored["blocks"] == [{"ruby": [2]}, {"ruby": [2]}]
    lib.save_editor(song.id, restored["text"], "ja", [row["ruby"] for row in restored["blocks"]])
    assert lib._load_lyrics(lib.read(song.id))[0] == lines
    main_only = tmp_path / "plain.txt"
    main_only.write_text("星が\n空へ\n", encoding="utf-8")
    lib.set_lyrics(song.id, main_only, None, "ja")
    assert lib.editor(song.id)["text"] == "星が\n\n空へ"
    assert not lib.read(song.id).has_lyrics_extra


def test_invalid_decisions_do_not_modify_files(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    text = "星ほしが\n호시가"
    lib.save_editor(song.id, text, "ja", [[2]])
    folder = lib.folder(song.id)
    before = {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()}
    invalid: list[list[list[int]]] = [[], [[9]], [[True]]]
    for decisions in invalid:
        with pytest.raises(ValueError):
            lib.save_editor(song.id, text, "ja", decisions)
    assert {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()} == before
    # 원문만 블록은 루비 묶음이 없으므로 경계를 보내면 개수가 맞지 않는다
    with pytest.raises(ValueError, match="루비 경계"):
        lib.save_editor(song.id, "星ほしが", "ja", [[2]])


def test_atomic_lyrics_rollback_if_metadata_write_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "星ほしが\n호시가", "ja", [[2]])
    folder = lib.folder(song.id)
    before = {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()}
    before_song = (folder / "song.json").read_bytes()

    def fail(_song: object) -> None:
        raise OSError("저장 실패")

    monkeypatch.setattr(lib, "save", fail)
    with pytest.raises(OSError):
        lib.save_editor(song.id, "空そらへ\n소라에", "ja", [[2]])
    assert {path.name: path.read_bytes() for path in (folder / "lyrics").iterdir()} == before
    assert json.loads((folder / "song.json").read_text()) == json.loads(before_song)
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
    lib.save_editor(song.id, "星ほしが\n호시가", "ja", [[2]])
    cleared = lib.save_editor(song.id, "", "ja", [])
    assert not cleared.has_lyrics and lib.editor(song.id)["text"] == ""
    lib.save_editor(song.id, "星ほしが\n호시가", "ja", [[2]])
    folder = lib.folder(song.id) / "lyrics"
    (folder / "editor.json").write_text('{"version": 1}', encoding="utf-8")
    restored = lib.editor(song.id)
    assert isinstance(restored["text"], str) and isinstance(restored["blocks"], list)
