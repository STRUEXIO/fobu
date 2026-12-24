# Build and test a form

[Handbook](README.md) · [Deutsch](editor.de.md)

## A workshop in five minutes

1. Open **Neues Formular**. Choose a blank form or a workshop template. Name it “Saturday workshop”. Start with one page for the session and a second for contact details. Tell visitors how long the form takes and what happens after submission.

2. Add a single choice with “Morning” and “Afternoon”. Make it required. Select the question in the canvas to edit its label, help text and options. Use the outline to check reading order after moving blocks. For a long set of options, use list import and check the first and last entries.

3. Add a required email field and a yes/no question about equipment. Add a short text field for the equipment requested. Under **Nur zeigen, wenn**, select the yes/no question and the affirmative answer. Make the detail required and try both paths. A visitor declining equipment should reach the end without entering a detail.

4. Save, preview at phone width, then return to the editor. Use the field reference to choose more precise controls. Keep field keys stable once a spreadsheet or workflow depends on them.

![Survey editor with a selected question](../screenshots/editor.png)

## Logic, calculations and outcomes

Use visibility for a follow-up question and a page jump for a whole branch. Combine conditions with **all** when both a session and a request must match, or **any** for alternatives. Inspect the logic view for unreachable pages. Test a visitor changing an earlier answer after navigating back. Check the stored response for stale values.

For a scored quiz assign points to answers, calculate a total and choose an end page using a threshold. Test just below, exactly at and above the threshold. For quantities, try zero, the largest allowed value and an empty optional field. Insert calculated values into explanatory text using the placeholder picker.

## Design, translations and versions

Choose a theme, check contrast and give essential images alternative text. Translate labels, options, validation hints and closing text together. Walk through each language using only the keyboard. Save reusable blocks in the library. Before a major change, review versions and record which version is live. Check any restored draft in preview before publishing again.

![Responsive preview with sample questions](../screenshots/preview.png)

---

[Installation and first sign-in](install.md) · [Handbook](README.md) · [Deutsch](editor.de.md) · [Field and content reference](fields.md)
