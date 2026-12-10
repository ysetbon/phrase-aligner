"""Unit checks for the helpers behind the server and the DuET bar lines: names, MIDI uploads, saving,
the session list, WSL paths, meters, and beats from a DuET score.

    python tests/check_units.py

Standard library only (DuET itself is not needed). Uses a temporary folder; touches nothing in the repository.
"""
import base64
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from aligner import BadRequest, decode_midi, safe_name, save, sessions, to_wsl  # noqa: E402
from duet_bars import beat_unit, beats_from_score  # noqa: E402

MIDI = b"MThd" + bytes([0, 0, 0, 6, 0, 0, 0, 1, 1, 0xE0]) + b"MTrk" + bytes([0, 0, 0, 4, 0, 0xFF, 0x2F, 0])
B64 = base64.b64encode(MIDI).decode()


class Names(unittest.TestCase):
    def test_plain_names_pass(self):
        for name in ("phrase", "My_phrase-2", "take.3", "A" * 80):
            self.assertEqual(safe_name(name), name)

    def test_names_that_could_leave_the_folder_are_refused(self):
        for bad in ("", ".", "..", "../x", "a/b", "a\\b", ".hidden", "-dash", "a..b", "A" * 81, "spa ce", "é", None, 3, ["x"]):
            with self.subTest(bad=bad), self.assertRaises(BadRequest) as e:
                safe_name(bad)
            self.assertEqual(e.exception.status, 400)


class Uploads(unittest.TestCase):
    def test_midi_decodes(self):
        self.assertEqual(decode_midi(B64, "MIDI"), MIDI)

    def test_not_base64_is_refused(self):
        with self.assertRaisesRegex(BadRequest, "not valid base64"):
            decode_midi("not base64!", "aligned MIDI")

    def test_not_midi_is_refused_and_named(self):
        with self.assertRaisesRegex(BadRequest, "performance MIDI is not a MIDI file"):
            decode_midi(base64.b64encode(b"RIFF....WAVE").decode(), "performance MIDI")


class Saving(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name) / "sessions"

    def tearDown(self):
        self.tmp.cleanup()

    def session(self, **extra):
        return {**dict(app="phrase-aligner", version=1, name="x.mid", notes=[]), **extra}

    def test_saves_session_aligned_and_performance(self):
        dest = save(self.folder, dict(name="take1", session=self.session(source=dict(name="x.mid", b64=B64)), midi=B64))
        self.assertEqual(dest, self.folder / "take1")
        self.assertEqual(sorted(p.name for p in dest.iterdir()), ["aligned.mid", "performance.mid", "session.json"])
        saved = json.loads((dest / "session.json").read_text(encoding="utf-8"))
        self.assertIn("saved_at", saved)
        self.assertEqual(saved["name"], "x.mid")

    def test_session_alone_writes_no_midi(self):
        dest = save(self.folder, dict(name="bare", session=self.session()))
        self.assertEqual([p.name for p in dest.iterdir()], ["session.json"])

    def test_saving_again_replaces_the_session(self):
        save(self.folder, dict(name="same", session=self.session(notes=[1])))
        save(self.folder, dict(name="same", session=self.session(notes=[1, 2])))
        self.assertEqual(json.loads((self.folder / "same" / "session.json").read_text())["notes"], [1, 2])

    def test_refuses_what_is_not_a_session(self):
        for session in (None, "text", dict(app="other"), []):
            with self.subTest(session=session), self.assertRaises(BadRequest):
                save(self.folder, dict(name="x", session=session))
        self.assertFalse(self.folder.exists(), "nothing written for a refused save")

    def test_bad_midi_writes_nothing(self):
        with self.assertRaises(BadRequest):
            save(self.folder, dict(name="x", session=self.session(), midi=base64.b64encode(b"nope").decode()))
        self.assertFalse((self.folder / "x").exists())

    def test_list_is_newest_first_and_skips_strays(self):
        for i, name in enumerate(("old", "new")):
            dest = save(self.folder, dict(name=name, session=self.session()))
            os.utime(dest / "session.json", (time.time() - 100 + i * 50,) * 2)
        (self.folder / "not a session").mkdir()
        (self.folder / "not a session" / "session.json").write_text("{}")
        (self.folder / "empty").mkdir()
        self.assertEqual([s["name"] for s in sessions(self.folder)], ["new", "old"])

    def test_list_of_a_missing_folder_is_empty(self):
        self.assertEqual(sessions(self.folder / "nothing"), [])


class Wsl(unittest.TestCase):
    def test_windows_paths_become_wsl_paths(self):
        self.assertEqual(to_wsl(Path(r"C:\Users\me\take 1.mid")), "/mnt/c/Users/me/take 1.mid")
        self.assertEqual(to_wsl(Path(r"D:\a.mid")), "/mnt/d/a.mid")


class Meters(unittest.TestCase):
    def test_simple_meters_count_the_denominator(self):
        self.assertEqual(beat_unit("4/4"), (4, 1))
        self.assertEqual(beat_unit("3/4"), (3, 1))
        self.assertEqual(beat_unit("2/2"), (2, 2))
        self.assertEqual(beat_unit("3/8"), (3, 0.5))
        self.assertEqual(beat_unit("5/4"), (5, 1))

    def test_compound_meters_beat_in_dotted_quarters(self):
        self.assertEqual(beat_unit("6/8"), (2, 1.5))
        self.assertEqual(beat_unit("9/8"), (3, 1.5))
        self.assertEqual(beat_unit("12/8"), (4, 1.5))


def score(qs, secs, meter="4/4", bars=None, grace=None):
    """beats_from_score for notes at quarter positions qs played at secs, in bars of one meter."""
    num, bq = beat_unit(meter)
    bar_q = float(num * bq)
    n = bars or int(max(qs) // bar_q) + 1
    return beats_from_score(qs, secs, grace or [False] * len(qs), [i * bar_q for i in range(n)], [bar_q] * n, [meter] * n)


class BeatsFromScore(unittest.TestCase):
    def test_steady_tempo_gives_evenly_spaced_beats(self):
        qs = [float(i) for i in range(8)]                    # one note a beat at 120 bpm, from 1 s
        r = score(qs, [1 + q / 2 for q in qs])
        self.assertEqual((r["meter"], r["num"], r["beat_quarters"]), ("4/4", 4, 1.0))
        gaps = [b - a for a, b in zip(r["beats"], r["beats"][1:])]
        for g in gaps:
            self.assertAlmostEqual(g, 0.5)
        self.assertLessEqual(r["beats"][0], 1.0, "a beat before the first note")
        self.assertGreaterEqual(r["beats"][-1], 4.5, "a beat after the last note")
        self.assertAlmostEqual(r["beats"][r["bar_one"]], 1.0, msg="bar 1 starts on the first note")

    def test_a_pickup_bar_is_not_bar_one(self):
        # DuET writes a 1-beat pickup bar, then full bars: bar 1 is the first full bar, at score position 1
        qs = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0]
        r = beats_from_score(qs, [q / 2 for q in qs], [False] * 6, [0.0, 1.0, 5.0], [1.0, 4.0, 4.0], ["4/4"] * 3)
        self.assertAlmostEqual(r["beats"][r["bar_one"]], 0.5, msg="bar 1 starts on the note at score position 1")

    def test_compound_meter_beats_are_dotted_quarters(self):
        qs = [i * 0.5 for i in range(12)]                    # eighth notes in 6/8
        r = score(qs, [q for q in qs], meter="6/8")
        self.assertEqual((r["num"], r["beat_quarters"]), (2, 1.5))
        self.assertAlmostEqual(r["beats"][1] - r["beats"][0], 1.5)

    def test_grace_notes_are_ignored(self):
        qs, secs = [0.0, 1.0, 2.0, 3.0], [0.0, 0.5, 1.0, 1.5]
        r1 = score(qs, secs)
        r2 = score(qs + [1.0], secs + [0.4], grace=[False] * 4 + [True])     # a grace note played early
        self.assertEqual(r1["beats"], r2["beats"])

    def test_earliest_onset_of_a_chord_is_the_beat(self):
        r = score([0.0, 1.0, 1.0, 2.0], [0.0, 0.52, 0.5, 1.0])
        self.assertIn(0.5, [round(b, 6) for b in r["beats"]])

    def test_a_note_that_runs_time_backwards_is_dropped(self):
        r = score([0.0, 1.0, 2.0, 3.0], [0.0, 0.5, 0.4, 1.5])
        self.assertTrue(all(b > a for a, b in zip(r["beats"], r["beats"][1:])), "beats always move forward")

    def test_most_common_meter_wins(self):
        qs = [float(i) for i in range(14)]
        r = beats_from_score(qs, [q / 2 for q in qs], [False] * 14, [0.0, 4.0, 8.0, 11.0], [4.0, 4.0, 3.0, 4.0],
                             ["4/4", "4/4", "3/4", "4/4"])
        self.assertEqual(r["meter"], "4/4")
        self.assertEqual(r["meters_found"], ["3/4", "4/4"])
        self.assertEqual(r["bars"], 4)

    def test_too_few_notes_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "fewer than two notes"):
            score([0.0], [0.0])
        with self.assertRaisesRegex(ValueError, "fewer than two notes"):
            score([0.0, 0.0], [0.0, 0.1])

    def test_a_score_that_never_moves_forward_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "does not move forward"):
            score([0.0, 1.0, 2.0], [1.0, 0.5, 0.2])


if __name__ == "__main__":
    unittest.main(verbosity=2)
