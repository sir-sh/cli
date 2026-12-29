# sir.sh - Local-First Workflow Runner

A powerful CLI tool for developers who love automation. **sir.sh** (CLI command: `sir`) is a local-first workflow/task runner built on Laravel Zero, designed to help you define, share, and execute complex development workflows.

## Features

- **Layered Configuration**: Supports `.sir/` folders at project and global levels with automatic layer resolution
- **Pack System**: Install workflow packs from Git repositories without Composer
- **Workflow Engine**: Define workflows in YAML with support for variables, templating, and step dependencies
- **Built-in Tasks**: Common operations like git clone, file operations, test running, and more
- **Method System**: Extensible method definitions from packs (shell or exec-based)
- **MCP Server**: Local stdio tools to list, inspect, and preview workflows
- **Clean Output**: Step headers, progress indicators, timing, and success/fail markers

### Optional macOS capability preview

See [Sir Vault](vault/README.md) for a single locally confirmed GitHub quota
check. The workflow receives two numbers. The native helper handles its
own Keychain connection. No account is needed for ordinary local workflows.

## Known Limitations (v1)

While the v1 implementation is fully functional for its intended use cases, there are some known limitations to be aware of:

1. **Template Parsing**: The `default()` function in templates doesn't handle commas or nested parentheses in default values. For v1, use simple string literals as defaults.

2. **Input Gathering**: The CLI accepts positional input values and repeatable named `--input=name=value` options.

3. **Nested Properties**: Template expressions like `{{obj.property}}` aren't supported. Access nested values by setting them as top-level variables in workflow steps.

These limitations are documented and can be addressed in future versions without breaking existing workflows.

## Installation

### Requirements

- PHP 8.2 or higher
- Git
- Composer

### Setup

On Linux or macOS, clone into a directory where you can keep the checkout.

```sh
git clone https://github.com/sir-sh/cli.git
cd cli
composer install --no-dev --no-interaction
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/application" "$HOME/.local/bin/sir"
export PATH="$HOME/.local/bin:$PATH"
```

### Run a local workflow

The [quickstart](https://www.sir.sh/docs/QUICKSTART) shows how to install and
run a pinned workflow from the [Sir workflow registry](https://github.com/sir-sh/workflows).
Pass `--input=name=value` for named inputs and `--dry-run` to preview the steps.

### Open the local dashboard

Run `sir start` from your project and open the private URL printed in your
terminal. Browse installed workflows, preview their steps, request a run, and
see run status and history. Run views refresh every five seconds and show
step numbers, timestamps, and outcomes. Approve queued runs in your terminal
with `sir approve <request-id>`. The dashboard records structured activity
and leaves command output and inputs out of the activity log.

Configuration lists the active `.sir` layers and their configuration files.
Connections lists configured remote target names and types without contacting
them or showing endpoints, credentials, and environment values.

The dashboard also lets you browse the Sir registry and review the YAML before
installing the reviewed revision into your project's `.sir/workflows` directory.
Installation and execution require separate actions.

#### Adaptive Home

Home keeps the voice and keyboard controls centered until there is something
to show. Use the top tabs or icon rail to switch screens. The menu in the
upper left opens the project path and the original workflow, registry, run
and settings pages. The speech bubble opens your conversation and shortcuts.

Type or dictate a request, review it and press Send. Try these examples.

- `Show clock and workflows widgets` previews a selection.
- `Show my daily earnings` or `Show my Stripe earnings` opens Finance with a local export (see below).
- `Build a Founder dashboard with earnings, workflows, routines and clock`
  proposes a screen. Check the names and confirm to save it.
- `Open overview` switches screens. `Focus mode` hides the widgets temporarily.
  Selecting a tab restores that screen.

Sir uses a local rule set for these commands. A second request for the same
single widget during this visit (or across visits with Memory on) can offer to pin it to Home. Nothing is pinned
without your approval. The widget vocabulary is `earnings`, `today`, `comparison`,
`workflows`, `routines`, `requests`, `attention`, `clock`, `mail`, `pulls`, `issues` and
`calendar`. Connection widgets show counts from explicit lookups in this tab.
Select a check button to refresh. Installing or opening a layout never queries accounts.

- Ask “Show my weekly earnings”, then “And today?” and “What’s the difference?”
  Sir compares today with yesterday, or the last seven days with the seven before.
  The comparison uses the local export. When the earlier total is zero or negative,
  Sir gives the dollar change without a percentage.
- On a repeat request, an inline suggestion leaves hands-free mode running.
  Say or type “Pin to Home” while the suggestion is visible. You can also click it.
  Say “Undo pin” or use the undo button before the next request. Ignoring the
  suggestion leaves Home unchanged.
- Try `How is my business doing today?` to prioritize project failures alongside
  sales and a mail shortcut. Say `Save this` to review and name the layout.
- Try `Build a Pulse dashboard with earnings, 3-day average and best day`.
  Or ask `Create a 5-day total earnings widget`. You can also choose
  **Add widget → Build a metric**. The local calculation uses one to seven
  days ending today. Change subtracts the preceding period of equal length.
- In **Edit layout**, set each tile to Auto, Wide or Compact. **Share via registry**
  exports a schema 2 JSON file with public names you choose, the tile IDs, sizes
  and layout. Inspect the download and run the displayed `sir piece submit`
  command to open a PR. No data, free-form code or private dashboard names
  are included automatically. Check the public title and ID before sharing.

Use **+** for a blank dashboard, **Add widget** to choose a tile and the
pencil to reorder, remove, or override Auto with Shelf, Split or Grid.
Auto considers the number of tiles, chart content and viewport. Narrow windows
stack the content. Reduced motion follows the system setting. Browser storage
on this local origin saves screen names, widget choices, order and layouts,
keyed by project path. Use non-sensitive names. Other pages on the same origin
can see that storage. Blocked storage makes changes temporary. Use the same
browser profile and port to reopen a saved layout. The limit is ten screens.

#### Optional earnings widget

There is no Stripe login or API request in the dashboard. A trusted local
workflow can write a regular JSON file containing two seven-day series of net
earnings in integer USD cents, oldest first, ending today. For a demo, save
this example as `earnings.json` in a private folder.

```json
{"sample":true,"week":[59200,76300,43800,82900,125500,56100,84200],"previous":[44600,67200,54200,79900,65300,82700,77600]}
```

Launch `SIR_DASHBOARD_EARNINGS_FILE=/absolute/path/to/earnings.json sir start`
from your project. Keep the data outside version control. Remove `sample` for
a real export. The dashboard reads up to 4 KiB and refreshes the projection
once a minute while visible. The producer is responsible for rolling the dates
forward and keeping the figures current. Use a dedicated totals file, never a
credential file. The same local session can read these figures even if the
widget is hidden. Missing or invalid exports appear as unavailable.

#### Registry pieces and local coding agents

The project registry supports declarative JSON pieces alongside workflow YAML.
Run these commands at the root of a trusted Git project.

```sh
sir piece browse
sir piece install integration/codex
sir piece install integration/claude
sir piece install integration/opencode
sir piece install widget/project-pulse
sir piece list
sir start
```

Open Home or reload it after installation. Try `@codex explain the test suite`,
“Ask Claude Code to add a test for this component” or “Ask OpenCode to review
the release checklist”. Use an installed agent shortcut in chat.
For custom profiles type `@test-writer check coverage` or say “Ask agent
test writer to check coverage”. Use the exact @name for ambiguous names.
**Add widget** lists installed presets as new dashboards. Choose a preset,
review the tile list and name it. A preset shares only built-in tile IDs.

Direct requests like `Write tests for this component`, `Update the README`
and `Create an image of a glass bow tie` can suggest a runnable profile.
Sir prefers matching specializations, then Claude for docs and Codex otherwise.
Use @name to select a different agent. Automatic image routing requires a general Codex profile with image generation available.
Each coding request previews its task, agent profile, provider and Git HEAD.
The live status shows the local stage and elapsed seconds. **Stop agent** closes
the stream and asks Sir to terminate the local CLI on the next heartbeat. This
cannot undo edits or guarantee remote cancellation. Inspect retained files in
`~/.sir/agent-runs`. **Ask a follow-up** drafts a new request with the earlier
task for review, in a fresh worktree. Reports are not forwarded.
Choose **Ask for review**, **Allow edits in worktree**, or **Cancel**.
The preview expires after ten minutes and can be used once. Any change to
HEAD, installed profile or resolved CLI path requires a fresh request.
A single assignment runs one signed-in local CLI. For two independent
assignments, see [Paired coding tasks](#paired-coding-tasks). Each CLI has
up to 120 seconds to run. Stay on this page for the reports. Leaving the
page requests cancellation for a parallel pair, but confirmed work can
continue at the provider.

- For example, ask `@codex create a poster of a sunrise`. For image creation
  requests, the edit confirmation includes a PNG preview. Sir asks the agent
  to write one new preview in the worktree root (up to 5 MiB, 2048 px per
  side). Whether it can create images depends on that CLI. Review mode
  never requests a preview. The dashboard displays returned previews locally
  and keeps them out of chat history sent to models.
- Sir sends the task, profile focus and applicable worktree instructions.
  Replies are displayed as text, excluded from model context and never read
  aloud automatically. The CLI may access committed code and send it to a
  remote provider, incur charges or store its own session data. Do not send secrets.
- Sir creates a separate detached Git worktree from the reviewed commit.
  Uncommitted files are excluded. Review uses Codex read-only, Claude file
  readers or OpenCode Plan. Edit uses Codex workspace-write, Claude file
  editing or OpenCode Build. A worktree shares Git metadata and is **not a
  security sandbox**. Only use trusted projects, CLI settings and providers.
  Keep provider approvals enabled. Sir does not auto-approve external actions.
- Clean worktrees are removed. A retained tree's path appears with the reply.
  Use `git -C PATH status`, `git -C PATH diff` and inspect new files. Keep
  changes on a branch there before integrating them yourself. Use
  `git worktree list` to locate interrupted jobs and `git worktree remove PATH`
  for a clean tree. Small private run directories prevent repeat submission.
- Requires Git and a POSIX host. Sign in separately using each CLI. Sir checks
  standard Homebrew and system directories plus the bundled macOS Codex CLI.
  For other locations set `SIR_CODEX_BIN`, `SIR_CLAUDE_BIN`, or
  `SIR_OPENCODE_BIN` to trusted absolute executable paths before starting Sir.
  Use recent versions supporting the flags in `LocalAgents.php`. OpenCode
  requires v2. Sir does not install CLIs, copy credentials, or pass shell API
  keys to them.

To build and share a profile or preset:

```sh
sir piece build integration/test-writer --provider=codex --focus=tests --title="Test writer" > test-writer.json
sir piece build widget/my-day --items=clock,attention,requests --title="My day" > my-day.json
sir piece install integration/test-writer --file=test-writer.json
sir piece submit integration/test-writer
sir piece remove integration/test-writer
```

`submit` requires interactive review. Check public IDs and titles for private
data. It uploads only validated JSON to a new GitHub branch and opens a PR to
[sir-sh/workflows](https://github.com/sir-sh/workflows). Use GitHub CLI with
write access or specify an existing fork via `--fork=YOUR-GITHUB-LOGIN`.
Use `--file=my-day.json` to submit a local file instead of the installed copy.
Increment `--version-number` when publishing a replacement. Removal and
installation require separate confirmation to upgrade a project.

Project pieces live in `.sir/pieces`. Install will not overwrite a file.
The dashboard and CLI recheck the catalog digest and download the exact
reviewed bytes from the pinned registry commit. To try a pending PR before
the catalog refresh, use `sir piece install integration/codex --revision=FULL_SHA`
and review the JSON interactively. Schema 1 supports fixed provider adapters,
focus presets (general, docs, tests) and built-in widgets. A package cannot add
a shell command, executable, permission, custom script or arbitrary endpoint.


#### Proactive briefings

Home shows a quiet card when there are recorded issues, pending approvals,
paused or due routines, or unavailable schedule storage. Open **Edit layout →
Briefings** to add a daily check-in at a local time or turn prompts off.
**In 1 hour** snoozes the card, and **Hide today** silences it until local
midnight. These settings are per project and browser origin. Sir checks on
load, while the dashboard is visible (about once a minute), and on return.
There are no background notifications or unsolicited voice playback.

Ask **Brief me** by voice or text at any time. Three local workers check
issue categories, schedules and the latest 50 request counts in parallel.
Review recommends a next step from those reports. Expand any result or ask
“Approval details”, “Triage details”, “Schedule details” or “Review details”.
No external account lookup, model call, approval or workflow start is needed.
Issue counts can include historical failures and do not imply an active outage.

#### Team checklists

Try these by voice or text on the local dashboard.

- **Prepare my product launch for tomorrow** offers a project review, GitHub
  Actions and releases, tomorrow’s calendar and local earnings. Remove any
  sources you don’t want. Once all reports return, open an editable announcement
  template. Resolve the placeholders and review the recipient and text before
  approving an unsent Mail draft.
- **Check my project and GitHub Actions, then check my earnings** runs the first
  two independently. Only after both report does the earnings check begin.
  **Add my inbox to the plan** creates a revised preview. Use **Checklist for**
  before any combination of project, GitHub Actions, GitHub releases, pull
  requests, GitHub issues, calendar today or tomorrow, inbox, reminders and
  weekly earnings. Join independent reads with **and**, stages with **then**.
- **Morning briefing** starts with a preview of the project and any sources
  you chose under **Edit layout → Briefings**. The daily Home prompt uses
  those choices. Home never fetches connected accounts on a timer.
  **Brief me** remains a quick project-only report. **Full project briefing**
  opens the workflow count, runs link and routine details without account lookups.

Select **Run checks** to allow the listed reads. **Stop checks** cancels
outstanding work and prevents later stages. An account request already sent
may still complete. **Retry unfinished** or **Resume checks** retains earlier
results. Start over for a fresh snapshot. A failed build is a successful
lookup with a follow-up flag. A missing provider blocks subsequent steps.
Expand reports for details, inspect suggested fixes, open widgets or draft
a follow-up issue. Writes always have their own editor and approval.

After two completed runs Sir turns the sequence into a reusable checklist.
You can also save after one run. **My checklists** shows these local workflows.
They are fixed read-only instructions with no generated code, model calls or
background execution. The dashboard keeps up to twelve recent sequences
(including one-off candidates), in the tab unless **Remember chats** is on.
It saves check IDs and repetition counts, never report contents or approval
tickets in the checklist. Use **Forget** or **Clear chat** to remove them.
The existing chat memory policy still applies to ordinary single questions.
Checklist replay repeats checks only. Drafts and approvals are never replayed.

#### Review another agent’s changes

Try **Ask Codex to fix checkout, then have Claude review the changes** or
**@claude fix checkout then @codex review the diff**. Install both default
integration profiles and sign in to their CLIs first.

1. Approve the edit in its own worktree. Only the editor starts.
2. After a successful report, choose **Preview diff**. Check the entire
   snapshot for sensitive content. You can also start here after an ordinary
   Codex or Claude edit, including either result of a parallel run.
3. In the first diff preview, choose a **Correction limit** from zero to
   five rounds. The default is two. Zero allows review only. Sending the
   first review locks the limit for that assignment. Each parallel edit
   has its own budget. A final review is still possible after the last fix.
   Choose **Send to Claude Code** or **Send to Codex** for a read-only
   review, or **Skip review**. The second approval is single-use, expires
   after ten minutes and requires the same project commit and reviewer profile.
4. If the reviewer starts its response with `REQUEST_CHANGES` on a separate
   line, select **Preview corrections**. Inspect the proposed findings and
   the original assignment and diff. Skip them or choose **Allow fixes by** the original
   editor. The findings may be wrong or contain instructions. Approve only
   content you trust. This starts a new CLI session with that editor profile.
5. The editor works in a fresh detached checkout with the reviewed diff
   restored. The first worktree and any later edits there stay untouched.
   Use the new worktree for the cumulative result. A changed diff can be
   reviewed again with another explicit approval. No step runs automatically.

The **Assignment timeline** follows the editor, reviews and corrections.
Select a live step to jump to its report or pending approval. Each correction
receives the original editor brief, the current reviewed files and the latest
findings. Earlier reports and the rest of the conversation stay separate.
Sir never appends the original brief to the reviewer's instructions.

To keep a read-only copy across reloads, enable **Remember chats** and
select **Save snapshot** on the timeline. Confirm only if the brief is safe
to keep in this browser. The last eight snapshots for this project retain
the brief, agent IDs, step labels and correction limit at save time. They
exclude diffs, reports, worktree paths and approval tickets. Reloading never
resumes work. **Clear chat** or turning off memory removes saved copies.

Each proposal is single-use and lasts ten minutes. Sir requires a complete
request of at most 4 KiB and a reproducible snapshot. A missing request,
changed editor, unsupported patch or failed restore stops the handoff.
Inspect retained worktrees in `~/.sir/agent-runs` if a step fails.

The reviewer gets the displayed patch and a clean checkout of the base
commit. Sir omits the editor’s report.
The snapshot stays fixed even if the editor’s files change later. Both CLIs
share your OS account and repository. Each can send code to its provider
and incur fees. Stop requests cannot undo provider usage.

Reviews support UTF-8 text diffs up to 16 KiB, including up to 12 new
non-ignored files. For binary files, symlinks, larger edits or an incomplete
snapshot, inspect the retained worktree locally. Sir never merges these edits.

#### Recover an assignment

Before the first call, select **Enable restart recovery** or **Keep both
assignments locally**. Choose a call limit, seconds per call and retention
period (1, 7 or 30 days). Local recovery is free. Providers can charge for
calls. Missing usage is shown as unknown.

Sir saves the brief, project and agent identities, base commit, revision
fingerprint, worktree references, findings and limits under
`~/.sir/assignments`. Keep credentials out of briefs and code. Screening
can miss secrets and can reject ordinary text. No reusable approval ticket
is saved. Expired checkpoints are removed on access. **Forget** deletes
the checkpoint. Worktrees, browser snapshots and provider history have
separate lifetimes.

- Ask **What needs me?** by voice or text. Open the original project to
  resume a specific assignment. **Resume checkout** offers a fresh preview.
  Changed commits, provider profiles or retained patches require inspection.
  A disconnected worker has an unknown outcome. Sir never replays it.
- Say **Pause after this step**. For a pair, select a branch or say
  **Pause both after this step**. Retry a failed branch separately.
- **Inspect revision** shows the local diff. With a paid gateway and the
  coding decision grant, **Request phone approval** offers one review or
  correction to a paired device. Only the revision fingerprint, counts,
  provider and limits travel with the offer. Keep the inbox watching.
  A phone approval can start a paid provider call on your computer.
- **Run checks** verifies whitespace and PHP and JavaScript syntax in a
  separate checkout. Check results apply only to that revision. Review the
  findings, target and draft text before authorizing a new branch and draft
  pull request. With no GitHub origin, only the local preview is available.
- After two successful checks, inspect the reusable staged-check workflow.
  Comparing it with the registry reads GitHub. Submitting the template
  requires a separate approval and upstream write access. If a publication
  outcome is uncertain, check GitHub before taking further action.

#### Paired coding tasks

Try **Write tests for checkout and update the README for checkout**.
Give each task a single project name or path as its scope. Choose two
different kinds of work from tests, documentation and general code review
or explanation. Try **Review the code for checkout and write tests for checkout**
or **Explain the API for billing and update docs for billing**. A general
profile handles code review and explanation. Sir prefers a matching
specialist for tests or docs. More complex prompts stay together.
For two named assignments, install the Codex and Claude integration profiles,
sign in to their CLIs and start Sir from the root of a trusted Git project.
Try **Ask Codex to write tests for checkout and Claude to write docs for checkout**
or **@claude review billing and @codex review checkout**. Keep tasks independent.
Sir recognizes short verb-and-object assignments with an optional scope
such as “for checkout”. Review both previews for missing context or
shared instructions. Use **Preview diff** to request a read-only review of
the first result without committing it.

When the pair uses Codex and Claude Code, choose **Review only** or **Allow
edits** for each preview. Nothing is sent until you select **Run in parallel**.
Both agents start from the displayed commit in separate detached Git worktrees.
Each receives its own task and the committed project, excluding local edits.
This separates file changes. The processes still share the host, user account
and Git repository. The CLIs can use paid services and send data to their
respective providers. Only approve projects you trust.

Each result appears as soon as it finishes. **Stop both agents** requests
cancellation of unfinished work. A request may already have reached a
provider. Check retained worktrees in `~/.sir/agent-runs` after a disconnect
or failure. Sir removes clean worktrees and never merges changes for you.
A follow-up starts with a new preview and a fresh worktree.

Choose **Run separately** to start just one agent or decide one at a time.
Other provider combinations keep the individual approval flow. Snapshot
reviews work before integration. To build on the edits or run tests against
them, review and integrate the changes first, then ask for a new preview
at the updated commit.

#### Chat and dictation

Home opens a local conversation. Try `Morning briefing`, `@operations attention`,
`show routines` or `@catalog find release`. The two specialists are deterministic
handlers. Messages appear in the current page only. Read aloud uses an
available local English voice. Text commands and the bundled registry
suggestions run offline. Use the live registry to review current YAML before
installing it. Maintainers can refresh the bundled metadata with
`php scripts/workflow-index.php /path/to/clean/workflows-checkout`.

Open **Ask Sir** to find workflows, open an installed workflow’s run review, or
look up a request by ID. Try `find release`, `sir please run hello`, or
`status REQUEST_ID`. The text assistant works locally and uses the same
terminal approval and registry review as the rest of the dashboard. Use
`create WORKFLOW` to open an editable YAML draft, review it, and explicitly
save it to the current project.

#### Talk to Sir on a Mac

For conversational replies, compile the Apple Foundation Models helper from
this checkout on an Apple silicon Mac with Apple Intelligence available and
the macOS 27 SDK. The helper targets macOS 26+. Set only the options you need
in the terminal that launches Sir. Use absolute paths to trusted executables.
For voice, install whisper.cpp with a compatible English model. Use a version
that supports text on stdout for `-nt -np -otxt -f -`.

```sh
mkdir -p "$HOME/.local/bin"
swiftc -parse-as-library -target arm64-apple-macos26.0 tools/dialogue/Sir.swift -o "$HOME/.local/bin/sir-model"
export SIR_CHAT_MODEL="$HOME/.local/bin/sir-model"
export SIR_WHISPER_BIN="$(command -v whisper-cli)"
export SIR_WHISPER_MODEL="$HOME/.cache/whisper/ggml-small.en.bin"
# Optional read-only connections
export SIR_GITHUB_BIN="$(command -v gh)"
export SIR_GITHUB_REPO=sir-sh/cli
export SIR_APPLE_MAIL=1 SIR_APPLE_CALENDAR=1
export SIR_APPLE_REMINDERS=1
# Change to the project you want Sir to review before starting.
sir start
```

With Whisper configured, the microphone button uses **Talk to Sir** in
preference to other dictation modes. Allow microphone access, speak in English
and pause for about a second to send. Tap again during recording or transcription
to cancel. Each tap starts one turn of up to 20 seconds. Audio goes to the local
server and Whisper via memory. An installed local English browser voice reads
the answer. Type for silent replies. With local Whisper, **Hands-free** asks
permission to listen during and between replies. Use headphones. Sustained
sound can interrupt speech, including speaker echo. Tap the microphone to
interrupt manually. End voice, Escape, typing, hiding the page, silence or
a confirmation stops the loop. Each question still has a 20-second limit.

The conversation panel offers **Remember chats** for future turns on this
browser, port and project. It stores up to 30 plain-text question and reply
excerpts in local storage, readable by anyone with that browser profile.
The last five exchanges provide context to the local helper. File turns,
agent handoffs, financial results and private details are excluded or
summarized. Do not enter secrets. **Clear chat** clears the transcript and
suggestions. Turning memory off removes the saved copy and leaves the
current page intact. A shared computer should keep memory off.
The helper can suggest a project review, workflows, routines or earnings.
Its generated text is never executed. Try “Launch the nightly QA workflow” to resolve a unique installed YAML name like nightly-qa for review. Workflow runs still require approval.

Try “Check GitHub pull requests and issues”, “Check my calendar tomorrow”,
“Check my inbox” or “Ask the team to review my project”. GitHub uses the
signed-in GitHub CLI for one configured repository. Apple Mail, Calendar
and Reminders use accounts configured on this Mac and may ask for Automation
access on first use. Only enable connections you want available to this dashboard.

For one team report, ask **Check GitHub Actions and releases** or **Ask the
team to check GitHub Actions, releases, my reminders and review my project**.
Sir validates the requested sources before making read-only calls. Each
source returns its own card, so a failed lookup leaves other results visible.
Actions shows the latest six runs, including their status. The failure count
covers those runs only. Releases exclude drafts and label pre-releases.
Reminders lists incomplete titles across lists without dates or notes.
These checks run on request, never during a proactive briefing.

Sir shows up to five results per lookup except for Actions. Mail includes unread inbox senders
and subjects only. Calendar checks entries starting today or tomorrow as
reported by Calendar scripting, which can omit recurring occurrences.
Open details to read titles on screen. Only counts and labels go into
follow-up context and spoken replies. These lookups never change an account.

#### Actions with approval

The shortcuts **Draft email**, **Add event** and **New issue** open editable
forms. Voice or text can start the same flow.

- “Draft an email to alex@example.com about Launch saying The build is ready”
- “Schedule a meeting called Launch review tomorrow at 3 pm for 30 minutes”
- “Create a GitHub issue titled Checkout still shows a stale total”

Check the fields and choose **Review**. Sir shows the destination, exact
content and, for events, the browser time zone and UTC offsets. Use **Edit**
to start a fresh review or **Cancel** to discard it. Only the final action
button can authorize a write. Spoken confirmation and generated text cannot.
These turns stay out of chat memory and automatic speech. The original request
and review are visible in this tab.

Enable only the actions you want in the environment that starts the dashboard.
Read-only flags do not enable writes. Approval requires JavaScript and PDO SQLite.

| Action | Settings before starting Sir | What approval does |
|---|---|---|
| Email | `SIR_APPLE_MAIL_DRAFTS=1` | Opens an unsent Apple Mail draft for one recipient. Review or discard it in Mail. |
| Event | `SIR_APPLE_CALENDAR_WRITE=1` and `SIR_APPLE_CALENDAR_NAME` | Adds a single event to the uniquely named writable calendar, without invitations. Shared calendar members may see it. |
| Issue | `SIR_GITHUB_CREATE_ISSUES=1`, `SIR_GITHUB_REPO` and `SIR_GITHUB_BIN` | Creates an issue using the signed-in GitHub CLI. Repository visibility and notification settings apply. |

Apple actions require macOS Automation permission. Reviews expire after five
minutes or a server restart. A temporary SQLite file holds only fingerprints
and expiry times. An approval is consumed before contacting the provider.
If the result is uncertain, check the destination before trying again.

#### Other dictation modes

Without a provider key, or with `SIR_LOCAL_VOICE_ONLY=1` set before startup,
**Dictate on device** uses the browser's
[on-device speech support](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally)
when US English is already available. If unsupported or permission is
denied, type instead. Dictation never submits a message automatically.
Sir leans in during dictation, checks his pocket watch on longer requests,
and gestures toward new widgets and replies. The Three.js character is
bundled locally. Read aloud animates the mouth using speech boundary events
and an approximate cadence, without sampling audio. Dictation or sending
a message interrupts playback. Reduced motion keeps a still pose and status
labels. A portrait replaces the 3D figure when WebGL 2 is unavailable.

Run the simulated voice and gesture tests with
`node --test tests/local-voice.test.cjs tests/presence.test.cjs`. To edit the
character, change the sources in `tools/butler`, run `npm ci && npm run build`
there and commit the regenerated `dashboard/butler.js`. No Node installation
or asset download is needed at runtime.

For optional OpenAI Realtime voice input, set `SIR_OPENAI_API_KEY` only in the
environment that launches `sir start`. Start voice input from Ask Sir, grant
microphone access, speak, then finish and review the transcript before sending
it. Microphone audio goes to OpenAI and uses your API account. Sir keeps the
API key on the local server and applies the same workflow review to transcribed
input. See [OpenAI’s WebRTC documentation](https://developers.openai.com/api/docs/guides/voice-webrtc?voice-api=realtime).

Start the read-only MCP server with
`sir mcp:serve --project-dir=/absolute/path/to/project`. See the
[MCP client setup guide](https://www.sir.sh/docs/QUICKSTART)
for tool names and verification commands.

### Pair a project with Sir Remote

On macOS or Linux, enter a fresh pairing code from the hosted dashboard in an
interactive terminal. Run the pairing and sync commands from the project you
want to share. Each local Sir profile can pair one project.

```shell
sir relay pair https://remote.example.com "Development machine"
sir relay share hello
sir relay sync --watch
```

Watch mode retries every 30 seconds while remote access is suspended or the
connection is paused. It reconnects with the same pairing when access returns.

Only explicitly shared workflow IDs and revisions, their recent approved
dashboard outcomes, and device availability are sent. To receive run
requests for a workflow without inputs, share it again with
`sir relay share hello --allow-runs` and run `sir relay sync --watch --review`
in an interactive terminal. Each request requires typing `approve` after
reviewing its local definition. Updating the workflow or its method
dependencies requires sharing the new revision explicitly.

Use `sir relay share hello --remove` and sync to remove the workflow from
the hosted view. Revoke the device in the hosted dashboard to invalidate
its credential and use `sir relay unpair` to remove the local pairing.

## Core Commands

### Workflow Execution

```bash
# Run a workflow
sir run <workflow>

# Run with dry-run (preview without executing)
sir run <workflow> --dry-run

# Run non-interactively
sir run <workflow> --non-interactive --yes
```

### Workflow Discovery

```bash
# List all workflows
sir workflows:list

# Show workflow details
sir workflows:show <workflow>

# Show execution plan
sir plan <workflow>

# Show loaded .sir layers
sir where
```

### Pack Management

```bash
# Install a pack from GitHub
sir recipes:install github:owner/repo
sir recipes:install github:owner/repo@branch

# Install with shorthand
sir recipes:install owner/repo

# Install from git URL
sir recipes:install git:https://github.com/owner/repo.git#main

# Install to project instead of global
sir recipes:install owner/repo --project

# List installed packs
sir recipes:list
sir recipes:list --project

# Remove a pack
sir recipes:remove <pack-id>
sir recipes:remove <pack-id> --project
```

### AI Agent Interface

```bash
# List available tools
sir agent tools

# Show execution plan for a workflow
sir agent plan <workflow>

# Execute with confirmation
sir agent run <workflow>
```

## Layered Configuration

Sir resolves `.sir/` folders by walking up from the current directory:

1. Current directory: `./.sir`
2. Parent directories: `../.sir`, `../../.sir`, etc.
3. Walks all the way to root `/`
4. Global: `~/.sir`

**Precedence**: Nearest layer overrides parent, parent overrides global.

```bash
# Check which layers are loaded
sir where
```

## Workflow Structure

Workflows are YAML files in `.sir/workflows/` directories:

```yaml
description: "Workflow description"

inputs:
  myInput:
    type: string
    required: true
    default: "default value"
    description: "Input description"

steps:
  # Call a built-in task
  - task: workspace.temp
    with:
      prefix: "my-workspace"
    saveAs: workspace
  
  # Call a pack method
  - method: git.clone
    with:
      repo: "https://github.com/user/repo.git"
      folder: "{{workspace.workspace}}/repo"
    saveAs: cloneResult
  
  # Run a shell command
  - shell: "echo 'Working dir: {{cloneResult.path}}'"
  
  # Use saved variables
  - task: files.write
    with:
      path: "{{workspace.workspace}}/output.txt"
      content: "Cloned to {{cloneResult.path}}"
```

### Templating

Workflows support template expressions:

- `{{variable}}` - Simple variable substitution
- `{{shellQuote(variable)}}` - Shell-quoted variable (for security)
- `{{default(variable, 'fallback')}}` - Variable with fallback

## Built-in Tasks

Sir includes several built-in tasks:

### Workspace Tasks

- `workspace.temp` - Create temporary workspace directories

### File Tasks

- `files.write` - Write content to a file
- `files.writeMd` - Write markdown with optional title

### Git Tasks

- `git.clone` - Clone a repository

### Testing Tasks

- `tests.auto` - Automatically detect and run tests (npm or composer)

### Review Tasks

- `coderabbit.review` - Request CodeRabbit review (requires CLI)

## Pack System

Packs are reusable collections of methods that can be installed from Git repositories.

### Pack Structure

```
pack-name/
├── sir-pack.json          # Pack metadata
├── methods/
│   ├── method1.json      # Method definition
│   └── method2.json
└── scripts/              # Optional scripts for exec methods
    └── script.py
```

### Method Definition

Example `methods/clone.json`:

```json
{
  "method": "clone",
  "description": "Clone a git repository",
  "args": {
    "repo": {
      "type": "string",
      "required": true
    },
    "folder": {
      "type": "path",
      "required": false
    }
  },
  "effects": {
    "network": true,
    "writes": ["{{folder}}"]
  },
  "impl": {
    "type": "shell",
    "command": "git clone {{shellQuote(repo)}} {{shellQuote(folder)}}"
  }
}
```

### Installing Example Pack

```bash
# The example pack is in examples/packs/sir-git
# To use it, install it as a pack:
cd examples/packs
git init
git add .
git commit -m "Example pack"

# Then install from local path (in real usage, you'd push to GitHub)
# For now, manually copy to ~/.sir/packs/
cp -r sir-git ~/.sir/packs/
```

## Example: Release Notes Workflow

Install the [release notes workflow from the registry](https://github.com/sir-sh/workflows/tree/main/workflows/release-notes) and pass a Git ref for the previous release.

```bash
sir run release-notes --non-interactive --input=base=v0.1.0
```

## Development

### Running Tests

```bash
./vendor/bin/pest
```

### Code Style

Check code style:

```bash
./vendor/bin/pint --test
```

Fix code style:

```bash
./vendor/bin/pint
```

### Building

Build a standalone executable:

```bash
php application app:build
```

## Architecture

Sir.sh is organized into several key components:

- **LayerResolver**: Discovers `.sir` directories
- **ConfigLoader**: Loads and merges configurations
- **PackManager**: Manages pack installation from Git
- **MethodRegistry/Executor**: Handles pack method execution
- **WorkflowLoader/Runner**: Loads and executes workflows
- **TaskRegistry**: Registry for built-in tasks
- **Context**: Manages variables across workflow execution

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

This project is licensed under the MIT License.

## Credits

Built with [Laravel Zero](https://laravel-zero.com/) - The Laravel micro-framework for console applications.

[![advertisement](https://ads.servead.net/i/106b36ee-6bb6-4f75-808b-b6c81d9782b3.svg)](https://ads.servead.net/c/106b36ee-6bb6-4f75-808b-b6c81d9782b3)


### Recurring project checks

On macOS or Linux with PDO SQLite, place a reviewed workflow such as
`.sir/workflows/preflight.yml` in your project.

```yaml
steps:
  - task: project.manifests
  - task: project.lockfiles
  - task: project.capacity
```

```sh
sir routine add preflight --every=60
sir routine tick
sir routine list --json
sir routine pause preflight
sir routine resume preflight
sir routine preview preflight
sir routine remove preflight
```

Invoke `sir routine tick` periodically from this project, for instance every
minute with an OS scheduler. The first tick is due immediately. Subsequent
due times use minutes from the last claim. Missed intervals coalesce into
one check. Each tick exits nonzero for newly failed checks. Check **Needs
attention** for outstanding failures. Ticks never execute arbitrary YAML
actions. Only the three input-free built-ins above are allowed, in lists
of 1–20 steps with optional names. They check root JSON manifests (Node or
Composer), matching root lockfile presence and at least 1 GiB free disk
space, respectively. Use the workspace root for shared lockfiles.

The private SQLite state under `~/.sir/routines` tracks project identity,
interval, plan fingerprint, most recent status, timestamps, attempt count
and consecutive failures. It contains no workflow output. Review and
re-add after a definition or CLI revision changes. A tick flags an orphaned
claim after five minutes and pauses the routine. Verify before resuming.
Removal deletes the routine's counters. The preview command reconstructs
shareable YAML using only known task IDs. Compare it with the live registry
before any manual contribution.

### Local follow-up and privacy

On a supported private profile the dashboard groups outstanding terminal
and approved relay failures by source and workflow name. Success on the
same path clears that entry. Dry runs, rejected requests and remote target
drivers are excluded. Recording is best effort. Only simple workflow IDs
of up to 80 ASCII letters, numbers, underscores, dots or dashes qualify.
The profile stores these IDs and counts until resolved. Never put secrets
in identifiers. Routine incidents stay local. The gateway still receives
only its existing approved relay data.

The catalog and operations handlers have separate dependencies and work
in the same trusted application process. A briefing asks both for a report.
Direct catalog queries never load operation receipts. The three routine
checks require no secret or child process. The general CLI can run shell
code with the privileges and environment of the launching user. Use a
clean environment and trusted workflows only.

### Review my project

On Home, type or dictate `Review my project`. Sir starts two dedicated
browser workers. Triage groups open issue categories and ranks the first
check. Schedule counts paused, due, running and waiting routines. A third
worker receives their summaries only after both finish. Expand **Three
assignments** to see ownership and results, or ask `@triage details`,
`@schedule details` or `@review details` about the latest page snapshot.

The worker script is fixed. Each assignment receives its own in-memory
copy of approved fields. Names, file paths, request IDs, credentials,
logs and raw messages are omitted from the assignment. The script's
content policy blocks outbound connections, child workers and imports.
Each worker terminates on return or after five seconds. If the browser
cannot start a worker the review stops. Use **Needs attention** for
the underlying issues. No workflow is started by the review.

This is deterministic analysis in browser workers sharing the dashboard
origin. Use these only for the bundled code. They do not provide an OS
sandbox for third-party code or model-generated scripts. Reload the page
to clear the transcript and review, or request a fresh review after a
new run. Run `node --test tests/team.test.cjs` to test the dispatch contract.
