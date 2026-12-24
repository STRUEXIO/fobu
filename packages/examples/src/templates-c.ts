import { build } from "./build";
import type { Example } from "./index";

const DS = "Ich habe die Datenschutzhinweise gelesen und bin mit der Verarbeitung meiner Angaben für diesen Zweck einverstanden.";
const DS_ELTERN = "Ich habe die Datenschutzhinweise gelesen und bin mit der Verarbeitung der Angaben für die Terminplanung einverstanden.";
const PAY_HINT = "Online bezahlen: In den Formular-Einstellungen unter „Zahlung“ einschalten – der Betrag wird dann automatisch übernommen.";

/** Vorlagen für Terminfindung, Zeitfenster-Buchung, Spenden und Bestellungen. */
export const TEMPLATES_C: Example[] = [
  /* ---------------- Termine & Buchung: Terminumfragen ---------------- */
  {
    slug: "teamtreffen-termin",
    category: "termine",
    title: "Teamtreffen planen",
    description: "Schnell den Termin finden, an dem alle können – mit Übersicht für das Team",
    useCase: "Für Teamsitzungen, Klausurtage oder Projekttreffen: Alle stimmen über die Vorschläge ab und sehen sofort, welcher Termin die meisten Zusagen hat. Ihr legt den Termin fest und alle bekommen eine Mail mit Kalendereintrag.",
    highlights: ["Ja / Wenn nötig / Nein", "Namen in der Übersicht", "Termin festlegen", "Kalendereintrag"],
    input: build({
      slug: "teamtreffen-termin",
      title: "Wann treffen wir uns?",
      description: "Bitte stimme für alle Termine ab, die dir passen. „Wenn nötig“ heißt: geht, ist aber nicht ideal.",
      palette: "indigo",
      style: "modern",
      results: { mode: "detailed", nameLabel: "Name", beforeSubmit: true },
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["email", "E-Mail", { description: "Optional – für die Nachricht, wenn der Termin feststeht." }],
            ["poll", "Welche Termine passen dir? *", { slots: ["+5 09:00-11:00", "+6 14:00-16:00", "+8 09:00-11:00", "+9 14:00-16:00", "+12 09:00-11:00"], location: "Besprechungsraum / Videocall" }],
            ["single_choice", "Wie möchtest du teilnehmen?", { choices: ["Vor Ort", "Online", "Egal"] }],
            ["long_text", "Themenwünsche für das Treffen"],
          ],
        },
      ],
      ending: { title: "Danke fürs Abstimmen!", body: "Sobald der Termin feststeht, bekommst du eine Nachricht mit Kalendereintrag." },
    }),
  },
  {
    slug: "elternabend-termin",
    category: "termine",
    title: "Elternabend: Termin finden",
    description: "Eltern stimmen über Termine ab – anonym in der Übersicht",
    useCase: "Für Elternabende, Klassenfeste oder Infoabende: Eltern geben an, welche Abende passen. In der Übersicht sehen alle nur die Summen, keine Namen.",
    highlights: ["Terminumfrage", "Summen statt Namen", "Kinderbetreuung abfragen"],
    input: build({
      slug: "elternabend-termin",
      title: "Elternabend – wann passt es Ihnen?",
      description: "Bitte geben Sie bei jedem Termin an, ob er Ihnen passt.",
      palette: "amber",
      results: { mode: "summary", beforeSubmit: false },
      pages: [
        {
          fields: [
            ["short_text", "Name des Kindes *"],
            ["dropdown", "Klasse *", { choices: ["1a", "1b", "2a", "2b", "3a", "3b", "4a", "4b"] }],
            ["poll", "Welche Abende passen Ihnen? *", { slots: ["+14 19:00-20:30", "+15 19:00-20:30", "+16 19:30-21:00", "+21 19:00-20:30"], location: "Schule, Raum 104" }],
            ["yes_no", "Bräuchten Sie eine Kinderbetreuung während des Elternabends?"],
            ["long_text", "Themen, die Ihnen wichtig sind"],
            ["consent", "Datenschutz *", { consent: DS_ELTERN }],
          ],
        },
      ],
      ending: { title: "Vielen Dank!", body: "Wir geben den Termin bekannt, sobald er feststeht." },
    }),
  },
  {
    slug: "sommerfest-termin",
    category: "termine",
    title: "Fest oder Ausflug: Termin finden",
    description: "Wochenende für Sommerfest, Ausflug oder Weihnachtsfeier abstimmen",
    useCase: "Für Vereinsfeste, Ausflüge und Feiern: Mitglieder stimmen über mögliche Wochenenden ab und sagen gleich, ob sie beim Helfen dabei wären.",
    highlights: ["Ganztägige Termine", "Übersicht für alle", "Helfen gleich mit abfragen"],
    input: build({
      slug: "sommerfest-termin",
      title: "Sommerfest – welches Wochenende?",
      palette: "orange",
      style: "soft",
      results: { mode: "summary", beforeSubmit: true },
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["email", "E-Mail"],
            ["poll", "Welche Tage passen dir? *", { slots: ["+30", "+31", "+37", "+38", "+44"], location: "Vereinsgelände" }],
            ["number", "Mit wie vielen Personen kommst du ungefähr?", { min: 1, max: 20 }],
            ["multiple_choice", "Wobei würdest du helfen?", { choices: ["Aufbau", "Kuchen backen", "Grill", "Kinderprogramm", "Abbau"] }],
          ],
        },
      ],
      ending: { title: "Danke!", body: "Wir sagen Bescheid, sobald der Termin feststeht." },
    }),
  },

  /* ---------------- Termine & Buchung: Zeitfenster ---------------- */
  {
    slug: "sprechstunde",
    category: "termine",
    title: "Sprechstunde / Beratungstermin buchen",
    description: "Freie Zeitfenster zum Buchen – jedes Zeitfenster nur einmal",
    useCase: "Für Beratung, Sprechstunden oder Bürgerbüros: Interessierte wählen einen freien 20-Minuten-Termin. Gebuchte Zeiten verschwinden für alle anderen, die Bestätigung enthält einen Kalendereintrag. Über den Link in der Bestätigung lässt sich der Termin ändern oder absagen.",
    highlights: ["Zeitfenster buchen", "Keine Doppelbuchung", "E-Mail per Code bestätigt", "Kalendereintrag"],
    input: build({
      slug: "sprechstunde",
      title: "Beratungstermin buchen",
      palette: "teal",
      style: "modern",
      pages: [
        {
          fields: [
            ["single_choice", "Wähle einen Termin *", { booking: [{ fromDay: 1, toDay: 21, weekdays: [2, 4], start: "14:00", end: "17:00", duration: 20, gap: 10, capacity: 1, location: "Beratungsbüro, Raum 2" }] }],
            ["single_choice", "Wie möchtest du sprechen? *", { choices: ["Vor Ort", "Telefon", "Videocall"] }],
            ["short_text", "Name *"],
            ["email", "E-Mail *", { verify: true, description: "Wir schicken dir einen Code, damit die Bestätigung sicher ankommt." }],
            ["phone", "Telefon *", { showIf: ["Wie möchtest du sprechen?", "equals", "Telefon"] }],
            ["long_text", "Worum geht es? (optional)"],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Dein Termin ist gebucht!", body: "Die Bestätigung mit Kalendereintrag ist unterwegs. Falls etwas dazwischenkommt, kannst du den Termin über den Link in der Mail ändern oder absagen." },
    }),
  },
  {
    slug: "elternsprechtag",
    category: "schule",
    title: "Elternsprechtag",
    description: "Eltern buchen 10-Minuten-Termine bei der Lehrkraft ihrer Wahl",
    useCase: "Für Elternsprechtage: Eltern wählen zuerst die Lehrkraft und dann ein freies 10-Minuten-Zeitfenster. Jede Lehrkraft hat eigene Zeiten; Doppelbuchungen sind ausgeschlossen. Für mehrere Lehrkräfte einfach ein weiteres Mal buchen.",
    highlights: ["Eigene Zeiten je Lehrkraft", "Zeitfenster buchen", "Kalendereintrag", "Änderung über Link"],
    input: build({
      slug: "elternsprechtag",
      title: "Elternsprechtag – Termin buchen",
      palette: "sky",
      pages: [
        {
          fields: [
            ["short_text", "Name des Kindes *"],
            ["dropdown", "Klasse *", { choices: ["5a", "5b", "6a", "6b", "7a", "7b", "8a", "8b"] }],
            ["dropdown", "Bei wem möchten Sie einen Termin? *", { choices: ["Frau Beispiel (Mathematik)", "Herr Muster (Deutsch)", "Frau Vorlage (Englisch)"] }],
            ["single_choice", "Termin bei Frau Beispiel *", { booking: [{ fromDay: 14, toDay: 14, weekdays: [1, 2, 3, 4, 5, 6, 7], start: "15:00", end: "18:00", duration: 10, gap: 5, capacity: 1, location: "Raum 104" }], showIf: ["Bei wem möchten Sie einen Termin?", "equals", "Frau Beispiel (Mathematik)"] }],
            ["single_choice", "Termin bei Herrn Muster *", { booking: [{ fromDay: 14, toDay: 14, weekdays: [1, 2, 3, 4, 5, 6, 7], start: "16:00", end: "19:00", duration: 10, gap: 5, capacity: 1, location: "Raum 112" }], showIf: ["Bei wem möchten Sie einen Termin?", "equals", "Herr Muster (Deutsch)"] }],
            ["single_choice", "Termin bei Frau Vorlage *", { booking: [{ fromDay: 14, toDay: 14, weekdays: [1, 2, 3, 4, 5, 6, 7], start: "15:00", end: "17:00", duration: 10, gap: 5, capacity: 1, location: "Raum 015" }], showIf: ["Bei wem möchten Sie einen Termin?", "equals", "Frau Vorlage (Englisch)"] }],
            ["short_text", "Ihr Name *"],
            ["email", "E-Mail *"],
            ["long_text", "Worüber möchten Sie sprechen? (optional)"],
            ["consent", "Datenschutz *", { consent: DS_ELTERN }],
          ],
        },
      ],
      ending: { title: "Ihr Termin ist gebucht!", body: "Sie bekommen eine Bestätigung mit Kalendereintrag. Für einen Termin bei einer weiteren Lehrkraft füllen Sie das Formular einfach noch einmal aus." },
    }),
  },
  {
    slug: "geraeteverleih",
    category: "intern",
    title: "Geräte- und Materialverleih",
    description: "Ausleihe mit Zeitraum (von–bis), Geräten und Abholung",
    useCase: "Für Verleih von Technik, Werkzeug, Spielen oder Materialkisten: Zeitraum wählen (höchstens zwei Wochen), Geräte ankreuzen, Abholung oder Lieferung festlegen.",
    highlights: ["Zeitraum von–bis", "Höchstdauer", "Lieferadresse nur bei Bedarf"],
    input: build({
      slug: "geraeteverleih",
      title: "Material ausleihen",
      palette: "slate",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["short_text", "Schule / Einrichtung"],
            ["email", "E-Mail *"],
            ["date_range", "Ausleihzeitraum *", { maxDays: 14, description: "Höchstens 14 Tage." }],
            ["multiple_choice", "Was möchtest du ausleihen? *", { choices: ["Robotik-Kiste (10 Roboter)", "Laptop-Koffer (8 Geräte)", "Beamer", "3D-Drucker", "Werkzeugkiste"] }],
            ["single_choice", "Abholung oder Lieferung? *", { choices: ["Ich hole ab", "Bitte liefern"] }],
            ["address", "Lieferadresse *", { showIf: ["Abholung oder Lieferung?", "equals", "Bitte liefern"] }],
            ["consent", "Leihbedingungen *", { consent: "Ich behandle das Material sorgfältig und gebe es vollständig und pünktlich zurück." }],
          ],
        },
      ],
      ending: { title: "Anfrage gespeichert!", body: "Wir prüfen die Verfügbarkeit und bestätigen dir die Ausleihe." },
    }),
  },

  /* ---------------- Spenden & Bestellungen ---------------- */
  {
    slug: "spende",
    category: "geld",
    title: "Spendenformular",
    description: "Betrag antippen oder frei wählen – mit Spendenquittung auf Wunsch",
    useCase: `Für Spendenaktionen und Fördervereine: Feste Beträge zum Antippen, eigener Betrag, Spendenzweck und Zuwendungsbestätigung mit Adresse. ${PAY_HINT}`,
    highlights: ["Betrag mit Vorschlägen", "Spendenzweck", "Quittung mit Adresse", "Online-Zahlung möglich"],
    input: build({
      slug: "spende",
      title: "Jetzt spenden",
      description: "Jeder Beitrag hilft uns, Kindern und Jugendlichen Technik und Forschen näherzubringen.",
      palette: "rose",
      style: "modern",
      pages: [
        {
          fields: [
            ["amount", "Wie viel möchtest du spenden? *", { presets: [10, 25, 50, 100], min: 5 }],
            ["single_choice", "Wofür soll die Spende eingesetzt werden?", { choices: ["Wo es am dringendsten gebraucht wird", "Ferienprogramme", "Ausstattung der Werkstatt", "Stipendien für Kurse"] }],
            ["short_text", "Vor- und Nachname *"],
            ["email", "E-Mail *"],
            ["yes_no", "Möchtest du eine Zuwendungsbestätigung (Spendenquittung)?"],
            ["address", "Anschrift für die Spendenquittung *", { showIf: ["Möchtest du eine Zuwendungsbestätigung (Spendenquittung)?", "equals", true] }],
            ["yes_no", "Dürfen wir dich als Spender:in namentlich nennen?"],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Herzlichen Dank für deine Spende!", body: "Du bekommst gleich eine Bestätigung per E-Mail." },
    }),
  },
  {
    slug: "foerdermitglied",
    category: "geld",
    title: "Fördermitglied werden",
    description: "Regelmäßige Unterstützung mit frei wählbarem Beitrag und SEPA-Lastschrift",
    useCase: "Für Fördervereine: Unterstützer:innen wählen Beitrag und Turnus, geben ihre Anschrift an und erteilen ein SEPA-Lastschriftmandat – ohne Papier.",
    highlights: ["Beitrag frei wählbar", "Turnus", "SEPA-Lastschrift", "Anschrift mit Ortsvorschlag"],
    input: build({
      slug: "foerdermitglied",
      title: "Fördermitglied werden",
      palette: "green",
      pages: [
        {
          title: "Dein Beitrag",
          fields: [
            ["single_choice", "Wie oft? *", { choices: ["Monatlich", "Vierteljährlich", "Jährlich"] }],
            ["amount", "Betrag pro Zahlung *", { presets: [5, 10, 20, 50], min: 3, charge: false }],
          ],
        },
        {
          title: "Zu dir",
          fields: [
            ["short_text", "Vor- und Nachname *"],
            ["email", "E-Mail *", { verify: true }],
            ["address", "Anschrift *"],
          ],
        },
        {
          title: "Lastschrift",
          fields: [
            ["sepa", "SEPA-Lastschriftmandat *", { description: "Vorlage: Zahlungsempfänger und Gläubiger-ID in den Feldeinstellungen durch eure eigenen ersetzen." }],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke für deine Unterstützung!", body: "Die Bestätigung mit deinem Lastschriftmandat kommt per E-Mail." },
    }),
  },
  {
    slug: "vereinskleidung",
    category: "geld",
    title: "Bestellung Vereinskleidung & Merch",
    description: "Artikel mit Preis und Menge – Summe wird automatisch berechnet",
    useCase: `Für Sammelbestellungen von T-Shirts, Hoodies, Tassen oder Büchern: Menge je Artikel wählen, die Summe rechnet das Formular. Abholung oder Versand mit Adresse. ${PAY_HINT}`,
    highlights: ["Bestellliste mit Summe", "Größen", "Versand mit Adresse", "Online-Zahlung möglich"],
    input: build({
      slug: "vereinskleidung",
      title: "Sammelbestellung Vereinskleidung",
      palette: "violet",
      style: "modern",
      pages: [
        {
          fields: [
            ["order", "Was möchtest du bestellen? *", { items: ["T-Shirt|15|10|Bio-Baumwolle, mit Logo", "Hoodie|35|5|Mit Kapuze und Logo auf dem Rücken", "Kappe|12|5", "Tasse|8|10|Spülmaschinenfest"] }],
            ["dropdown", "Größe T-Shirt / Hoodie", { choices: ["Kinder 128", "Kinder 152", "XS", "S", "M", "L", "XL", "XXL"] }],
            ["short_text", "Name *"],
            ["email", "E-Mail *"],
            ["single_choice", "Abholung oder Versand? *", { choices: ["Abholung beim nächsten Training", "Versand (+ 4,90 €)"] }],
            ["address", "Versandadresse *", { showIf: ["Abholung oder Versand?", "equals", "Versand (+ 4,90 €)"] }],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Bestellung erhalten!", body: "Wir sammeln alle Bestellungen und melden uns, sobald die Ware da ist." },
    }),
  },
  {
    slug: "tickets",
    category: "geld",
    title: "Tickets für eine Veranstaltung",
    description: "Karten für Konzert, Theater oder Gala bestellen – mit Preisstufen",
    useCase: `Für Konzerte, Theateraufführungen oder Benefizabende: Erwachsene, Ermäßigte und Kinder in einer Bestellliste, die E-Mail-Adresse wird per Code bestätigt. ${PAY_HINT}`,
    highlights: ["Preisstufen", "Summe automatisch", "E-Mail per Code bestätigt", "Online-Zahlung möglich"],
    input: build({
      slug: "tickets",
      title: "Tickets bestellen",
      description: "Benefizkonzert in der Stadthalle – Einlass 18:30 Uhr, Beginn 19:00 Uhr.",
      palette: "night",
      style: "futuristic",
      pages: [
        {
          fields: [
            ["order", "Tickets *", { items: ["Erwachsene|18|10", "Ermäßigt (Schüler:innen, Studierende)|10|10", "Kinder bis 12 Jahre|5|10", "Förderticket (inkl. Spende)|40|10"] }],
            ["short_text", "Name *"],
            ["email", "E-Mail *", { verify: true, description: "Die Tickets schicken wir an diese Adresse." }],
            ["yes_no", "Braucht jemand einen rollstuhlgerechten Platz?"],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke für deine Bestellung!", body: "Die Bestätigung kommt per E-Mail. Wir freuen uns auf einen schönen Abend mit dir!" },
    }),
  },
  {
    slug: "essensbestellung",
    category: "geld",
    title: "Essen vorbestellen",
    description: "Mittagessen oder Buffet für eine Veranstaltung vorbestellen",
    useCase: `Für Fachtage, Feste oder Ferienbetreuung: Gerichte mit Preis und Menge vorbestellen, Abholzeit wählen. ${PAY_HINT}`,
    highlights: ["Bestellliste mit Summe", "Abholzeitfenster", "Allergien"],
    input: build({
      slug: "essensbestellung",
      title: "Mittagessen vorbestellen",
      palette: "orange",
      pages: [
        {
          fields: [
            ["order", "Was möchtest du bestellen? *", { items: ["Gemüse-Lasagne|7.5|5|Vegetarisch", "Linsencurry mit Reis|7|5|Vegan", "Schnitzel mit Kartoffelsalat|8.5|5", "Obstsalat|2.5|5"] }],
            ["single_choice", "Wann holst du das Essen ab? *", { booking: [{ fromDay: 7, toDay: 7, weekdays: [1, 2, 3, 4, 5, 6, 7], start: "11:30", end: "13:30", duration: 15, capacity: 20 }] }],
            ["short_text", "Name *"],
            ["email", "E-Mail *"],
            ["long_text", "Allergien oder Unverträglichkeiten"],
          ],
        },
      ],
      ending: { title: "Guten Appetit!", body: "Deine Bestellung ist gespeichert." },
    }),
  },

  /* ---------------- Live am Beamer ---------------- */
  {
    slug: "live-feedback",
    category: "feedback",
    title: "Live-Feedback am Beamer",
    description: "Publikum antwortet am Handy, die Ergebnisse erscheinen live auf der Leinwand",
    useCase: "Für Veranstaltungen, Workshops und Unterricht: Am Ende fragt ihr das Publikum, was am besten war. Alle scannen den QR-Code, die Antworten erscheinen sofort als Balken, Wortwolke und Pinnwand (mit eurer Freigabe). Gestartet wird über Mehr › Live-Abstimmung (Beamer).",
    highlights: ["Live am Beamer", "QR-Code zum Mitmachen", "Wortwolke", "Pinnwand mit Freigabe"],
    input: build({
      slug: "live-feedback",
      title: "Euer Feedback – live",
      palette: "indigo",
      style: "modern",
      settings: { live: { enabled: true, pacing: "presenter", textDisplay: { f_2: "cloud", f_4: "moderated" }, timeLimit: 20, leaderboard: true } },
      pages: [
        {
          fields: [
            ["single_choice", "Was fandet ihr heute am besten?", { choices: ["Die Vorträge", "Die Workshops", "Der Austausch", "Das Essen"] }],
            ["short_text", "Beschreibt den Tag in einem Wort"],
            ["scale", "Wie zufrieden seid ihr insgesamt?", { min: 1, max: 5, minLabel: "Gar nicht", maxLabel: "Sehr" }],
            ["long_text", "Was wünscht ihr euch fürs nächste Mal?"],
          ],
        },
      ],
      ending: { title: "Danke für euer Feedback!" },
    }),
  },
  {
    slug: "live-quiz",
    category: "quiz",
    title: "Live-Quiz mit Rangliste",
    description: "Quiz wie bei Kahoot: Spitzname, Countdown, Punkte für Schnelligkeit, Siegertreppchen",
    useCase: "Für Kurse, Feste und Messestände: Alle spielen am Handy mit, ihr schaltet am Beamer Frage für Frage weiter. Richtige und schnelle Antworten bringen mehr Punkte; nach jeder Frage gibt es die Auflösung mit Top 5, am Ende das Siegertreppchen. Gestartet wird über Mehr › Live-Abstimmung (Beamer).",
    highlights: ["Live am Beamer", "Countdown", "Rangliste", "Siegertreppchen"],
    input: build({
      slug: "live-quiz",
      title: "MINT-Quiz live",
      palette: "night",
      style: "futuristic",
      quiz: true,
      settings: { live: { enabled: true, pacing: "presenter", textDisplay: {}, timeLimit: 20, leaderboard: true } },
      pages: [
        {
          fields: [
            ["single_choice", "Welcher Planet ist der Sonne am nächsten?", { choices: ["Venus", "Merkur", "Mars", "Erde"], correct: "Merkur" }],
            ["single_choice", "Woraus besteht Wasser?", { choices: ["CO₂", "H₂O", "O₂", "NaCl"], correct: "H₂O" }],
            ["single_choice", "Wie viele Beine hat eine Spinne?", { choices: ["6", "8", "10", "12"], correct: "8" }],
            ["single_choice", "Was misst ein Thermometer?", { choices: ["Luftdruck", "Feuchtigkeit", "Temperatur", "Wind"], correct: "Temperatur" }],
            ["single_choice", "Welche Farbe entsteht aus Blau und Gelb?", { choices: ["Grün", "Lila", "Orange", "Braun"], correct: "Grün" }],
          ],
        },
      ],
      ending: { title: "Danke fürs Mitspielen!" },
    }),
  },
];
