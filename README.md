# RobRun Discord Bot

RobRun is a Discord bot for coordinating teams, registering member houses, and managing member services for a roleplay community. It provides slash commands and interactive Discord panels for team administration, XP rankings, house registration, raids, and selling requests.

RobRun is built from the **Forgecord JavaScript bot framework** (framework version recorded as `1.3.0` in `package.json`) and extends its source architecture with RobRun-specific commands, data workflows, and Components V2 interfaces. Forgecord is a scaffolding project; this repository contains the bot implementation and its local framework integration rather than importing a separate Forgecord runtime package.

## Contents

- [Project overview](#project-overview)
- [Framework and architecture](#framework-and-architecture)
- [Features](#features)
- [Technology stack](#technology-stack)
- [Project structure](#project-structure)
- [Installation](#installation)
- [Configuration](#configuration)
- [Slash commands](#slash-commands)
- [Interactive panels](#interactive-panels)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Documentation roadmap](#documentation-roadmap)

## Project overview

RobRun centralizes community workflows that would otherwise require manual tracking:

- Create and manage teams, assign leaders and members, and track team values and XP.
- Maintain persistent team information messages and show an XP leaderboard.
- Let members register and update one house record, including an optional uploaded screenshot.
- Let members request a raid against their registered house and notify team members.
- Collect selling requests and let authorized administrators prioritize and finalize a selling session.
- Provide help, bot statistics, and translation resources for Arabic, English, and French.

Bot-facing commands, panels, prompts, and operational messages use English by default. House registration, editing, and public house information are bilingual in English and Arabic. Locale resource files remain available for framework features.

## Framework and architecture

RobRun follows the JavaScript template architecture documented by [Forgecord](https://github.com/Boda335/forgecord/tree/main/js). Forgecord supplies the reusable bot foundation and conventions; the RobRun-specific domain logic lives in this repository.

### Framework integration

The local `NEXUS` client in `src/handlers/Nexus.js` extends the Forgecord-style base client in `src/Base/baseClient.js`. The client initializes the configured `good.db` driver, exposes the logger and centralized error handler, loads plugins, and starts the project loaders. Forgecord is identified in package metadata, but is not an installed dependency in `package.json`; its integration is present as project source.

The framework layer provides:

- Directory-based loading for commands, events, interaction components, and reusable functions.
- A Discord.js client base, collections, cooldown support, and message/slash command routing.
- Centralized error handling and a shared logger.
- Plugin lifecycle hooks and reload support.
- Database-driver initialization through `good.db`.
- Configuration validation and shared localization infrastructure.

RobRun adds the business features and data workflows: team rules and counter allocation, house screenshot storage, raid cooldown and recipient delivery, selling request prioritization and session history, plus the associated panels and command behavior. The core integrations are in `src/core/`; Discord entry points are in `src/Commands/` and `src/ComponentsAction/`.

The framework's upstream documentation describes the general template. For exact behavior and configuration, this README and the checked-in RobRun source are authoritative. The requested `plane.md` and a separate framework manual are not present in this checkout.

### Interaction and UI conventions

Interactive message layouts use Discord Components V2 builders and `MessageFlags.IsComponentsV2`. Panels use containers, text displays, sections, separators, buttons, and select menus as appropriate. Modals are submitted through the interaction handlers and are not reused as message components. The house screenshot input uses Discord's modal File Upload component.

## Features

### Teams and XP

- Teams have a sequential team number, name, one leader, up to two additional members, and financial/XP values.
- Team creation is restricted by the configured `TEAM_ADMIN_ROLE_ID`; an administrator selects the leader separately from the creator.
- Management operations include rename, add/remove members, change leader, adjust XP, and edit money, laundering, and penalties.
- Each team has a public Components V2 information message. Mutations refresh it, and startup reconciliation recreates missing posts.
- Penalties record a violation description, fine amount, issuer, status, and payment history. Administrators can review unpaid penalties, confirm payment, and inspect history; public team information shows current unpaid fines.
- Users cannot be added to multiple teams; membership is limited to three people total.
- `/team leaderboard` ranks teams by XP with team number as the deterministic tie-breaker. Detailed team information is available in persistent public messages and the management panel; `/team info` is not registered.
- Team management and the leaderboard support interactive Components V2 views.

### Houses

- A user can register one house with district, settlement name and number, and location.
- An optional screenshot can be uploaded and is stored under `data/house-screenshots/` after type and size validation (8 MiB maximum).
- Users can edit house details, replace the screenshot, or remove the stored screenshot.
- Each house has a persistent bilingual Components V2 information message in `HOUSE_INFO_CHANNEL_ID` (or legacy `HOUSE_NOTIFICATION_CHANNEL_ID`). Registration posts it; edits replace it; startup reconciliation repairs missing messages.

### Member services: raids and selling

- The persistent Member Services panel offers Raid and Selling actions in the configured guild and channel.
- Raid requests require a registered house and use a configurable per-user, per-guild cooldown. The bot posts a public raid notice and queues direct messages to unique team leaders and members. Individual DM failures do not stop the queue.
- Members submit a selling amount through a modal. Team membership is optional. Duplicate pending requests from the same user are rejected.
- Selling administrators review pending requests in five-request pages. Requests are prioritized by current team XP rank, with unassigned members after ranked teams and deterministic ordering for ties.
- Administrators can select requests across pages, enter a strict 24-hour selling time, and finalize a session. Accepted requests are removed from the active pending queue and retained in session history before DM and public announcement delivery.

### Localization and framework utilities

- Language resources are in `lang/ar.json`, `lang/en.json`, and `lang/fr.json`. `/lang` explains the English default and bilingual house interface.
- Framework utilities include help, ping, bot statistics, plugin loading, logging, and hot reload.

## Technology stack

| Area | Implementation |
| --- | --- |
| Runtime | Node.js `>=20.19.0` |
| Language | JavaScript (CommonJS) |
| Discord API | `discord.js` 14.x (resolved version in the current lockfile: 14.28.1) |
| Framework | Forgecord JavaScript architecture, version metadata `1.3.0`; integrated as local source |
| Database | `good.db` 2.x; JSON is selected by default, with SQLite, MongoDB, and MySQL driver support in the client |
| Environment loading | `dotenv` |
| Tests | Vitest (`npm test`) |
| Logging | Winston, daily rotation, and optional Better Stack Logtail transport |
| Other notable packages | `systeminformation`, `ms`, `module-alias`, `express` |

The dependencies are declared with `latest` for most packages, so use the committed `package-lock.json` and `npm ci` for a reproducible install. No TypeScript, build, or lint script is defined in `package.json`.

## Project structure

```text
.
├── rob.js                         # Entry point, config validation, database choice, startup
├── settings/
│   ├── config.js                  # Environment variables mapped to runtime config
│   └── framework.js               # Framework-level presence and error logging settings
├── src/
│   ├── Base/                      # Discord client, database adapters, base abstractions
│   ├── Commands/                  # Slash and prefix command definitions
│   ├── ComponentsAction/          # Button, select-menu, and modal interaction handlers
│   ├── core/                      # Team, house, selling, raid, views, i18n, logging, errors
│   ├── events/                    # Discord lifecycle, message, and interaction events
│   ├── functions/                 # Command registration, interaction dispatch, utilities
│   ├── handlers/                  # Loaders, Nexus client, reload, startup helpers
│   └── plugins/                   # Optional Forgecord-style plugins
├── lang/                          # Arabic, English, and French translations
├── data/                          # Local app data and uploaded house screenshots
├── database/                      # Default JSON database file location
├── test/                          # Vitest unit and interaction-flow tests
├── .env.example                   # Safe configuration template
├── Dockerfile                     # Container image definition
└── docker-compose.yml              # Container orchestration configuration
```

The database service uses `good.db` tables rather than a separate ORM model directory. Domain helpers in `src/core/` own table access and validation.

## Installation

### Requirements

- Node.js 20.19 or newer and npm.
- A Discord application and bot token.
- A Discord server where the bot can be installed with the intents and channel permissions needed by the configured features.
- The default JSON database works locally without a separate database service.

### Setup

```bash
git clone https://github.com/Boda335/robrun_bot.git
cd robrun_bot
npm ci
cp .env.example .env
```

On Windows PowerShell, copy the environment template with:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and set at least `TOKEN`. `ID` should contain the Discord application/client ID. Configure the role, guild, and channel variables required by the features you plan to use. Do not commit `.env` or production credentials.

Start the bot:

```bash
npm start
```

For development with automatic restarts:

```bash
npm run dev
```

Slash commands are registered from loaded command definitions during the Discord `clientReady` event. By default registration is global; optionally set `SLASH_GUILD_IDS` and change `settings/config.js` if you want guild-scoped registration. Global command updates may take time to appear in Discord.

### Database selection

The current entry point selects the `JSON` driver in `rob.js`, which stores data under `database/database.json`. The client also supports `Sqlite`, `MONGODB`, and `MySQL`; selecting a remote driver requires changing the database object in `rob.js` and supplying valid connection settings there. No database connection string environment variables are currently defined in `.env.example`.

Team, house, selling, raid cooldown, and panel settings are stored in named `good.db` tables. House image files are separate local files under `data/house-screenshots/`, so include that directory in persistent backups and deployments when house images need to survive restarts or container replacement.

## Configuration

All environment names below are read by `settings/config.js` or are documented in `.env.example`. Values marked “conditional” are only needed for the associated feature. Numeric durations are milliseconds unless stated otherwise.

| Variable | Required | Purpose and format |
| --- | --- | --- |
| `TOKEN` | Yes | Discord bot token. Required by startup validation. Keep secret. |
| `ID` | Recommended | Discord application/client ID, 15–25 digit ID. |
| `PREFIX` | Optional | Prefix for enabled message commands; defaults to the template placeholder if unset. |
| `OWNER_IDS` | Optional | Comma-separated Discord user IDs allowed to run owner-only commands. |
| `NODE_ENV` | Optional | Runtime mode, normally `development` or `production`. |
| `TEAM_ADMIN_ROLE_ID` | Conditional | Role ID required for team creation/management and selling review. |
| `TEAM_INFO_CHANNEL_ID` | Required for persistent team messages | Text channel where Components V2 team information messages are posted. |
| `HOUSE_INFO_CHANNEL_ID` | Required for persistent house messages | Text channel for bilingual house information messages. `HOUSE_NOTIFICATION_CHANNEL_ID` is a legacy fallback. |
| `PENALTY_NOTIFICATION_CHANNEL_ID` | Optional | Channel for new penalty notices; defaults to `TEAM_INFO_CHANNEL_ID`. |
| `HOUSE_NOTIFICATION_CHANNEL_ID` | Legacy optional | Fallback text channel ID for house information messages when `HOUSE_INFO_CHANNEL_ID` is unset. |
| `MEMBER_SERVICES_GUILD_ID` | Conditional | Guild ID that owns the member services panel and workflows. |
| `MEMBER_SERVICES_CHANNEL_ID` | Conditional | Text channel ID where `/member-services` posts or refreshes the persistent panel. |
| `RAID_ANNOUNCEMENTS_CHANNEL_ID` | Conditional | Text channel ID for public raid announcements. |
| `RAID_NOTIFICATION_ROLE_ID` | Conditional | Role ID mentioned by a raid announcement. |
| `RAID_COOLDOWN_MS` | Optional | Positive raid cooldown duration; default `3600000` (one hour). |
| `MEMBER_DM_DELAY_MS` | Optional | Delay between queued member DMs; default `1000`. |
| `SELL_REQUESTS_CHANNEL_ID` | Conditional | Text channel ID where new selling request notices are posted. |
| `SELL_ANNOUNCEMENTS_CHANNEL_ID` | Conditional | Text channel ID for finalized selling session announcements. |
| `SELL_PANEL_SESSION_TTL_MS` | Optional | Selling review panel session lifetime; default `840000` (14 minutes). |
| `SERVER_TIMEZONE` | Optional | IANA timezone for selling-time interpretation; default `Africa/Cairo`. |
| `SLASH_GUILD_IDS` | Optional | Comma-separated guild IDs. Used when slash registration is configured for guild scope. |
| `SUPPORT_SERVER_URL` | Optional | Support server URL used by shared bot configuration. |
| `DEVELOPER_URL` | Optional | Developer link used by shared bot configuration. |
| `DEVELOPER_LABEL` | Optional | Display label for developer link; default `Bot Developer`. |
| `DEVELOPER_TEAM_LABEL` | Optional | Display label for developer team; default `Development Team`. |
| `STORE_URL` | Optional | Store URL used by shared bot configuration. |
| `REMEMBER_ENCRYPTION_KEY` | Optional | Secret encryption key configuration; leave unset unless the relevant feature is used. |
| `LOGTAIL_ENABLE` | Optional | Set `true` to enable Logtail transport. |
| `LOGTAIL_SOURCE_TOKEN` | Conditional | Logtail source token when Logtail is enabled. |
| `LOGTAIL_INGESTION_HOST` | Conditional | Logtail ingestion host when Logtail is enabled. |
| `DASHBOARD_ENABLED` | Optional | Dashboard toggle in runtime config. The current source tree does not include a dashboard implementation, so enabling it alone does not provide a dashboard. |
| `DASHBOARD_PORT` | Optional | Dashboard port setting; default `3000`. |
| `DASHBOARD_HOST` | Optional | Dashboard host setting; default `0.0.0.0` in `.env.example` (runtime config fallback: `127.0.0.1`). |
| `DISCORD_CLIENT_SECRET` | Conditional | Discord OAuth secret placeholder for a future/dashboard integration; never expose it publicly. |
| `DASHBOARD_URL` | Conditional | Public dashboard URL placeholder. |
| `DASHBOARD_REDIRECT_URI` | Optional | Explicit OAuth callback URL placeholder. |
| `DASHBOARD_COOKIE_SECURE` | Optional | Boolean-like `true`/`false` dashboard cookie setting. |

The `settings/framework.js` file also contains presence rotation and error-webhook settings. They are JavaScript configuration properties rather than environment variables; set `presence.enabled`, `status`, `interval`, `type`, and `names` there. `errorLogging` is disabled by default and has a webhook URL placeholder. Never store a live webhook URL in a public commit.

## Slash commands

The following commands have `slashCommand.enabled` set to `true` and are included in command registration. Descriptions and prompts use English by default; house UI is bilingual.

| Command | Options / subcommands | Purpose and access |
| --- | --- | --- |
| `/help` | None | Shows the help panel. |
| `/house-panel` | None | Posts the house registration/edit panel. Configure `HOUSE_INFO_CHANNEL_ID` for persistent house information messages. |
| `/lang` | None | Explains the English default and bilingual house UI. |
| `/member-services` | None | Creates or updates the configured persistent member services panel. Requires the configured administrator role and correct guild/channel configuration. |
| `/ping` | None | Returns the bot's Discord latency. |
| `/botinfo` | None | Shows runtime and host statistics. Prefix aliases: `stats`, `statistics`, `info`. |
| `/reload commands all` | `commands all` | Reloads registered commands, interactions, and functions. This command is owner-only and uses `OWNER_IDS`. Prefix aliases: `refrish`, `rl`, `re`. |
| `/sell panel` | `panel` | Opens the ephemeral selling request review panel. Requires `TEAM_ADMIN_ROLE_ID` and `MEMBER_SERVICES_GUILD_ID`. |
| `/team leaderboard` | None | Shows teams ranked by XP. |
| `/team-panel` | None | Posts the team management entry panel. Team management buttons enforce `TEAM_ADMIN_ROLE_ID`. |

The project does not currently register `/team xp add`, `/team xp remove`, or `/sell request`. XP adjustment is available through the team management UI; member selling requests are submitted from the Member Services panel.

Some commands are slash-only even though the framework supports prefix commands. Prefix commands are only enabled for command definitions whose `command.enabled` property is true.

## Interactive panels

| Panel | How to open | Workflow |
| --- | --- | --- |
| Team management | `/team-panel` | Create a team, choose its leader, select an existing team, then rename it, manage members/leader, adjust XP/financial values, and issue or manage penalties. Mutating interactions validate the configured admin role. |
| Team information | Created with a team | Persistent Components V2 message with leader, members, XP, balances, and active unpaid penalties; edits refresh it and startup repairs missing messages. |
| Team leaderboard | `/team leaderboard` | Browse ranked teams; the view paginates when needed. |
| House | `/house-panel` | Register a house or edit an existing record. Modals collect text fields and an optional native image file upload; edits can preserve, replace, or remove the screenshot. A persistent bilingual information message is synchronized to the configured channel. |
| Member Services | `/member-services` | Administrators post or refresh a persistent panel in the configured channel. Members use Raid or Selling. |
| Selling review | `/sell panel` | Review requests in five-item pages, select/deselect requests across pages, then use Send and provide the selling time to finalize. |
| Help | `/help` | Select a command category; the panel is scoped to its opener and expires. |
| Language | `/lang` | Shows the interface language policy. |

Public Components V2 panels must be posted in channels where the bot can view and send messages. Buttons are not a substitute for server role checks: the handlers validate user role, guild, panel, or session context as appropriate.

## Development

### Scripts

| Script | Command | Description |
| --- | --- | --- |
| Development | `npm run dev` | Runs `rob.js` through Nodemon. |
| Production | `npm start` | Runs `node rob.js`. |
| Tests | `npm test` | Runs the Vitest suite once. |

No dedicated build, type-check, lint, or formatting script is defined in the current `package.json`.

### Extending the bot

- **Add a command:** create a module under `src/Commands/<category>/`, export the command metadata and `interactionExecute` and/or `msgExecute`, and set `slashCommand.enabled` or `command.enabled` as appropriate. The command loader validates and registers the module. Slash definitions are deployed by `src/functions/registerSlashCommands.js` at startup.
- **Add a component handler:** add a handler under `src/ComponentsAction/<scope>/` with a stable `name`, `enabled` property, and `action(client, interaction)` method. Route component IDs through the shared interaction dispatcher. Validate permissions and context inside the handler.
- **Add an event:** add an event module under `src/events/<event-name>/` with `name`, `target`, and `execute`; use `once: true` for one-time events.
- **Add domain logic:** put reusable database operations, validation, and view builders in `src/core/`, following the existing team and member-services services. Use the initialized `client.db` / `client.table()` layer instead of introducing a second persistence system.
- **Add a plugin:** add a JavaScript plugin in `src/plugins/` with a unique `name` and optional `onLoad(client)` method. Plugins can subscribe to `client.hooks` lifecycle events.
- **Build a panel:** use Discord.js Components V2 builders, set `MessageFlags.IsComponentsV2`, and keep modal-only components inside modal payloads. Do not use embeds for panels.
- **Add translations:** update the matching locale files under `lang/`. Locale filenames are internal language IDs; Discord command localization only accepts supported Discord locale codes.

Run `npm test` before submitting changes. Keep secrets and generated local data out of commits, and describe any new required environment settings in `.env.example` and this README.

## Troubleshooting

### The bot exits before connecting

Check that `.env` exists and `TOKEN` contains a real bot token. `rob.js` validates the token before loading the bot. Confirm that the bot application has been invited to the intended server.

### A slash command is missing or has old options

Check that its command module is loaded, `slashCommand.enabled` is `true`, and its `name`, description, and option definitions are valid. Registration happens on `clientReady`; global updates may not appear immediately. Use `SLASH_GUILD_IDS` with guild-scoped registration during development if the config is switched from global registration.

### A role-protected control rejects an administrator

Set `TEAM_ADMIN_ROLE_ID` to the actual role ID and ensure the user has that role in the configured member services guild. The role is checked by interaction handlers as well as the command flow.

### Member services buttons report unavailable configuration

Verify `MEMBER_SERVICES_GUILD_ID`, `MEMBER_SERVICES_CHANNEL_ID`, and feature-specific channel and role IDs. Confirm that the bot can view and send messages in those channels. Run `/member-services` again to post or refresh the configured panel.

### House images do not persist in deployment

House image paths are local files under `data/house-screenshots/`. Persist and back up that directory alongside the database. Confirm that the bot has filesystem write access and that uploads do not exceed 8 MiB.

### MongoDB or MySQL does not connect

The current `rob.js` selects JSON by default. To use a remote driver, update the database configuration object in `rob.js` and provide valid host/credentials there. The `good.db` connection is initialized on startup.

### Selling requests or announcements fail

Check `SELL_REQUESTS_CHANNEL_ID` and `SELL_ANNOUNCEMENTS_CHANNEL_ID`, that both channels are in `MEMBER_SERVICES_GUILD_ID`, and that the bot has view/send permissions. A direct message failure to an individual does not cancel a committed selling session.

## Contributing

1. Create a focused branch for the change.
2. Follow the existing CommonJS and directory-loading conventions.
3. Keep reusable data operations in `src/core/` and interaction routing in the existing command/component handlers.
4. Preserve Components V2, permission checks, and the existing database architecture.
5. Add or update Vitest tests for behavior changes.
6. Update `.env.example` and this README when configuration or user-facing commands change.
7. Run `npm test` and include the result in the pull request description.
8. Never commit tokens, webhook URLs, private server details, or local database/screenshot contents.

There is no repository `CONTRIBUTING.md` in this checkout; the guidelines above are the current project-specific contribution guidance.

## Documentation roadmap

Useful follow-up documentation would be:

- `docs/CONFIGURATION.md` for the full environment and `rob.js` database-driver setup.
- `docs/ARCHITECTURE.md` for loader lifecycle, interaction dispatch, and service boundaries.
- `docs/DATABASE.md` for table keys, data shapes, migrations, and backup/restore steps (especially house screenshots).
- `docs/COMMANDS.md` if command permissions and interaction workflows grow beyond this README's tables.

`docs/FRAMEWORK_INTEGRATION.md` may be useful if local Forgecord-derived code begins to diverge substantially from the upstream JavaScript template. A separate `docs/CONTRIBUTING.md` is optional unless the project begins accepting regular external contributions.

## License

This repository includes a `LICENSE` file. Refer to it for the applicable license terms.
