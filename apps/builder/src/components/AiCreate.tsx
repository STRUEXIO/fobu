import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";

const IDEAS = () => [
  uiText("Anmeldung für einen MINT-Ferienkurs für 10–14-Jährige: drei Termine im August mit je 12 Plätzen, Warteliste, Essenswünsche, Fotoerlaubnis."),
  uiText("Kurzes Feedback nach einem Robotik-Workshop mit Weiterempfehlung, Bewertung der Kursleitung und offenen Verbesserungsvorschlägen."),
  uiText("Umfrage unter Lehrkräften zur Nutzung digitaler Medien im Unterricht und zum Fortbildungsbedarf."),
];

/** „Mit KI erstellen“: Beschreibung → Entwurf → im Editor weiterbearbeiten. */
export function AiCreate({ folderId = null }: { folderId?: string | null } = {}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const { definition } = await api.aiGenerate(prompt.trim());
      const form = await api.createForm(definition.title, definition, folderId);
      navigate(`/forms/${form.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Der Entwurf konnte nicht erstellt werden."));
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="ai-create" className="mb-8 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
      <h2 id="ai-create" className="mb-1 flex items-center gap-2 font-semibold">
        <Sparkles size={16} className="text-fobu" aria-hidden="true" /> {uiText("Mit KI erstellen")}
      </h2>
      <p className="mb-3 text-sm text-mute">{uiText("Beschreibe, wofür das Formular ist. Du bekommst einen Entwurf, den du im Editor prüfst und anpasst – veröffentlicht wird nichts automatisch.")}</p>
      <label className="sr-only" htmlFor="ai-prompt">
        {uiText("Beschreibung des Formulars")}
      </label>
      <textarea
        id="ai-prompt"
        className="input h-28 py-2"
        placeholder={uiText("z. B. Anmeldung für einen Elektronik-Kurs, zwei Termine mit je 10 Plätzen …")}
        value={prompt}
        maxLength={4000}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && prompt.trim().length >= 10) void run();
        }}
      />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {IDEAS().map((idea) => (
          <button key={idea} type="button" className="rounded-full bg-desk px-2.5 py-1 text-left text-xs text-ink-soft hover:bg-fobu-tint" onClick={() => setPrompt(idea)}>
            {idea.split(":")[0]}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 flex items-center gap-3">
        <button className="btn-primary" disabled={busy || prompt.trim().length < 10} onClick={() => void run()}>
          <Sparkles size={15} /> {busy ? uiText("Entwurf wird erstellt …") : uiText("Entwurf erstellen")}
        </button>
        {busy && (
          <span role="status" className="text-sm text-mute">
            {uiText("Das dauert etwa 20–40 Sekunden.")}
          </span>
        )}
      </div>
    </section>
  );
}
