import { NextResponse } from "next/server";

export function jsonError(message: string, status = 400, code?: string) {
  return NextResponse.json({ error: message, code: code ?? null }, { status });
}

/**
 * Maps Postgres/PostgREST RPC error prefixes into clean HTTP status codes
 * and user-friendly Paraguayan Spanish messages.
 */
export function mapDbErrorToResponse(err: { message?: string; code?: string } | null | undefined) {
  const msg = err?.message ?? "Error inesperado en el servidor.";

  if (msg.includes("UNAUTHENTICATED")) {
    return jsonError(msg.replace(/^.*UNAUTHENTICATED:\s*/, ""), 401, "UNAUTHENTICATED");
  }
  if (msg.includes("FORBIDDEN_ROLE") || err?.code === "42501") {
    return jsonError(
      msg.includes("FORBIDDEN_ROLE:")
        ? msg.replace(/^.*FORBIDDEN_ROLE:\s*/, "")
        : "Tu perfil no tiene permiso para ejecutar esta operación.",
      403,
      "FORBIDDEN"
    );
  }
  if (msg.includes("NOT_FOUND")) {
    return jsonError(msg.replace(/^.*NOT_FOUND:\s*/, ""), 404, "NOT_FOUND");
  }
  if (
    msg.includes("INSUFFICIENT_") ||
    msg.includes("NEGATIVE_BALANCE") ||
    msg.includes("ALREADY_REVERSED") ||
    msg.includes("ALREADY_RECEIVED") ||
    msg.includes("LOT_RETAINED") ||
    msg.includes("DUPLICATE_LOT") ||
    msg.includes("IMMUTABLE_RECORD") ||
    err?.code === "23505"
  ) {
    const clean =
      err?.code === "23505"
        ? "Ya existe un registro con ese código o identificador único en la organización."
        : msg.replace(/^.*(INSUFFICIENT_\w+|NEGATIVE_BALANCE\w*|ALREADY_REVERSED|ALREADY_RECEIVED|LOT_RETAINED|DUPLICATE_LOT\w*|IMMUTABLE_RECORD):\s*/, "");
    return jsonError(clean, 409, "CONFLICT");
  }
  if (
    msg.includes("INVALID_") ||
    msg.includes("REASON_REQUIRED") ||
    msg.includes("DISCREPANCY_REASON_REQUIRED") ||
    msg.includes("RECEIVED_EXCEEDS_DISPATCHED") ||
    msg.includes("IDEMPOTENCY_KEY_REQUIRED") ||
    msg.includes("NO_CHANGE")
  ) {
    return jsonError(msg.replace(/^.*[A-Z_]+:\s*/, ""), 400, "VALIDATION_ERROR");
  }

  return jsonError(msg, 500, "INTERNAL_ERROR");
}
