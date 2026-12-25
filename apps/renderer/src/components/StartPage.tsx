import { uiText } from "../lib/standaloneLanguage";
import { useEffect, useState } from "preact/hooks";
import { Markdown } from "../lib/markdown";

interface Instance {
  name: string;
  logoUrl?: string;
  primaryColor: string;
  welcomeTitle: string;
  welcomeText: string;
  imprintUrl?: string;
  privacyUrl?: string;
  forms: Array<{ slug: string; title: string; description: string; colors: Record<string, string>; background: { kind?: string; url?: string; from?: string; to?: string; angle?: number }; logoUrl: string | null }>;
}

/** Öffentliche Startseite der Instanz: Begrüßung, markierte Formulare, Anmelden. */
export function StartPage() {
  const [data, setData] = useState<Instance | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    fetch("/api/v1/public/instance")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Instance) => {
        setData(d);
        document.title = d.name;
      })
      .catch(() => setFailed(true));
  }, []);
  if (failed) return <div class="fb-start"><p>{uiText("Die Startseite ist gerade nicht erreichbar.")}</p></div>;
  if (!data) return <div class="fb-loading" aria-busy="true" />;

  return (
    <div class="fb-start" style={{ "--fb-start-accent": data.primaryColor }}>
      <header class="fb-start-head">
        <a class="fb-start-brand" href="/">
          {data.logoUrl ? <img src={data.logoUrl} alt="" /> : <span class="fb-start-mark" aria-hidden="true">{data.name.slice(0, 1)}</span>}
          <span>{data.name}</span>
        </a>
        <a class="fb-start-login" href="/app/">
          {uiText("Anmelden")}
        </a>
      </header>
      <div class="fb-start-main">
        <h1>{data.welcomeTitle}</h1>
        {data.welcomeText && (
          <div class="fb-start-text">
            {data.welcomeText.split(/\n{2,}/).map((p, i) => (
              <Markdown key={i} text={p} as="p" />
            ))}
          </div>
        )}
        {data.forms.length > 0 ? (
          <ul class="fb-start-grid">
            {data.forms.map((f) => {
              const bg = f.background;
              const band =
                bg.kind === "image" && bg.url
                  ? `center / cover no-repeat url("${bg.url}")`
                  : bg.kind === "gradient" && bg.from && bg.to
                    ? `linear-gradient(${bg.angle ?? 135}deg, ${bg.from}, ${bg.to})`
                    : (f.colors.primary ?? data.primaryColor);
              return (
                <li key={f.slug}>
                  <a class="fb-start-card" href={`/f/${f.slug}`}>
                    <span class="fb-start-band" style={{ background: band }}>
                      {f.logoUrl && <img src={f.logoUrl} alt="" />}
                    </span>
                    <span class="fb-start-body">
                      <strong>{f.title}</strong>
                      {f.description && <span>{f.description}</span>}
                      <span class="fb-start-open" style={{ color: f.colors.primary ?? data.primaryColor }}>
                        {uiText("Öffnen →")}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        ) : (
          <p class="fb-start-empty">{uiText("Aktuell gibt es hier keine offenen Formulare.")}</p>
        )}
      </div>
      {(data.imprintUrl || data.privacyUrl) && (
        <footer class="fb-start-foot">
          {data.imprintUrl && <a href={data.imprintUrl}>{uiText("Impressum")}</a>}
          {data.privacyUrl && <a href={data.privacyUrl}>{uiText("Datenschutz")}</a>}
        </footer>
      )}
    </div>
  );
}
