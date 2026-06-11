# QDPX Annotation Viewer

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Runs 100%25 client--side](https://img.shields.io/badge/runs-100%25%20client--side-success)
![REFI--QDA](https://img.shields.io/badge/format-REFI--QDA%20.qdpx-orange)
![Built with Claude Code](https://img.shields.io/badge/built%20with-Claude%20Code-9146FF)

A small, single-purpose, browser-based viewer for **REFI-QDA `.qdpx`** project
exports (the standard interchange format used by QDA software such as
ATLAS.ti, MAXQDA, NVivo, and Taguette). It renders coded passages directly in
the source text — underlined, color-coded, and labeled — so you can read a
transcript and see how it was coded without opening a full QDA application.

## Features

- **Drag & drop** a `.qdpx` file (or click to choose one) — nothing is
  uploaded anywhere, all parsing happens locally in your browser.
- **Stacked underlines** mark coded passages in the text, similar to scope
  guides in an editor like VS Code. Overlapping codes get their own
  underline track so nested/overlapping codings stay readable.
- **End-of-passage label tags** show which code(s) apply, color-matched to
  the underline.
- **Spotlight / highlighter toggle** — click a label tag, or a code's name in
  the sidebar, to highlight (PDF-highlighter style) every passage in the
  current document that shares that code. Click again to turn it off.
- **Code tree** in the sidebar mirrors the hierarchical codebook, with
  checkboxes to show/hide individual codes or whole branches, and a count of
  how many times each code was applied.
- **Automatic color assignment** for codes that don't have a custom color in
  the source project, using evenly-spaced hues so codes stay visually
  distinct.
- **Robust position handling** — if a document was edited after coding (so
  the stored character offsets no longer line up with the text), the viewer
  falls back to locating the original quoted passage by text match. If even
  that fails, the coded span is shown with a dashed border and "≈" to flag
  that its position is approximate.

## Getting started

No build step, no install, no server required.

1. Download or clone this repository.
2. Open `index.html` in a modern browser (Chrome, Firefox, Safari, Edge).
3. Drag a `.qdpx` file onto the page, or click **Open .qdpx file…**.

To try it immediately without your own data, use the bundled sample project
at [`sample/sample-project.qdpx`](sample/sample-project.qdpx) — two short
synthetic interview transcripts with a small hierarchical codebook,
including overlapping codings and both custom and auto-assigned colors.

## How it works

A `.qdpx` file is a ZIP archive containing:

- `project.qde` — an XML codebook and list of sources, each with
  `PlainTextSelection` elements (a `startPosition`/`endPosition` range plus
  one or more `CodeRef`s).
- `sources/<GUID>.txt` — the plain-text content of each document.

The viewer:

1. Unzips the file in-browser using [JSZip](https://stuk.github.io/jszip/).
2. Parses `project.qde` to build the code tree and, for each source, the list
   of coded ranges.
3. For each coded range, tries to locate the corresponding text in the
   document — first at the stored offsets, then by searching for the
   originally-recorded quote (with whitespace/quote normalization), and
   finally falling back to the raw stored offsets if nothing else matches.
4. Builds non-overlapping text segments from the (possibly overlapping) coded
   ranges and assigns each overlapping coding a vertical "track" so multiple
   underlines can be stacked without colliding.
5. Renders the document with underlines, label tags, and the interactive
   sidebar/spotlight behavior described above.

## Privacy

Everything runs client-side. Your `.qdpx` file is read directly by your
browser's JavaScript and is never sent to a server.


## Disclosure

This project was built collaboratively with [Claude Code](https://claude.com/claude-code).

## License

MIT — see [LICENSE](LICENSE).
