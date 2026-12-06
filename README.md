# Phrase Aligner

A page for lining a MIDI piano performance up with its bar lines. Open a MIDI file you played, set the beats and bar lines, move the notes onto the grid, mark the hands, and export a clean MIDI file that opens in MuseScore as a readable score.

**Use it online:** https://ysetbon.github.io/phrase-aligner/

Nothing is uploaded: the page works on your file inside your browser.

## What you can do

The page shows two piano rolls on one timeline: the phrase as played (never changes) and the aligned phrase (edit here).

- **Bar lines.** The beats are found from the playing and follow its tempo. Fix them by dragging a beat mark (◆), dragging a beat's point on the tempo line, tapping along, halving or doubling the beats, or shifting bar 1 for a pickup. Time signatures: 2/4, 3/4, 4/4, 6/8, 2/2, 3/8, 9/8, 12/8, 6/4, 3/2, 5/4.
- **Note starts.** Move starts onto the grid (1/4 to 1/16, triplets), fully or part of the way.
- **Note lengths.** Round to the nearest note value, set an exact value, make notes last until the next one (legato), or drag a note's right edge.
- **Hands.** Mark notes left or right; the export has one track per hand.
- **Check.** A list of the notes most likely to be wrong: very short when played, or played halfway between two grid lines. Press a row to go to the note.
- **Auto-align** does note starts and note lengths in one press.

Under the rolls:

- **Tempo:** the tempo at each beat. A spike means a beat mark is in the wrong place.
- **Drift:** one stripe per note as played, cream when it sits on a grid line and dark when it falls between two. A phrase whose bar lines fit reads mostly cream.
- **Phrase:** the whole phrase, with a window over the part the rolls show. Click or drag in it to move the view.

To work on some bars only, drag along the bar numbers. Every button's tooltip says what it does and its shortcut key. **Export MIDI** downloads the aligned file: notes sit exactly on the grid, and a tempo per beat keeps your timing.

## Run it on your computer

```
python aligner.py
```

This opens the same page from a small local server. It needs only Python 3.9 or later, nothing to install, and listens on this computer only. On top of the online page it adds:

- **Save**, which writes `sessions/<name>/` (never committed): `session.json` to carry on later, `aligned.mid`, and `performance.mid`, the file you opened, untouched.
- **Bar lines from DuET**, below.

Options: `--port`, `--data FOLDER`, `--no-open`, `--duet`.

### Bar lines from DuET (optional)

The page's own beat finder often gets the pulse right and the bar lines wrong. [DuET](https://github.com/wei-zeng98/DuET) (Zeng & Wang 2026), a transcription model, put 9 bar lines in 10 within 70 ms on 30 test phrases ([the evaluation](https://github.com/ysetbon/Improving-MIDI2ScoreTransformer)). When `aligner.py` finds DuET, the page gets a **Bar lines from DuET** button, and every MIDI file you open is sent to DuET as soon as it opens (about 10 to 15 s on a GPU). Its beats, bar lines and time signature replace the page's own, unless you have already changed the beats by then; Ctrl+Z goes back. DuET's usual mistake is bars half as long as written: press **Beats ÷2**.

DuET needs a virtualenv of its own (Python 3.12, PyTorch) at `~/.venvs/duet`. On Windows, put it in WSL, where `aligner.py` finds it in the default distribution:

```
python3 -m venv ~/.venvs/duet
git clone https://github.com/wei-zeng98/DuET && ~/.venvs/duet/bin/pip install ./DuET
```

The weights (`Wayne42/DuET` on Hugging Face) download on first use. They are licensed CC BY-NC 4.0, for non-commercial use only, and are not part of this repository. If DuET is installed somewhere else, pass the command that runs its Python, for example `python aligner.py --duet "wsl -d Ubuntu-24.04 -- /root/.venvs/duet/bin/python"`. `--duet off` switches it off.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole page: markup, styles and code in one file. It is also the website. |
| `aligner.py` | The local server: serves the page, saves sessions, runs DuET. Standard library only. |
| `duet_bars.py` | Turns DuET's score into beats, bar lines and a time signature. Runs in DuET's virtualenv. |
| `tests/check_server.py` | Checks the server: serves, saves, reopens, refuses bad requests, and the DuET route. |

```
python tests/check_server.py
```

## Not there yet

- The **Score** button is not connected: the model that turns the aligned notes into a written score is still in training. Until then, export the MIDI and open it in MuseScore.
- A phone layout. The page works on a phone but stacks the desktop panels.

## Licence

The code in this repository is under the [MIT licence](LICENSE). DuET and its weights are separate: they are not included here, and the weights are CC BY-NC 4.0 (non-commercial use only).
