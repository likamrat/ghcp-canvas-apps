# Canvas apps for the GitHub Copilot app

These Canvas apps open beside your chats in the GitHub Copilot app. Each installs separately and keeps its data on your computer.

| App | What it does |
| --- | --- |
| [Artifacts](apps/artifacts/README.md) | Find and keep the files your chats produce. |
| [Thoughts](apps/thoughts/README.md) | Keep ideas for later without losing focus on your current task. |
| [Context Monitor](apps/context-monitor/README.md) | See which sessions have room to continue and which are nearing their context limit. |
| [Screenshots](apps/screenshots/README.md) | Find the screenshot you need without digging through old chats. |
| [Tracker](apps/tracker/README.md) | Track work and subtasks by status. Update the list yourself or ask Copilot. |

Each app's README has screenshots, a copy-ready install prompt, and instructions for using it.

On Copilot versions that support request-driven extensions, the apps appear in the Canvas picker without starting in every chat or worker. A provider starts when its canvas is opened, including when Copilot restores an already-open panel. Copilot can still ask for approval when it needs to start the provider. Existing personal installs must be updated separately; changes to `main` don't update those copies.

## Development

Use Node 24 or later. Run `node --test` from the repository root.

Keep each app's `extension.json` in sync with its discovery copy under `.github/extensions/`. The extension uses the app copy to register the same canvas and actions at runtime.

Keep `branding.css` and `ui-icons.svg` identical across app folders. The tests check both files. To check controls in the browser for Artifacts, Context Monitor, Screenshots, or Thoughts, run `tests/canvas-ui.browser.mjs` through Playwright's run-code tool on the local app fixture.

Use sample data in README screenshots. Describe behavior in terms of what triggers it, rather than the branch or session where it was introduced.
