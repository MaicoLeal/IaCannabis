# Cooperativa Agronorte — MVP de Trazabilidad de Vivero (Paraguay)

Sistema web responsivo (Next.js + TypeScript + Supabase Postgres/Auth/RLS) para responder con evidencia auditable:

> **¿De qué genética y planta madre vino cada lote de plantines, qué eventos/mediciones se registraron y a quién se entregaron las mudas?**

Interfaz en **español del Paraguai**, pensada para celular y conexión inestable. Todos los horarios se almacenan en **UTC** (`timestamptz`) y se presentan en **America/Asuncion**, manteniendo diferenciada la fecha/hora del evento (`occurred_at`) de la fecha/hora de registro (`recorded_at`).

---

## 1. Requisitos previos (100% local, sin cuenta en producción)

- **Node.js 22+** y **npm**
- **Docker** (para levantar el stack local de Supabase: Postgres 17 + GoTrue Auth + PostgREST + Kong)
- **Git**

---

## 2. Instalación y ejecución local

```bash
# 1. Copiar variables de entorno locales (valores ficticios de demostración)
cp .env.example .env.local

# 2. Instalar dependencias
npm install

# 3. Levantar Supabase local (Postgres en 54322, Kong API/Auth en 54321)
npm run db:up

# 4. Aplicar migraciones SQL versionadas (tablas, inmutabilidad, RPCs atómicas y RLS)
npm run db:migrate

# 5. Cargar datos ficticios de demostración (2 organizaciones y 5 usuarios demo)
npm run db:seed

# 6. Iniciar la aplicación Next.js en http://127.0.0.1:3005
npm run dev
```

> **Windows PowerShell:** si la política de ejecución bloquea `npm.ps1`, ejecutá `npm.cmd` (por ejemplo, `npm.cmd run dev`).

### Comandos útiles

| Comando | Descripción |
| --- | --- |
| `npm run db:up` | Inicia Postgres 17 + Supabase Auth (GoTrue) + PostgREST + Kong en Docker |
| `npm run db:down` | Detiene los contenedores locales sin borrar datos |
| `npm run db:reset` | Reinicia la base local desde cero (borra volumen local) |
| `npm run db:migrate` | Aplica migraciones pendientes en `supabase/migrations/` |
| `npm run db:seed` | Crea usuarios ficticios en Auth y carga datos demo idempotentes |
| `npm run dev` | Inicia el servidor de desarrollo en `http://127.0.0.1:3005` |
| `npm run lint` | Ejecuta ESLint |
| `npm run typecheck` | Ejecuta `tsc --noEmit` |
| `npm test` | Ejecuta pruebas unitarias y pruebas E2E contra Postgres/Auth/RLS reales |
| `npm run build` | Compila el build de producción de Next.js |

---

## 3. Cuentas de demostración local (datos ficticios)

> **Importante:** estas credenciales existen únicamente en el seed local de demostración. Nunca reutilizar en producción.

| Organización | Perfil | Correo | Contraseña |
| --- | --- | --- | --- |
| `AGRONORTE-DEMO` | **Administrador** | `admin@agronorte-demo.local` | `DemoAgronorte2026!` |
| `AGRONORTE-DEMO` | **Operador** | `operador@agronorte-demo.local` | `DemoAgronorte2026!` |
| `AGRONORTE-DEMO` | **Calidad** | `calidad@agronorte-demo.local` | `DemoAgronorte2026!` |
| `AGRONORTE-DEMO` | **Consulta** | `consulta@agronorte-demo.local` | `DemoAgronorte2026!` |
| `SUR-DEMO` *(aislamiento)* | **Administrador Org B** | `admin@sur-demo.local` | `DemoSur2026!` |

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
