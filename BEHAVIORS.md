# Script Behaviors

Gotchas worth knowing before running anything. All four scripts walk
`~/Documents/Hand_Theracraft/Component_assets` and write a `report-<timestamp>.md`
into the **current working directory**.

## All scripts

- **`.skip` parks anything.** A file or folder named `<name>.skip` or
  `<name>.skip.<ext>` (e.g. `old_take.skip.mp4`, `scratch_folder.skip.`) is
  invisible to every script here: not a component, not an asset, not an issue,
  never sent to Canva, never converted. The status report lists what was
  skipped under "Tree notes". Note the hthp seeder has no such rule — it only
  ignores dot-prefixed names — so a `.skip` folder that still holds a
  `meta.json` would still be seeded; keep parked folders free of `meta.json`
  or ask for the seeder to learn the rule.

- **No database awareness.** Nothing here connects to the DB or checks whether a
  component already exists. Duplicate protection on seeding is entirely the
  backend seeder's business.
- **Almost no asset validation.** Duplicate titles, missing `.txt` summaries,
  and empty `final/` folders are not detected — they surface at seed time. The
  one exception is the missing-caption check in `meta_generator.js` below.
- Failures are per-item: one bad folder is reported and the run continues.

## meta_generator.js

- **Never overwrites an existing `meta.json`.** Default mode is create-if-missing;
  existing files are reported as skipped.
- **Never renames, moves, or deletes anything.** The only write is `meta.json`.
- **Titles come from the component folder name, not from filenames.** Renaming
  files inside `final/` has no effect on any field.
- **A rename does not refresh an existing title.** Because existing files are
  skipped, `title_hpc` stays frozen until you run `--retitle`.
- `--retitle` rewrites **only** `title_hpc` from the folder name.
  `documentation_hpc` is never touched (it holds hand-written EMR documentation
  text); every other field, key order included, is preserved. It is
  idempotent — and it will flatten hand-tuned titles that intentionally differ
  from the folder name, so preview with `--dry-run` first.
- `--dry-run` writes nothing but still produces the report.
- A component leaf is any folder containing `final/`. Folder depth is flexible;
  intermediate folders map positionally to quality fields per `DOMAIN_CONFIGS`.
- Unrecognized type folders produce a **warning and no file**, not a guess.
  A missing domain folder is a warning, not an error.
- Fields the folder structure can't supply are written as `null`/placeholders and
  must be hand-edited before seeding. NOT NULL quality fields missing at seed
  time hard-fail the seed.
- Splint booleans (`isfo`/`isho`/`iswo`/`iseo`) are written as **quoted strings**
  (`"false"`) on purpose — the backend's `parseAndValidateBool` throws on a JSON
  boolean. Keep them quoted when hand-editing.
- **The default image is chosen by filename, not by `meta.json`.** Put `(d)` in
  one image's name inside `final/` — the seeder picks the first image whose name
  contains it, else index 0. This script writes no `default_index` key; older
  files still carry one and the seeder has always ignored it, so a file saying
  `0` while a `(d)` name selected index 2 was simply wrong.
- **Warns when more than one image in `final/` is marked `(d)`.** Reported under
  "Ambiguous default image", and never blocking — the seeder still creates the
  component, taking the first marked image in sort order. The warning exists
  because that pick is silent and depends on sort order rather than on anything
  you chose. Images only: a `(d)` in a video filename is not a marker. Runs on
  every leaf regardless of `--dry-run`, `--retitle`, or an existing `meta.json`.
- **Warns when a component has a video in `final/` but no caption in `audio/`.**
  Reported under "Videos missing captions" in the report and counted in the
  console summary. Report-only — it never blocks `meta.json` creation, and it
  runs on every leaf regardless of `--dry-run`, `--retitle`, or whether a
  `meta.json` already exists. Only `final/` counts; videos left in `original/`
  or `bg_removed/` are ignored. Captions are matched by extension (`.srt`,
  `.vtt`), not by name, because the naming in `audio/` is inconsistent.
  **The backend seeder skips these components outright** — they will not be
  created until a caption file exists, so treat this section as a to-do list
  before seeding. User-uploaded components may have a video without captions;
  this expectation applies only to admin components.
- `--folder <path>` overrides the assets root; useful for testing on a copy.

## meta_remap.js

Run with `npm run remap:dry` first, then `npm run remap`.

- **Rewrites one key, by name.** The field, old value and new value are the
  `REMAP` const at the top of the file — edit that, not a CLI flag. Matching is
  on `meta[field] === from`, never on searching the file for a string.
- **`REMAP` is blank between jobs and the script exits 1 while it is.** Fill it
  in, dry-run, run, then blank it again. That is what stops a finished migration
  re-firing because someone ran the command out of habit. `field` is any
  top-level meta.json key, so the script is general — the header lists the jobs
  it has run.
- **`attribute_type` cannot be remapped by this script.** `FORBIDDEN_FIELDS`
  makes it exit 1. Every meta.json with `exercise_type: "stretch"` also has
  `attribute_type: "stretch"`, and only the first was renamed to `prom` — the
  dosage still lives in `hpc_schedule_attributes_stretch` and the backend's
  `insertHpcExercise` compares `attribute_type === "stretch"` literally. A
  find/replace across these files, or lifting that guard, makes the seeder throw
  `Unsupported attribute type: prom` on every PROM component.
- **Never creates a `meta.json`.** Leaves without one are listed under "No
  meta.json" for `meta_generator.js` to handle.
- **Preserves everything else** — key order, hand-tuned dosage, the quoted splint
  booleans, keys added later. Only the one value changes.
- **Idempotent.** A second run reports every file under "Already <to>" and writes
  nothing.
- Walks the whole tree rather than per-domain, so `--folder` can point at a copy
  of a single domain. The asset tree is not under version control — rehearse on a
  `cp -R` copy before running live.
- `--dry-run` writes nothing but still produces the report.
- Files whose value is neither `from` nor `to` are counted by value in the report,
  not listed individually.

## bg_removal.js

- **Uses Canva's background removal API** (preview API) and **costs Canva AI
  credits** — one removal per image. Requires `CANVA_CLIENT_ID` and
  `CANVA_CLIENT_SECRET` in `.env`; exits immediately if unset.
- Needs a one-time browser sign-in: `npm run canva:login` (`canva_auth.js`) saves
  tokens to `.canva_tokens.json` (git-ignored). The script refreshes them itself;
  run the login again if it reports the sign-in failed.
- Each photo is uploaded to the Canva account and **the upload and the cutout stay
  in that account's uploads**. The script does not delete them.
- Stops the whole run early (report still written) if Canva says signed out,
  not permitted, or out of credits.
- Skips a component entirely if its `bg_removed/` is **non-empty**, and skips any
  individual output file that already exists. Existing outputs are never replaced.
- Will **not create** a missing `bg_removed/` folder — it warns and moves on.
- Only `.jpg`/`.jpeg` inputs. Canva returns a transparent PNG; `lib/flatten_white.swift`
  flattens it onto white and saves the JPG (macOS only). Output is sRGB, where
  the old remove.bg outputs kept the camera's Display P3 profile.
- `--folder <path>` overrides the root, for rehearsing on a copy.

## rtf_to_txt.js

- **Deletes the source `.rtf`** after a successful conversion. This is the only
  destructive operation in the repo, and there is no dry-run.
- **Overwrites** an existing `.txt` of the same name (via `textutil`).
- Root path is hardcoded; no `--folder` override.

## lib/

Shared code imported by `meta_generator.js`, `component_status.js` and
`add_components.js` (`meta_remap.js` still carries its own copy of
`collectLeaves`). `lib/seed_rules.js` is a **hand-maintained copy** of the
backend seeder's enum lists, dosage table, limits and skip/fail wording, dated
in its header. Nothing in this repo imports from or reads the hthp checkout —
the two are allowed to diverge; update `seed_rules.js` by hand when the seeder
changes.

## Values ahead of the app

`PENDING_APP_VALUES` in `lib/seed_rules.js` lists values asset_scripts may
create before the app accepts them. The dashboard form offers them and the
folder checks accept them, but validation still mirrors the seeder, so a
component using one shows `meta_json: error (… is not in the app yet …)` and is
never counted as ready to seed. When the app adds a value, move it from
`PENDING_APP_VALUES` into `ENUMS` and delete it from the pending list.

The list is empty. Exercise type `misc` and body part `upper_extremity` went
through it and were added to the app on 2026-10-04. Misc defaults to perform
for 60 seconds, 3 sets, 2 times a day, the same dosage the app suggests.

## component_status.js

Run with `npm run status` (writes CSVs), `npm run status:dry` or `npm run todo`
(print only).

- **Read-only on the asset tree.** The only writes are its own CSVs in
  `~/Documents/Hand_Theracraft/component_status/` and a `report-*.md` in the
  cwd. CSVs are overwritten in place; nothing is ever deleted. A CSV left over
  from an earlier run that is no longer produced is listed as stale, not removed.
- **One CSV per domain, and per exercise type** (`exercise_arom.csv`,
  `exercise_prom.csv`, `exercise_resistance.csv`, `exercise_misc.csv`,
  `splint.csv`, `education.csv`, `soft_tissue.csv`), plus `_overview.csv`
  (counts) and `_todo.csv` (every component with anything to look at: pending or
  error cells, a non-complete `seed_status`, and all `issues`, with `next_step`).
  Grouping is by the *folder-level* exercise type, so a leaf with a broken
  meta.json still lands somewhere.
- **Also writes `index.html`** next to the CSVs: the same data as a page with
  tabs, search, filters and colored cells. It is a static snapshot (regenerate
  with `npm run status`). For a live page with Finder buttons see
  `dashboard.js` below. Numbers cannot follow `file://` links, so the CSVs have
  no clickable path cell.
- **Every pipeline cell is `complete`, `pending`, `n/a` or `error`**, sometimes
  with a detail in parentheses. Filter a column on "pending" to see the work.
  Done-ness flows backwards from `final/`: once final has images, the
  `images_taken`/`bg_removed` cells read `n/a (final done)` rather than
  pending, because some final images never pass through bg_removed.
- **Video is optional.** No video in `original/` → the video/caption/audio
  cells are `n/a`, not pending.
- **`video_web` is the encoded copy** (`web/`, written by `video_encoder.js`).
  `pending (run npm run encode)` while `final/` has a master and `web/` has
  nothing; `pending (stale, …)` when the master is newer than the copy;
  `error` with two videos in `web/`. The seeder uploads from `web/` only, so
  `seed_status` predicts `video not encoded` for an unencoded component.
  (The status columns still work this way. Whether a component is *supposed*
  to have a video is only used by `checklist.js`, below.)
- **`seed_status` predicts the backend seeder** in its own words:
  `pending: <skip reason>`, `error: <fail reason>`, `complete`, or
  `n/a: no meta.json` (the seeder only discovers folders with a `meta.json`).
  The seeder's "already seeded" check needs the database and is not predicted;
  duplicate titles within the tree are flagged in `issues` instead.
- **Typo folders (`aduio/`, `bm_removed/`) are counted but flagged.** The
  pipeline cell says `complete` because the file exists, while `seed_status`
  says what the seeder will actually do (it does not see `aduio/`).
- `issues` is never blocking: folder case/typos, extra subfolders, CapCut temp
  folders, folder-vs-meta mismatches, more than one video or `(d)` image in
  final, stray files, duplicate titles/folder names, and the `web/` checks
  (master with no web copy, stale copy, more than one video in `web/`,
  non-video file in `web/`, and a `web/` video carrying the Finder "hidden"
  flag — present on disk but invisible in Finder; fix with `chflags nohidden`).
- `--folder <root>` and `--out <dir>` override the tree and output folder.
  Rehearsing on a copy with `--folder` defaults `--out` to a sibling of that
  copy, so the real CSVs are untouched.

## add_components.js

Run with `npm run add:dry` first, then `npm run add`.

- **Only ever creates.** Refuses a target folder that already exists, creates
  `meta.json` and the summary with the `wx` flag (fail-if-exists), and never
  writes inside a directory that existed before the run. Nothing under the
  asset root is deleted, renamed or overwritten.
- Creates the five asset subfolders — `final`, `bg_removed`, `original`,
  `audio`, `web` — empty. `web/` is for `video_encoder.js` only.
- Reads `~/Documents/Hand_Theracraft/component_status/new_components.csv`. If it is missing a
  header-only template is written. Columns: `name, domain, body_part,
  exercise_type, contraction_type, equipment, splint_type,
  primary_joint_location, education_type, education_path_type,
  soft_tissue_type, summary, status`. `summary` is optional text for the
  component's `.txt`. Fill only the columns that apply to the domain;
  values are the app's snake_case enum values (e.g. `forearm_elbow`,
  `resistance_band`, `isotonic`).
- **Rows with any text in `status` are skipped forever.** The script fills
  `status` with `created <date>`, `exists: <path>` or `error: <message>`.
  Blank the cell to retry a row. The previous file is kept as
  `new_components.csv.bak`.
- **Numbers cannot save a CSV in place** — it saves `.numbers` and the script
  never sees your rows. Edit the intake file in a text editor, or File →
  Export To → CSV from Numbers.
- Folder name is the slugified `name` (lowercase, `_` between words). The
  component "exists" if a folder with that name is anywhere in the domain, or
  any `meta.json` in the whole tree already has that title.
- `meta.json` is built from the row (`contraction_type` and `equipment` are
  taken from the row, not sniffed from the name) with the same dosage defaults
  `meta_generator.js` writes. The summary `.txt` holds the `summary` column, or
  is created **empty** so the status sheet shows `summary_txt: pending (empty)`
  until you write it.
- `misc` is a valid `exercise_type` (timed dosage, see above). The
  `forearm_elbow/misc` folder on disk still seeds as `arom` because that is
  what its meta.json says.
- `--folder <root>` and `--csv <path>` override the tree and intake file.
  Rehearse on a `cp -R` copy first.


## dashboard.js

`npm run dashboard` — live status page in Chrome, with **Finder** buttons.

- Starts a tiny http server on `127.0.0.1:4848` (localhost only) and opens it in
  the default browser. Leave the terminal running; Ctrl+C stops it. `--port <n>`
  if 4848 is taken, `--no-open` to skip launching the browser, `--folder <root>`
  as usual.
- **Every page load rescans the tree**, so "Refresh (rescan)" is the only sync
  step; no CSV regeneration needed while it runs.
- **+ Add component** opens a form: name, domain, and only that domain's
  fields as dropdowns of valid values (contraction type appears only for
  resistance), an optional summary textarea, and a live preview of the folder
  it will create. Submitting posts to `/add`, which uses the same create-only
  code as `add_components.js` (`lib/add.js`): refuses existing folders/titles,
  `wx` writes, never overwrites. The page rescans afterwards.
- **Finder** asks the server to run macOS `open` on that component's folder.
  `/open` only accepts a path that resolves inside the assets root and is a
  directory; anything else is a 400. **Files** opens Chrome's own listing of the
  folder (view only). **Copy path** copies the absolute path for ⇧⌘G in Finder.
- **`npm run dashboard:lan`** also makes it reachable from other computers on
  the same Wi-Fi. They need the private link printed at startup
  (`http://<this Mac's address>:4848/?key=…`, a new key each run); visiting it
  once sets a cookie, and without it they get a 401. Remote visitors can browse
  and use "+ Add component"; Finder / Files / Copy path act on this Mac's disk,
  so they appear, and `/open` works, only on this Mac. macOS may ask once
  whether to allow incoming connections for node: choose Allow.
- `/add` and `/open` refuse requests whose `Origin` header is not this server,
  so another web page open in Chrome cannot drive them. Apart from `/add`
  (which only creates new component folders) the server writes nothing.
- The same page is what `component_status.js` writes to `index.html`; opened via
  `file://` it has no Finder button (Chrome cannot open Finder from a page).

## checklist.js

Run with `npm run checklist`. Writes `checklist.html` into
`~/Documents/Hand_Theracraft/component_status/` and opens it; print it or save
it as a PDF from the browser.

- **Only things to shoot.** A component is listed when it has no images in
  `original/`, `bg_removed/` or `final/` (needs images), or needs a video and has
  no video in any of those (needs video). Shot-but-unfinished work is left off.
- **Which components need a video:** exercises do, splint/education/soft tissue
  don't, unless the folder has a `scripts.json` saying otherwise:
  `{ "video": false }` or `{ "video": true }`. Add one only for exceptions.
- **`scripts.json` is for these scripts only.** It sits next to `meta.json`, but
  the seeder never reads it, so nothing in it reaches the database. An invalid
  file, an unknown key or a non-boolean `video` shows in the status `issues` and
  is printed by the checklist run.
- Grouped by domain, then by the folder levels (body part · exercise type, etc.).
  Each row has a box for images and/or video and a blank notes column.
- `--folder <root>`, `--out <dir>`, `--no-open`. Nothing under the asset root is
  written.

## audio_generator.js

Three commands. Turns each component's summary into narration with the ElevenLabs voice **Sofia** and saves it as `audio/<name>_audio.mp3`. Settings (voice, model, pause length, speech rules) live in `lib/audio_config.js`.

- **`npm run audio:dry`** — scan, run the spelling/grammar check, and preview exactly what Sofia would say plus the ElevenLabs character total. Changes nothing, creates no files.
- **`npm run audio:fix`** — the same scan, then walks you through each suggestion: **y** writes the fix into the text file it came from, **s** skips it (you've seen it and it isn't an issue; the text stays as written), **c** cancels the run so you can address it yourself. Cancelling writes nothing for the component you were on; components already finished keep their fixes. Voices nothing. Needs a terminal.
- **`npm run audio:go`** — scan and check everything first. **If anything is flagged, it lists it all and voices nothing** — run `audio:fix`, then `audio:go` again. Otherwise it voices every ready component.

Details:

- **Create-only.** A component is skipped if `audio/` already holds any `.mp3`, so existing Judith narration is never touched. The output is copied with fail-if-exists. To re-voice, move the old mp3 into `old_asset_storage/` by hand first.
- **Only components that need audio:** a non-blank root summary `.txt` *and* a video (`.mp4`/`.mov`) in `original/` or `final/`. Everything else is listed under "Skipped" with the reason.
- **Spoken text:** `audio/<name>_voiceover.txt` if it exists, otherwise the summary (first root `.txt`, same rule as the seeder). Never put the voiceover file in the component root — the seeder would take it as the summary.
- **The check (Claude Opus 5.5) only reports.** The only time the script edits a summary is a **y** in `audio:fix`. Needs `ASSET_SCRIPTS_CLAUDE_API` in `.env`; costs a few cents across the whole tree.
- **`audio/<name>_check_ok.txt` is a temporary review marker.** `audio:fix` writes it when you finish a component (every suggestion answered, or nothing flagged); it lists your y/s answers and a fingerprint of the text. `audio:go` treats a matching marker as approval (no re-check, so a skipped item can't block the run) and **deletes it once that component's mp3 is saved**. A marker you can see means "reviewed, not yet voiced". Editing the text after review breaks the fingerprint, so it is checked again. Ignored by the status script and the seeder (only `.mp3`/`.srt`/`.vtt` in `audio/` matter to them).
- **One line = one instruction.** Each non-blank line is voiced separately and joined with `LINE_PAUSE_SEC` (1.0 s) of silence (ffmpeg). Blank lines don't add a longer pause.
- **Speech rules are plain substitutions** (`SPEECH_RULES`): `/` → "or", `%`/`°` spelled out, brackets become a spoken aside, joint abbreviations spoken letter by letter (`MCP` → "M C P"). They change only what is spoken, never the summary.
- **Sofia's saved default voice settings are used** (no `voice_settings` sent). Don't add a lower `speed` to slow her down — it changes how the voice sounds; fix pacing in the voice design instead.
- **Costs ElevenLabs characters** (needs `ELEVENLABS_API_KEY`; `audio:dry` prints the total first). At most 2 requests run at once (the plan allows 3).
- Captions are not generated — they stay manual in CapCut.
- **One component:** add its folder name, e.g. `npm run audio:go bicep_curl` (or `-- --only bicep_curl`). Don't write `--bicep_curl` — npm treats `--` words as its own options. Limits any mode to one component; `--folder <root>` overrides the tree. Walks the domain folders only, so `old_asset_storage/` is never scanned.

## video_encoder.js

Encodes each component's master video for the web before seeding. The master stays in `final/` and is never touched; the web copy is written to `<component>/web/<same stem>.mp4`, which holds videos only and is the **only** folder the hthp seeder takes a video from (it never falls back to `final/`). Settings live in `lib/video_preset.js` so a future server-side encoder can reuse them: H.264 (`libx264`, preset slow, CRF 22), short side capped at 720px (never upscaled), `yuv420p`, AAC 96k, metadata stripped, `+faststart`. Needs `ffmpeg`/`ffprobe` on PATH.

- **`npm run encode:dry`** — lists every master with its size, resolution, audio handling and the `web/` path it would write. Encodes nothing.
- **`npm run encode`** — encodes every master that has no `web/` copy yet. Takes `--limit 3` to do a few for a spot-check, `--only <text>` to match on path, `--crf <n>` (lower = bigger/sharper), `--force`, `--folder <root>`. Pass flags after `--`, e.g. `npm run encode -- --limit 3`.

Details:

- **The only writes under the asset tree are new files inside `web/`** (and the `web/` folder itself). Nothing is deleted, moved or renamed.
- **Create-only and resumable.** A master whose `web/` copy exists and is at least as new as the master is skipped, so a stopped run picks up where it left off. ffmpeg writes to `__<name>.partial.mp4` first (a `__` prefix, which every script and the seeder ignore) and renames it into place only when it finishes, so an interrupted encode never leaves a truncated file. The output then has its Finder "hidden" flag cleared explicitly: on this Mac something marks dot-named files hidden asynchronously, and the first full run left most `web/` videos invisible in Finder while present on disk.
- **Stale copies are reported, not replaced.** A `web/` video older than its master (by mtime — the master was re-exported after the encode) is listed under "Stale" and skipped. `--force` re-encodes stale *and* existing copies; it is the one case where a file in `web/` is overwritten.
- **Two videos in `web/`** is an error row: the script will not guess which one to replace. Keep exactly one.
- **Silent audio is dropped.** A source with no audio track, or one whose loudest sample is at or below −70 dB, is encoded with no audio track.
- **Domain folders only** (`Exercise`, `splint`, `education`, `soft_tissue`), same as `audio_generator.js`; `old_asset_storage/` and `misc_assets/` are not scanned.
- **"Check these"** in the report flags HDR sources (colors can shift going to `yuv420p`) and any encode that came out no smaller than the master.
- Time: about 10 s for the largest (37 MB) file on this Mac; the whole library takes a few minutes.

## finder_tags.js

Colours component folders in Finder from `component_status`'s own check, so finished work shows at a glance. macOS only (uses `osascript`).

- **`npm run tags:dry`** — lists every tag it would add or remove. Changes nothing.
- **`npm run tags`** — applies them. Runs only when called; `npm run status` does not touch tags.

Rules — only Green and Yellow are ever managed:

- **Green** is added to a component whose seed status is `complete` and removed from one that is not.
- **Red is yours** ("needs redo"). It is never added or removed, and a Red folder never gets Green even when complete; those are listed under "Complete but tagged Red".
- **Yellow** is added to every `.skip` file or folder (parked items). It is never removed.
- Every other tag on a folder is kept.
- **The only change under the asset tree is the Finder tag list** (an extended attribute) of the items named in the report. Nothing is created, moved or deleted, and file contents and file dates are untouched. **A tagged folder's own modified date does change** (macOS updates it when the tag is written; nothing inside it changes). No script here reads folder dates — the encoder's stale check compares the video files themselves.
