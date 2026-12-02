import React from "react";
import { TraceabilityClient } from "@/components/TraceabilityClient";

export default async function QrLookupPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <TraceabilityClient initialCode={decodeURIComponent(code)} />;
}
