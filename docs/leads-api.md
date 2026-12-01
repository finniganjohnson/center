# Center job leads API

Each lead represents an opportunity. Multiple roles at one company can have separate lead IDs. The orange page shows leads with `status: "open"` under **Open leads**. A nonempty `lastCallDate` also puts the company in **Companies called**, even after the lead is closed. Recording another call replaces the lead’s previous date.

## Connect from this Mac

Center listens on loopback. Local CLI clients can send requests without an API key or an Origin header. The installed desktop app chooses a port on each launch. Discover it from a shell without opening the UI (examples use macOS, curl, and jq).

```sh
center_pid=$(ps -axo pid=,comm= | awk -v exe="$HOME/Applications/Center.app/Contents/MacOS/node" '$2 == exe {pid=$1} END {print pid}')
if [ -n "$center_pid" ] && center_addr=$(/usr/sbin/lsof -nP -a -p "$center_pid" -iTCP -sTCP:LISTEN -Fn | sed -n 's/^n\(127\.0\.0\.1:[0-9]*\)$/\1/p') && [ -n "$center_addr" ]; then
  api="http://$center_addr/api/leads"
  curl -fsS "$api" | jq -e '.leads | length'
else
  unset api
  echo 'Center desktop is not listening. Open Center or start the browser server.'
fi
```

The GET prints the lead count. Use the discovered `api` value for the rest of the session. You can also copy the URL from **Job search → Agent API**. For a stable address, run `npm start` from the Center repo and set `api=http://127.0.0.1:4317/api/leads` in your client shell (adjust for a custom `PORT`). Both servers use the same records by default.

## Routes and fields

| Method | URL | Success |
| --- | --- | --- |
| GET | `$api` | 200, `{"leads":[...]}`. Filter locally by status, company, or date. |
| POST | `$api` | 201, created lead with an ETag and a Location header |
| GET | `$api/$id` | 200, one lead with its ETag |
| PATCH | `$api/$id` | 200, updated lead with its new ETag |
| DELETE | `$api/$id` | 204, empty response |

POST and PATCH accept a JSON object with `Content-Type: application/json` and a body limit of 64 KiB. Text values are trimmed. PATCH preserves omitted fields. Send an empty string to clear optional text or a call date.

| Field | Accepted value |
| --- | --- |
| `company` | Required on create, nonblank string, up to 160 characters |
| `role`, `contact` | Optional strings, up to 200 and 240 characters respectively |
| `nextStep`, `notes` | Optional strings, up to 500 and 8,000 characters respectively |
| `replyStatus` | `unreplied` (default) or `inConversation`. Use the latter once the user has sent a message, including outreach they initiated. Track separate recruiter threads individually when their reply states differ. |
| `lastMessageDate` | Pacific calendar date of the latest sent or received message, or `""`. Editing a record or scheduling a future call does not advance this date. |
| `lastMessageTime` | Optional 24-hour Pacific time (`HH:MM`) on that date. Leave blank when only the date is known. Clearing the date clears the time. |
| `lastCallDate` | A calendar date such as `2026-11-30`, or `""` |
| `status` | `open` (default) or `closed` |
| `id` | Optional client-generated UUID on POST. Returned on every lead. |
| `version`, `createdAt`, `updatedAt` | Server-managed integer revision and UTC timestamps |

## Worked example

First list existing leads to find a matching company and role. To create an opportunity, generate its UUID once and keep it across retries. The following examples operate on the same example lead.

```sh
curl -fsS "$api" | jq '.leads[] | {id, company, role, status, lastCallDate}'
id=$(uuidgen | tr '[:upper:]' '[:lower:]')
curl -fsS "$api" -H 'Content-Type: application/json' \
  -d "$(jq -nc --arg id "$id" '{id:$id, company:"Example Co", role:"Backend engineer"}')"
```

Read the record before updating it. The ETag is the version in double quotes, so version 1 uses `If-Match: "1"`. Preserve those quotes. This example records a completed call while keeping the opportunity open.

```sh
lead=$(curl -fsS "$api/$id")
printf '%s\n' "$lead" | jq .
etag=$(printf '%s\n' "$lead" | jq -er '.version | tostring | @json')
updated=$(curl -fsS -X PATCH "$api/$id" -H 'Content-Type: application/json' \
  -H "If-Match: $etag" -d '{"lastCallDate":"2026-11-30","nextStep":"Send portfolio"}')
printf '%s\n' "$updated" | jq .
```

To close a lead and retain its call record, PATCH `{"status":"closed"}`. For a requested permanent deletion, use the version of the record you reviewed. To delete the example lead after the successful update above, run

```sh
etag=$(printf '%s\n' "$updated" | jq -er '.version | tostring | @json')
curl -fsS -X DELETE "$api/$id" -H "If-Match: $etag"
```

## Retries and conflicts

- **Interrupted POST or 409** — GET the UUID you submitted. If the record matches your intended creation, use it. If it is missing after an interrupted POST, retry with the same UUID.
- **412 on PATCH or DELETE** — another writer changed the lead. GET the record, review the changes, and reapply only edits that still make sense with the new ETag. Omitting `If-Match` applies the request to the latest version unconditionally.
- **503 or an interrupted update** — wait briefly, reread the lead, and check whether the requested change is already present before retrying.
- **Other errors** — the API returns a JSON `error` message. Check the ID or route for 404, fields and dates for 400, body size for 413, and content type for 415. A foreign browser origin receives 403.

For a smoke test with disposable records, run `node --test leads.test.mjs` from the repo. It starts two local servers sharing a temporary file. To try the curl examples manually against disposable data, start Center with `CENTER_LEADS_FILE="$(mktemp -d)/leads.json" PORT=0 npm start` and set `api` to its printed URL with `/api/leads` appended.
