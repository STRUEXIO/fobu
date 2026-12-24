# API and webhooks

[Handbook](README.md) · [Deutsch](api.de.md)

## Read a page of responses

Under **Administration → API-Schlüssel** create a read-only key for the script. Store it when displayed and inject it as `FOBU_TOKEN` using your secret manager. `FOBU_URL` and `FORM_ID` below are shell variables for the example. Take the form ID from the first request. Use a disposable form with synthetic data.

```sh
FOBU_URL=https://forms.example.org
curl -fsS -H "Authorization: Bearer $FOBU_TOKEN" "$FOBU_URL/api/v1/forms"
FORM_ID=replace-with-form-id
curl -fsS -H "Authorization: Bearer $FOBU_TOKEN" \
  "$FOBU_URL/api/v1/forms/$FORM_ID/submissions?format=keyed&limit=50&offset=0"
```

Under `/api/v1/forms/{id}`, use `/submissions/{sid}` for details, `/summary` for question totals, `/stats` for participation, `/attendees` for check-in and `/export.xlsx` or `/export.csv` for files. Use `curl -o` for binary output. A write key can modify data and publish forms. Keep it separate from reporting jobs. Keys cannot manage passwords, team membership or other keys.

## Incremental import

For a scheduled import append `&since=2026-01-01T00:00:00Z`. Results after that instant arrive oldest first. Read pages up to 200 rows each, keeping the same cutoff while advancing the offset. In keyed format use `answers` for machine values and `display` for labels. Deduplicate by submission ID and save the last processed timestamp only after writing successfully. Allow overlap for identical timestamps. Reconcile later edits separately.

## Push events to a workflow

In automations create an HTTPS webhook for your receiver. Use the test delivery before enabling downstream actions. Inspect the event type and submission ID. Verify `X-Fobu-Signature` against the raw bytes before parsing JSON. FoBu signs the timestamp, a dot and the body using HMAC-SHA256. Use a library's constant-time comparison, reject stale deliveries and handle redelivery without creating duplicate records.

For an internal receiver add only its hostname to `WEBHOOK_ALLOWED_HOSTS` (comma-separated). Keep `WEBHOOK_ALLOW_PRIVATE` false. Inspect delivery history for blocked destinations, authentication errors and timeouts. Revoke a retired key after testing its replacement.

---

[Email, integrations and payments](integrations.md) · [Handbook](README.md) · [Deutsch](api.de.md) · [HTTPS, backup and recovery](operations.md)
