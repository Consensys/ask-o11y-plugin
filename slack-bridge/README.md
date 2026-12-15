# Ask O11y Slack bridge

## Overview

A Slack Bolt app in **Socket Mode**. An `@Ask O11y` mention starts a real agent
run in the plugin, reads its event stream, and answers in the thread.

```mermaid
sequenceDiagram
    participant U as Person in Slack
    participant S as Slack
    participant B as slack-bridge
    participant G as Grafana plugin
    U->>S: @Ask O11y why did p99 rise?
    S-->>B: app_mention (Socket Mode, outbound WebSocket)
    B->>S: reaction hourglass_flowing_sand
    B->>G: POST /api/agent/run (Viewer service-account token)
    G-->>B: runId
    B->>G: GET /api/agent/runs/{id}/events (SSE)
    G-->>B: content, final_report, done
    B->>S: answer in the thread, reaction white_check_mark
```

## Configuration

### Create the Slack app

1. Open <https://api.slack.com/apps> and choose **Create New App → From an app
   manifest**.
2. Select the workspace and paste `slack-app-manifest.json`.
3. Choose **Install to Workspace**. Copy the bot token from *OAuth &
   Permissions*. It starts with `xoxb-`.
4. Open *Basic Information → App-Level Tokens* and choose **Generate**. Add the
   scope `connections:write`. Copy the value. It starts with `xapp-`.
5. Invite the app where it must answer: `/invite @Ask O11y`.

Reinstall the app after every manifest change. A new scope does not apply until
the reinstall. Private channels are not supported yet: the manifest does not
request `groups:history` or `message.groups`.

### Tokens

- `SLACK_BOT_TOKEN` — `xoxb-…`, from *OAuth & Permissions*. Changes on every reinstall.
- `SLACK_APP_TOKEN` — `xapp-…`, from *Basic Information → App-Level Tokens*, with the
  app-level scope `connections:write`. This scope is **not** a bot scope, so it is
  absent from `slack-app-manifest.json` by design.

Socket Mode opens an outbound WebSocket. No public URL, signing secret or request
URL is needed. The bot scopes in `slack-app-manifest.json` already cover
`chat:write`.

The app subscribes four bot events: `app_mention`, `message.channels`,
`message.im` and `reaction_added`. `channels:history` is what lets the bridge see
`message_deleted`, so it can stop a question a user retracts. Reinstall the app
after a manifest change.

### Grafana

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `GRAFANA_URL` | yes | — | Base URL of the Grafana that hosts the plugin, no trailing `/` |
| `GRAFANA_PUBLIC_URL` | no | `GRAFANA_URL` | Address a reader's browser uses, for the share link only |
| `GRAFANA_TOKEN` | yes | — | Service-account token sent as `Authorization: Bearer` |
| `PLUGIN_ID` | no | `consensys-asko11y-app` | Plugin id in the resource path |
| `ORG_NAME` | no | empty | Tenant name forwarded with each run start |
| `RUN_TIMEOUT_SECONDS` | no | `600` | Investigation deadline, integer 30..3600 |

The bridge never logs the token, and never puts a token, an HTTP body or a
stack trace into Slack.

### Create the service account

The bridge calls Grafana as a service account. Role **Viewer** is enough. No
extra permission is needed: the run route accepts a Viewer token, and a Viewer
identity is one of the two reasons every Slack answer is read-only.

1. Open *Administration → Users and access → Service accounts* and choose
   **Add service account**, role **Viewer**.
2. Add a token, copy the value (`glsa-…`), and set `GRAFANA_TOKEN`.
3. Set `GRAFANA_URL` to an address that the bridge can reach. Do not add a
   trailing `/`.

The second reason is in the plugin: `pkg/agent/loop.go` filters the tool list
with `rbac.FilterToolsByRole`, and `pkg/rbac/rbac.go` passes a tool only when
its own `ReadOnlyHint` is true. A tool with no annotation is withheld. So the
model never receives `create_dashboard`, `add_alert_rule`, `silence` or
`start_workflow` on this path.

## Run

From this directory:

```sh
cp .env.example .env   # fill in the two Slack tokens and the Grafana values
npm install            # dependencies
npm run build          # `start` runs dist/index.js; dist/ is not in git
npm start              # the bridge
npm test               # the unit suite, no Slack or Grafana needed
```

`npm start` reads `slack-bridge/.env` when that file exists. A real environment
variable wins over the value in the file. `src/config.ts` reads `process.env`
only; Node loads the file, not the code. In the container no `.env` exists and
Kubernetes or compose supplies the variables.

To run without a build step, use
`node --env-file-if-exists=.env --import tsx src/index.ts`.

## Behaviour

- A mention that starts at once posts `_:hourglass_flowing_sand: Looking into
  that…_`, then replaces it with the answer. A queued mention posts nothing
  until its turn. Answers longer than 3900 characters continue as threaded
  replies, split on line boundaries with code fences closed and reopened.
- One Slack thread is one agent conversation: the `sessionId` of the first run
  is reused for later mentions in the same thread. **The map is in process
  memory, so a restart loses every thread's conversation history** and the next
  mention in that thread starts a fresh session.
- The event endpoint is a durable replay list. If the stream closes with no
  terminal frame, the bridge reconnects (250ms, 500ms, 1s, then 2s between
  attempts, at most 12) and skips frames it has already applied by sequence.

## Sharing the conversation

Mention the bot in a thread with one of these, and nothing else:

- `link`
- `share`
- `share link`
- `permalink`
- `link this conversation`

The bridge replies with a link to the thread's conversation in the Ask O11y
UI. The link is a **snapshot** taken when you ask: later questions in the
thread do not appear in it. Ask again for a fresh snapshot.

The link is built from `GRAFANA_PUBLIC_URL`. Set it whenever `GRAFANA_URL` is an
address only the bridge can reach, such as `http://grafana:3000` inside the
compose network. Unset, the link uses `GRAFANA_URL`.

Anyone who opens the link must be signed in to Grafana in the same org.

## Progress and cancelling

One reaction on the question shows its state:

| Reaction | Meaning |
| --- | --- |
| `1` … `5`, then `timer_clock` | Waiting. The number is the queue position. |
| `hourglass_flowing_sand` | Running. |
| `white_check_mark` | Answered. |
| `x` | Failed. |
| `no_entry_sign` | Cancelled. |

- One question runs per thread. More questions in the same thread wait in
  first-in, first-out order.
- To stop a question, add `x`, `heavy_multiplication_x`, `stop_sign` or
  `octagonal_sign` to the question message, or delete the question message.
- A running question is cancelled on the server. The bridge then posts
  `_:no_entry_sign: Stopped._` and posts no partial answer.
- A queued question is dropped before it starts. The bridge posts
  `_:no_entry_sign: Stopped._` in the thread.
- The bridge ignores its own reactions. A failed reaction call is logged and
  nothing else happens.

## Health

- `GET /healthz` → `200 {"ok":true,"slack":"connected"|"disconnected"}`
- `GET /readyz` → `503` until Socket Mode connects, `200` after.

Both bind `0.0.0.0` on `HEALTH_PORT` (default `8081`).

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `/readyz` stays `503` | Socket Mode did not connect | Check that `SLACK_APP_TOKEN` starts with `xapp-` and has `connections:write`. Read the `auth.test` error in the log. |
| The process exits at start | A required variable is empty | Compare the environment with `.env.example`. The error names the variable. |
| `_I could not authenticate to Grafana…_` | Grafana refused `GRAFANA_TOKEN` | Mint a new token. Confirm that the service account is enabled. |
| `_Grafana is rate limiting me…_` | Grafana answered `429` | Wait one minute. Send fewer questions at the same time. |
| `_The investigation did not finish…_` | The stream reconnect budget ran out, or `RUN_TIMEOUT_SECONDS` passed | Send the question again. Raise the timeout for long investigations. |
| Reactions never change | The app lacks `reactions:read` or `reactions:write` | Reinstall the app from the manifest. |
| Deleting a question does not cancel it | The app lacks `message.channels` or `channels:history` | Reinstall the app from the manifest. |
| Two answers to one question | More than one replica runs | Keep `replicas: 1`. See **Deploy**. |
| A thread forgets its history after a restart | The session map lives in process memory | Expected. The next mention starts a new session. |

## Read a run by hand

Every answer comes from one run. The bridge logs its id when the run starts:

```
[run] started runId=<id> channel=<channel> ts=<message ts>
```

Read that run:

```bash
curl -s -H "Authorization: Bearer $GRAFANA_TOKEN" \
  "$GRAFANA_URL/api/plugins/consensys-asko11y-app/resources/api/agent/runs/$RUN_ID" \
  | jq '{status, last: .events[-1]}'
```

Watch it as it happens. A finished run replays in full, so this is also the
fastest way to check what the model did:

```bash
curl -N -H "Authorization: Bearer $GRAFANA_TOKEN" \
  "$GRAFANA_URL/api/plugins/consensys-asko11y-app/resources/api/agent/runs/$RUN_ID/events"
```

Stop a running one:

```bash
curl -s -X POST -H "Authorization: Bearer $GRAFANA_TOKEN" \
  "$GRAFANA_URL/api/plugins/consensys-asko11y-app/resources/api/agent/runs/$RUN_ID/cancel"
```

The event stream is at-most-once. If it closes with no `done` or `error` frame,
read it again: the replay list is complete. The bridge does this itself, with a
bounded reconnect budget.

## Build

The bridge uses Socket Mode: it dials out to Slack. It needs no Ingress, no
public port and no TLS certificate. Keep `/healthz` and `/readyz` reachable
only from inside the network.

Build the image (from the repository root):

```bash
docker build -t ask-o11y-slack-bridge:latest ./slack-bridge
```

## Published image

CI builds this image and publishes it to the GitHub Container Registry on every
push to `main`, and on every `v*` tag:

```
ghcr.io/consensys/ask-o11y-plugin/slack-bridge
```

| Tag | Source |
| --- | --- |
| `main` | branch name |
| `sha-<short>` | commit |
| `vX.Y.Z`, `X.Y` | tag `vX.Y.Z` |
| `latest` | tag `vX.Y.Z`, the newest release only |

CI builds each platform on its own native runner — `ubuntu-latest` for
`linux/amd64`, `ubuntu-24.04-arm` for `linux/arm64`, no emulation — and
publishes both as one multi-arch manifest, so a pull resolves the architecture
of the host. `latest` moves only on a `vX.Y.Z` tag. The package is public, so
no login is needed to pull:

```bash
docker run --env-file .env ghcr.io/consensys/ask-o11y-plugin/slack-bridge:latest
```

## Deploy

See [deploy/README.md](../deploy/README.md) for the full deployment guide,
including the core Ask O11y stack.

The container publishes no port. The service dials out to Slack, and `/healthz`
and `/readyz` bind `8081` inside the container only.

Run it in the dev stack (from the repository root). The service is behind the
`slack` profile, so the default stack does not start it. Set
`GRAFANA_PUBLIC_URL` in the root `.env` to the Grafana address your browser
uses, or the share link points at `http://grafana:3000`.

```bash
docker compose -f docker-compose-full.yaml --profile slack up -d
```

On Kubernetes, apply `deploy/slack-bridge.yaml`: it holds the `slack-bridge`
ConfigMap, the Deployment, and one cluster-internal Service (port 8081, for the
probes). Create the Secret named `slack-bridge-secrets` (keys
`SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `GRAFANA_TOKEN`) first — the exact
`kubectl create secret generic` command is in a comment at the top of that file.
Never write a token into the image or the manifest.

Replace the `GRAFANA_URL` placeholder in the ConfigMap with your Grafana
address, and set `GRAFANA_PUBLIC_URL` there too when the two differ.

**One replica only.** The run registry and the cancel map live in process
memory. A second replica would accept a cancel for a run it does not own, so
`replicas` must stay at `1`.

## Optional companion images

Ask O11y ships one other optional companion image:

- [Graphiti MCP server](../graphiti/README.md) —
  `ghcr.io/consensys/ask-o11y-plugin/graphiti`, the knowledge-graph backend for
  the plugin. Manifest: `deploy/k8s/graphiti.yaml`.

Both images publish to the same registry path prefix and share the same tag
scheme. See [deploy/README.md](../deploy/README.md) for the deployment guide.

