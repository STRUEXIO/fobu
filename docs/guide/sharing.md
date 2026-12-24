# Publish, embed and invite

[Handbook](README.md) · [Deutsch](sharing.de.md)

## Check what a visitor will see

Preview the draft and resolve validation messages. Check the URL slug and access rules before publishing the form. Open the copied link in a private browser without a team login. Confirm that a valid submission appears under **Antworten**. Change one label in the draft and compare the public link before and after publishing the revision. Keep a stable slug once a QR code has been printed.

Use **Teilen & Einbetten** to copy a direct link or save the QR code as PNG or SVG. Scan a print sample from the expected distance. The link should use `PUBLIC_BASE_URL`. If it points at localhost, fix the configuration and regenerate the material before distributing it.

## Embed on a website

Replace the host and slug below with values from the sharing dialog. Include the script once per page and choose one of the three elements. The first is inline, the second opens a popup and the third opens a side panel.

```html
<script src="https://forms.example.org/embed.js" async></script>
<div data-fobu="workshop" data-fobu-params="source=club"></div>
<button data-fobu-popup="workshop">Register</button>
<button data-fobu-slider="workshop">Feedback</button>
```

Use a hidden field called `source` to group responses by campaign. Visitors can change URL parameters. Keep personal details and access decisions out of them. Listen for `fobu:submitted` on the element and check `event.detail.waitlisted` before showing a success message. The host page handles its own redirects. If the embed stays blank, test the direct link and check the host's script and frame policies.

## Personal invitations

Configure email first. Under **Antworten → Einladungen**, paste one address per line or use a recipient list. Send to a test mailbox before using **Neue einladen** for the group. A personal link can prefill details and accepts one response. Enable **Nur mit persönlichem Link** for a closed survey. Verify that an ordinary link is then refused.

Track invitations from sent through opened to answered. Set a reminder interval and a maximum of one to three reminders for nonresponders. Test the opt-out. If you allow saving progress, ask a tester to resume in a second browser and treat the resume URL as confidential.

---

[Field and content reference](fields.md) · [Handbook](README.md) · [Deutsch](sharing.de.md) · [Bookings, check-in and live sessions](events.md)
