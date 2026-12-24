# Email, integrations and payments

[Handbook](README.md) · [Deutsch](integrations.de.md)

## Confirmations and scheduled mail

Use the [mail override](settings.md) with `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and an authorized sender in `MAIL_FROM`. `SMTP_SECURE` defaults to implicit TLS on port 465. For submission on 587 check the provider's STARTTLS settings. Without a host, FoBu logs messages locally. Protect these logs like the mailbox itself.

Send a test under **Administration → System**. In the editor select **Automationen**, choose a confirmation recipient from the form and insert the participant's name as a placeholder. Set an internal notification to a separate test mailbox. Submit twice with different names and compare recipients. Check failed jobs before retrying to avoid duplicate messages.

## Sheets and Excel

For Google Sheets enable the Sheets API and register a web client with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Use `/api/v1/integrations/google/callback` on your HTTPS origin. Alternatively supply `GOOGLE_SERVICE_ACCOUNT_JSON` and share only the intended spreadsheet with that service account. Preserve the JSON and its escaped line breaks.

For Excel 365 use `MS_CLIENT_ID`, `MS_CLIENT_SECRET` and `MS_TENANT_ID` with `/api/v1/integrations/microsoft/callback`. In the form's integration settings connect the account and select the target. Send a sample with a date and a multiple choice. Check the destination row and permissions. If authorization loops, compare scheme, host and callback path exactly.

## Test a payment

Use provider test credentials and a separate test form. Add an amount or order, configure payment and verify the calculated total. For Stripe set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Register `/api/v1/public/payments/stripe/webhook` at your public HTTPS origin for `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed`.

For Mollie set `MOLLIE_API_KEY`. FoBu supplies `/api/v1/public/payments/mollie/webhook` when creating a payment on a public installation. Leave `STRIPE_API_BASE` and `MOLLIE_API_BASE` at the provider defaults. Test success and cancellation. Compare status in FoBu with the provider before fulfilling an order. A browser returning from checkout is insufficient confirmation.

## Optional AI assistance

Map `ANTHROPIC_API_KEY` to the API. Choose an available model in `AI_MODEL` and check `AI_BASE_URL` before using the assistant. Try a fictional briefing such as “Two short workshop feedback questions”. Check required fields and logic yourself. Leave the key unset if content must stay on the instance.

---

[Team, access and environment](settings.md) · [Handbook](README.md) · [Deutsch](integrations.de.md) · [API and webhooks](api.md)
