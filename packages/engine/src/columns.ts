import { type Field, type FormDefinition, isField } from "@fobu/schema";

/** Eine Spalte für Antworttabelle und Export – über alle Formularversionen hinweg. */
export interface VersionedColumn {
  /** Feld-ID (über Versionen stabil). */
  id: string;
  /** Beschriftung aus der neuesten Fassung, die das Feld enthält. */
  label: string;
  /** Neueste Felddefinition (Fallback zum Formatieren). */
  field: Field;
  /** Felddefinition je Versions-ID – Antworten werden mit der Fassung formatiert, mit der sie gegeben wurden. */
  byVersion: Record<string, Field>;
  /** Im aktuellen Stand (Entwurf bzw. neueste Version) noch vorhanden? */
  current: boolean;
  /** Frühere, abweichende Beschriftungen (neueste zuerst). */
  previousLabels: string[];
}

export interface VersionInput {
  id: string;
  version: number;
  definition: FormDefinition;
}

const fieldsOf = (def: FormDefinition): Field[] => def.pages.flatMap((p) => p.blocks.filter(isField));

/**
 * Gemeinsames Spaltenmodell: Reihenfolge des aktuellen Stands, danach Felder, die es nur in älteren Versionen gab.
 * `current` ist der Entwurf (Editor-Sicht) oder – ohne Entwurf – die neueste Version.
 */
export function versionedColumns(versions: VersionInput[], current?: FormDefinition): VersionedColumn[] {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const head = current ?? sorted[0]?.definition;
  const cols = new Map<string, VersionedColumn>();
  const add = (f: Field, versionId: string | null, isCurrent: boolean) => {
    let c = cols.get(f.id);
    if (!c) {
      c = { id: f.id, label: f.label, field: f, byVersion: {}, current: isCurrent, previousLabels: [] };
      cols.set(f.id, c);
    } else if (f.label !== c.label && !c.previousLabels.includes(f.label)) c.previousLabels.push(f.label);
    if (versionId) c.byVersion[versionId] = f;
  };
  if (head) for (const f of fieldsOf(head)) add(f, current ? null : sorted[0]!.id, true);
  for (const v of sorted) for (const f of fieldsOf(v.definition)) add(f, v.id, false);
  return [...cols.values()];
}

/** Felddefinition für eine Antwort aus Version `versionId`. */
export const columnField = (col: VersionedColumn, versionId: string): Field => col.byVersion[versionId] ?? col.field;
