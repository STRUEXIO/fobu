import { uiText } from "./editorLanguage";
import type { Automations, AutomationsInput, Block, FormDefinition } from "@fobu/schema";
import type { DefinitionChange, FormSummary as Summary, LintIssue, QualityIssue } from "@fobu/engine";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("x-fobu-request", "1");
  // WebKit may replace Accept-Language with the browser preference.
  headers.set("x-fobu-language", document.documentElement.lang || "de");
  headers.set("accept-language", document.documentElement.lang || "de");
  if (init.json !== undefined) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      ...init,
      headers,
      credentials: "same-origin",
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
  } catch {
    // Offline, DNS, abgebrochene Verbindung: status 0 – nie mit „nicht angemeldet“ verwechseln.
    throw new ApiError(0, uiText("Keine Verbindung zum Server. Bitte Internetverbindung prüfen und erneut versuchen."), { offline: true });
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const fallback = res.status >= 500 ? uiText("Der Server ist gerade nicht erreichbar (Fehler {0}). Bitte gleich noch einmal versuchen.", res.status) : uiText("Fehler {0}", res.status);
    throw new ApiError(res.status, typeof body.message === "string" ? body.message : fallback, body);
  }
  return body as T;
}

/** PDF vom Server holen (POST/GET); Fehler wie bei `request`. */
async function requestPdf(path: string, json?: unknown): Promise<Blob> {
  const headers = new Headers({ "x-fobu-request": "1", "x-fobu-language": document.documentElement.lang || "de", "accept-language": document.documentElement.lang || "de" });
  if (json !== undefined) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method: json !== undefined ? "POST" : "GET", headers, credentials: "same-origin", ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  } catch {
    throw new ApiError(0, uiText("Keine Verbindung zum Server. Bitte Internetverbindung prüfen und erneut versuchen."), { offline: true });
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(res.status, typeof body.message === "string" ? body.message : uiText("Fehler {0}", res.status), body);
  }
  return res.blob();
}

/** Datei im Browser speichern. */
export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export interface DocumentRef {
  id: string;
  name: string;
  kind: "certificate" | "invoice" | "letter";
  number?: string | null;
}

/** Live-Abstimmung: was Beamer und Steuerung vom Server bekommen. */
export interface LiveView {
  enabled: boolean;
  published: boolean;
  slug: string;
  title: string;
  quiz: boolean;
  pacing: "presenter" | "self";
  /** Auswahlfragen: nur die N stärksten Optionen zeigen (0 = alle). */
  topCount?: number;
  /** Umfrage: Siegertreppchen beim Aufdecken. */
  podium?: boolean;
  questions: Array<{ id: string; type: string; label: string }>;
  theme: FormDefinition["theme"];
  session: { id: string; createdAt: string; endedAt: string | null } | null;
  state?: import("@fobu/engine").LiveState;
  question?: { id: string; type: string; label: string; choices?: Array<{ id: string; label: string }>; min?: number; max?: number; minLabel?: string | null; maxLabel?: string | null; unit?: string | null } | null;
  results?: {
    fieldId: string;
    answered: number;
    summary: import("@fobu/engine").FieldSummary;
    correct: string[];
    rightCount: number;
    display?: "cloud" | "wall" | "moderated" | null;
    cloud?: Array<{ text: string; count: number }>;
    wall?: Array<{ id: string; text: string; approved: boolean | null; at: string }>;
  } | null;
  leaderboard?: Array<{ rank: number; nickname: string; points: number; right: number; id: string }> | null;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  role: "admin" | "member";
  /** false: Anmeldung nur über einen Anmeldedienst (z. B. Keycloak) */
  hasPassword?: boolean;
}

export interface SsoMapping {
  value: string;
  groupId?: string;
  admin?: boolean;
}
export interface SsoProvider {
  id: string;
  label: string;
  issuer: string;
  clientId: string;
  hasSecret: boolean;
  scopes: string;
  enabled: boolean;
  autoCreate: boolean;
  allowedDomains: string[];
  trustEmail: boolean;
  groupsClaim: string;
  mappings: SsoMapping[];
  users?: number;
}
export type SsoProviderInput = Omit<SsoProvider, "id" | "hasSecret" | "users"> & { clientSecret?: string | null };

export type Level = "view" | "responses" | "edit" | "manage";
export const LEVELS: Level[] = ["view", "responses", "edit", "manage"];
export type GrantType = "root" | "folder" | "form" | "asset_folder" | "recipient_list";

/** Passt die erste Frage in die Mail – und wo genügt ein Klick („sofort werten“)? */
export type MailQuestionInfo = { ok: true; label: string; direct: "all" | "some" | "none"; notDirect: string[] } | { ok: false; reason: string };

export interface RecipientList {
  id: string;
  name: string;
  description: string | null;
  columns: Array<{ key: string; label: string }>;
  allowUnsubscribe: boolean;
  count: number;
  unsubscribed: number;
  updatedAt: string;
  lastUsedAt: string | null;
  access: Level;
}
export interface Recipient {
  id: string;
  email: string;
  name: string | null;
  data: Record<string, string>;
  unsubscribedAt: string | null;
  createdAt: string;
}
export const LEVEL_LABEL: Record<Level, string> = { get view() { return uiText("Ansehen"); }, get responses() { return uiText("Antworten"); }, get edit() { return uiText("Bearbeiten"); }, get manage() { return uiText("Verwalten"); } };
export const LEVEL_HINT: Record<Level, string> = {
  get view() { return uiText("Formular und zusammengefasste Auswertung"); },
  get responses() { return uiText("zusätzlich Einzelantworten, Export, Check-in"); },
  get edit() { return uiText("zusätzlich Formular ändern und veröffentlichen"); },
  get manage() { return uiText("zusätzlich Freigaben, Automationen, Löschen"); },
};
export const atLeast = (have: Level | null | undefined, need: Level) => !!have && LEVELS.indexOf(have) >= LEVELS.indexOf(need);

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  access: Level | null;
}
export interface Grant {
  id: string;
  subjectType: "user" | "group";
  subjectId: string;
  subjectLabel: string;
  level: Level;
  inheritedFrom: string | null;
}
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  disabledAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  groupIds: string[];
  rootLevel: Level | null;
  /** Verknüpfte Anmeldedienste (Beschriftung) */
  sso?: string[];
}
export interface Group {
  id: string;
  name: string;
  description: string | null;
  memberIds: string[];
}
export type AssetKind = "image" | "pdf" | "video" | "document" | "font";
export interface Asset {
  id: string;
  folderId: string | null;
  name: string;
  fileName: string;
  mime: string;
  kind: AssetKind;
  size: number;
  width: number | null;
  height: number | null;
  categories: string[];
  url: string;
  thumbUrl: string | null;
  /** Bilder: Größe der Web-Fassung, die Formulare ausliefern (null = Original) */
  webSize: number | null;
  /** Bilder: Web-Fassung erzeugt oder geprüft (sonst reicht der Browser sie nach) */
  webChecked: boolean;
  createdAt: string;
  createdBy: string | null;
  access: Level;
}
export interface AssetFolder {
  id: string;
  name: string;
  parentId: string | null;
  access: Level | null;
}

export interface AuditEntry {
  id: string;
  userId: string | null;
  userLabel: string | null;
  action: string;
  targetType: string | null;
  targetLabel: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

export interface CardPreview {
  description: string;
  mode: string;
  colors: Record<string, string>;
  background: { kind?: string; url?: string; from?: string; to?: string; angle?: number };
  logoUrl: string | null;
  questions: string[];
  fieldCount: number;
  pageCount: number;
}
export interface Instance {
  name: string;
  logoUrl?: string;
  primaryColor: string;
  welcomeTitle: string;
  welcomeText: string;
  imprintUrl?: string;
  privacyUrl?: string;
  showListed: boolean;
}

export interface FormSummary {
  id: string;
  slug: string;
  folderId: string | null;
  access: Level;
  favorite: boolean;
  listed: boolean;
  archivedAt: string | null;
  recent: number;
  lastSubmissionAt: string | null;
  preview: CardPreview;
  title: string;
  status: "draft" | "live" | "closed";
  updatedAt: string;
  submissions: number;
}

export interface FormDetail extends Omit<FormSummary, "submissions"> {
  access: Level;
  draft: FormDefinition;
  publishedVersionId: string | null;
  lint: LintIssue[];
  passwordProtected?: boolean;
  customDomain?: string | null;
  /** Speicherstand des Entwurfs (für Konflikterkennung). */
  revision: number;
}

export interface PublishCheck {
  lastVersion: { version: number; publishedAt: string } | null;
  changes: DefinitionChange[] | null;
  issues: QualityIssue[];
  blocked: boolean;
}

export interface FormVersion {
  id: string;
  version: number;
  publishedAt: string;
  definition: FormDefinition;
  submissions: number;
  current: boolean;
}

export interface Submission {
  id: string;
  versionId: string;
  answers: Record<string, unknown>;
  other: Record<string, string>;
  hidden: Record<string, string>;
  variables: Record<string, unknown>;
  endingId: string | null;
  status: "confirmed" | "waitlist" | "cancelled";
  createdAt: string;
  tags?: string[];
  checkedInAt?: string | null;
  revision?: number;
  processState?: string | null;
  assigneeId?: string | null;
  /** Zahlung (getrennt vom Antwortstatus) */
  payment?: { status: PaymentStatus; amountCents: number; currency: string } | null;
  /** Freigabeprozess (getrennt vom Antwortstatus) */
  approval?: { status: ApprovalStatus; step: number; dueAt: string | null; stepName?: string | null } | null;
}

export type PaymentStatus = "open" | "pending" | "paid" | "failed" | "canceled" | "expired" | "refunded" | "partially_refunded";
export interface PaymentDetail {
  id: string;
  status: PaymentStatus;
  provider: "stripe" | "mollie" | "transfer" | null;
  amountCents: number;
  currency: string;
  refundedCents: number;
  reference: string;
  lines: Array<{ id: string; label: string; unitCents: number; quantity: number; totalCents: number }>;
  paidAt: string | null;
  payLink?: string;
  events?: Array<{ id: string; type: string; note: string | null; amountCents: number | null; createdAt: string; author: string | null }>;
}

export type ApprovalStatus = "pending" | "query" | "approved" | "rejected" | "withdrawn";
export interface ApprovalStep {
  id: string;
  name: string;
  approverIds: string[];
  deadlineDays: number | null;
}
export interface ApprovalConfig {
  enabled: boolean;
  steps: ApprovalStep[];
  applicantEmailFieldId: string | null;
  notifyApplicant: boolean;
}
export interface ApprovalDetail {
  approval: { status: ApprovalStatus; step: number; dueAt: string | null; decidedAt: string | null; createdAt: string } | null;
  events: Array<{ id: string; action: "started" | "approved" | "rejected" | "query" | "answered" | "overdue" | "migrated" | "edited" | "withdrawn"; step: number; comment: string | null; createdAt: string; author: string | null; authorEmail: string | null }>;
  steps: ApprovalStep[];
  /** Läuft mit einem älteren Ablauf als dem aktuell eingestellten. */
  outdated?: boolean;
  canDecide: boolean;
}
export interface MyApproval {
  formId: string;
  formTitle: string;
  submissionId: string;
  status: ApprovalStatus;
  stepName: string;
  dueAt: string | null;
  overdue: boolean;
  createdAt: string;
}

export interface BrandKit {
  id: string;
  name: string;
  theme: Omit<FormDefinition["theme"], "brandKitId">;
  /** verknüpfte Formulare */
  forms: number;
  canChange: boolean;
}

export interface OwnTemplate {
  id: string;
  name: string;
  description: string;
  definition: FormDefinition;
  author: string | null;
  updatedAt: string;
  sourceFormId: string | null;
  canChange: boolean;
}

export interface DataSource {
  id: string;
  name: string;
  columns: string[];
  rowCount: number;
  updatedAt?: string;
  canChange: boolean;
  preview?: string[][];
}

export interface LibraryItem {
  id: string;
  name: string;
  kind: "page" | "blocks";
  content: { title?: string; blocks: Block[] };
  author?: string | null;
  canChange: boolean;
}

export interface SubmissionFilter {
  tag?: string | undefined;
  q?: string | undefined;
  versionId?: string | undefined;
  /** Bearbeitungsstatus-ID oder „none“ */
  state?: string | undefined;
  /** „me“, „none“ oder Nutzer-ID */
  assignee?: string | undefined;
  sort?: "asc" | "desc" | undefined;
  test?: boolean | undefined;
  /** Freigabestatus oder „none“ */
  approval?: string | undefined;
  /** Zahlungsstatus: open, pending, paid, failed, refunded, unpaid */
  payment?: string | undefined;
}

export interface ProcessState {
  id: string;
  label: string;
  tone: "neutral" | "info" | "warn" | "ok";
}
export interface ProcessConfig {
  enabled: boolean;
  states: ProcessState[];
}

export interface SavedView {
  id: string;
  name: string;
  shared: boolean;
  mine: boolean;
  query: { q?: string; tag?: string; versionId?: string; state?: string; assignee?: string; sort?: string; test?: string; columns?: string[] };
}

export interface SubmissionDetail {
  submission: Submission;
  definition: FormDefinition;
  editable: string[];
  notes: Array<{ id: string; text: string; createdAt: string; userId: string | null; author: string | null; authorEmail: string | null }>;
  edits: Array<{ id: string; changes: Record<string, { from: unknown; to: unknown }>; source?: "team" | "self" | "mail"; createdAt: string; author: string | null; authorEmail: string | null }>;
  /** Hat die Person einen gültigen Verwaltungslink (Storno/Selbstbearbeitung)? */
  hasManageLink?: boolean;
}

export interface Stats {
  completed: number;
  abandoned: number;
  started: number;
  abandonedAtPage: Record<string, number>;
  views: number;
  starts: number;
  medianDurationMs: number | null;
}

export interface Delivery {
  id: string;
  webhookId: string;
  event: string;
  statusCode: number | null;
  ok: number;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
}

export type IntegrationType = "google_sheets" | "excel" | "hubspot" | "brevo";
export interface MappingRow {
  source: string;
  target: string;
}
export interface IntegrationConfig {
  mapping: MappingRow[];
  spreadsheetId?: string;
  sheet?: string;
  driveId?: string;
  itemId?: string;
  table?: string;
  listIds?: number[];
}
export interface Integration {
  id: string;
  type: IntegrationType;
  name: string;
  enabled: boolean;
  config: IntegrationConfig;
  hasSecret: boolean;
  secretHint: string | null;
}
export interface IntegrationTarget {
  type: IntegrationType;
  label: string;
  needsSecret: boolean;
  ok: boolean;
  hint?: string;
}
export interface DeliveryEntry {
  id: string;
  kind: "webhook" | "integration";
  targetId: string;
  target: string;
  event: string;
  submissionId: string | null;
  ok: boolean;
  statusCode: number | null;
  error: string | null;
  note: string | null;
  durationMs: number | null;
  createdAt: string;
}

export interface DeliveryResult {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number;
}

export interface TextSummary {
  overview: string;
  themes: Array<{ title: string; description: string; count: number; tone: "positiv" | "negativ" | "gemischt" | "neutral"; quotes: string[] }>;
  analysed: number;
  total: number;
}

export interface Attendee {
  id: string;
  name: string;
  options: string[];
  status: "confirmed" | "waitlist" | "cancelled";
  checkedInAt: string | null;
  code: string | null;
  createdAt: string;
}

export interface ResultShare {
  id: string;
  token: string;
  url: string;
  title: string | null;
  options: { includeText?: boolean; from?: string; to?: string };
  passwordProtected: boolean;
  expiresAt: string | null;
  views: number;
  createdAt: string;
}

export interface Invitee {
  id: string;
  email: string;
  name: string | null;
  link: string;
  sentAt: string | null;
  scheduledAt: string | null;
  openedAt: string | null;
  completedAt: string | null;
  reminders: number;
  optedOut: number;
  createdAt: string;
}

export interface SystemStatus {
  version: string;
  publicBaseUrl: string;
  mail: { configured: boolean; ok: boolean | null; error?: string };
  ai: { enabled: boolean; model: string | null };
  jobs: { pending: number; running: number; failed7d: number; overdueSeconds: number; failed: Array<{ id: string; type: string; payload: Record<string, unknown>; attempts: number; lastError: string | null; createdAt: string }> };
  webhooks24h: { total: number; failed: number };
  backup: { ok: boolean; at: string; file?: string; size?: number; ageHours: number } | null;
  storage: { disk: { freeBytes: number; totalBytes: number } | null; databaseBytes: number };
  warnings: string[];
}

export const api = {
  me: () => request<Me>("/me"),
  login: (email: string, password: string) => request<{ ok: true }>("/auth/login", { method: "POST", json: { email, password } }),
  readTable: (name: string, data: string) => request<{ rows: string[][] }>("/tools/table", { method: "POST", json: { name, data } }),
  logout: () => request<{ ok: true; logoutUrl?: string }>("/auth/logout", { method: "POST", json: {} }),
  ssoOptions: () => request<{ providers: Array<{ id: string; label: string }>; passwordLogin: "all" | "admins" }>("/auth/sso"),
  ssoAdmin: () => request<{ providers: SsoProvider[]; redirectUri: string; postLogoutUri: string; passwordLogin: "all" | "admins" }>("/admin/sso"),
  ssoCreate: (p: SsoProviderInput) => request<SsoProvider>("/admin/sso", { method: "POST", json: p }),
  ssoUpdate: (id: string, p: SsoProviderInput) => request<SsoProvider>(`/admin/sso/${id}`, { method: "PUT", json: p }),
  ssoDelete: (id: string) => request<{ ok: true }>(`/admin/sso/${id}`, { method: "DELETE", json: {} }),
  ssoTest: (issuer: string) => request<{ ok: boolean; issuer?: string; authorization?: string; logout?: string | null; error?: string }>("/admin/sso/test", { method: "POST", json: { issuer } }),
  ssoSettings: (passwordLogin: "all" | "admins") => request<{ ok: true }>("/admin/sso-settings", { method: "PUT", json: { passwordLogin } }),
  forms: () => request<FormSummary[]>("/forms"),
  createForm: (title: string, definition?: unknown, folderId?: string | null) => request<FormDetail>("/forms", { method: "POST", json: { title, definition, folderId: folderId ?? null } }),
  form: (id: string) => request<FormDetail>(`/forms/${id}`),
  saveDraft: (id: string, draft: FormDefinition, baseRevision?: number) =>
    request<{ ok: true; lint: LintIssue[]; revision: number }>(`/forms/${id}`, { method: "PUT", json: { draft, ...(baseRevision !== undefined ? { baseRevision } : {}) } }),
  updateForm: (id: string, patch: { slug?: string; status?: "live" | "closed" }) => request<{ ok: true }>(`/forms/${id}`, { method: "PUT", json: patch }),
  publish: (id: string) => request<{ versionId: string; version: number }>(`/forms/${id}/publish`, { method: "POST", json: {} }),
  publishCheck: (id: string) => request<PublishCheck>(`/forms/${id}/publish-check`),
  restoreVersion: (id: string, versionId: string) => request<{ ok: true; draft: FormDefinition; revision: number; lint: LintIssue[] }>(`/forms/${id}/versions/${versionId}/restore`, { method: "POST", json: {} }),
  deleteTestSubmissions: (id: string) => request<{ ok: true; deleted: number }>(`/forms/${id}/test-submissions`, { method: "DELETE", json: {} }),
  deleteForm: (id: string) => request<{ ok: true }>(`/forms/${id}`, { method: "DELETE" }),
  submissions: (id: string, offset = 0, filter: SubmissionFilter = {}, limit = 100) => {
    const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    for (const k of ["tag", "q", "versionId", "state", "assignee", "sort", "approval", "payment"] as const) if (filter[k]) p.set(k, filter[k]!);
    if (filter.test) p.set("test", "1");
    return request<{ items: Submission[]; total: number }>(`/forms/${id}/submissions?${p}`);
  },
  formVersions: (id: string) => request<FormVersion[]>(`/forms/${id}/versions`),
  process: (id: string) => request<ProcessConfig>(`/forms/${id}/process`),
  saveProcess: (id: string, cfg: ProcessConfig) => request<ProcessConfig>(`/forms/${id}/process`, { method: "PUT", json: cfg }),
  setProcess: (id: string, sid: string, patch: { state?: string | null; assigneeId?: string | null }) => request<{ ok: true }>(`/forms/${id}/submissions/${sid}/process`, { method: "PATCH", json: patch }),
  bulkSubmissions: (id: string, ids: string[],action: "state" | "assign" | "tag" | "untag" | "delete" | "paid", value?: string | null) =>
    request<{ ok: true; count: number }>(`/forms/${id}/submissions/bulk`, { method: "POST", json: { ids, action, value: value ?? null } }),
  paymentsAvailable: () => request<{ stripe: boolean; mollie: boolean; transfer: boolean }>("/payments/available"),
  submissionPayment: (id: string, sid: string) => request<PaymentDetail>(`/forms/${id}/submissions/${sid}/payment`),
  live: (id: string, session?: string) => request<LiveView>(`/forms/${id}/live${session ? `?session=${encodeURIComponent(session)}` : ""}`),
  liveSessions: (id: string) => request<Array<{ id: string; status: string; createdAt: string; endedAt: string | null; participants: number; answers: number }>>(`/forms/${id}/live/sessions`),
  liveStart: (id: string) => request<{ id: string }>(`/forms/${id}/live/start`, { method: "POST", json: {} }),
  liveControl: (id: string, sid: string, action: "next" | "prev" | "goto" | "reveal" | "hide" | "end" | "reopen" | "view", index?: number, view?: "show" | "blur" | "hide") =>
    request<{ ok: true }>(`/forms/${id}/live/${sid}/control`, { method: "POST", json: { action, ...(index !== undefined ? { index } : {}), ...(view ? { view } : {}) } }),
  liveModerate: (id: string, sid: string, answerIds: string[], approved: boolean) => request<{ ok: true }>(`/forms/${id}/live/${sid}/moderate`, { method: "POST", json: { answerIds, approved } }),
  liveApproveAll: (id: string, sid: string, fieldId: string) => request<{ ok: true }>(`/forms/${id}/live/${sid}/approve-all`, { method: "POST", json: { fieldId } }),
  liveDelete: (id: string, sid: string) => request<void>(`/forms/${id}/live/${sid}`, { method: "DELETE" }),
  pollDecisions: (id: string) => request<Array<{ fieldId: string; optionId: string; message: string | null; createdAt: string; notifiedAt: string | null }>>(`/forms/${id}/poll-decisions`),
  decidePoll: (id: string, fieldId: string, body: { optionId: string; notify: boolean; message?: string }) => request<{ fieldId: string; optionId: string; notified: number }>(`/forms/${id}/poll-decisions/${fieldId}`, { method: "PUT", json: body }),
  undecidePoll: (id: string, fieldId: string) => request<{ ok: true }>(`/forms/${id}/poll-decisions/${fieldId}`, { method: "DELETE" }),
  markPayment: (id: string, sid: string, paid: boolean, note?: string) => request<PaymentDetail>(`/forms/${id}/submissions/${sid}/payment/mark`, { method: "POST", json: { paid, ...(note ? { note } : {}) } }),
  refundPayment: (id: string, sid: string, amountCents?: number) => request<PaymentDetail>(`/forms/${id}/submissions/${sid}/payment/refund`, { method: "POST", json: amountCents ? { amountCents } : {} }),
  approvalConfig: (id: string) => request<ApprovalConfig>(`/forms/${id}/approval`),
  saveApprovalConfig: (id: string, cfg: ApprovalConfig, applyToOpen = false) =>
    request<ApprovalConfig & { openOutdated: number; migrated: number }>(`/forms/${id}/approval`, { method: "PUT", json: { ...cfg, ...(applyToOpen ? { applyToOpen: true } : {}) } }),
  approvalOpenPreview: (id: string) => request<{ count: number; moves: Array<{ from: string; to: string; count: number }> }>(`/forms/${id}/approval/open`),
  submissionApproval: (id: string, sid: string) => request<ApprovalDetail>(`/forms/${id}/submissions/${sid}/approval`),
  decide: (id: string, sid: string, action: "approve" | "reject" | "query", comment: string) =>
    request<{ ok: true; status: ApprovalStatus; step: number }>(`/forms/${id}/submissions/${sid}/approval`, { method: "POST", json: { action, comment } }),
  myApprovals: () => request<MyApproval[]>("/approvals/mine"),
  dataSources: () => request<DataSource[]>("/data-sources"),
  dataSource: (id: string) => request<DataSource>(`/data-sources/${id}`),
  createDataSource: (name: string, csv: string) => request<DataSource>("/data-sources", { method: "POST", json: { name, csv } }),
  updateDataSource: (id: string, patch: { name?: string; csv?: string }) =>
    request<{ ok: true; rowCount: number; columns: string[]; missingColumns: string[] }>(`/data-sources/${id}`, { method: "PUT", json: patch }),
  deleteDataSource: (id: string) => request<{ ok: true }>(`/data-sources/${id}`, { method: "DELETE", json: {} }),
  brandKits: () => request<BrandKit[]>("/brand-kits"),
  createBrandKit: (name: string, theme: FormDefinition["theme"]) => request<BrandKit>("/brand-kits", { method: "POST", json: { name, theme } }),
  updateBrandKit: (id: string, patch: { name?: string; theme?: FormDefinition["theme"]; propagate?: boolean }) => request<{ ok: true; updated: number }>(`/brand-kits/${id}`, { method: "PUT", json: patch }),
  deleteBrandKit: (id: string) => request<{ ok: true }>(`/brand-kits/${id}`, { method: "DELETE", json: {} }),
  templates: () => request<OwnTemplate[]>("/templates"),
  saveAsTemplate: (formId: string, name: string, description: string, replaceId?: string, definition?: FormDefinition) =>
    request<{ id: string; replaced: boolean }>(`/forms/${formId}/template`, { method: "POST", json: { name, description, ...(replaceId ? { replaceId } : {}), ...(definition ? { definition } : {}) } }),
  updateTemplate: (id: string, patch: { name?: string; description?: string }) => request<{ ok: true }>(`/templates/${id}`, { method: "PATCH", json: patch }),
  deleteTemplate: (id: string) => request<{ ok: true }>(`/templates/${id}`, { method: "DELETE", json: {} }),
  library: () => request<LibraryItem[]>("/library"),
  addToLibrary: (name: string, kind: LibraryItem["kind"], content: LibraryItem["content"]) => request<LibraryItem>("/library", { method: "POST", json: { name, kind, content } }),
  deleteLibraryItem: (id: string) => request<{ ok: true }>(`/library/${id}`, { method: "DELETE", json: {} }),
  views: (id: string) => request<SavedView[]>(`/forms/${id}/views`),
  saveView: (id: string, name: string, shared: boolean, query: SavedView["query"]) => request<SavedView>(`/forms/${id}/views`, { method: "POST", json: { name, shared, query } }),
  deleteView: (id: string, vid: string) => request<{ ok: true }>(`/forms/${id}/views/${vid}`, { method: "DELETE", json: {} }),
  submission: (id: string, sid: string) => request<SubmissionDetail>(`/forms/${id}/submissions/${sid}`),
  editSubmission: (id: string, sid: string, answers: Record<string, unknown>, revision?: number) =>
    request<{ ok: true; changed: boolean; promoted: string[]; revision: number }>(`/forms/${id}/submissions/${sid}`, { method: "PATCH", json: { answers, ...(revision !== undefined ? { revision } : {}) } }),
  revokeManageLink: (id: string, sid: string) => request<{ ok: true }>(`/forms/${id}/submissions/${sid}/revoke-link`, { method: "POST", json: {} }),
  setTags: (id: string, sid: string, tags: string[]) => request<{ ok: true; tags: string[] }>(`/forms/${id}/submissions/${sid}/tags`, { method: "PUT", json: { tags } }),
  addNote: (id: string, sid: string, text: string) => request<Pick<SubmissionDetail, "notes" | "edits">>(`/forms/${id}/submissions/${sid}/notes`, { method: "POST", json: { text } }),
  deleteNote: (id: string, sid: string, nid: string) => request<{ ok: true }>(`/forms/${id}/submissions/${sid}/notes/${nid}`, { method: "DELETE" }),
  importPreview: (body: { source: "text"; text: string } | { source: "google"; url: string } | { source: "json"; definition: unknown }) =>
    request<{ definition: FormDefinition; warnings: string[]; issues: LintIssue[] }>("/import", { method: "POST", json: body }),
  systemStatus: (quick = false) => request<SystemStatus>(`/system/status${quick ? "?quick=1" : ""}`),
  retryJob: (id: string) => request<{ ok: true }>(`/system/jobs/${id}/retry`, { method: "POST", json: {} }),
  testMail: () => request<{ ok: true; to: string }>("/system/test-mail", { method: "POST", json: {} }),
  privacySearch: (email: string) =>
    request<{ email: string; submissions: Array<{ id: string; formId: string; formTitle: string; createdAt: string; status: string; scope: "submission" | "entries"; entries: number }>; invitations: Array<{ id: string; formTitle: string; sentAt: string | null; completedAt: string | null }>; partials: Array<{ id: string; formId: string; formTitle: string; updatedAt: string }>; resumes: Array<{ id: string; formId: string; formTitle: string; updatedAt: string }>; recipientLists: Array<{ id: string; listId: string; listName: string; unsubscribedAt: string | null }> }>(
      `/privacy/search?email=${encodeURIComponent(email)}`,
    ),
  privacyDelete: (email: string) => request<{ ok: true; submissions: number; entries: number; files: number; invitations: number; partials: number; recipients: number }>("/privacy/delete", { method: "POST", json: { email, confirm: email } }),
  apiKeys: () => request<Array<{ id: string; name: string; prefix: string; scope: "read" | "write"; lastUsedAt: string | null; createdAt: string }>>("/api-keys"),
  createApiKey: (name: string, scope: "read" | "write") => request<{ id: string; key: string }>("/api-keys", { method: "POST", json: { name, scope } }),
  deleteApiKey: (id: string) => request<{ ok: true }>(`/api-keys/${id}`, { method: "DELETE" }),
  invitees: (id: string) => request<Invitee[]>(`/forms/${id}/invitees`),
  addInvitees: (id: string, text: string) => request<{ ok: true; added: number; skipped: number; invalid: string[] }>(`/forms/${id}/invitees`, { method: "POST", json: { text } }),
  sendInvites: (id: string, ids?: string[], at?: string) =>
    request<{ ok: true; sent: number; scheduledAt?: string; live: boolean; mailConfigured: boolean }>(`/forms/${id}/invitees/send`, { method: "POST", json: { ...(ids ? { ids } : {}), ...(at ? { at } : {}) } }),
  unscheduleInvites: (id: string) => request<{ ok: true; unscheduled: number }>(`/forms/${id}/invitees/unschedule`, { method: "POST", json: {} }),
  recipientLists: () => request<RecipientList[]>("/recipient-lists"),
  createRecipientList: (name: string, allowUnsubscribe = true) => request<{ id: string }>("/recipient-lists", { method: "POST", json: { name, allowUnsubscribe } }),
  updateRecipientList: (id: string, patch: { name?: string; description?: string | null; allowUnsubscribe?: boolean }) => request<{ ok: true }>(`/recipient-lists/${id}`, { method: "PUT", json: patch }),
  deleteRecipientList: (id: string) => request<{ ok: true }>(`/recipient-lists/${id}`, { method: "DELETE" }),
  recipients: (id: string) => request<Recipient[]>(`/recipient-lists/${id}/recipients`),
  addRecipients: (id: string, text: string) => request<{ ok: true; added: number; updated: number; invalid: string[] }>(`/recipient-lists/${id}/recipients`, { method: "POST", json: { text } }),
  deleteRecipient: (id: string, rid: string) => request<{ ok: true }>(`/recipient-lists/${id}/recipients/${rid}`, { method: "DELETE" }),
  resubscribeRecipient: (id: string, rid: string) => request<{ ok: true }>(`/recipient-lists/${id}/recipients/${rid}/resubscribe`, { method: "POST", json: {} }),
  inviteFromLists: (formId: string, listIds: string[]) => request<{ ok: true; added: number; skipped: number; unsubscribed: number }>(`/forms/${formId}/invitees/from-lists`, { method: "POST", json: { listIds } }),
  previewInvite: (id: string, invitations: Automations["invitations"]) =>
    request<{ subject: string; html: string; question: MailQuestionInfo }>(`/forms/${id}/invitees/preview`, { method: "POST", json: { invitations } }),
  testInvite: (id: string, invitations: Automations["invitations"]) => request<{ ok: true; to: string; mailConfigured: boolean }>(`/forms/${id}/invitees/test`, { method: "POST", json: { invitations } }),
  deleteInvitee: (id: string, iid: string) => request<{ ok: true }>(`/forms/${id}/invitees/${iid}`, { method: "DELETE" }),
  shares: (id: string) => request<ResultShare[]>(`/forms/${id}/shares`),
  createShare: (id: string, body: { title?: string; includeText: boolean; from?: string; to?: string; password?: string; expiresInDays?: number }) =>
    request<ResultShare>(`/forms/${id}/shares`, { method: "POST", json: body }),
  deleteShare: (id: string, sid: string) => request<{ ok: true }>(`/forms/${id}/shares/${sid}`, { method: "DELETE" }),
  formTags: (id: string) => request<Array<{ tag: string; n: number }>>(`/forms/${id}/tags`),
  cancelSubmission: (id: string, sid: string) => request<{ ok: true; cancelled: boolean; promoted: string[]; refundDue?: boolean }>(`/forms/${id}/submissions/${sid}/cancel`, { method: "POST", json: {} }),
  deleteSubmission: (id: string, sid: string) => request<{ ok: true }>(`/forms/${id}/submissions/${sid}`, { method: "DELETE" }),
  stats: (id: string) => request<Stats>(`/forms/${id}/stats`),
  summary: (id: string, query: string) => request<Summary>(`/forms/${id}/summary?${query}`),
  compare: (id: string, query: string) =>
    request<{ by: string; groups: Array<{ key: string; label: string; summary: Summary }>; truncated: boolean }>(`/forms/${id}/summary/compare?${query}`),
  setFavorite: (id: string, favorite: boolean) => request<{ ok: true }>(`/forms/${id}/favorite`, { method: "PUT", json: { favorite } }),
  setListed: (id: string, listed: boolean) => request<{ ok: true }>(`/forms/${id}/listing`, { method: "PUT", json: { listed } }),
  setArchived: (id: string, archived: boolean) => request<{ ok: true }>(`/forms/${id}/archive`, { method: "PUT", json: { archived } }),
  instance: () => request<Instance>("/instance"),
  saveInstance: (s: Instance) => request<Instance>("/admin/instance", { method: "PUT", json: s }),
  folders: () => request<{ rootAccess: Level | null; folders: Folder[] }>("/folders"),
  createFolder: (name: string, parentId: string | null) => request<Folder>("/folders", { method: "POST", json: { name, parentId } }),
  updateFolder: (id: string, patch: { name?: string; parentId?: string | null }) => request<{ ok: true }>(`/folders/${id}`, { method: "PUT", json: patch }),
  deleteFolder: (id: string) => request<{ ok: true }>(`/folders/${id}`, { method: "DELETE" }),
  moveForm: (id: string, folderId: string | null) => request<{ ok: true }>(`/forms/${id}/folder`, { method: "PUT", json: { folderId } }),
  grants: (type: GrantType, id?: string) => request<{ direct: Grant[]; inherited: Grant[] }>(`/grants?type=${type}${id ? `&id=${id}` : ""}`),
  setGrant: (g: { type: GrantType; id?: string; subjectType: "user" | "group"; subjectId: string; level: Level | null }) => request<{ ok: true }>("/grants", { method: "PUT", json: g }),
  directory: () => request<{ users: Array<{ id: string; name: string; email: string }>; groups: Array<{ id: string; name: string }> }>("/directory"),
  adminUsers: () => request<AdminUser[]>("/admin/users"),
  updateUser: (id: string, patch: { name?: string; role?: "admin" | "member"; disabled?: boolean; groupIds?: string[] }) => request<{ ok: true }>(`/admin/users/${id}`, { method: "PUT", json: patch }),
  resetLink: (id: string, mail: boolean) => request<{ ok: true; url: string; mailed: boolean }>(`/admin/users/${id}/reset`, { method: "POST", json: { mail } }),
  groups: () => request<Group[]>("/admin/groups"),
  createGroup: (name: string, description?: string) => request<Group>("/admin/groups", { method: "POST", json: { name, description } }),
  updateGroup: (id: string, patch: { name?: string; description?: string; memberIds?: string[] }) => request<{ ok: true }>(`/admin/groups/${id}`, { method: "PUT", json: patch }),
  deleteGroup: (id: string) => request<{ ok: true }>(`/admin/groups/${id}`, { method: "DELETE" }),
  audit: (q: { action?: string; q?: string; offset?: number }) =>
    request<{ items: AuditEntry[]; total: number }>(`/admin/audit?limit=100&offset=${q.offset ?? 0}${q.action ? `&action=${encodeURIComponent(q.action)}` : ""}${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`),
  assets: (q: { folder?: string; kind?: string; category?: string; q?: string } = {}) =>
    request<{ items: Asset[]; categories: Array<{ name: string; count: number }> }>(
      `/assets?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "") as Array<[string, string]>).toString()}`,
    ),
  uploadAsset: (fd: FormData) => request<Asset>("/assets", { method: "POST", body: fd }),
  assetThumb: (id: string, fd: FormData) => request<Asset>(`/assets/${id}/thumb`, { method: "PUT", body: fd }),
  updateAsset: (id: string, patch: { name?: string; categories?: string[]; folderId?: string | null }) => request<{ ok: true }>(`/assets/${id}`, { method: "PUT", json: patch }),
  deleteAsset: (id: string, force = false) => request<{ ok: true }>(`/assets/${id}${force ? "?force=1" : ""}`, { method: "DELETE", json: {} }),
  assetUsage: (id: string) => request<Array<{ id: string; title: string }>>(`/assets/${id}/usage`),
  assetFolders: () => request<AssetFolder[]>("/asset-folders"),
  createAssetFolder: (name: string, parentId: string | null) => request<AssetFolder>("/asset-folders", { method: "POST", json: { name, parentId } }),
  updateAssetFolder: (id: string, patch: { name?: string; parentId?: string | null }) => request<{ ok: true }>(`/asset-folders/${id}`, { method: "PUT", json: patch }),
  deleteAssetFolder: (id: string) => request<{ ok: true }>(`/asset-folders/${id}`, { method: "DELETE", json: {} }),
  passwordReset: (token: string) => request<{ email: string }>(`/auth/reset/${encodeURIComponent(token)}`),
  setPasswordByReset: (token: string, password: string) => request<{ ok: true }>(`/auth/reset/${encodeURIComponent(token)}`, { method: "POST", json: { password } }),
  members: () => request<{ members: Array<{ id: string; email: string; name: string; role: Me["role"] }>; invites: Array<{ id: string; email: string; role: Me["role"]; expiresAt: string }> }>("/members"),
  invite: (email: string, role: Me["role"], rootLevel?: Level | null, groupIds: string[] = []) =>
    request<{ ok: true; inviteUrl: string; mailed: boolean }>("/members/invite", { method: "POST", json: { email, role, rootLevel: rootLevel ?? null, groupIds } }),
  revokeInvite: (id: string) => request<{ ok: true }>(`/members/invites/${id}`, { method: "DELETE" }),
  setRole: (userId: string, role: Me["role"]) => request<{ ok: true }>(`/members/${userId}`, { method: "PUT", json: { role } }),
  removeMember: (userId: string) => request<{ ok: true }>(`/members/${userId}`, { method: "DELETE" }),
  changePassword: (current: string, next: string) => request<{ ok: true }>("/me/password", { method: "POST", json: { current, next } }),
  invitation: (token: string) => request<{ email: string; role: Me["role"]; workspace: string }>(`/auth/invitation/${encodeURIComponent(token)}`),
  acceptInvitation: (token: string, name: string, password: string) => request<{ ok: true }>(`/auth/invitation/${encodeURIComponent(token)}`, { method: "POST", json: { name, password } }),
  automations: (id: string) => request<{ automations: Automations; mailConfigured: boolean }>(`/forms/${id}/automations`),
  saveAutomations: (id: string, a: AutomationsInput) =>
    request<{ ok: true; automations: Automations; targetIssues: Array<{ id: string; message: string }> }>(`/forms/${id}/automations`, { method: "PUT", json: a }),
  testWebhook: (id: string, wid: string) => request<DeliveryResult>(`/forms/${id}/webhooks/${wid}/test`, { method: "POST", json: {} }),
  aiStatus: () => request<{ enabled: boolean }>("/ai/status"),
  aiGenerate: (prompt: string) => request<{ definition: FormDefinition; issues: unknown[] }>("/ai/forms", { method: "POST", json: { prompt } }),
  aiEdit: (definition: FormDefinition, instruction: string) =>
    request<{ definition: FormDefinition; summary: string; applied: string[]; skipped: string[]; issues: LintIssue[] }>("/ai/edit", { method: "POST", json: { definition, instruction } }),
  aiSummarize: (id: string, fieldId: string, query: string) => request<TextSummary>(`/forms/${id}/ai/summarize?${query}`, { method: "POST", json: { fieldId } }),
  setFormDomain: (id: string, domain: string | null) => request<{ ok: true; domain: string | null }>(`/forms/${id}/domain`, { method: "PUT", json: { domain } }),
  setFormPassword: (id: string, password: string | null) => request<{ ok: true; protected: boolean }>(`/forms/${id}/password`, { method: "PUT", json: { password } }),
  checkinLookup: (code: string) => request<Attendee & { formId: string; formTitle: string }>(`/checkin/${encodeURIComponent(code)}`),
  checkin: (code: string, checkedIn = true, allowWaitlist = false) =>
    request<{ ok: true; alreadyCheckedIn: boolean; checkedInAt: string | null }>(`/checkin/${encodeURIComponent(code)}`, { method: "POST", json: { checkedIn, allowWaitlist } }),
  attendees: (formId: string) => request<Attendee[]>(`/forms/${formId}/attendees`),
  setCheckin: (formId: string, sid: string, checkedIn: boolean, allowWaitlist = false) =>
    request<{ ok: true; checkedInAt: string | null }>(`/forms/${formId}/submissions/${sid}/checkin`, { method: "POST", json: { checkedIn, allowWaitlist } }),
  testReport: (id: string) => request<{ ok: true; to: string[]; mailConfigured: boolean }>(`/forms/${id}/report/test`, { method: "POST", json: {} }),
  documents: (id: string) => request<DocumentRef[]>(`/forms/${id}/documents`),
  submissionDocuments: (id: string, sid: string) => request<DocumentRef[]>(`/forms/${id}/submissions/${sid}/documents`),
  documentPreview: (id: string, template: unknown) => requestPdf(`/forms/${id}/documents/preview`, { template }),
  documentBatch: (id: string, tid: string, ids: string[]) => requestPdf(`/forms/${id}/documents/${tid}/batch`, { ids }),
  deliveries: (id: string) => request<Delivery[]>(`/forms/${id}/webhooks/deliveries`),
  allDeliveries: (id: string) => request<DeliveryEntry[]>(`/forms/${id}/deliveries`),
  retryDelivery: (id: string, did: string) => request<{ ok: true }>(`/forms/${id}/deliveries/${did}/retry`, { method: "POST", json: {} }),
  integrationTargets: () => request<IntegrationTarget[]>("/integrations/available"),
  integrations: (id: string) =>
    request<{ items: Integration[]; sources: Array<{ source: string; label: string }>; defaults: Record<IntegrationType, MappingRow[]>; serviceAccount: string | null; googleOAuth: boolean }>(`/forms/${id}/integrations`),
  createIntegration: (id: string, body: { type: IntegrationType; name?: string; config?: Partial<IntegrationConfig>; secret?: string }) => request<Integration>(`/forms/${id}/integrations`, { method: "POST", json: body }),
  updateIntegration: (id: string, iid: string, body: { name?: string; enabled?: boolean; config?: IntegrationConfig; secret?: string | null }) =>
    request<Integration>(`/forms/${id}/integrations/${iid}`, { method: "PUT", json: body }),
  deleteIntegration: (id: string, iid: string) => request<{ ok: true }>(`/forms/${id}/integrations/${iid}`, { method: "DELETE", json: {} }),
  checkIntegration: (id: string, iid: string) => request<{ ok: boolean; statusCode: number | null; error: string | null; note?: string | null }>(`/forms/${id}/integrations/${iid}/check`, { method: "POST", json: {} }),
  googleStart: (id: string, iid: string) => request<{ url: string }>(`/forms/${id}/integrations/${iid}/google/start`, { method: "POST", json: {} }),
  googleResolve: (id: string, iid: string, url: string) =>
    request<{ spreadsheetId: string; name: string; sheets: string[] }>(`/forms/${id}/integrations/${iid}/google/resolve`, { method: "POST", json: { url } }),
  microsoftStart: (id: string, iid: string) => request<{ url: string }>(`/forms/${id}/integrations/${iid}/microsoft/start`, { method: "POST", json: {} }),
  microsoftResolve: (id: string, iid: string, url: string) =>
    request<{ driveId: string; itemId: string; name: string; tables: string[] }>(`/forms/${id}/integrations/${iid}/microsoft/resolve`, { method: "POST", json: { url } }),
  sendIntegration: (id: string, iid: string, scope: "latest" | "all") => request<{ ok: true; queued: number }>(`/forms/${id}/integrations/${iid}/send`, { method: "POST", json: { scope } }),
};
