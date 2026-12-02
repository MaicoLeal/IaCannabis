# Guión de Demostración (5 Minutos) — Cooperativa Agronorte

## Preparación previa (30 segundos antes)
Confirmar que Docker (`npm run db:up`), migraciones (`npm run db:migrate`), seed (`npm run db:seed`) y la app (`npm run dev` en `http://127.0.0.1:3005`) estén activos.

---

## Minuto 1 — Ingreso, Panel y Seguridad Multi-rol
1. Abrir `http://127.0.0.1:3005/q/M-DEMO-001` sin sesión iniciada → mostrar que el QR exige autenticación y redirige a `/login`.
2. Ingresar como **Administrador** (`admin@agronorte-demo.local` / `DemoAgronorte2026!`).
3. En **Panel (`/`)**, mostrar:
   - Los 4 saldos cuantitativos reconciliados al 100% (`En evaluación`, `Liberada disponible`, `Descartada`, `Entregada`).
   - Última actualización en horario **America/Asuncion**.
   - Totales por planta madre: `M-DEMO-001` con límite referencial ficticio y `M-DEMO-002` mostrando **"Sin límite configurado"**.

## Minuto 2 — Alta de Genética, Planta Madre y Etiqueta QR
1. Ir a **Catálogos (`/catalogos`)** → mostrar invernaderos, sectores, genéticas con origen documental y productores.
2. Ir a **Plantas Madre (`/madres`)** → crear una planta madre nueva (ej. `M-DEMO-009`), mostrar su QR generado automáticamente y registrar un cambio de estado/sector con motivo obligatorio, verificando que queda asentado en el **historial inmutable**.
3. Ir a **Etiquetas QR (`/etiquetas`)** → mostrar etiquetas limpias listas para impresión sin ningún dato personal.

## Minuto 3 — Actividades, Mediciones y Conexión Inestable
1. Ir a **Actividades (`/actividades`)** → mostrar la separación entre **Agenda Programada** (cumplir una tarea con 1 clic) y **Actividades Realizadas / Mediciones**.
2. Registrar una medición (ej. `pH`, valor `6.2`, unidad `pH`) eligiendo una hora de evento anterior para demostrar la diferencia entre **Fecha/Hora Evento** y **Fecha/Hora Registro**.
3. (Opcional con DevTools → Network → Offline): intentar guardar una actividad sin internet → mostrar el rótulo **"Pendiente de sincronizar"**; volver a Online → sincroniza y pasa a **"Guardado en el servidor"**.

## Minuto 4 — Lotes, Calidad (Liberación/Descarte) y Expedición Multi-lote
1. Ir a **Lotes y Calidad (`/lotes`)** → crear un lote vinculado a `M-DEMO-001` (notar que la genética se hereda automáticamente de la madre).
2. Liberar una parte del lote y descartar otra con motivo obligatorio; mostrar el botón **Estornar** que revierte con motivo sin borrar el registro original.
3. Ir a **Entregas (`/entregas`)** → registrar una entrega a `PROD-DEMO-01` incluyendo **dos lotes en la misma operación** con cantidades distintas y referencia de comprobante. Intentar exceder el saldo disponible para mostrar el bloqueo del servidor.

## Minuto 5 — Trazabilidad Bidireccional, CSV y Preparación para Expansión
1. Ir a **Buscar QR (`/trazabilidad`)**:
   - Abrir la entrega recién creada → probar el camino inverso: **Entrega → cada Lote y cantidad → Planta Madre → Genética → Eventos**.
   - Hacer clic en la Planta Madre → probar el camino directo: **Planta Madre → todos sus Lotes → todas las Entregas alcanzadas**.
2. Descargar el **extracto CSV** filtrado por lote o estado.
3. Abrir **Sensores / Cámaras (`/sensores`)** → mostrar `SENS-SIM-01` (**SIMULADO**), `SENS-SIM-02` (**Dato desactualizado**), la cámara sin IP/stream y las integraciones (`n8n`, alertas, reportes) apagadas por configuración.
