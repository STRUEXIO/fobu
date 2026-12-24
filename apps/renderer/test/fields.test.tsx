import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { FormDefinition } from "@fobu/schema";
import { survey } from "@fobu/examples";
import { renderForm } from "./helpers";
import { Markdown } from "../src/lib/markdown";
import { contrast, themeContrastWarnings } from "../src/lib/theme";
import { readUrlParams } from "../src/lib/prefill";
import { parseLocaleNumber } from "../src/components/fields/TextFields";

describe("Umfrage: Matrix, Ranking, Upload", () => {
  it("beantwortet Matrix und sortiert das Ranking per Tastatur-Schaltflächen", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(survey);
    await user.click(screen.getByLabelText("Lehrkraft"));
    await user.selectOptions(screen.getByLabelText(/Schulart/), "gym");
    await user.click(screen.getByRole("button", { name: "Weiter" }));

    await screen.findByRole("heading", { level: 2, name: "Ausstattung" });
    for (const row of ["WLAN", "Endgeräten", "IT-Support"]) {
      await user.click(within(screen.getByRole("radiogroup", { name: row })).getByLabelText("Eher"));
    }
    await user.click(screen.getByRole("button", { name: "Weiter" }));

    await screen.findByRole("heading", { level: 2, name: "Wünsche" });
    // Rangfolge wird nachgeladen
    await user.click(await screen.findByRole("button", { name: "Zeit zur Vorbereitung nach oben" }));
    expect(screen.getByText(/Zeit zur Vorbereitung ist jetzt auf Platz 3 von 4/)).toBeTruthy();
    const items = screen.getAllByRole("listitem").filter((li) => !li.closest(".fb-sections")).map((li) => li.textContent);
    expect(items[2]).toContain("Zeit zur Vorbereitung");

    const file = new File(["%PDF"], "konzept.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText("Datei auswählen"), file); // Upload-Feld wird nachgeladen
    expect(await screen.findByText("konzept.pdf")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Absenden" }));
    await screen.findByRole("heading", { level: 1, name: /Vielen Dank/ });
    const a = client.submissions[0]!.input.answers;
    expect(a.f_matrix).toEqual({ r_wlan: "c3", r_geraete: "c3", r_support: "c3" });
    expect((a.f_ranking as string[]).indexOf("zeit")).toBe(2);
    expect((a.f_datei as Array<{ name: string }>)[0]!.name).toBe("konzept.pdf");
  });

  it("schickt nach fehlgeschlagenem optionalem Upload nicht still ohne Datei ab (N08)", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(survey);
    let fail!: () => void;
    client.upload = () => new Promise((_, reject) => (fail = () => reject(new Error("HTTP 500"))));
    await user.click(screen.getByLabelText("Eltern"));
    await user.selectOptions(screen.getByLabelText(/Schulart/), "gs");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByRole("heading", { level: 2, name: "Wünsche" });

    await user.click(await screen.findByRole("button", { name: "Reihenfolge passt so" }));
    await user.upload(await screen.findByLabelText("Datei auswählen"), new File(["%PDF"], "konzept.pdf", { type: "application/pdf" }));
    // Absenden während des Uploads: wartet …
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    expect(screen.getByRole("button", { name: /werden noch übertragen/ })).toBeTruthy();
    // … der Upload scheitert: kein automatisches Absenden, der Fehler bleibt sichtbar
    fail();
    expect((await screen.findAllByText(/gewählte Datei wurde nicht hochgeladen/)).length).toBeGreaterThan(0);
    expect(client.submissions).toHaveLength(0);
    expect(screen.queryByRole("heading", { level: 1, name: /Vielen Dank/ })).toBeNull();

    // Bewusst ohne Datei weiter
    await user.click(screen.getByRole("button", { name: "Ohne Datei fortfahren" }));
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    await screen.findByRole("heading", { level: 1, name: /Vielen Dank/ });
    expect(client.submissions[0]!.input.answers.f_datei).toBeUndefined();
  });

  it("überspringt bei Eltern die Ausstattungsseite", async () => {
    const user = userEvent.setup();
    renderForm(survey);
    await user.click(screen.getByLabelText("Eltern"));
    await user.selectOptions(screen.getByLabelText(/Schulart/), "gs");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Wünsche" })).toBeTruthy();
  });
});

describe("Hilfsfunktionen", () => {
  it("rendert Markdown ohne unsichere Links", () => {
    render(<Markdown text={"**fett** [ok](https://a.de) [böse](javascript:alert(1))"} />);
    expect(screen.getByText("fett").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: "ok" }).getAttribute("rel")).toContain("noopener");
    expect(screen.queryByRole("link", { name: "böse" })).toBeNull();
  });

  it("berechnet Kontraste nach WCAG", () => {
    expect(Math.round(contrast("#000000", "#FFFFFF"))).toBe(21);
    const def = FormDefinition.parse({ ...survey, theme: { colors: { primary: "#FFFF00", background: "#FFFFFF", text: "#111111", muted: "#BBBBBB", surface: "#FFFFFF", danger: "#DC2626" } } });
    const pairs = themeContrastWarnings(def.theme).map((w) => w.pair);
    expect(pairs).toContain("Akzentfarbe auf Fläche (Bedienelemente)");
    expect(pairs).toContain("Nebentext auf Fläche");
  });

  it("liest Hidden Fields und Vorbelegung aus der URL", () => {
    const def = FormDefinition.parse(survey);
    const withHidden = FormDefinition.parse({ ...survey, hiddenFields: [{ name: "quelle" }] });
    expect(readUrlParams(withHidden, "?quelle=nl&rolle=Lehrkraft&schulart=gym&unbekannt=1")).toEqual({
      hidden: { quelle: "nl" },
      answers: { f_rolle: "lehrkraft", f_schulart: "gym" },
    });
    expect(readUrlParams(def, "?stunden=12,5").answers).toEqual({ f_stunden: 12.5 });
  });

  it("versteht deutsche Zahleneingaben", () => {
    expect(parseLocaleNumber("3,5")).toBe(3.5);
    expect(parseLocaleNumber("1.234,5")).toBe(1234.5);
    expect(parseLocaleNumber("12")).toBe(12);
    expect(parseLocaleNumber("")).toBeUndefined();
    expect(parseLocaleNumber("zwölf")).toBe("zwölf");
  });
});
