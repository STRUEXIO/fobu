import { build } from "./build";
import type { Example } from "./index";

const DS = "Ich habe die Datenschutzhinweise gelesen und bin mit der Verarbeitung meiner Angaben für diesen Zweck einverstanden.";

export const TEMPLATES_B: Example[] = [
  {
    slug: "terminabstimmung",
    category: "termine",
    title: "Terminabstimmung",
    description: "Gemeinsamen Termin finden – wie Doodle oder Rallly, mit Übersicht für alle",
    useCase: "Treffen, Vorstandssitzung oder Sommerfest: Alle tragen ein, welche Termine passen. Nach dem Abstimmen sehen alle die bisherigen Antworten; ihr legt den Termin fest und schickt allen eine Mail mit Kalendereintrag.",
    highlights: ["Ja / Wenn nötig / Nein", "Übersicht für alle", "Termin festlegen", "Kalendereintrag per Mail"],
    input: build({
      slug: "terminabstimmung",
      title: "Wann passt es euch?",
      description: "Bitte gib für jeden Termin an, ob er dir passt. Danach siehst du, wie die anderen abgestimmt haben.",
      palette: "teal",
      style: "modern",
      results: { mode: "detailed", nameLabel: "Dein Name", beforeSubmit: true },
      pages: [
        {
          fields: [
            ["short_text", "Dein Name *"],
            ["email", "E-Mail", { description: "Optional – dann bekommst du eine Nachricht, sobald der Termin feststeht." }],
            ["poll", "Welche Termine passen dir? *", { slots: ["+7 18:00-20:00", "+8 18:00-20:00", "+10 10:00-12:00", "+14 18:00-20:00|Ausweichtermin"], location: "Vereinsheim" }],
            ["long_text", "Anmerkung"],
          ],
        },
      ],
      ending: { title: "Danke fürs Abstimmen!", body: "Sobald der Termin feststeht, geben wir Bescheid." },
    }),
  },
  /* ---------------- Verein & Mitglieder ---------------- */
  {
    slug: "mitgliedsantrag",
    category: "verein",
    title: "Mitgliedsantrag",
    description: "Beitritt mit Mitgliedsart, Beitrag und SEPA-Mandat",
    useCase: "Neue Mitglieder treten online bei: Kontaktdaten, Mitgliedsart, Lastschrift-Ermächtigung und digitale Unterschrift.",
    highlights: ["Mitgliedsarten", "SEPA-Lastschrift (optional)", "Unterschrift", "Mehrseitig"],
    input: build({
      slug: "mitgliedsantrag",
      title: "Mitgliedsantrag",
      palette: "teal",
      pages: [
        {
          title: "Zu dir",
          fields: [
            ["short_text", "Vorname *"],
            ["short_text", "Nachname *"],
            ["date", "Geburtsdatum *"],
            ["address", "Anschrift *"],
            ["email", "E-Mail *"],
            ["phone", "Telefon"],
          ],
        },
        {
          title: "Mitgliedschaft",
          fields: [
            ["single_choice", "Mitgliedsart *", { choices: ["Erwachsene (60 € / Jahr)", "Ermäßigt (30 € / Jahr)", "Familie (90 € / Jahr)", "Fördermitglied (frei wählbar)"] }],
            ["amount", "Jahresbeitrag *", { presets: [50, 100, 250], min: 10, charge: false, showIf: ["Mitgliedsart", "equals", "Fördermitglied (frei wählbar)"] }],
            ["single_choice", "Zahlungsweise *", { choices: ["SEPA-Lastschrift", "Überweisung"] }],
            ["sepa", "SEPA-Lastschriftmandat *", { description: "Vorlage: Zahlungsempfänger und Gläubiger-ID in den Feldeinstellungen durch eure eigenen ersetzen.", showIf: ["Zahlungsweise", "equals", "SEPA-Lastschrift"] }],
          ],
        },
        {
          title: "Abschluss",
          fields: [
            ["consent", "Satzung *", { consent: "Ich erkenne die Satzung des Vereins an." }],
            ["consent", "Datenschutz *", { consent: DS }],
            ["signature", "Unterschrift *"],
          ],
        },
      ],
      ending: { title: "Willkommen im Verein!", body: "Wir melden uns mit allen Infos zu deiner Mitgliedschaft." },
    }),
  },
  {
    slug: "mitgliederversammlung",
    category: "verein",
    title: "Rückmeldung Mitgliederversammlung",
    description: "Teilnahme, Vollmacht und Themenwünsche",
    useCase: "Vor der Mitgliederversammlung: Wer kommt, wer gibt eine Vollmacht und welche Themen sollen auf die Tagesordnung?",
    highlights: ["Vollmacht nur bei Absage", "Themenwünsche", "Online oder vor Ort"],
    input: build({
      slug: "mitgliederversammlung",
      title: "Mitgliederversammlung",
      palette: "slate",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["single_choice", "Nimmst du teil? *", { choices: ["Ja, vor Ort", "Ja, online", "Nein"] }],
            ["short_text", "Ich übertrage meine Stimme an (Name)", { showIf: ["Nimmst du teil?", "equals", "Nein"] }],
            ["long_text", "Welche Themen sollen besprochen werden?"],
          ],
        },
      ],
      ending: { title: "Danke für deine Rückmeldung!" },
    }),
  },
  {
    slug: "ehrenamt-profil",
    category: "verein",
    title: "Ehrenamt finden",
    description: "Interessierte zeigen, was sie können und wann sie Zeit haben",
    useCase: "Neue Ehrenamtliche gewinnen: Interessen, Fähigkeiten und Zeitbudget erfassen, um passende Aufgaben anzubieten.",
    highlights: ["Gesprächsmodus", "Fähigkeiten", "Zeitbudget per Schieberegler"],
    input: build({
      slug: "ehrenamt-profil",
      title: "Mach mit!",
      mode: "conversational",
      palette: "green",
      pages: [
        { fields: [["short_text", "Wie heißt du? *"]] },
        { fields: [["multiple_choice", "Was machst du gern? *", { choices: ["Mit Kindern arbeiten", "Technik & Basteln", "Organisieren", "Social Media & Texte", "Veranstaltungen helfen"], other: true }]] },
        { fields: [["slider", "Wie viele Stunden im Monat kannst du dir vorstellen?", { min: 0, max: 20, unit: "Std." }]] },
        { fields: [["email", "Wie erreichen wir dich? *"]] },
        { fields: [["consent", "Datenschutz *", { consent: DS }]] },
      ],
      ending: { title: "Danke! Wir melden uns mit Ideen für dich." },
    }),
  },

  /* ---------------- Kontakt & Anfragen ---------------- */
  {
    slug: "kontakt",
    category: "kontakt",
    title: "Kontaktformular",
    description: "Klassisch: Anliegen, Nachricht, Rückmeldeweg",
    useCase: "Für die Website: Besucher:innen schreiben euch, wählen ein Thema und wie sie zurückgemeldet werden möchten.",
    highlights: ["Themen-Auswahl", "Rückmeldeweg", "Kurz"],
    input: build({
      slug: "kontakt",
      title: "Kontakt",
      palette: "indigo",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["email", "E-Mail *"],
            ["dropdown", "Worum geht es? *", { choices: ["Allgemeine Frage", "Kurse & Anmeldung", "Kooperation", "Presse", "Sonstiges"] }],
            ["long_text", "Deine Nachricht *"],
            ["single_choice", "Wie dürfen wir antworten?", { choices: ["Per E-Mail", "Per Telefon"] }],
            ["phone", "Telefon *", { showIf: ["Wie dürfen wir antworten?", "equals", "Per Telefon"] }],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke für deine Nachricht!", body: "Wir melden uns in der Regel innerhalb von zwei Werktagen." },
    }),
  },
  {
    slug: "workshop-anfrage",
    category: "kontakt",
    title: "Anfrage Workshop für Schulen",
    description: "Schulen fragen einen Workshop mit Wunschterminen an",
    useCase: "Schulen oder Einrichtungen buchen ein Angebot an: Thema, Klassenstufe, Gruppengröße, Wunschtermine und Ort.",
    highlights: ["Angebots-Auswahl", "Wunschtermine", "Vor Ort oder bei euch"],
    input: build({
      slug: "workshop-anfrage",
      title: "Workshop anfragen",
      palette: "orange",
      pages: [
        {
          title: "Einrichtung",
          fields: [
            ["short_text", "Schule / Einrichtung *"],
            ["short_text", "Ansprechperson *"],
            ["email", "E-Mail *"],
            ["phone", "Telefon"],
          ],
        },
        {
          title: "Wunsch",
          fields: [
            ["single_choice", "Welcher Workshop? *", { choices: ["Robotik", "Programmieren", "Elektronik", "Nachhaltigkeit & Technik"], other: true }],
            ["dropdown", "Klassenstufe *", { choices: ["1–2", "3–4", "5–6", "7–8", "9–10", "Oberstufe"] }],
            ["number", "Anzahl Teilnehmende *", { min: 1, max: 60 }],
            ["long_text", "Wunschtermine (mindestens zwei) *"],
            ["single_choice", "Wo soll der Workshop stattfinden? *", { choices: ["Bei uns in der Schule", "In euren Räumen"] }],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Anfrage erhalten!", body: "Wir prüfen die Termine und melden uns mit einem Angebot." },
    }),
  },
  {
    slug: "rueckruf",
    category: "kontakt",
    title: "Rückrufbitte",
    description: "Kurz: Wer, welche Nummer, wann am besten",
    useCase: "Für Beratungen und Hotlines: Interessierte hinterlassen ihre Nummer und buchen ein festes 15-Minuten-Zeitfenster für den Rückruf – doppelt belegte Zeiten gibt es nicht.",
    highlights: ["Gesprächsmodus", "Zeitfenster buchen", "Kalendereintrag", "Sehr kurz"],
    input: build({
      slug: "rueckruf",
      title: "Wir rufen dich zurück",
      mode: "conversational",
      palette: "sky",
      pages: [
        { fields: [["short_text", "Wie heißt du? *"]] },
        { fields: [["phone", "Unter welcher Nummer erreichen wir dich? *"]] },
        {
          fields: [
            [
              "single_choice",
              "Wann dürfen wir dich anrufen? *",
              {
                booking: [
                  { fromDay: 1, toDay: 10, start: "10:00", end: "12:00", duration: 15, capacity: 1 },
                  { fromDay: 1, toDay: 10, start: "14:00", end: "16:00", duration: 15, capacity: 1 },
                ],
              },
            ],
          ],
        },
        { fields: [["short_text", "Worum geht es kurz?"]] },
        { fields: [["consent", "Datenschutz *", { consent: DS }]] },
      ],
      ending: { title: "Danke! Wir rufen dich zurück." },
    }),
  },
  {
    slug: "newsletter",
    category: "kontakt",
    title: "Newsletter-Anmeldung",
    description: "E-Mail mit Bestätigungscode (Double-Opt-in), Interessen und Einwilligung",
    useCase: "Für Newsletter und Infomails: Die E-Mail-Adresse wird per Code bestätigt (Double-Opt-in), Themen werden gewählt und die Einwilligung sauber dokumentiert.",
    highlights: ["Double-Opt-in per Code", "Themen-Auswahl", "Einwilligung", "Ein Schritt"],
    input: build({
      slug: "newsletter",
      title: "Newsletter abonnieren",
      palette: "violet",
      style: "modern",
      pages: [
        {
          fields: [
            ["email", "E-Mail *", { verify: true }],
            ["short_text", "Vorname"],
            ["multiple_choice", "Was interessiert dich?", { choices: ["Kurse & Ferienprogramme", "Angebote für Schulen", "Veranstaltungen", "Mitmachen & Ehrenamt"] }],
            ["consent", "Einwilligung *", { consent: "Ich möchte den Newsletter per E-Mail erhalten. Die Einwilligung kann ich jederzeit widerrufen." }],
          ],
        },
      ],
      ending: { title: "Du bist angemeldet!", body: "Deine E-Mail-Adresse ist bestätigt – der nächste Newsletter kommt zu dir." },
    }),
  },
  {
    slug: "hinweis-anonym",
    category: "kontakt",
    title: "Hinweis / Beschwerde (anonym möglich)",
    description: "Anliegen melden – mit oder ohne Namen",
    useCase: "Für Kinderschutz-Konzepte, Qualitätsmanagement oder Hinweisgebende: Anliegen melden, Kontaktdaten nur freiwillig.",
    highlights: ["Anonym möglich", "Kontakt nur auf Wunsch", "Datei-Anhang"],
    input: build({
      slug: "hinweis-anonym",
      title: "Hinweis geben",
      palette: "rose",
      pages: [
        {
          fields: [
            ["banner", "Du kannst diesen Hinweis anonym abgeben. Alle Meldungen werden vertraulich behandelt.", { tone: "info" }],
            ["dropdown", "Worum geht es? *", { choices: ["Verhalten einer Person", "Sicherheit", "Organisation", "Sonstiges"] }],
            ["long_text", "Beschreibe dein Anliegen *"],
            ["file_upload", "Anhang (optional)"],
            ["yes_no", "Möchtest du eine Rückmeldung?"],
            ["email", "E-Mail für die Rückmeldung *", { showIf: ["Möchtest du eine Rückmeldung?", "equals", true] }],
          ],
        },
      ],
      ending: { title: "Danke, dass du uns das mitgeteilt hast." },
    }),
  },

  /* ---------------- Bewerbung & Personal ---------------- */
  {
    slug: "bewerbung",
    category: "personal",
    title: "Bewerbung",
    description: "Stelle, Unterlagen-Upload, Verfügbarkeit",
    useCase: "Für Stellenausschreibungen: Bewerber:innen laden Lebenslauf und Anschreiben hoch und geben Eintrittstermin und Gehaltsvorstellung an.",
    highlights: ["Datei-Upload", "Stellen-Auswahl", "Mehrseitig"],
    input: build({
      slug: "bewerbung",
      title: "Bewerbung",
      palette: "slate",
      pages: [
        {
          title: "Zu dir",
          fields: [
            ["short_text", "Vorname *"],
            ["short_text", "Nachname *"],
            ["email", "E-Mail *"],
            ["phone", "Telefon *"],
          ],
        },
        {
          title: "Stelle",
          fields: [
            ["dropdown", "Auf welche Stelle bewirbst du dich? *", { choices: ["Bildungsreferent:in", "Projektkoordination", "Verwaltung", "Initiativbewerbung"] }],
            ["date", "Frühester Eintrittstermin"],
            ["short_text", "Gehaltsvorstellung (brutto/Jahr)"],
            ["file_upload", "Lebenslauf *"],
            ["file_upload", "Anschreiben"],
            ["single_choice", "Wie hast du von uns erfahren?", { choices: ["Website", "Jobportal", "Social Media", "Empfehlung"], other: true }],
            ["consent", "Datenschutz *", { consent: "Ich bin einverstanden, dass meine Angaben für das Bewerbungsverfahren verarbeitet und nach Abschluss gelöscht werden." }],
          ],
        },
      ],
      ending: { title: "Danke für deine Bewerbung!", body: "Wir melden uns, sobald wir alle Unterlagen gesichtet haben." },
    }),
  },
  {
    slug: "freiwilligendienst",
    category: "personal",
    title: "Bewerbung FSJ / BFD",
    description: "Freiwilligendienst: Motivation, Zeitraum, Interessen",
    useCase: "Für Einsatzstellen im Freiwilligendienst: Motivation und Interessen erfahren, Zeitraum und Alter klären.",
    highlights: ["Motivation", "Zeitraum", "Lebenslauf-Upload"],
    input: build({
      slug: "freiwilligendienst",
      title: "Bewerbung Freiwilligendienst",
      palette: "green",
      pages: [
        {
          fields: [
            ["short_text", "Vor- und Nachname *"],
            ["date", "Geburtsdatum *"],
            ["email", "E-Mail *"],
            ["single_choice", "Gewünschter Start *", { choices: ["1. September", "1. Oktober", "Später"] }],
            ["long_text", "Warum möchtest du bei uns einen Freiwilligendienst machen? *"],
            ["multiple_choice", "Was interessiert dich besonders?", { choices: ["Arbeit mit Kindern", "Technik & Werkstatt", "Veranstaltungen", "Öffentlichkeitsarbeit"] }],
            ["file_upload", "Lebenslauf"],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke für deine Bewerbung!" },
    }),
  },
  {
    slug: "praktikum",
    category: "personal",
    title: "Praktikumsanfrage",
    description: "Schul- oder Studienpraktikum anfragen",
    useCase: "Schüler:innen und Studierende fragen ein Praktikum an: Art, Zeitraum (von–bis) und Schwerpunkte.",
    highlights: ["Praktikumsart", "Zeitraum", "Kurz"],
    input: build({
      slug: "praktikum",
      title: "Praktikum anfragen",
      palette: "amber",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["email", "E-Mail *"],
            ["single_choice", "Art des Praktikums *", { choices: ["Schulpraktikum (BOGY/BORS)", "Pflichtpraktikum im Studium", "Freiwilliges Praktikum"] }],
            ["date_range", "Gewünschter Zeitraum *", { maxDays: 183 }],
            ["long_text", "Was möchtest du bei uns kennenlernen?"],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke für deine Anfrage!" },
    }),
  },

  /* ---------------- Intern & Organisation ---------------- */
  {
    slug: "raumbuchung",
    category: "intern",
    title: "Raum- und Materialbuchung",
    description: "Raum, Zeitraum, Ausstattung und Material anfragen",
    useCase: "Intern Räume oder Materialkisten reservieren: Datum, Uhrzeit, Teilnehmendenzahl und benötigte Technik.",
    highlights: ["Datum & Uhrzeit", "Ausstattung", "Material"],
    input: build({
      slug: "raumbuchung",
      title: "Raum buchen",
      palette: "sky",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["dropdown", "Raum *", { choices: ["Werkstatt", "Seminarraum 1", "Seminarraum 2", "Makerspace"] }],
            ["date", "Datum *"],
            ["time", "Von *"],
            ["time", "Bis *"],
            ["number", "Anzahl Personen", { min: 1, max: 100 }],
            ["multiple_choice", "Benötigte Ausstattung", { choices: ["Beamer", "Laptops", "Lötstationen", "3D-Drucker", "Robotik-Kisten"] }],
            ["short_text", "Anlass"],
          ],
        },
      ],
      ending: { title: "Anfrage gespeichert", body: "Du bekommst eine Bestätigung, sobald die Buchung geprüft ist." },
    }),
  },
  {
    slug: "urlaubsantrag",
    category: "intern",
    title: "Urlaubsantrag",
    description: "Zeitraum, Vertretung und Übergabe",
    useCase: "Einfacher Urlaubsantrag im Team: Zeitraum, Anzahl Tage, Vertretung und offene Aufgaben.",
    highlights: ["Zeitraum", "Vertretung", "Übergabe-Notizen"],
    input: build({
      slug: "urlaubsantrag",
      title: "Urlaubsantrag",
      palette: "teal",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["date_range", "Zeitraum *", { maxDays: 60, description: "Erster und letzter Urlaubstag" }],
            ["number", "Anzahl Arbeitstage *", { min: 0.5, max: 60 }],
            ["short_text", "Vertretung *"],
            ["long_text", "Was muss die Vertretung wissen?"],
          ],
        },
      ],
      ending: { title: "Antrag eingereicht", body: "Du bekommst eine Rückmeldung von deiner Leitung." },
    }),
  },
  {
    slug: "ideenbox",
    category: "intern",
    title: "Ideenbox",
    description: "Ideen und Verbesserungsvorschläge sammeln – auch anonym",
    useCase: "Für Team, Mitglieder oder Ehrenamtliche: Vorschläge mit Bereich, Nutzen und Aufwand einschätzen lassen.",
    highlights: ["Gesprächsmodus", "Anonym möglich", "Nutzen & Aufwand"],
    input: build({
      slug: "ideenbox",
      title: "Deine Idee",
      mode: "conversational",
      palette: "amber",
      style: "soft",
      pages: [
        { fields: [["short_text", "Gib deiner Idee einen Titel *"]] },
        { fields: [["long_text", "Beschreib deine Idee *"]] },
        { fields: [["dropdown", "Welcher Bereich?", { choices: ["Angebote", "Organisation", "Kommunikation", "Räume & Material", "Sonstiges"] }]] },
        { fields: [["scale", "Wie groß ist der Nutzen?", { min: 1, max: 5, minLabel: "Klein", maxLabel: "Groß" }]] },
        { fields: [["short_text", "Dein Name (optional)"]] },
      ],
      ending: { title: "Danke für deine Idee!" },
    }),
  },
  {
    slug: "stoerung",
    category: "intern",
    title: "Störung / Schaden melden",
    description: "Defekte Geräte, IT-Probleme oder Schäden melden",
    useCase: "Interne Meldungen an Technik oder Hausverwaltung: Was ist kaputt, wo, wie dringend – mit Foto.",
    highlights: ["Dringlichkeit", "Foto-Upload", "Ort & Gerät"],
    input: build({
      slug: "stoerung",
      title: "Störung melden",
      palette: "rose",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["dropdown", "Was ist betroffen? *", { choices: ["Computer / IT", "Gerät / Werkzeug", "Raum / Gebäude", "Fahrzeug", "Sonstiges"] }],
            ["short_text", "Wo genau? *"],
            ["long_text", "Was ist passiert? *"],
            ["single_choice", "Wie dringend? *", { choices: ["Kann warten", "Bald erledigen", "Sofort – Arbeit nicht möglich"] }],
            ["file_upload", "Foto (optional)"],
          ],
        },
      ],
      ending: { title: "Danke – wir kümmern uns." },
    }),
  },
];
