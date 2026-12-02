# Contrato de Ingesta de Sensores (HTTP / Puente MQTT)

La ingesta de telemetría está desacoplada del panel operativo para permitir conectar sensores reales en fases posteriores sin acoplar hardware al MVP.

## Endpoint

- **Método y ruta:** `POST /api/sensors/ingest`
- **Autenticación:** cabecera `x-sensor-token: <SENSOR_INGEST_SHARED_TOKEN>` (en producción evolucionar a token único por dispositivo o mTLS en el broker MQTT).
- **Content-Type:** `application/json`

## Payload JSON

```json
{
  "organization_code": "AGRONORTE-DEMO",
  "device_code": "SENS-SIM-01",
  "measurement_type": "temperatura",
  "value": 25.8,
  "unit": "°C",
  "measured_at": "2026-12-02T14:30:00Z",
  "source": "automatico",
  "is_simulated": false,
  "external_event_id": "mqtt-sens-sim-01-20261202T143000Z",
  "raw_meta": {
    "broker": "mqtt-local-bridge",
    "battery_pct": 94
  }
}
```

## Reglas garantizadas por el servidor

1. **Identificación por organización y dispositivo:** resuelve `organizations(code)` y `sensor_devices(organization_id, device_code)`. Rechaza dispositivos no registrados con `404`.
2. **Deduplicación idempotente:** índice único `(organization_id, device_id, external_event_id)`. Si un puente MQTT o reintento HTTP envía el mismo `external_event_id` más de una vez, responde `200 OK` con `{"deduplicated": true}` sin duplicar filas.
3. **Detección de dato desactualizado:** cada dispositivo define `stale_after_minutes`. La consulta `/api/sensors` compara `now() - last_seen_at > stale_after_minutes` y devuelve `is_stale: true`, mostrado en la interfaz como **"Dato desactualizado"**.
4. **Separación explícita de simulación:** los dispositivos/lecturas demostrativos llevan `is_simulated = true` y nunca se confunden con sensores físicos instalados.
5. **Tiempos diferenciados:** `measured_at` registra el instante de la medición en UTC y `recorded_at` el instante de ingesta en servidor.
