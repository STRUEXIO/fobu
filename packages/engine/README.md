# @fobu/engine

Deterministische Formular-Logik – läuft identisch in Editor-Vorschau, Browser-Renderer und Server.

| Funktion | Zweck |
|---|---|
| `computeFlow(def, { answers, hidden })` | Pfad durch das Formular, sichtbare Felder je Seite, Variablen, Score, Endseite |
| `nextPageId` / `previousPageId` / `progress` | Navigation im Renderer |
| `validateAnswer(field, value, other?)` | Prüfung eines Feldes, Fehler mit `code` + deutscher Meldung |
| `validatePage(def, pageId, input)` | „Weiter“-Button im Renderer |
| `validateSubmission(def, rawInput)` | Serverseitige Prüfung + Bereinigung einer Einreichung |
| `capacityClaims(def, answers)` | Kontingente, die der Server transaktional prüfen muss |
| `renderTemplate(text, idx, ctx)` | Recall: `{{field:key}}`, `{{var:name}}`, `{{hidden:name}}`, `{{field:key|Ersatz}}` |
| `formatAnswer(field, value)` | Lesbare Darstellung für E-Mail, Export, PDF |
| `lintForm(def)` | Statische Prüfung vor dem Veröffentlichen (Fehler blockieren) |
| `evaluateExpression(src, scope)` | Sichere Ausdruckssprache für Variablen |
| `seededShuffle(items, seed)` | Reproduzierbare Randomisierung |

## Ausdruckssprache

```
25 + (answers.begleitung ? 10 : 0)
round(vars.preis * 1.19, 2)
if(age(answers.geburtsdatum) < 18, "minderjährig", "volljährig")
```

- Referenzen: `answers.<feld-key>`, `vars.<name>`, `hidden.<name>`
- Operatoren: `+ - * / %`, `== != < <= > >=`, `&& || !`, `a ? b : c`
- Funktionen: `min max sum avg round floor ceil abs number text len count empty contains concat upper lower if age`
- Kein `eval`, keine Schleifen, Tiefe und Länge begrenzt; Division durch 0 ergibt 0.

## Regeln der Logik

- Felder werden der Reihe nach ausgewertet; Bedingungen dürfen nur auf **frühere** Felder verweisen.
- Antworten unsichtbarer Felder werden verworfen (auch serverseitig).
- Seitenregeln laufen nach der Seite: alle `set_variable` passender Regeln werden ausgeführt, der **erste** passende Sprung gewinnt.
- Sprünge nur vorwärts – Endlosschleifen sind dadurch ausgeschlossen.
