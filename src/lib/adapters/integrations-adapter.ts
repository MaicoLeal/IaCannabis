/**
 * Extension point for external integrations (Alerts, n8n, Scheduled Reports).
 * Disabled by default via INTEGRATIONS_ENABLED=false so the MVP never sends
 * outbound traffic or shares data with third parties without explicit authorization.
 */

export interface OutboundIntegrationEvent {
  organizationId: string;
  integrationType: "alerts" | "n8n" | "reports";
  eventName: string;
  occurredAtUtc: string;
  payload: Record<string, unknown>;
}

export interface IntegrationDispatchResult {
  dispatched: boolean;
  reason: string;
}

export function isGlobalIntegrationsEnabled(): boolean {
  return process.env.INTEGRATIONS_ENABLED === "true";
}

export async function dispatchIntegrationEvent(
  event: OutboundIntegrationEvent,
  orgConfigEnabled: boolean
): Promise<IntegrationDispatchResult> {
  if (!isGlobalIntegrationsEnabled()) {
    return {
      dispatched: false,
      reason: "Integraciones externas desactivadas globalmente (INTEGRATIONS_ENABLED=false).",
    };
  }

  if (!orgConfigEnabled) {
    return {
      dispatched: false,
      reason: `Integración '${event.integrationType}' desactivada para la organización.`,
    };
  }

  // Extension hook: intentionally no automatic external HTTP call in MVP
  return {
    dispatched: false,
    reason: "Punto de extensión listo; envío externo reservado para habilitación en producción.",
  };
}
