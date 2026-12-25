# Collect workshop feedback in English and German

[Handbook](README.md) · [Editor](editor.md) · [Responses](responses.md)

In this exercise, participants can switch languages while answering three questions. Both language versions feed into one report. Use a disposable form while practising.

## 1. Choose your working language

On the sign-in screen or in the editor, choose **EN** in the language selector. If you see **Editorsprache**, that is the German label. Your browser remembers the choice locally. With no saved choice, an English browser starts in English and other browsers start in German. If storage is disabled, you may need to choose again after reloading.

Open **New form**. For an event that has yet to take place, try **Workshop registration**. For our feedback exercise, choose a blank form and name it *Design workshop feedback*. Switching the editor language later leaves the text you have written in place.

![New form and English starter templates](images/templates.png)

## 2. Add the questions

Name the first page *Your experience*. In **Content**, add these fields in order. Select each question to edit its settings. Keep the keys stable for exports and integrations.

| Field | Label | Setting |
| --- | --- | --- |
| Star rating | How would you rate the workshop? | Five stars |
| Short text | What did you enjoy most? | Required |
| Yes / No | Would you attend again? | Optional |

![Workshop feedback with three questions and a thank-you message](images/editor.png)

For the short text question, enable **Required**. Under **After submission**, use *Thank you for your feedback* as the heading and *Your answers help us plan the next workshop* as the message.

![Short text field selected for editing](images/field.png)

## 3. Add a German version

Open **More → Languages and translations**. Set the base language to English because that is the language of your original questions. Add German. For an existing German form, keep German as the base and add English instead.

Translate the title, page, questions, hints, choices and ending. For example, enter *Was hat dir am besten gefallen?* next to *What did you enjoy most?* Keep placeholders intact. Translate each label on the same field so both versions share its identifier. Check for missing translations in preview. An untranslated label can still display the original wording.

Review the subject and body of any confirmation email separately. Send a test to an address you control before inviting participants. Check both versions of links, dates and any attached PDF.

## 4. Check the participant experience

Preview both languages. Once a test copy is ready to share, publish that copy and open its public link in a private window. Replace the sample slug with your own.

| Link | Opens |
| --- | --- |
| `/f/workshop?lang=en` | English |
| `/f/workshop?lang=de` | German |
| `/f/workshop` | A supported browser language or the base language |

![English feedback form on a desktop](images/form.png)

Try **Submit** with the required question empty. Check the message, choose five stars and enter *Prototyping with the team*. Switch to German using the selector above the title. Verify the answer remains, switch back to English and submit once. Opening a new URL starts a separate page load, so use the selector during entry.

![Language selector above the title on a phone](images/mobile.png)

## 5. Check the results

In **Responses**, open **Analytics** and confirm one submission. Use **Individual responses** to check the original free text. Compare **CSV** and **Excel** with the screen. If a spreadsheet places everything in a single column, import the file as UTF-8 and select the delimiter shown in the first line. Check decimal and date settings before importing into another system.

![Analytics for a single test submission](images/responses.png)

## 6. Check administration and troubleshoot

Administrators can open **Administration → Sign-in** to review identity provider settings. The local callback in this illustration belongs to the test server. Copy the address shown on your own installation when configuring a provider.

![Identity provider settings in the English administration area](images/admin.png)

- **English editor, German questions** — check the form's base language and translations. Your editor preference controls the tools around the form.
- **The shared page still shows old wording** — compare the saved draft with the published version and check the language in the link.
- **An API response uses German** — send `Accept-Language: en-GB` and check for a conflicting `lang` query parameter. Keep stored keys unchanged.
- **A message contains mixed languages** — review custom email copy and form content, including endings and answer labels, for that recipient's language.
