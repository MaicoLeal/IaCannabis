# Modelo de Datos — Cooperativa Agronorte (MVP)

Todas las tablas de negocio están vinculadas a `organizations(id)` con claves foráneas `ON DELETE RESTRICT`, códigos únicos por organización (`UNIQUE (organization_id, code)`) y políticas RLS obligatorias (`ENABLE` + `FORCE ROW LEVEL SECURITY`).

## Diagrama Entidad-Relación

```mermaid
erDiagram
    organizations ||--o{ profiles : "tiene"
    organizations ||--o{ greenhouses : "posee"
    greenhouses ||--o{ sectors : "contiene"
    organizations ||--o{ genetics : "registra"
    genetics ||--o{ mother_plants : "origina"
    sectors ||--o{ mother_plants : "ubica"
    mother_plants ||--o{ mother_plant_history : "historial_inmutable"
    mother_plants ||--o{ seedling_lots : "genera_1_madre_por_lote"
    sectors ||--o{ seedling_lots : "ubica"
    seedling_lots ||--o{ lot_movements : "saldos_por_eventos"
    organizations ||--o{ producers : "registra"
    producers ||--o{ deliveries : "recibe"
    deliveries ||--o{ delivery_items : "detalla"
    seedling_lots ||--o{ delivery_items : "entrega_parcial_o_total"
    delivery_items ||--o{ lot_movements : "descuenta_liberado"
    organizations ||--o{ operational_limits : "limites_opcionales"
    organizations ||--o{ scheduled_activities : "agenda"
    scheduled_activities ||--o| trace_events : "cumplimiento"
    organizations ||--o{ trace_events : "eventos_inmutables"
    sectors ||--o{ sensor_devices : "monitorea"
    sensor_devices ||--o{ sensor_readings : "ingesta_deduplicada"
    sectors ||--o{ cameras : "catalogo_sin_ip"
    organizations ||--o{ integration_configs : "flags_desactivados"
```

## Decisiones clave del esquema

1. **Herencia única de genética en lotes:** `seedling_lots` referencia únicamente `mother_plant_id` (sin duplicar `genetic_id`). La genética se deriva siempre desde `mother_plants -> genetics`, evitando inconsistencias.
2. **Inmutabilidad por trigger:** `lot_movements`, `trace_events` y `mother_plant_history` bloquean `UPDATE` y `DELETE` a nivel de motor Postgres (`prevent_immutable_modification`). Cualquier corrección o reversión se agrega como un nuevo registro enlazado (`reverses_movement_id` / `corrects_event_id`).
3. **Separación de horarios:** Cada evento, movimiento, entrega y medición almacena `occurred_at` (cuándo ocurrió realmente en el vivero) y `recorded_at` (cuándo se guardó en Postgres), ambos en UTC (`timestamptz`).
4. **Cero secretos de cámaras:** La tabla `cameras` guarda únicamente código, nombre, sector, estado, última verificación y referencia lógica del adaptador. No existen columnas para IP, URL RTSP ni contraseñas.
5. **Vista `lot_balances_v`:** Configurada con `security_invoker = true` para heredar siempre la RLS del usuario autenticado y calcular los 4 estados cuantitativos más la bandera `is_reconciled`.
