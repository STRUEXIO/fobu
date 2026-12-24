import { sql } from "drizzle-orm";
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

const id = () => text("id").primaryKey();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  /** Deaktivierte Konten können sich nicht mehr anmelden. */
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 des Session-Tokens – das Token selbst steht nur im Cookie. */
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Anmeldung über einen Identitätsanbieter: Anbieter und (verschlüsselt) ID-Token für die Abmeldung dort. */
    ssoProviderId: text("sso_provider_id"),
    ssoIdToken: text("sso_id_token"),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * Identitätsanbieter (OpenID Connect – z. B. Keycloak, Entra ID, Google, Authentik).
 * Gruppen/Rollen aus dem Token lassen sich Fobu-Gruppen bzw. der Rolle Administrator zuordnen.
 */
export const identityProviders = pgTable("identity_providers", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** Beschriftung des Knopfs, z. B. „Mit Keycloak anmelden“ */
  label: text("label").notNull(),
  issuer: text("issuer").notNull(),
  clientId: text("client_id").notNull(),
  clientSecretEnc: text("client_secret_enc"),
  scopes: text("scopes").notNull().default("openid profile email"),
  enabled: boolean("enabled").notNull().default(true),
  /** Beim ersten Login automatisch ein Konto anlegen */
  autoCreate: boolean("auto_create").notNull().default(true),
  /** Nur diese E-Mail-Domains (leer = alle) */
  allowedDomains: jsonb("allowed_domains").notNull().default(sql`'[]'::jsonb`),
  /** E-Mail-Adresse auch ohne `email_verified` vertrauen (Konten per E-Mail verknüpfen) */
  trustEmail: boolean("trust_email").notNull().default(false),
  /** Claim mit Gruppen (Keycloak: Mapper „Group Membership“, Standardname `groups`) */
  groupsClaim: text("groups_claim").notNull().default("groups"),
  /** [{ value, groupId? , admin? }] – Gruppe/Rolle aus dem Token → Fobu-Gruppe bzw. Administrator */
  mappings: jsonb("mappings").notNull().default(sql`'[]'::jsonb`),
  createdAt: createdAt(),
});

/** Verknüpfung Konto ↔ Identität beim Anbieter (`sub`). */
export const userIdentities = pgTable(
  "user_identities",
  {
    providerId: text("provider_id").notNull().references(() => identityProviders.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.subject] }), index("user_identities_user_idx").on(t.userId)],
);

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  /** Erscheinungsbild der Instanz (Startseite, Editor): siehe InstanceSettings in instance.ts */
  settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** admin (Administrator der Instanz) | member */
    role: text("role").notNull().default("member"),
  },
  (t) => [uniqueIndex("memberships_pk").on(t.workspaceId, t.userId)],
);

export const forms = pgTable(
  "forms",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    /** Öffentlicher Link: /f/<slug> */
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    /** Normalisierte FormDefinition (Entwurf). */
    draft: jsonb("draft").notNull(),
    /** draft | live | closed */
    status: text("status").notNull().default("draft"),
    publishedVersionId: text("published_version_id"),
    /** E-Mails & Webhooks – nie öffentlich ausgeliefert. */
    automations: jsonb("automations").notNull().default(sql`'{}'::jsonb`),
    /** Ordner (null = oberste Ebene). */
    folderId: text("folder_id"),
    /** Auf der öffentlichen Startseite zeigen */
    listed: boolean("listed").notNull().default(false),
    /** Archiviert (aus der Übersicht ausgeblendet, nimmt keine Antworten an) */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: text("created_by"),
    /** Zeitpunkt des letzten automatischen Berichts (verhindert Doppelversand). */
    reportSentAt: timestamp("report_sent_at", { withTimezone: true }),
    /** Passwortschutz (scrypt-Hash); nie Teil der öffentlichen Definition. */
    accessPasswordHash: text("access_password_hash"),
    /** Eigene (Sub-)Domain, unter der nur dieses Formular erscheint, z. B. anmeldung.example.org. */
    customDomain: text("custom_domain"),
    /** Zähler für Entwurfsänderungen – verhindert, dass ein älterer Speichervorgang einen neueren überschreibt. */
    revision: integer("revision").notNull().default(0),
    /** Bearbeitung von Antworten: { enabled, states: [{ id, label, tone }] } */
    process: jsonb("process").notNull().default(sql`'{}'::jsonb`),
    /** Freigabeprozess: { enabled, steps: [{ id, name, approverIds, deadlineDays }], applicantEmailFieldId, notifyApplicant } */
    approval: jsonb("approval").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("forms_workspace_idx").on(t.workspaceId), uniqueIndex("forms_custom_domain_idx").on(t.customDomain)],
);

export const formVersions = pgTable(
  "form_versions",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** Unveränderlich nach Veröffentlichung. */
    definition: jsonb("definition").notNull(),
    publishedAt: createdAt(),
    publishedBy: text("published_by"),
  },
  (t) => [uniqueIndex("form_versions_form_version_idx").on(t.formId, t.version)],
);

export const submissions = pgTable(
  "submissions",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    versionId: text("version_id").notNull().references(() => formVersions.id, { onDelete: "cascade" }),
    answers: jsonb("answers").notNull(),
    other: jsonb("other").notNull().default(sql`'{}'::jsonb`),
    hidden: jsonb("hidden").notNull().default(sql`'{}'::jsonb`),
    variables: jsonb("variables").notNull().default(sql`'{}'::jsonb`),
    endingId: text("ending_id"),
    /** confirmed | waitlist | cancelled */
    status: text("status").notNull().default("confirmed"),
    /** Ausfüllzeit vom ersten Laden bis zum Absenden (ms). */
    durationMs: integer("duration_ms"),
    /** Kurzer Code für den QR-Check-in (berechtigt nur angemeldete Teammitglieder zum Abhaken). */
    checkinCode: text("checkin_code"),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    /** Interne Schlagwörter (z. B. „bezahlt“, „Rückfrage“) – nur für das Team. */
    tags: jsonb("tags").notNull().default(sql`'[]'::jsonb`),
    /** SHA-256 des Verwaltungs-Tokens (Storno-Link); das Token steht nur in der E-Mail. */
    manageTokenHash: text("manage_token_hash"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Nur ohne „anonym“: User-Agent, Sprache, Dauer. Keine IP-Adressen. */
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
    /** Vom Renderer je Absendevorgang erzeugt: Wiederholungen liefern dieselbe Antwort statt einer zweiten. */
    idempotencyKey: text("idempotency_key"),
    /** Testantwort aus der Editor-Vorschau – zählt nirgends mit (Limit, Kontingente, Auswertung, Export). */
    isTest: boolean("is_test").notNull().default(false),
    /** Zähler für Änderungen (Team oder Selbstbearbeitung) – verhindert, dass ältere Stände neuere überschreiben. */
    revision: integer("revision").notNull().default(0),
    /** Fachlicher Bearbeitungsstatus (IDs aus forms.process) – getrennt vom technischen Status. */
    processState: text("process_state"),
    /** Zuständige Person im Team. */
    assigneeId: text("assignee_id").references(() => users.id, { onDelete: "set null" }),
    /** „Eine Antwort pro …“: `<feldId>:<normalisierter Wert>` des Duplikatfelds – per Index prüfbar statt Durchlauf über alle Antworten. */
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
  },
  (t) => [
    index("submissions_form_created_idx").on(t.formId, t.createdAt),
    index("submissions_form_status_idx").on(t.formId, t.status).where(sql`not ${t.isTest}`),
    index("submissions_dedupe_idx").on(t.formId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
    uniqueIndex("submissions_idempotency_idx").on(t.formId, t.idempotencyKey),
    index("submissions_manage_idx").on(t.manageTokenHash),
    uniqueIndex("submissions_checkin_code_idx").on(t.checkinCode),
  ],
);

/** Teilantworten je Browser-Sitzung – für Drop-off-Analyse. Werden beim Absenden gelöscht. */
export const partials = pgTable(
  "partials",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    versionId: text("version_id").notNull(),
    pageId: text("page_id").notNull(),
    answers: jsonb("answers").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("partials_form_idx").on(t.formId), index("partials_updated_idx").on(t.updatedAt)],
);

export const files = pgTable(
  "files",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    /** null, solange die Einreichung noch nicht abgeschickt ist. */
    submissionId: text("submission_id").references(() => submissions.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    mimeType: text("mime_type").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("files_form_idx").on(t.formId), index("files_submission_idx").on(t.submissionId)],
);

/**
 * Einfache, zuverlässige Job-Warteschlange in Postgres (Outbox-Muster):
 * wird in derselben Transaktion wie die Einreichung angelegt, ein Worker arbeitet sie mit Wiederholungen ab.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    /** email | webhook */
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    /** pending | done | failed */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [index("jobs_due_idx").on(t.status, t.runAt)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    webhookId: text("webhook_id").notNull(),
    /** Für „Erneut senden“ (fehlt bei Testsendungen). */
    submissionId: text("submission_id"),
    event: text("event").notNull(),
    statusCode: integer("status_code"),
    ok: integer("ok").notNull().default(0),
    error: text("error"),
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
  },
  (t) => [index("webhook_deliveries_form_idx").on(t.formId, t.createdAt)],
);

/** Einladungen in einen Arbeitsbereich. `id` ist der SHA-256 des Tokens – das Token steht nur im Link. */
export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"),
    /** Optionales Startrecht auf alle Formulare (view | responses | edit | manage). */
    rootLevel: text("root_level"),
    /** Gruppen, denen die Person beim Annehmen beitritt. */
    groupIds: jsonb("group_ids").notNull().default(sql`'[]'::jsonb`),
    invitedBy: text("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("invitations_workspace_idx").on(t.workspaceId)],
);

/** Aufrufe und Starts je Formular und Tag – ohne Personenbezug, für den Trichter Aufrufe → Starts → Abschlüsse. */
export const formDaily = pgTable(
  "form_daily",
  {
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    views: integer("views").notNull().default(0),
    starts: integer("starts").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.formId, t.day] })],
);

/** Interne Notizen an einer Antwort. */
export const submissionNotes = pgTable(
  "submission_notes",
  {
    id: id(),
    submissionId: text("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("submission_notes_sub_idx").on(t.submissionId, t.createdAt)],
);

/** Nachvollziehbarkeit: wer hat wann welche Angabe geändert (alt → neu). */
export const submissionEdits = pgTable(
  "submission_edits",
  {
    id: id(),
    submissionId: text("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    changes: jsonb("changes").notNull(),
    /** team | self (über den Link aus der Bestätigung) */
    source: text("source").notNull().default("team"),
    createdAt: createdAt(),
  },
  (t) => [index("submission_edits_sub_idx").on(t.submissionId, t.createdAt)],
);

/**
 * Fortsetzungslinks („Später weitermachen“ auf einem anderen Gerät). Nur der SHA-256 des Tokens wird gespeichert;
 * Einträge laufen nach spätestens 30 Tagen ab und sind in Auskunft/Löschung enthalten.
 */
export const resumes = pgTable(
  "resumes",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    answers: jsonb("answers").notNull(),
    other: jsonb("other").notNull().default(sql`'{}'::jsonb`),
    hidden: jsonb("hidden").notNull().default(sql`'{}'::jsonb`),
    position: text("position"),
    email: text("email"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("resumes_token_idx").on(t.tokenHash), index("resumes_form_idx").on(t.formId), index("resumes_expires_idx").on(t.expiresAt)],
);

/** Öffentliche, nur lesende Ergebnis-Links (aggregiert, ohne Einzelantworten). */
export const resultShares = pgTable(
  "result_shares",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    /** Zufälliger Teil der URL; widerrufbar durch Löschen. */
    token: text("token").notNull(),
    title: text("title"),
    /** { includeText, fieldIds?, from?, to? } */
    options: jsonb("options").notNull().default(sql`'{}'::jsonb`),
    passwordHash: text("password_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    views: integer("views").notNull().default(0),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("result_shares_token_idx").on(t.token), index("result_shares_form_idx").on(t.formId)],
);

/** API-Schlüssel für Skripte und Automationen (n8n). Gespeichert wird nur der SHA-256. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Anfang des Schlüssels zum Wiedererkennen, z. B. „fobu_aB3d“. */
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    /** read | write */
    scope: text("scope").notNull().default("read"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("api_keys_hash_idx").on(t.keyHash), index("api_keys_ws_idx").on(t.workspaceId)],
);

/** Persönliche Einladungen: ein Link pro Person, Status bis zur Antwort, Erinnerungen. */
export const invitees = pgTable(
  "invitees",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    /** Zufälliger Teil des persönlichen Links (?i=…). */
    token: text("token").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Geplanter Versand (noch nicht verschickt). */
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    submissionId: text("submission_id").references(() => submissions.id, { onDelete: "set null" }),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    reminders: integer("reminders").notNull().default(0),
    /** Keine weiteren Erinnerungen (Abmeldelink). */
    optedOut: integer("opted_out").notNull().default(0),
    /** Aus welcher Empfängerliste übernommen (für den Abmeldelink der Liste). */
    recipientId: text("recipient_id").references(() => recipients.id, { onDelete: "set null" }),
    /** Zusatzspalten aus der Empfängerliste zum Zeitpunkt der Übernahme (Platzhalter {{invite:<spalte>}}). */
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invitees_token_idx").on(t.token), uniqueIndex("invitees_form_email_idx").on(t.formId, t.email)],
);

/**
 * Empfängerlisten (Adressbuch) für Einladungen – im Arbeitsbereich, Rechte über `grants` (resource_type „recipient_list“).
 * Wer eine Liste anlegt, verwaltet sie. Beim Einladen werden die Einträge ins Formular kopiert.
 */
export const recipientLists = pgTable(
  "recipient_lists",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /** Zusatzspalten: [{ key, label }] */
    columns: jsonb("columns").notNull().default(sql`'[]'::jsonb`),
    /** Abmeldelink in Einladungen zeigen (z. B. aus bei selbst gepflegten Mitgliederlisten). */
    allowUnsubscribe: integer("allow_unsubscribe").notNull().default(1),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("recipient_lists_ws_idx").on(t.workspaceId)],
);

export const recipients = pgTable(
  "recipients",
  {
    id: id(),
    listId: text("list_id").notNull().references(() => recipientLists.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    /** Über den Abmeldelink abgemeldet – wird beim Einladen übersprungen. */
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("recipients_list_email_idx").on(t.listId, t.email), index("recipients_email_idx").on(t.email)],
);

/** Ordner für Formulare (und Freigaben). parentId null = oberste Ebene. */
export const folders = pgTable(
  "folders",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("folders_ws_idx").on(t.workspaceId, t.parentId)],
);

export const groups = pgTable(
  "groups",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("groups_ws_name_idx").on(t.workspaceId, t.name)],
);

export const groupMembers = pgTable(
  "group_members",
  {
    groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] })],
);

/**
 * Freigaben: Wer (Person oder Gruppe) darf was (Stufe) an welcher Stelle (alle Formulare, Ordner, Formular).
 * Stufen: view < responses < edit < manage. Ordnerfreigaben gelten für Unterordner und enthaltene Formulare.
 */
export const grants = pgTable(
  "grants",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    /** root | folder | form */
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id").notNull(),
    /** user | group */
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    level: text("level").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("grants_unique_idx").on(t.resourceType, t.resourceId, t.subjectType, t.subjectId), index("grants_subject_idx").on(t.subjectType, t.subjectId)],
);

/** Protokoll: wer hat wann was getan. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id"),
    userLabel: text("user_label"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    details: jsonb("details"),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_ws_created_idx").on(t.workspaceId, t.createdAt)],
);

/** Links zum Zurücksetzen des Passworts (nur der SHA-256 des Tokens wird gespeichert). */
export const passwordResets = pgTable("password_resets", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** Ordner der Dateibibliothek (Rechte über grants mit resourceType "asset_folder"). */
export const assetFolders = pgTable(
  "asset_folders",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("asset_folders_ws_idx").on(t.workspaceId, t.parentId)],
);

/** Dateien der Bibliothek: Logos, Bilder, Dokumente. Öffentlich abrufbar über ihr Token (für Formulare). */
export const assets = pgTable(
  "assets",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    folderId: text("folder_id"),
    name: text("name").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    thumbKey: text("thumb_key"),
    /** Web-Fassung großer Bilder (vom Browser verkleinert); "" = geprüft, Original genügt; null = noch nicht geprüft */
    webKey: text("web_key"),
    webSize: integer("web_size"),
    width: integer("width"),
    height: integer("height"),
    /** Kategorien (frei vergebbar, zum Filtern) */
    categories: jsonb("categories").notNull().default(sql`'[]'::jsonb`),
    /** Unratbarer Teil der öffentlichen Adresse */
    publicToken: text("public_token").notNull(),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("assets_token_idx").on(t.publicToken), index("assets_ws_folder_idx").on(t.workspaceId, t.folderId)],
);

/** Persönliche Favoriten in der Formularübersicht. */
export const favorites = pgTable(
  "favorites",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.formId] })],
);

/**
 * Verbindungen je Formular (Google Sheets, Excel 365, HubSpot, Brevo).
 * `config` enthält Ziel und Feldzuordnung; Zugangsdaten liegen verschlüsselt in `secretEnc` (AES-256-GCM).
 */
export const integrations = pgTable(
  "integrations",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    config: jsonb("config").notNull().default(sql`'{}'::jsonb`),
    secretEnc: text("secret_enc"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("integrations_form_idx").on(t.formId)],
);

export const integrationDeliveries = pgTable(
  "integration_deliveries",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    integrationId: text("integration_id").notNull(),
    submissionId: text("submission_id"),
    ok: integer("ok").notNull().default(0),
    statusCode: integer("status_code"),
    error: text("error"),
    /** Kurzer Hinweis, z. B. „2 Spalten im Ziel fehlen: Alter, Kurs“. */
    note: text("note"),
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
  },
  (t) => [index("integration_deliveries_form_idx").on(t.formId, t.createdAt)],
);

/**
 * Zustellstand je Verbindung und Antwort: macht Tabellenübertragungen wiederholungssicher.
 * `sending` = Schreibvorgang begonnen, Ausgang unklar → beim nächsten Versuch erst im Ziel suchen.
 */
export const integrationLinks = pgTable(
  "integration_links",
  {
    integrationId: text("integration_id").notNull().references(() => integrations.id, { onDelete: "cascade" }),
    submissionId: text("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
    /** sending | done */
    state: text("state").notNull(),
    /** Revision der Antwort, die zuletzt vollständig übertragen wurde (-1 = noch nie). */
    revision: integer("revision").notNull().default(-1),
    /** Zielzeile, z. B. „Leads!A7“ bzw. Excel-Zeilenindex – nur zur Anzeige. */
    targetRef: text("target_ref"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.integrationId, t.submissionId] })],
);

/** Gespeicherte Ansichten der Antworttabelle (Filter, Spalten, Sortierung) – privat oder fürs Team. */
export const savedViews = pgTable(
  "saved_views",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    shared: boolean("shared").notNull().default(false),
    query: jsonb("query").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("saved_views_form_idx").on(t.formId)],
);

/* ---------- Wiederverwendung: Markenpakete, eigene Vorlagen, Bausteine ---------- */

/** Markenpaket: benannte Gestaltung (Farben, Schrift, Logo …) für den ganzen Arbeitsbereich. */
export const brandKits = pgTable(
  "brand_kits",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    theme: jsonb("theme").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("brand_kits_ws_idx").on(t.workspaceId)],
);

/** Eigene Formularvorlage: Momentaufnahme eines Formulars; neue Formulare sind immer Kopien. */
export const formTemplates = pgTable(
  "form_templates",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    definition: jsonb("definition").notNull(),
    sourceFormId: text("source_form_id").references(() => forms.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("form_templates_ws_idx").on(t.workspaceId)],
);

/** Baustein der Fragen-/Abschnittsbibliothek: eine Seite oder einzelne Fragen zum Einfügen (als Kopie). */
export const libraryItems = pgTable(
  "library_items",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** page | blocks */
    kind: text("kind").notNull(),
    content: jsonb("content").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("library_items_ws_idx").on(t.workspaceId)],
);

/* ---------- Freigaben (getrennt vom Antwortstatus und vom Bearbeitungsstatus) ---------- */

/** Laufender Freigabeprozess einer Antwort. */
export const approvals = pgTable(
  "approvals",
  {
    id: id(),
    submissionId: text("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    /** pending | query | approved | rejected */
    status: text("status").notNull().default("pending"),
    step: integer("step").notNull().default(0),
    /** Ablauf beim Start (Schritte, Freigebende, Fristen) – spätere Konfigurationsänderungen ändern laufende Vorgänge nicht. */
    flow: jsonb("flow"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    /** Rückfrage an die antwortende Person: nur der Hash des Links */
    queryTokenHash: text("query_token_hash"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("approvals_submission_idx").on(t.submissionId), index("approvals_form_idx").on(t.formId, t.status), uniqueIndex("approvals_query_idx").on(t.queryTokenHash)],
);

/** Protokoll eines Freigabeprozesses. */
export const approvalEvents = pgTable(
  "approval_events",
  {
    id: id(),
    approvalId: text("approval_id").notNull().references(() => approvals.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    /** started | approved | rejected | query | answered | overdue */
    action: text("action").notNull(),
    step: integer("step").notNull(),
    comment: text("comment"),
    createdAt: createdAt(),
  },
  (t) => [index("approval_events_idx").on(t.approvalId)],
);

/** Datenquelle für Auswahlfelder (Tabelle aus CSV/Excel): Spaltennamen + Zeilen als Textlisten. */
export const dataSources = pgTable(
  "data_sources",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    columns: jsonb("columns").notNull(),
    rows: jsonb("rows").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("data_sources_ws_idx").on(t.workspaceId)],
);

/* ---------- Zahlungen (Stripe, Mollie, Überweisung) ---------- */

/** Zahlung zu einer Antwort. Betrag wird serverseitig berechnet; „bezahlt“ nur nach Bestätigung durch den Anbieter oder das Team. */
export const payments = pgTable(
  "payments",
  {
    id: id(),
    submissionId: text("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    /** null = noch keine Zahlart gewählt | stripe | mollie | transfer */
    provider: text("provider"),
    /** open | pending | paid | failed | canceled | expired | refunded | partially_refunded */
    status: text("status").notNull().default("open"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    lines: jsonb("lines").notNull(),
    /** Verwendungszweck für Überweisungen, z. B. FOBU-7K3M9Q */
    reference: text("reference").notNull(),
    /** Checkout-Session (Stripe) bzw. Zahlung (Mollie) */
    providerRef: text("provider_ref"),
    /** Stripe: PaymentIntent für Erstattungen */
    providerPaymentRef: text("provider_payment_ref"),
    refundedCents: integer("refunded_cents").notNull().default(0),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payments_submission_idx").on(t.submissionId), uniqueIndex("payments_reference_idx").on(t.reference), index("payments_form_idx").on(t.formId, t.status), index("payments_provider_ref_idx").on(t.providerRef)],
);

/** Verlauf einer Zahlung; `eventKey` macht Anbieter-Benachrichtigungen idempotent. */
export const paymentEvents = pgTable(
  "payment_events",
  {
    id: id(),
    paymentId: text("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    eventKey: text("event_key"),
    /** created | checkout | paid | pending | failed | canceled | expired | refunded | marked_paid | marked_open */
    type: text("type").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    note: text("note"),
    amountCents: integer("amount_cents"),
    createdAt: createdAt(),
  },
  (t) => [index("payment_events_idx").on(t.paymentId), uniqueIndex("payment_events_key_idx").on(t.eventKey)],
);

/**
 * Checkout-Versuche einer Zahlung (Stripe-Session bzw. Mollie-Zahlung). Höchstens einer ist aktiv;
 * er wird bei Wiederholung wiederverwendet. Ersetzte Versuche werden beim Anbieter beendet,
 * späte Rückmeldungen bleiben über die Anbieter-Referenz zuordenbar.
 */
export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: id(),
    paymentId: text("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref").notNull(),
    url: text("url").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** active | replaced | expired | paid */
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
  },
  (t) => [index("payment_attempts_payment_idx").on(t.paymentId), uniqueIndex("payment_attempts_ref_idx").on(t.provider, t.providerRef)],
);

/** Terminumfrage: vom Team festgelegter Termin (je Formular und Feld einer). */
export const pollDecisions = pgTable(
  "poll_decisions",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    optionId: text("option_id").notNull(),
    /** Nachricht an alle Teilnehmenden (optional) */
    message: text("message"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("poll_decisions_form_field_idx").on(t.formId, t.fieldId)],
);

/** E-Mail-Bestätigung per Code (Feld „E-Mail“ mit „per Code bestätigen“). Gespeichert ist nur der Hash des Codes. */
export const emailCodes = pgTable(
  "email_codes",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("email_codes_lookup_idx").on(t.formId, t.email, t.createdAt)],
);

/** Live-Abstimmung: eine Sitzung je Durchgang (z. B. eine Veranstaltung). */
export const liveSessions = pgTable(
  "live_sessions",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    versionId: text("version_id").notNull(),
    /** lobby → question → reveal → … → ended */
    status: text("status").notNull().default("lobby"),
    currentIndex: integer("current_index").notNull().default(-1),
    questionStartedAt: timestamp("question_started_at", { withTimezone: true }),
    /** Ergebnisse am Beamer: show | blur | hide */
    resultsView: text("results_view").notNull().default("show"),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [index("live_sessions_form_idx").on(t.formId, t.createdAt)],
);

/** Teilnehmende einer Sitzung (nur Spitzname; das Token liegt als Hash vor). */
export const liveParticipants = pgTable(
  "live_participants",
  {
    id: id(),
    sessionId: text("session_id").notNull().references(() => liveSessions.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    nickname: text("nickname").notNull().default(""),
    joinedAt: createdAt(),
  },
  (t) => [uniqueIndex("live_participants_token_idx").on(t.sessionId, t.tokenHash)],
);

/** Antworten der Live-Abstimmung – eine je Person und Frage. */
export const liveAnswers = pgTable(
  "live_answers",
  {
    id: id(),
    sessionId: text("session_id").notNull().references(() => liveSessions.id, { onDelete: "cascade" }),
    participantId: text("participant_id").notNull().references(() => liveParticipants.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    value: jsonb("value").notNull(),
    correct: boolean("correct"),
    points: integer("points").notNull().default(0),
    /** Pinnwand mit Freigabe: null = wartet, true = gezeigt, false = ausgeblendet. */
    approved: boolean("approved"),
    answeredAt: createdAt(),
  },
  (t) => [uniqueIndex("live_answers_once_idx").on(t.sessionId, t.participantId, t.fieldId), index("live_answers_field_idx").on(t.sessionId, t.fieldId)],
);

/**
 * Erzeugte Dokumente (PDF-Vorlagen) je Antwort: hält die einmal vergebene laufende Nummer fest,
 * damit Rechnung/Quittung bei jedem Abruf dieselbe Nummer tragen. Das PDF selbst wird bei Bedarf neu erzeugt.
 */
export const documents = pgTable(
  "documents",
  {
    id: id(),
    formId: text("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
    /** Bleibt beim Löschen der Antwort als Lücke stehen (null), damit Nummern nie doppelt vergeben werden. */
    submissionId: text("submission_id").references(() => submissions.id, { onDelete: "set null" }),
    templateId: text("template_id").notNull(),
    /** Laufende Zahl je Formular und Vorlage (null ohne Nummerierung). */
    seq: integer("seq"),
    /** Fertige Nummer inkl. Präfix, z. B. RE-2026-0007. */
    number: text("number"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("documents_submission_template_idx").on(t.submissionId, t.templateId), uniqueIndex("documents_seq_idx").on(t.formId, t.templateId, t.seq)],
);
