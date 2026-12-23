# Forge browser extensions

## Time Tracking

On supported sites, GitHub issues show who else is tracking the issue on projects you can access. Hover or focus the names to see the full list. The list refreshes every minute while visible. Wire the optional `issueTrackers` callback and passive authentication described in the host guide.

On sites with shared shortcuts, star a task from the timer or the last tracked row. Select a row to start immediately, including when switching from another timer. The two newest favorites stay visible until you scroll. The last completed task appears above them unless starred. Favorites belong to your signed-in employee account on that site.

Open the Corner **C** in the Chromium toolbar to record time from any tab. Enter a description and choose a project before starting. You can edit both while tracking. Search for a project or tag and choose **Create** if the name is new and you have permission. Choose **No tag** to clear the tag. Choose **Open timesheet** to compare timers on the connected site. The registry showroom runs a separate demo timer using local sample data. Use **Stop timer** to save the entry, or the trash icon beside it to delete the running entry and discard its tracked time. Deletion asks you to confirm the task. You can also switch to another task. On a GitHub issue, click **Start timer** to track its repository, issue number and title. The extension matches the repository name to a Forge project you can track. For example, `the-corner-factory/up4it` matches **Up4it**. GitHub Projects issue panes use the selected issue’s repository. When no project matches and you can create Forge projects, **Start timer** asks you to confirm creating a project named after the repository and tracking the issue on it. If another timer is running, the confirmation also names the timer that will stop. Multiple matches require choosing a project from the toolbar.

Pin the Corner **C** to see a green dot in the icon’s upper-right corner while your timer runs. Starting or stopping from GitHub, the toolbar or a connected website with timer notifications updates it immediately. While the popup is closed, the extension checks Forge about once a minute. Hover over the icon for its status. If Forge is unreachable, the badge clears until the next successful check.

### Install and connect

See [local testing and connection troubleshooting](./time-tracking/CONTRIBUTING.md).

1. Install The Corner Factory: Time Tracking in Chrome. For local development, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the [time-tracking](./time-tracking) folder.
2. In the same browser profile, sign in to your Forge site, open **Time Tracking**, and click **Connect browser extension**.
3. The extension shows the requesting site's address. Check it, click **Connect**, then allow access to that site if Chrome asks. When the extension confirms the connection, choose **Return to Forge**. Reload any GitHub issue that was already open when you installed the extension.

Connecting a different site replaces the current connection after the new site verifies your session. For older Forge sites or a custom endpoint, you can still enter the full HTTPS API endpoint in the extension's **Settings**. Local development also supports HTTP on `localhost` and `127.0.0.1`. **Disconnect** forgets the endpoint, its project preferences and its recovery drafts.

Existing installations keep their previously configured Forge site. The toolbar remembers its project choice per endpoint and employee. Chromium must allow extension requests to carry the site's session cookie. [Chromium extension cookie behavior](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies#partitioning-and-samesite-behavior)

### Host contract

After a successful timer change, send `{ type: "forge-time-tracking:timer-changed" }` from the connected top-level page. The extension checks the same origin and permission as the connection check, then refreshes the toolbar and open views from Forge. The message cannot start or stop a timer.

Deploy the site's [Time Tracking extension adapter](https://github.com/the-corner-factory/forge-registry/blob/main/docs/time-tracking.md#browser-extension) at `/api/extensions/time-tracking` with the host's staff session resolver, permitted projects and timer service. Site pairing derives that endpoint from the requesting tab's origin. The worker sends credentialed JSON requests using the browser's Forge session cookie.

The tracker can send `{ type: "forge-time-tracking:connection-status" }` to check whether to show **Connect browser extension**. The extension replies with `{ connected: true }` only when the top-level page’s own `/api/extensions/time-tracking` URL matches the saved endpoint and Chrome still allows access. Otherwise it returns `{ connected: false }`. This check creates no pairing request and reads no timer data.

The registry handler defaults to the official Web Store extension, `cendminghofpnifmgijgjjighmidoiao`. To also support the unpacked build for development, configure the handler's `extensionOrigin` as `chrome-extension://hlhbbgmbfabhkeijojpahcfnkehdjagl`.

| Request | Successful JSON response |
| --- | --- |
| `{ action: "status" }` | `{ running: boolean }` |
| `{ action: "state" }` | `{ actorId, projects: [{ id, name }], running: null \| { projectId, taskName, version } }` |
| `{ action: "createAndStart", actorId, expected, repo, taskName }` | `{ ok: true }` |
| `{ action: "start", actorId, expected, projectId, taskName }` | `{ ok: true }` |
| `{ action: "stop", actorId, expected }` | `{ ok: true }` |
| `{ action: "deleteRunning", actorId, expected }` | `{ ok: true }` |

Background status checks require the adapter with `status` support. They check the current employee session without renewing it. If upgrading an older adapter, reconnect the extension to resume background checks.

Hosts that support project creation include `canCreateProject: true` in the state response for eligible employees. The host rechecks permission and saves the project and timer in one transaction.

Hosts that support deleting the employee’s current entry include `canDeleteRunning: true` in the state response when that entry can be deleted.

Use the current timer revision for `expected`, or `null` when idle. A conflict returns 409 so the user can review a changed account or timer. Forge applies its existing project access and billing rules and preserves every positive duration, including less than one minute.

The extension stores the endpoint and project choices locally. Starting from an issue sends its repository, number and title to the configured Forge endpoint. The popup uses the task name the employee enters.

### Editable state (v2)

The worker requests `{ action: "state", apiVersion: 2 }`; on HTTP 400 only, it retries plain `state` for older hosts and retains the legacy popup. V2 includes categories, permitted creation, nullable project and complete running metadata (`id`, `start`, `taskName`, `categoryIds` with zero or one ID, `billable`, `version`). `workspaceUrl`, when supplied, must have the endpoint's origin.

The popup sends `start`, `update` and `stop` with the reviewed actor/version and all four editable fields. Both project and description are required. Text is preserved exactly. Updates retain the running entry identity and start. Stop captures unsaved fields atomically. Creation sends `{ action: "createProject" | "createCategory", actorId, name }` through the host's existing permissions. GitHub keeps its issue-specific flow and cannot read popup drafts or create arbitrary records.

Drafts are stored locally per endpoint and employee before debounce/network writes. Reopening the popup keeps recovered fields local until you edit again. Editing resumes autosave for a running timer. Recovery never automatically repeats a timer command. Private drafts are not an encrypted backup.

### Editing defaults

The popup calls the site's shared categories **Tags**. Select several tags while the timer runs and see their names below the picker. **New project** and **New tag** open their inline forms when the host allows creation.

Use inline editing and optimistic feedback for editable extension interfaces. Retain failed drafts, preserve newer typing and show save/retry status. Authoritative permissions, revisions and destructive confirmations remain enforced by the host.

### Verify

Run `node --test tests/*.test.mjs` with Node.js 22.12 or later.

For the real-extension journey, start a **disposable** seeded TC host under Portless with the demo timer idle, then run:

```sh
TEST_BASE_URL=https://tc-timer-preview.localhost:1355 \
NODE_EXTRA_CA_CERTS="$HOME/.portless/ca.pem" \
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
node --test tests/inline.browser.mjs
```

The test uses the demo `admin@example.com` / `admin` account (override with `TEST_EMAIL` and `TEST_PASSWORD`), writes only fixture timer/project/category data and launches an isolated Chromium profile. Install the matching Chromium via `playwright install chromium` first. It pairs through the site's **Connect browser extension** button. The test grants the exact local host in a disposable manifest, so the native Chrome permission prompt and installed Store build need manual verification. Set `HEADED=1` to watch. No production credentials or database should be used.

### Package for the Chrome Web Store

Run from the repository root with npm and Python 3.

```sh
npm run package
```

The command writes `dist/time-tracking.zip`. It includes uncommitted edits to tracked files. Stage new extension files with `git add` to include them. To package a release tag or commit instead, run `python3 scripts/package-extension.py time-tracking <ref>`.
