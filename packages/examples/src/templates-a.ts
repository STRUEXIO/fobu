import { build } from "./build";
import type { Example } from "./index";

const DS = "Ich habe die Datenschutzhinweise gelesen und bin mit der Verarbeitung meiner Angaben für diesen Zweck einverstanden.";
const DS_KIND = "Ich bin mit der Verarbeitung der Angaben zur Organisation der Veranstaltung einverstanden (siehe Datenschutzhinweise).";

export const TEMPLATES_A: Example[] = [
  /* ---------------- Anmeldung & Veranstaltung ---------------- */
  {
    slug: "ferienprogramm",
    category: "anmeldung",
    title: "Ferienprogramm mit Warteliste",
    description: "Kinder für Ferienangebote anmelden – mit Plätzen und Warteliste",
    useCase: "Anmeldung von Kindern zu mehreren Ferienwochen oder Tagesangeboten. Ist ein Termin voll, landen weitere Anmeldungen automatisch auf der Warteliste und rücken bei Absagen nach.",
    highlights: ["Plätze je Termin", "Warteliste", "Notfallkontakt", "Fotoerlaubnis", "Allergien"],
    input: build({
      slug: "ferienprogramm",
      title: "Anmeldung Ferienprogramm",
      palette: "orange",
      pages: [
        {
          title: "Das Kind",
          fields: [
            ["short_text", "Vorname des Kindes *"],
            ["short_text", "Nachname des Kindes *"],
            ["date", "Geburtsdatum *"],
            ["long_text", "Allergien, Unverträglichkeiten oder Hinweise", { description: "Damit wir gut auf dein Kind achten können." }],
          ],
        },
        {
          title: "Termin",
          fields: [
            ["single_choice", "Welche Woche? *", { choices: ["Woche 1: 28.07.–01.08.|20", "Woche 2: 04.08.–08.08.|20", "Woche 3: 11.08.–15.08.|20"], waitlist: true }],
            ["yes_no", "Braucht dein Kind eine Betreuung ab 7:30 Uhr?"],
          ],
        },
        {
          title: "Erziehungsberechtigte",
          fields: [
            ["short_text", "Name der/des Erziehungsberechtigten *"],
            ["email", "E-Mail *"],
            ["phone", "Telefon für Notfälle *"],
            ["yes_no", "Dürfen Fotos deines Kindes für unsere Öffentlichkeitsarbeit verwendet werden? *"],
            ["consent", "Datenschutz *", { consent: DS_KIND }],
          ],
        },
      ],
      ending: { title: "Danke für die Anmeldung!", body: "Du bekommst gleich eine Bestätigung per E-Mail. Ist die Woche voll, steht dein Kind auf der Warteliste – wir melden uns, sobald ein Platz frei wird." },
    }),
  },
  {
    slug: "tagung",
    category: "anmeldung",
    title: "Tagung / Fachveranstaltung",
    description: "Anmeldung für Erwachsene mit Workshop-Wahl und Verpflegung",
    useCase: "Fachtag, Netzwerktreffen oder Konferenz: Teilnahme, Workshop-Slots mit Plätzen, Essenswünsche und Barrierefreiheit.",
    highlights: ["Workshop-Slots mit Plätzen", "Verpflegung", "Barrierefreiheit", "Rechnungsadresse optional"],
    input: build({
      slug: "tagung",
      title: "Anmeldung Fachtag",
      palette: "indigo",
      pages: [
        {
          title: "Zu dir",
          fields: [
            ["short_text", "Vorname *"],
            ["short_text", "Nachname *"],
            ["short_text", "Organisation / Schule"],
            ["email", "E-Mail *"],
            ["yes_no", "Brauchst du eine Rechnung?"],
            ["address", "Rechnungsanschrift *", { showIf: ["Brauchst du eine Rechnung?", "equals", true] }],
          ],
        },
        {
          title: "Programm",
          fields: [
            ["single_choice", "Workshop am Vormittag *", { choices: ["Robotik im Unterricht|25", "KI verstehen|25", "Making & Upcycling|25"] }],
            ["single_choice", "Workshop am Nachmittag *", { choices: ["Programmieren mit Kindern|25", "Förderprogramme|25", "Offener Austausch|40"] }],
            ["single_choice", "Verpflegung *", { choices: ["Vegetarisch", "Vegan", "Mit Fleisch", "Ich esse nicht mit"] }],
            ["long_text", "Brauchst du Unterstützung für eine barrierefreie Teilnahme?"],
          ],
        },
        { title: "Abschluss", fields: [["consent", "Datenschutz *", { consent: DS }]] },
      ],
      ending: { title: "Du bist dabei!", body: "Die Bestätigung mit allen Infos kommt per E-Mail." },
    }),
  },
  {
    slug: "helfer-schichten",
    category: "anmeldung",
    title: "Helfer:innen & Schichten",
    description: "Ehrenamtliche für Schichten bei einer Veranstaltung einteilen",
    useCase: "Für Feste, Messen oder Wettbewerbe: Helfende wählen Schichten und Aufgaben, jede Schicht hat eine Höchstzahl.",
    highlights: ["Mehrere Schichten wählbar", "Plätze je Schicht", "Aufgabenwünsche", "T-Shirt-Größe"],
    input: build({
      slug: "helfer-schichten",
      title: "Helfen beim Sommerfest",
      palette: "green",
      pages: [
        {
          fields: [
            ["paragraph", "Schön, dass du mithelfen willst! Wähle so viele Schichten, wie du magst."],
            ["short_text", "Name *"],
            ["email", "E-Mail *"],
            ["phone", "Handynummer (für kurzfristige Absprachen)"],
            ["multiple_choice", "Welche Schichten übernimmst du? *", { choices: ["Aufbau 8–11 Uhr|8", "Vormittag 11–14 Uhr|10", "Nachmittag 14–17 Uhr|10", "Abbau 17–19 Uhr|8"] }],
            ["multiple_choice", "Was machst du am liebsten?", { choices: ["Kasse", "Essen & Getränke", "Mitmach-Stationen", "Aufbau & Technik"], other: true }],
            ["dropdown", "T-Shirt-Größe", { choices: ["XS", "S", "M", "L", "XL", "XXL"] }],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke, du bist eingeteilt!", body: "Kurz vorher schicken wir dir den Ablaufplan." },
    }),
  },
  {
    slug: "zusage",
    category: "anmeldung",
    title: "Zu- oder Absage (Einladung)",
    description: "Kurze Rückmeldung, ob jemand kommt – mit Begleitpersonen",
    useCase: "Einladung zu Jubiläum, Elternabend oder Ehrung: Zusage, Absage, Begleitung und Essenswünsche – nur, wenn zugesagt wurde.",
    highlights: ["Gesprächsmodus", "Folgefragen nur bei Zusage", "Begleitpersonen"],
    input: build({
      slug: "zusage",
      title: "Kommst du?",
      mode: "conversational",
      palette: "violet",
      style: "modern",
      pages: [
        { fields: [["short_text", "Wie heißt du? *"]] },
        { fields: [["single_choice", "Bist du dabei? *", { choices: ["Ja, ich komme", "Leider nein"] }]] },
        { fields: [["number", "Wie viele Begleitpersonen bringst du mit?", { min: 0, max: 5, showIf: ["Bist du dabei?", "equals", "Ja, ich komme"] }]] },
        { fields: [["multiple_choice", "Essenswünsche", { choices: ["Vegetarisch", "Vegan", "Glutenfrei"], other: true, showIf: ["Bist du dabei?", "equals", "Ja, ich komme"] }]] },
        { fields: [["long_text", "Möchtest du uns noch etwas mitteilen?"]] },
      ],
      ending: { title: "Danke für deine Rückmeldung!" },
    }),
  },
  {
    slug: "schnuppertag",
    category: "anmeldung",
    title: "Schnuppertermin / Probetraining",
    description: "Unverbindlich zum Ausprobieren anmelden",
    useCase: "Für Schnupperkurse, offene Werkstätten oder ein Probetraining: Interessierte wählen einen Termin und sagen, was sie schon können.",
    highlights: ["Zeitfenster buchen", "Plätze & Warteliste", "Vorkenntnisse", "Kurz"],
    input: build({
      slug: "schnuppertag",
      title: "Schnuppertermin",
      palette: "sky",
      pages: [
        {
          fields: [
            ["short_text", "Vorname *"],
            ["number", "Alter *", { min: 6, max: 99 }],
            ["email", "E-Mail *"],
            [
              "single_choice",
              "Wunschtermin *",
              {
                booking: [
                  { fromDay: 1, toDay: 21, weekdays: [2, 4], start: "16:00", end: "18:00", duration: 120, capacity: 8, location: "Offene Werkstatt" },
                  { fromDay: 1, toDay: 21, weekdays: [6], start: "10:00", end: "12:00", duration: 120, capacity: 10, location: "Offene Werkstatt" },
                ],
                waitlist: true,
              },
            ],
            ["scale", "Wie viel Erfahrung hast du schon?", { min: 1, max: 5, minLabel: "Keine", maxLabel: "Viel" }],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Wir freuen uns auf dich!" },
    }),
  },

  /* ---------------- Feedback & Evaluation ---------------- */
  {
    slug: "eltern-feedback",
    category: "feedback",
    title: "Elternfeedback",
    description: "Was Eltern über ein Angebot denken – kurz und freundlich",
    useCase: "Nach einem Kurs oder Ferienprogramm: Zufriedenheit der Eltern, was das Kind erzählt hat und was besser werden kann.",
    highlights: ["Gesprächsmodus", "Weiterempfehlung", "Offene Verbesserungsfrage"],
    input: build({
      slug: "eltern-feedback",
      title: "Wie hat es Ihrem Kind gefallen?",
      mode: "conversational",
      palette: "rose",
      pages: [
        { fields: [["rating", "Wie zufrieden sind Sie insgesamt mit dem Angebot? *", { max: 5 }]] },
        { fields: [["single_choice", "Was hat Ihr Kind zu Hause erzählt?", { choices: ["Es war begeistert", "Es war zufrieden", "Eher wenig", "Es war unzufrieden"] }]] },
        { fields: [["nps", "Wie wahrscheinlich empfehlen Sie uns weiter? *"]] },
        { fields: [["long_text", "Was können wir besser machen?"]] },
      ],
      ending: { title: "Vielen Dank für Ihre Rückmeldung!" },
    }),
  },
  {
    slug: "veranstaltung-feedback",
    category: "feedback",
    title: "Veranstaltungs-Feedback",
    description: "Bewertung von Programm, Organisation und Ort",
    useCase: "Nach Tagungen und Events: einzelne Bereiche als Matrix bewerten, Highlights und Wünsche sammeln.",
    highlights: ["Matrix-Bewertung", "NPS", "Highlights & Wünsche"],
    input: build({
      slug: "veranstaltung-feedback",
      title: "Wie war die Veranstaltung?",
      palette: "indigo",
      pages: [
        {
          fields: [
            ["matrix", "Wie zufrieden warst du mit … *", { choices: ["Programm", "Organisation", "Ort & Räume", "Verpflegung", "Austausch mit anderen"], columns: ["Gar nicht", "Eher nicht", "Eher", "Sehr"] }],
            ["long_text", "Was war dein Highlight?"],
            ["long_text", "Was wünschst du dir fürs nächste Mal?"],
            ["nps", "Wie wahrscheinlich empfiehlst du die Veranstaltung weiter?"],
          ],
        },
      ],
      ending: { title: "Danke – das hilft uns sehr!" },
    }),
  },
  {
    slug: "referent-feedback",
    category: "feedback",
    title: "Feedback für Referent:innen",
    description: "Rückmeldung zu Inhalt, Tempo und Vortragsweise",
    useCase: "Am Ende einer Schulung oder eines Vortrags: Teilnehmende bewerten Inhalt, Verständlichkeit, Tempo und Praxisbezug.",
    highlights: ["Skalen", "Tempo zu langsam/zu schnell", "Anonym"],
    input: build({
      slug: "referent-feedback",
      title: "Feedback zur Schulung",
      palette: "slate",
      style: "minimal",
      pages: [
        {
          fields: [
            ["scale", "Wie verständlich war der Inhalt? *", { min: 1, max: 5, minLabel: "Kaum", maxLabel: "Sehr" }],
            ["scale", "Wie passend war das Tempo? *", { min: 1, max: 5, minLabel: "Zu langsam", maxLabel: "Zu schnell" }],
            ["scale", "Wie gut kannst du das Gelernte anwenden? *", { min: 1, max: 5, minLabel: "Gar nicht", maxLabel: "Sehr gut" }],
            ["rating", "Gesamteindruck *", { max: 5 }],
            ["long_text", "Was sollte die Referentin / der Referent beibehalten oder ändern?"],
          ],
        },
      ],
      ending: { title: "Danke für dein Feedback!" },
    }),
  },
  {
    slug: "blitzlicht",
    category: "feedback",
    title: "Blitzlicht (1 Frage)",
    description: "Superkurze Stimmungsabfrage – ideal per QR-Code",
    useCase: "Am Ausgang, nach einer Einheit oder als QR-Code auf dem Tisch: eine Bewertung, optional ein Satz dazu.",
    highlights: ["Gesprächsmodus", "Unter 10 Sekunden", "Ideal mit QR-Code"],
    input: build({
      slug: "blitzlicht",
      title: "Wie war's heute?",
      mode: "conversational",
      palette: "amber",
      style: "soft",
      pages: [
        { fields: [["rating", "Wie war's heute? *", { max: 5 }]] },
        { fields: [["short_text", "Magst du uns in einem Satz sagen, warum?"]] },
      ],
      ending: { title: "Danke!" },
    }),
  },

  /* ---------------- Umfrage & Forschung ---------------- */
  {
    slug: "bedarfsumfrage",
    category: "umfrage",
    title: "Bedarfsumfrage Angebote",
    description: "Welche Themen, Zeiten und Formate sind gefragt?",
    useCase: "Vor der Planung neuer Kurse: Interessen, Wunschzeiten und Formate erfragen, Themen in eine Reihenfolge bringen.",
    highlights: ["Ranking", "Mehrfachauswahl", "Wunschzeiten"],
    input: build({
      slug: "bedarfsumfrage",
      title: "Was wünschst du dir von uns?",
      palette: "teal",
      pages: [
        {
          fields: [
            ["ranking", "Bring die Themen in deine Reihenfolge *", { choices: ["Robotik", "Programmieren", "Elektronik", "3D-Druck", "Naturwissenschaften"] }],
            ["multiple_choice", "Wann hast du Zeit?", { choices: ["Unter der Woche nachmittags", "Abends", "Samstags", "In den Ferien"] }],
            ["single_choice", "Welches Format bevorzugst du?", { choices: ["Einzeltermin", "Kurs über mehrere Wochen", "Ferien-Camp", "Online"] }],
            ["long_text", "Was fehlt dir in unserem Angebot?"],
          ],
        },
      ],
      ending: { title: "Danke! Wir planen mit deinen Wünschen." },
    }),
  },
  {
    slug: "terminumfrage",
    category: "umfrage",
    title: "Terminumfrage",
    description: "Den Termin finden, der am besten passt",
    useCase: "Wie eine Doodle-Umfrage: Teilnehmende kreuzen alle passenden Termine an – die Auswertung zeigt den Favoriten.",
    highlights: ["Mehrfachauswahl", "Auswertung zeigt Favoriten", "Ohne Anmeldung"],
    input: build({
      slug: "terminumfrage",
      title: "Wann passt es dir?",
      palette: "sky",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["multiple_choice", "Welche Termine passen dir? *", { choices: ["Mo 13.10., 18 Uhr", "Mi 15.10., 18 Uhr", "Do 16.10., 17 Uhr", "Sa 18.10., 10 Uhr"] }],
            ["short_text", "Anmerkung"],
          ],
        },
      ],
      ending: { title: "Danke! Wir geben den Termin bald bekannt." },
    }),
  },
  {
    slug: "wirkung",
    category: "umfrage",
    title: "Wirkungsmessung (Selbsteinschätzung)",
    description: "Vorher/Nachher-Einschätzung für Berichte an Förderer",
    useCase: "Zu Beginn und am Ende eines Projekts dieselben Aussagen bewerten lassen – über den URL-Parameter „zeitpunkt“ lassen sich beide Runden vergleichen.",
    highlights: ["Matrix mit Aussagen", "Vergleich vorher/nachher", "Für Förderberichte"],
    input: build({
      slug: "wirkung",
      title: "Deine Einschätzung",
      palette: "green",
      settings: {},
      pages: [
        {
          fields: [
            ["paragraph", "Es gibt keine richtigen oder falschen Antworten – schätz dich einfach ehrlich ein."],
            [
              "matrix",
              "Wie sehr stimmst du zu? *",
              { choices: ["Ich traue mir zu, ein Problem technisch zu lösen.", "Ich kann im Team gut zusammenarbeiten.", "Naturwissenschaften machen mir Spaß.", "Ich kann mir einen MINT-Beruf vorstellen."], columns: ["Gar nicht", "Wenig", "Teils", "Ziemlich", "Völlig"] },
            ],
            ["single_choice", "Wie alt bist du?", { choices: ["unter 10", "10–12", "13–15", "16 und älter"] }],
          ],
        },
      ],
      ending: { title: "Danke fürs Mitmachen!" },
    }),
  },

  /* ---------------- Quiz & Lernen ---------------- */
  {
    slug: "exit-ticket",
    category: "quiz",
    title: "Exit-Ticket",
    description: "Was ist hängen geblieben? Am Ende einer Einheit",
    useCase: "Kurze Lernstands-Abfrage zum Schluss einer Stunde oder eines Kurstermins – für die Planung der nächsten Einheit.",
    highlights: ["Gesprächsmodus", "Lernstand", "Offene Fragen sammeln"],
    input: build({
      slug: "exit-ticket",
      title: "Exit-Ticket",
      mode: "conversational",
      palette: "indigo",
      pages: [
        { fields: [["long_text", "Was hast du heute gelernt? *"]] },
        { fields: [["scale", "Wie sicher fühlst du dich beim Thema? *", { min: 1, max: 5, minLabel: "Unsicher", maxLabel: "Sehr sicher" }]] },
        { fields: [["long_text", "Welche Frage ist noch offen?"]] },
      ],
      ending: { title: "Danke – bis zum nächsten Mal!" },
    }),
  },
  {
    slug: "interessen-check",
    category: "quiz",
    title: "Interessen-Check MINT",
    description: "Spielerisch herausfinden, welcher Bereich passt",
    useCase: "Für Berufsorientierung und Projekttage: Jugendliche wählen, was sie reizt – die Auswertung zeigt, welche Bereiche gefragt sind.",
    highlights: ["Gesprächsmodus", "Bilder-freundlich", "Für Berufsorientierung"],
    input: build({
      slug: "interessen-check",
      title: "Welcher MINT-Bereich passt zu dir?",
      mode: "conversational",
      palette: "night",
      style: "futuristic",
      pages: [
        { fields: [["single_choice", "Was machst du am liebsten? *", { choices: ["Dinge bauen und reparieren", "Rätsel und Logik", "Experimente", "Etwas am Computer erschaffen"] }]] },
        { fields: [["single_choice", "Wo würdest du gern arbeiten? *", { choices: ["Werkstatt", "Labor", "Büro mit Team", "Draußen in der Natur"] }]] },
        { fields: [["multiple_choice", "Was interessiert dich? *", { choices: ["Roboter", "Spiele programmieren", "Umwelt & Klima", "Weltraum", "Medizin & Körper", "Energie"] }]] },
        { fields: [["nps", "Wie sehr kannst du dir einen MINT-Beruf vorstellen?"]] },
      ],
      ending: { title: "Super! Frag uns nach passenden Angeboten." },
    }),
  },

  /* ---------------- Schule & Bildung ---------------- */
  {
    slug: "wettbewerb-team",
    category: "schule",
    title: "Teamanmeldung Wettbewerb",
    description: "Schulen melden Teams mit Betreuungsperson an",
    useCase: "Für Wettbewerbe und Challenges: Schule, Lehrkraft, Teamname, Teammitglieder und Altersklasse in einem Durchgang.",
    highlights: ["Mehrseitig", "Altersklassen", "Upload für Unterlagen"],
    input: build({
      slug: "wettbewerb-team",
      title: "Teamanmeldung",
      palette: "orange",
      pages: [
        {
          title: "Schule & Betreuung",
          fields: [
            ["short_text", "Name der Schule *"],
            ["short_text", "Ort *"],
            ["short_text", "Betreuende Lehrkraft *"],
            ["email", "E-Mail der Lehrkraft *"],
          ],
        },
        {
          title: "Team",
          fields: [
            ["short_text", "Teamname *"],
            ["single_choice", "Altersklasse *", { choices: ["Klasse 5–7", "Klasse 8–10", "Oberstufe"] }],
            ["number", "Anzahl der Teammitglieder *", { min: 2, max: 6 }],
            ["long_text", "Vornamen der Teammitglieder", { description: "Nur Vornamen – mehr brauchen wir nicht." }],
            ["file_upload", "Projektskizze (optional)"],
          ],
        },
        { title: "Abschluss", fields: [["consent", "Einverständnis *", { consent: "Die Erziehungsberechtigten der Teammitglieder sind über die Teilnahme informiert. Die Datenschutzhinweise habe ich gelesen." }]] },
      ],
      ending: { title: "Euer Team ist angemeldet!", body: "Alle weiteren Infos bekommt die Lehrkraft per E-Mail." },
    }),
  },
  {
    slug: "fortbildung-lehrkraefte",
    category: "schule",
    title: "Fortbildung für Lehrkräfte",
    description: "Anmeldung mit Schulart, Fächern und Vorwissen",
    useCase: "Lehrkräftefortbildungen: Termine mit Plätzen, Schulart und Fächer für die Gruppeneinteilung, Wunsch nach Teilnahmebescheinigung.",
    highlights: ["Termine mit Plätzen", "Schulart & Fächer", "Bescheinigung"],
    input: build({
      slug: "fortbildung-lehrkraefte",
      title: "Anmeldung Fortbildung",
      palette: "teal",
      pages: [
        {
          fields: [
            ["short_text", "Name *"],
            ["email", "Dienstliche E-Mail *"],
            ["dropdown", "Schulart *", { choices: ["Grundschule", "Werkreal-/Hauptschule", "Realschule", "Gemeinschaftsschule", "Gymnasium", "Berufliche Schule", "SBBZ"] }],
            ["multiple_choice", "Fächer", { choices: ["Mathematik", "Informatik", "Physik", "Chemie", "Biologie", "Technik", "NwT"], other: true }],
            ["single_choice", "Termin *", { choices: ["Mi 12.11., 14–17 Uhr|20", "Mi 26.11., 14–17 Uhr|20"], waitlist: true }],
            ["scale", "Vorwissen zum Thema", { min: 1, max: 5, minLabel: "Keins", maxLabel: "Viel" }],
            ["yes_no", "Teilnahmebescheinigung gewünscht?"],
            ["consent", "Datenschutz *", { consent: DS }],
          ],
        },
      ],
      ending: { title: "Danke für Ihre Anmeldung!" },
    }),
  },
  {
    slug: "einverstaendnis-ausflug",
    category: "schule",
    title: "Einverständnis Ausflug",
    description: "Eltern stimmen einer Exkursion zu – mit Unterschrift",
    useCase: "Für Exkursionen und Ausflüge: Einverständnis, Notfallnummer, Gesundheitshinweise und digitale Unterschrift.",
    highlights: ["Digitale Unterschrift", "Notfallkontakt", "Hinweisbox"],
    input: build({
      slug: "einverstaendnis-ausflug",
      title: "Einverständnis Exkursion",
      palette: "sky",
      pages: [
        {
          fields: [
            ["banner", "Exkursion ins Science Center am Freitag, 14.11. – Abfahrt 8:00 Uhr an der Schule, Rückkehr ca. 15:30 Uhr.", { tone: "info" }],
            ["short_text", "Name des Kindes *"],
            ["short_text", "Klasse *"],
            ["single_choice", "Mein Kind darf teilnehmen *", { choices: ["Ja", "Nein"] }],
            ["phone", "Telefon für Notfälle am Ausflugstag *", { showIf: ["Mein Kind darf teilnehmen", "equals", "Ja"] }],
            ["long_text", "Gesundheitliche Hinweise (z. B. Medikamente, Allergien)", { showIf: ["Mein Kind darf teilnehmen", "equals", "Ja"] }],
            ["signature", "Unterschrift einer/eines Erziehungsberechtigten *"],
          ],
        },
      ],
      ending: { title: "Danke – Ihre Rückmeldung ist angekommen." },
    }),
  },
  {
    slug: "projektwoche",
    category: "schule",
    title: "Kurswahl Projektwoche",
    description: "Schüler:innen wählen Erst-, Zweit- und Drittwunsch",
    useCase: "Für Projekttage und AG-Wahlen: Wünsche als Reihenfolge abgeben, damit die Einteilung fair gelingt.",
    highlights: ["Ranking der Wünsche", "Klasse als Auswahl", "Kurz"],
    input: build({
      slug: "projektwoche",
      title: "Kurswahl Projektwoche",
      palette: "amber",
      pages: [
        {
          fields: [
            ["short_text", "Vor- und Nachname *"],
            ["dropdown", "Klasse *", { choices: ["5a", "5b", "6a", "6b", "7a", "7b", "8a", "8b"] }],
            ["ranking", "Sortiere die Projekte nach deinem Wunsch *", { choices: ["Roboter bauen", "Schulgarten", "Theater", "Spiele programmieren", "Zeitung"] }],
            ["short_text", "Mit wem möchtest du gern zusammen sein?"],
          ],
        },
      ],
      ending: { title: "Deine Wahl ist gespeichert!" },
    }),
  },
];
