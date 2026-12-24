# Field and content reference

[Handbook](README.md) · [Deutsch](fields.de.md)

Select a block to set its label and constraints. Use the identifiers below when inspecting a form definition. The examples describe what to test before opening a form.

| Type | Usage |
|---|---|
| `short_text` | Short text for a name. Test a hyphenated surname. |
| `long_text` | Free feedback across lines. Check wrapping in the PDF. |
| `email` | Recipient for confirmations. Try an incomplete address. |
| `phone` | Phone number. Preserve leading zeros and country prefixes. |
| `url` | Portfolio link. Try a complete HTTPS address. |
| `number` | Quantity. Check lower and upper limits. |
| `date` | Calendar day, for example a start date. |
| `time` | Time of day without a date. State the time zone. |
| `datetime` | Date and time together. Check the exported value. |
| `date_range` | Start and end dates. Try reversing them. |
| `single_choice` | Pick one session from visible alternatives. |
| `multiple_choice` | Select several interests. Check selection limits. |
| `dropdown` | Choose one department from a long list. |
| `yes_no` | A binary decision that controls a follow-up. |
| `consent` | Explicit acknowledgement. Check the unchecked state. |
| `rating` | Quick rating. Explain what each end means. |
| `nps` | Recommendation on a 0–10 scale. Ask why separately. |
| `scale` | Compare opinions between two labelled endpoints. |
| `slider` | Pick a value along a range. Test keyboard increments. |
| `matrix` | Rate several items using common columns. Check mobile layout. |
| `ranking` | Order priorities. Verify exported order after moving items. |
| `file_upload` | Attach supporting material. Test type, size and download. |
| `signature` | Capture drawn input. Test touch and clearing. |
| `lookup` | Search a reference list. Try an unknown entry. |
| `group` | Group related questions, for example accompanying guests. |
| `address` | Structured address. Check postal codes starting with zero. |
| `amount` | Monetary input. Verify the amount at checkout. |
| `order` | Products and quantities. Compare totals for mixed baskets. |
| `sepa` | Collect mandate information. Arrange collection separately. |
| `poll` | Availability per date. Compare different participants. |

## Content blocks

Use `heading` for structure, `paragraph` for instructions, `banner` for notices and `divider` for visual separation. Add an `image`, a `document` or a `video` where visitors need a reference. Check whether visitors can access the file without an editor session. Provide a text alternative for critical instructions in media.

---

[Build and test a form](editor.md) · [Handbook](README.md) · [Deutsch](fields.de.md) · [Publish, embed and invite](sharing.md)
