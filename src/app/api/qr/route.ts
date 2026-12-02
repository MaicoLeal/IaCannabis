import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import { jsonError } from "@/lib/http";
import { buildQrPayloadUrl, isValidTraceCode, normalizeTraceCode } from "@/domain/qr";

export async function GET(request: Request) {
  const ctx = await getAuthenticatedContext(request);
  if (!ctx) return jsonError("Debe iniciar sesión.", 401, "UNAUTHENTICATED");

  const { searchParams } = new URL(request.url);
  const raw = searchParams.get("code") ?? "";
  const code = normalizeTraceCode(raw);

  if (!isValidTraceCode(code)) {
    return jsonError("Código QR inválido.", 400);
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://127.0.0.1:3005";
  const payloadUrl = buildQrPayloadUrl(baseUrl, code);

  const svg = await QRCode.toString(payloadUrl, {
    type: "svg",
    margin: 1,
    width: 180,
    errorCorrectionLevel: "M",
  });

  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    },
  });
}
