# IAcannabis — MVP de Trazabilidad de Vivero (Cooperativa Agronorte, Paraguay)

Sistema web responsivo (Next.js + TypeScript + Supabase Postgres/Auth/RLS) para responder con evidencia auditable:

> **¿De qué genética y planta madre vino cada lote de plantines, qué eventos/mediciones se registraron y a quién se entregaron las mudas?**

Interfaz en **español del Paraguai**, pensada para celular y conexión inestable. Todos los horarios se almacenan en **UTC** (`timestamptz`) y se presentan en **America/Asuncion**, manteniendo diferenciada la fecha/hora del evento (`occurred_at`) de la fecha/hora de registro (`recorded_at`).

---

## 1. Requisitos previos (100% local, sin cuenta en producción)

- **Node.js 22+** y **npm**
- **Docker** (para levantar el stack local de Supabase: Postgres 17 + GoTrue Auth + PostgREST + Kong)
- **Git**

---

## 2. Base Operacional Limpia vs. Base Local Separada para Reunión

La **base operacional** (`docker-compose.yml`, puertos `54321`/`54322`, `.env.local`) se mantiene **sin datos ficticios**.
Para demostraciones o reuniones se usa una **base local separada** (`docker-compose.reunion.yml`, puertos `54331`/`54332`, `.env.reunion.local`).

### A. Entorno operacional local (sin datos ficticios)

```bash
cp .env.example .env.local
npm install
npm run db:up
npm run db:migrate

# Crear únicamente la organización y el primer Administrador (sin datos ficticios):
# OPERATIONAL_ADMIN_EMAIL=... OPERATIONAL_ADMIN_PASSWORD=... npm run db:bootstrap-org

npm run dev   # http://127.0.0.1:3005
```

### B. Entorno local separado para reunión / demostración y pruebas E2E

```bash
cp .env.reunion.example .env.reunion.local
npm run reunion:up
npm run reunion:migrate
npm run reunion:seed
npm run reunion:dev   # http://127.0.0.1:3007
```

> **Windows PowerShell:** si la política de ejecución bloquea `npm.ps1`, ejecutá `npm.cmd` (por ejemplo, `npm.cmd run reunion:dev`).
> **Seguridad de acceso:** la pantalla de login nunca muestra ni autocompleta contraseñas, y la pantalla de integraciones nunca muestra sensores simulados como si fueran equipos instalados.

### Comandos útiles

| Comando | Descripción |
| --- | --- |
| `npm run db:up` / `npm run db:migrate` | Levanta y migra la **base operacional limpia** (`54321`/`54322`, sin seed ficticio) |
| `npm run db:bootstrap-org` | Crea organización + primer admin real usando variables `OPERATIONAL_ADMIN_*` |
| `npm run reunion:up` | Levanta el stack Supabase local **separado de reunión** (`54331`/`54332`) |
| `npm run reunion:migrate` | Aplica las 5 migraciones en la base separada de reunión |
| `npm run reunion:seed` | Carga datos ficticios exclusivamente en la base separada de reunión (bloqueado en operacional) |
| `npm run reunion:dev` | Inicia la app apuntando a la base de reunión en `http://127.0.0.1:3007` |
| `npm run lint` / `npm run typecheck` | Ejecuta ESLint y `tsc --noEmit` |
| `npm test` | Ejecuta pruebas unitarias y E2E contra la base separada de pruebas/reunión |
| `npm run build` | Compila el build de producción de Next.js |

---

## 3. Perfiles de acceso (RBAC + RLS)

El sistema implementa cuatro perfiles forzados por RLS y RPC en Postgres (`admin`, `operador`, `calidad`, `consulta`):

- **Administrador (`admin`)**: catálogos, plantas madre, límites, retención, liberación, descarte, estorno, entregas, recepción y consulta.
- **Operador (`operador`)**: actividades/mediciones, creación de lotes, entregas y confirmación de recepción. **No puede** liberar, descartar, retener ni estornar lotes.
- **Calidad (`calidad`)**: inspecciones, retención/levantamiento de retención, liberación, descarte, estorno y recepción. **No puede** despachar entregas.
- **Consulta (`consulta`)**: solo lectura (panel, trazabilidad bidireccional, etiquetas QR, CSV).

*(Las cuentas ficticias de reunión existen únicamente en la base separada `.env.reunion.local` generada con `npm run reunion:seed` y nunca se exhiben en la interfaz de login.)*

---

## 4. Qué está implementado vs. simulado vs. fase posterior

### Implementado y funcional (con persistencia real, RLS y pruebas)
- Catálogos por organización: invernaderos, sectores, genéticas (con origen documental opcional), productores y límites referenciales opcionales (muestra **"Sin límite configurado"** cuando no existe configuración; nunca reemplaza el conteo real).
- Plantas madre con código único, QR sin datos personales (requiere autenticación al abrir `/q/<código>`) e historial inmutable de cambios de sector y estado.
- Actividades programadas separadas de actividades efectivamente realizadas y mediciones (`manejo`, `nutricion`, `inspeccion`, `medicion` con valor y unidad; `occurred_at` distinto de `recorded_at`).
- Lotes de plantines: 1 planta madre por lote, genética heredada automáticamente de la madre, totales por madre/período/estado.
- Saldos movidos únicamente por eventos inmutables (`en_evaluacion`, `liberada_disponible`, `descartada`, `entregada`), reconciliación garantizada, transacciones atómicas con bloqueo `FOR UPDATE` contra entregas concurrentes, bloqueo de saldos negativos/excesos y clave de idempotencia contra doble clic.
- Estornos explícitos con motivo, autor y horario preservando el movimiento original (triggers bloquean `UPDATE`/`DELETE` en tablas de trazabilidad).
- Expedición con entregas parciales y múltiples lotes en una misma operación (conservando la cantidad de cada lote), productor, comprobante y responsable.
- Búsqueda bidireccional (madre → entregas y entrega → lotes → madre → genética), etiquetas QR imprimibles y extracto CSV filtrado.
- Manejo de internet inestable con borradores locales por operador (**"Pendiente de sincronizar"** vs. **"Guardado en el servidor"**) y bloqueo offline para liberación, entrega y estorno.
- RBAC + RLS de Supabase por organización y rol en todas las tablas.

### Simulado (explícitamente marcado en BD y UI)
- Dispositivos sensores de demostración (`SENS-SIM-01` actualizado y `SENS-SIM-02` desactualizado) y botón de lectura simulada en `/sensores`, marcados con `is_simulated = true` y etiqueta **SIMULADO (DEMO)**. No se inventan equipos instalados.

### Reservado para fase posterior (con contrato y puntos de extensión listos)
- Adaptador de ingesta MQTT/HTTP hacia hardware real de sensores (endpoint `/api/sensors/ingest` listo y documentado en [docs/sensor-ingestion-contract.md](docs/sensor-ingestion-contract.md)).
- Visualización de video de cámaras vía proxy autenticado (`CameraViewerAdapter` desactivado en el MVP; sin IP, streams ni credenciales almacenadas).
- Alertas automáticas, webhooks n8n y reportes programados (`INTEGRATIONS_ENABLED=false` por defecto).
- Almacenamiento binario de adjuntos/comprobantes en bucket privado de Supabase Storage (tabla de metadatos privada con RLS ya creada).

---

## 5. Documentación técnica

- [docs/data-model.md](docs/data-model.md) — Diagrama ER (Mermaid) y modelo de datos multi-organización.
- [docs/movement-rules.md](docs/movement-rules.md) — Reglas de saldos por eventos, reconciliación, concurrencia e idempotencia.
- [docs/architecture.md](docs/architecture.md) — Decisiones de arquitectura, seguridad/RLS, estrategia offline y brechas de producción.
- [docs/sensor-ingestion-contract.md](docs/sensor-ingestion-contract.md) — Contrato HTTP/MQTT de sensores con deduplicación y detección de datos desactualizados.
- [docs/demo-script.md](docs/demo-script.md) — Guión de demostración de 5 minutos.
