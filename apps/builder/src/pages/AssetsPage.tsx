import { uiText } from "../lib/editorLanguage";
import { ArrowLeft, Library } from "lucide-react";
import { Link } from "../lib/router";
import { AssetBrowser } from "../components/AssetBrowser";

/** Dateibibliothek: Logos, Bilder, PDFs und Dokumente für Formulare. */
export function AssetsPage() {
  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label={uiText("Zur Formularübersicht")}>
          <ArrowLeft size={18} />
        </Link>
        <Library size={18} className="text-fobu" aria-hidden="true" />
        <h1 className="font-bold">{uiText("Dateien")}</h1>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-6">
        <AssetBrowser />
      </main>
    </div>
  );
}
