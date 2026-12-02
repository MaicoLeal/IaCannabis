"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { OfflineDraft } from "@/domain/types";
import {
  enqueueDraft,
  isOnlineOnlyKind,
  loadUserDrafts,
  removeDraft,
  syncPendingDrafts,
} from "@/domain/offline-drafts";

interface SubmitResult<T = unknown> {
  status: "guardado_servidor" | "pendiente_sincronizar" | "error_validacion";
  data?: T;
  error?: string;
  draft?: OfflineDraft;
}

interface OfflineDraftContextValue {
  isOnline: boolean;
  drafts: OfflineDraft[];
  pendingCount: number;
  syncing: boolean;
  submitMutation: <T = unknown>(params: {
    kind: OfflineDraft["kind"];
    endpoint: string;
    payload: Record<string, unknown>;
    summary: string;
    idempotencyKey?: string;
  }) => Promise<SubmitResult<T>>;
  syncAllAuto: () => Promise<void>;
  confirmSingleDraftOnline: (draftId: string) => Promise<void>;
  discardDraft: (draftId: string) => void;
}

const OfflineDraftContext = createContext<OfflineDraftContextValue | null>(null);

export function OfflineDraftProvider({
  userId,
  children,
}: {
  userId: string;
  children: React.ReactNode;
}) {
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [drafts, setDrafts] = useState<OfflineDraft[]>([]);
  const [syncing, setSyncing] = useState<boolean>(false);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    if (typeof window !== "undefined" && userId) {
      setDrafts(loadUserDrafts(window.localStorage, userId));
    }
  }, [userId]);

  const sendDraftToServer = useCallback(async (draft: OfflineDraft) => {
    const res = await fetch(draft.endpoint, {
      method: draft.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft.payload),
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    let msg = `Error del servidor (${res.status})`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      // ignore json parse failure
    }
    return { ok: false, status: res.status, errorMessage: msg };
  }, []);

  const syncAllAuto = useCallback(async () => {
    if (typeof window === "undefined" || !userId || !navigator.onLine) return;
    setSyncing(true);
    try {
      const result = await syncPendingDrafts(window.localStorage, userId, sendDraftToServer, {
        includeOnlineOnly: false,
      });
      setDrafts(result.drafts);
    } finally {
      setSyncing(false);
    }
  }, [userId, sendDraftToServer]);

  const confirmSingleDraftOnline = useCallback(
    async (draftId: string) => {
      if (typeof window === "undefined" || !userId || !navigator.onLine) return;
      setSyncing(true);
      try {
        const result = await syncPendingDrafts(window.localStorage, userId, sendDraftToServer, {
          includeOnlineOnly: true,
          onlyDraftId: draftId,
        });
        setDrafts(result.drafts);
      } finally {
        setSyncing(false);
      }
    },
    [userId, sendDraftToServer]
  );

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void syncAllAuto();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [syncAllAuto]);

  const submitMutation = useCallback(
    async <T = unknown,>(params: {
      kind: OfflineDraft["kind"];
      endpoint: string;
      payload: Record<string, unknown>;
      summary: string;
      idempotencyKey?: string;
    }): Promise<SubmitResult<T>> => {
      const key =
        params.idempotencyKey ??
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

      const payloadWithKey = {
        ...params.payload,
        idempotency_key: key,
      };

      const onlineOnly = isOnlineOnlyKind(params.kind);

      // If browser reports offline, save local draft immediately and NEVER confirm online-only operations
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const draft = enqueueDraft(window.localStorage, {
          userId,
          idempotencyKey: key,
          kind: params.kind,
          endpoint: params.endpoint,
          payload: payloadWithKey,
          summary: params.summary,
          lastError: onlineOnly
            ? "Sin conexión: liberación, entrega y estorno solo se confirman en línea. Borrador conservado."
            : "Sin conexión: guardado localmente como Pendiente de sincronizar.",
        });
        setDrafts(loadUserDrafts(window.localStorage, userId));
        return {
          status: "pendiente_sincronizar",
          draft,
          error: draft.lastError ?? undefined,
        };
      }

      try {
        const res = await fetch(params.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payloadWithKey),
        });

        const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string };

        if (res.ok) {
          return { status: "guardado_servidor", data: body.data };
        }

        if (res.status >= 400 && res.status < 500) {
          return {
            status: "error_validacion",
            error: body.error ?? `El servidor rechazó la operación (${res.status}).`,
          };
        }

        // 5xx server issue: preserve draft locally
        const draft = enqueueDraft(window.localStorage, {
          userId,
          idempotencyKey: key,
          kind: params.kind,
          endpoint: params.endpoint,
          payload: payloadWithKey,
          summary: params.summary,
          lastError: body.error ?? "Error temporal del servidor. Borrador conservado localmente.",
        });
        setDrafts(loadUserDrafts(window.localStorage, userId));
        return {
          status: "pendiente_sincronizar",
          draft,
          error: draft.lastError ?? undefined,
        };
      } catch {
        // Network failure: preserve operator draft locally
        const draft = enqueueDraft(window.localStorage, {
          userId,
          idempotencyKey: key,
          kind: params.kind,
          endpoint: params.endpoint,
          payload: payloadWithKey,
          summary: params.summary,
          lastError: onlineOnly
            ? "Fallo de conexión: borrador conservado. Debe reconfirmar en línea en el servidor."
            : "Fallo de conexión: borrador conservado como Pendiente de sincronizar.",
        });
        setDrafts(loadUserDrafts(window.localStorage, userId));
        return {
          status: "pendiente_sincronizar",
          draft,
          error: draft.lastError ?? undefined,
        };
      }
    },
    [userId]
  );

  const discardDraft = useCallback(
    (draftId: string) => {
      if (typeof window === "undefined" || !userId) return;
      setDrafts(removeDraft(window.localStorage, userId, draftId));
    },
    [userId]
  );

  const pendingCount = drafts.filter((d) => d.status !== "guardado_servidor").length;

  return (
    <OfflineDraftContext.Provider
      value={{
        isOnline,
        drafts,
        pendingCount,
        syncing,
        submitMutation,
        syncAllAuto,
        confirmSingleDraftOnline,
        discardDraft,
      }}
    >
      {children}
    </OfflineDraftContext.Provider>
  );
}

export function useOfflineDrafts() {
  const ctx = useContext(OfflineDraftContext);
  if (!ctx) {
    throw new Error("useOfflineDrafts must be used inside OfflineDraftProvider");
  }
  return ctx;
}
