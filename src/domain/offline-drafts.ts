import type { OfflineDraft } from "./types";

export interface DraftStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const ONLINE_ONLY_KINDS: ReadonlyArray<OfflineDraft["kind"]> = [
  "quality_movement",
  "delivery",
  "reversal",
];

/**
 * Business rule: Release (liberación), discard (descarte), delivery (entrega),
 * and reversal (estorno) can ONLY be confirmed after online server validation.
 */
export function isOnlineOnlyKind(kind: OfflineDraft["kind"]): boolean {
  return ONLINE_ONLY_KINDS.includes(kind);
}

export function getDraftStorageKey(userId: string): string {
  return `agronorte_drafts_v1_${userId}`;
}

export function loadUserDrafts(storage: DraftStorageAdapter, userId: string): OfflineDraft[] {
  try {
    const raw = storage.getItem(getDraftStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineDraft[]) : [];
  } catch {
    return [];
  }
}

export function saveUserDrafts(
  storage: DraftStorageAdapter,
  userId: string,
  drafts: OfflineDraft[]
): void {
  storage.setItem(getDraftStorageKey(userId), JSON.stringify(drafts));
}

export function enqueueDraft<TPayload extends Record<string, unknown>>(
  storage: DraftStorageAdapter,
  params: {
    userId: string;
    idempotencyKey: string;
    kind: OfflineDraft["kind"];
    endpoint: string;
    payload: TPayload;
    summary: string;
    lastError?: string;
  }
): OfflineDraft<TPayload> {
  const now = new Date().toISOString();
  const drafts = loadUserDrafts(storage, params.userId);
  const existingIdx = drafts.findIndex((d) => d.idempotencyKey === params.idempotencyKey);

  const entry: OfflineDraft<TPayload> = {
    id: existingIdx >= 0 ? drafts[existingIdx].id : params.idempotencyKey,
    idempotencyKey: params.idempotencyKey,
    userId: params.userId,
    kind: params.kind,
    endpoint: params.endpoint,
    method: "POST",
    payload: params.payload,
    summary: params.summary,
    status: "pendiente_sincronizar",
    onlineOnly: isOnlineOnlyKind(params.kind),
    lastError: params.lastError ?? null,
    createdAtUtc: existingIdx >= 0 ? drafts[existingIdx].createdAtUtc : now,
    updatedAtUtc: now,
  };

  if (existingIdx >= 0) {
    drafts[existingIdx] = entry;
  } else {
    drafts.unshift(entry);
  }
  saveUserDrafts(storage, params.userId, drafts);
  return entry;
}

export function removeDraft(storage: DraftStorageAdapter, userId: string, draftId: string): OfflineDraft[] {
  const next = loadUserDrafts(storage, userId).filter((d) => d.id !== draftId);
  saveUserDrafts(storage, userId, next);
  return next;
}

export interface SyncResult {
  syncedIds: string[];
  failedIds: string[];
  skippedOnlineOnlyIds: string[];
  drafts: OfflineDraft[];
}

/**
 * Attempts to sync pending drafts to the server.
 * - Online-only drafts (release/delivery/reversal) are NEVER auto-confirmed blindly;
 *   they require explicit user confirmation online (`includeOnlineOnly: true`).
 * - Successful drafts transition to "guardado_servidor".
 * - Network failures keep "pendiente_sincronizar" so no operator data is ever lost.
 */
export async function syncPendingDrafts(
  storage: DraftStorageAdapter,
  userId: string,
  sender: (draft: OfflineDraft) => Promise<{ ok: boolean; status: number; errorMessage?: string }>,
  options: { includeOnlineOnly?: boolean; onlyDraftId?: string } = {}
): Promise<SyncResult> {
  const drafts = loadUserDrafts(storage, userId);
  const syncedIds: string[] = [];
  const failedIds: string[] = [];
  const skippedOnlineOnlyIds: string[] = [];

  for (const draft of drafts) {
    if (draft.status === "guardado_servidor") continue;
    if (options.onlyDraftId && draft.id !== options.onlyDraftId) continue;

    if (draft.onlineOnly && !options.includeOnlineOnly) {
      skippedOnlineOnlyIds.push(draft.id);
      continue;
    }

    try {
      const res = await sender(draft);
      if (res.ok) {
        draft.status = "guardado_servidor";
        draft.lastError = null;
        draft.updatedAtUtc = new Date().toISOString();
        syncedIds.push(draft.id);
      } else if (res.status >= 400 && res.status < 500) {
        draft.status = "error_validacion";
        draft.lastError = res.errorMessage ?? `Rechazado por el servidor (${res.status})`;
        draft.updatedAtUtc = new Date().toISOString();
        failedIds.push(draft.id);
      } else {
        draft.status = "pendiente_sincronizar";
        draft.lastError = res.errorMessage ?? "Error temporal del servidor. Se reintentará.";
        draft.updatedAtUtc = new Date().toISOString();
        failedIds.push(draft.id);
      }
    } catch (err) {
      draft.status = "pendiente_sincronizar";
      draft.lastError =
        err instanceof Error ? err.message : "Sin conexión con el servidor.";
      draft.updatedAtUtc = new Date().toISOString();
      failedIds.push(draft.id);
    }
  }

  saveUserDrafts(storage, userId, drafts);
  return { syncedIds, failedIds, skippedOnlineOnlyIds, drafts };
}
