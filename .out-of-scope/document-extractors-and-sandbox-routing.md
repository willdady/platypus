# Document Extractors Beyond PDF and DOCX, and Routing File Parts to the Sandbox

Platypus extracts text from two binary formats, PDF and DOCX, and that set
stays fixed. Three ways of widening it are out of scope:

- a **document extractor Extension point**, letting a Plugin contribute
  extractors for other formats (MarkItDown, Docling, Tika, an OCR pipeline);
- **more extractors in core**, such as XLSX or PPTX;
- **routing a File part into the Sandbox** when the Workspace has one, in place
  of extracting or refusing it.

This rejects the mechanisms, not the need. Reading a spreadsheet, a slide deck
or a scanned PDF with a model that can't ingest it natively is already possible
today. See "What to do instead" below.

## Why this is out of scope

### The Sandbox already is the general-purpose extractor

A file a model can't read falls into one of two groups. Some are meant to be
_read_: a contract, a report. Others are meant to be _computed over_, or are
simply large: a workbook, a data export.

Extraction only ever serves the first group, and PDF and DOCX cover most of it.
For the second group, text in the Context window is the wrong tool whatever
produced it. The reporter of #2287 measured this on their own deployment with a
20-sheet workbook: with the extraction cap raised sevenfold, the model still
worked from 9 of the 20 sheets, did its arithmetic in reasoning, and paid for
the included text again on every later turn. A better extractor would have
produced better text and changed none of that.

A **Sandbox upload** handles both groups. The Agent reads the file with code,
gets an exact answer at any size, and the bytes never pass through the model.
It is also not limited to formats anyone planned for: an Agent can run
Tesseract on a scanned PDF or `openpyxl` on a workbook, with tooling the
Operator bakes into the Sandbox image or the Agent installs where the Sandbox's
host reachability allows it (ADR-0005). Every format an extractor Plugin would
add is one the Sandbox can already open.

### An Extension point costs more than the formats it would add

Once spreadsheets and large files are the Sandbox's job, what is left for a
fifth Extension point is narrow: OCR, and DOCX or PPTX with structure kept.
Against that, the point would change things that are deliberately simple today:

- **The classifier stops being static.** ADR-0051 has the backend gate and the
  composer warning share one classifier "so the warning and the refusal never
  disagree". With contributed extractors the extractable set differs per
  deployment, so the frontend has to ask the backend what it can do before it
  can warn about a file.
- **Slow work moves into the gate.** A fresh File part is verified by actually
  extracting it before the turn persists. That is milliseconds for `unpdf` and
  `mammoth`, and can be tens of seconds for OCR, so the proposal brings stored
  extraction results and deferred extraction with it.
- **The built-in extractors would have to become an always-on core Plugin**, so
  that a deployment with a pinned `PLATYPUS_PLUGINS` list does not lose PDF and
  DOCX on upgrade. That in turn raises whether an Operator may switch the
  fallback off, and in what order competing extractors run.

ADR-0014 accepted this kind of cost for Web-search backends because a self-hosted
Provider had no other way to search. Here there is another way.

### More core extractors mean hand-written parsers for hostile input

Extraction runs in-process in the backend, on bytes a User uploaded. Each new
format is a parser to maintain and an attack surface to defend. The XLSX
extractor proposed in #2289 shows the size of it: about 320 lines of hand-rolled
zip and OOXML parsing, with its own 100 MiB unpack limit, an output ceiling, and
guards against quadratic scanning and invalid character references. The result
is still lossy, since formulas and number formats are dropped.

A spreadsheet is also the plainest case of a file to compute over. Extracting
it replaces today's refusal, which is loud, with a truncated table, which is
quiet: the model answers confidently from part of the data. Truncated prose
degrades; a truncated table gives wrong totals.

### Routing by whether a Sandbox exists makes one gesture mean two things

The routing proposal kept a single attach action and let Platypus decide: text
as today, or the file placed in the Sandbox when one is reachable. It is
rejected on three grounds.

**The outcome becomes non-obvious.** The same file in the same Chat would be
extracted, truncated or placed in the Sandbox depending on the file's size, the
Agent selected and how the Workspace is set up. Neither the User nor someone
reading a bug report could tell which path ran. ADR-0028 already turned down
choosing the destination by file type, because "a guess the User cannot see is
worse than a choice they make", and it keeps drag-and-drop and paste as File
parts so that the common gesture keeps one meaning.

**The two destinations are not equivalent.** A File part belongs to one message
in one Chat. A Sandbox is keyed to the Workspace (ADR-0001): a file placed in it
persists after the Chat, is reachable from the Workspace's other Chats, lands at
the Sandbox root where it may collide with a file of the same name, and sits
beside code execution. A User attaching a sensitive spreadsheet to a Chat has
not agreed to any of that, and the Sandbox may run somewhere less trusted than
the model Provider.

**The two part kinds have different lifetimes.** A File part is resolved to
bytes on every turn. A Sandbox upload is a note of a past upload, never
re-sent. ADR-0028 keeps them as separate kinds for that reason.

Explicit choice costs some discoverability, and that cost is accepted. It is
addressed by telling the User about the other option, not by choosing for them.

## What to do instead

- **Upload to Sandbox**, in the composer's ➕ menu, for a spreadsheet, a slide
  deck, a scanned PDF or any large file. It needs an Agent with the `sandbox`
  Tool set and a Workspace Sandbox whose backend supports upload.
- **Declare the format native** on a model that reads it (ADR-0039). A File part
  the model ingests natively is sent unchanged and never extracted.
- **Bake converters into the Sandbox image** (Tesseract, LibreOffice, Python
  libraries) where the Sandbox has no route to a package index.

A Chat on a bare model has no Sandbox, so such a file is still refused there.
That is the intended shape: an Agent grants capability and a bare model is bare
(see
[`capability-discovery-for-ad-hoc-chats.md`](./capability-discovery-for-ad-hoc-chats.md)).

## What remains open

Two problems raised alongside these requests are real and are not rejected here:

- **The User is not told when the Sandbox is the better route.** A File part
  that will be truncated, or one that is refused as unreadable, should say so
  in the composer and point at **Upload to Sandbox** when that item is
  available. This is a hint; the User still chooses.
- **An inlined text file has no character cap.** Extracted text is capped per
  model, but a CSV, JSON or Markdown file is sent whole on every turn, bounded
  only by the inline size limit. This is a bug, not a scope question.

## Prior requests

- #2287 — "feat(backend): document extractor extension point, with
  unpdf/mammoth as a bundled plugin", and its follow-up comment proposing one
  attach action routed to the Sandbox
- #2289 — "feat(backend): extract text from XLSX attachments" (pull request)
