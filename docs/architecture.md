# Arquitectura, Seguridad y Brechas para Producción

## 1. Separación de capas

- **`src/domain/`**: reglas de negocio puras sin dependencia de React ni Postgres (cálculo/reconciliación de saldos, límites referenciales, matriz RBAC, conversión UTC ↔ `America/Asuncion`, normalización/validación QR sin PII, serialización CSV segura contra inyección de fórmulas y gestor de borradores offline).
- **`src/lib/supabase/`**: clientes SSR/Browser con clave pública `anon` (siempre bajo RLS) y cliente privilegiado estrictamente server-side reservado para ingesta de sensores autenticada por token.
- **`src/lib/adapters/`**: adaptadores desacoplados para ingesta de sensores, visualización de cámaras (`DisabledMvpCameraAdapter`) e integraciones externas (`alerts`, `n8n`, `reports`, apagadas por defecto).
- **`supabase/migrations/`**: esquema relacional, triggers de inmutabilidad, RPCs atómicas y RLS estricta.
- **`src/app/` y `src/components/`**: Route Handlers validados con Zod e interfaz responsiva en español del Paraguay.

## 2. Seguridad y RLS (defensa en profundidad)

- **RLS obligatoria (`ENABLE` + `FORCE ROW LEVEL SECURITY`)** en las 22 tablas del esquema `public`.
- El rol `anon` no tiene ningún permiso `SELECT`/`INSERT`/`UPDATE`/`DELETE` sobre tablas de negocio.
- Las tablas críticas de trazabilidad (`mother_plants`, `seedling_lots`, `lot_movements`, `deliveries`, `delivery_items`, `trace_events`) bloquean escrituras directas desde PostgREST y obligan a pasar por las RPCs atómicas (`SECURITY DEFINER` con `SET search_path = public`), que verifican `auth.uid()`, perfil activo, pertenencia a la organización, rol autorizado y saldos bajo bloqueo `FOR UPDATE`.
- **QR seguro:** el código QR codifica únicamente `/q/<CODIGO>` sin nombres, teléfonos ni documentos; el middleware de Next.js exige sesión autenticada para abrir `/q/*`.
- **Sin claves privilegiadas en navegador ni Git:** `SUPABASE_SERVICE_ROLE_KEY` jamás lleva prefijo `NEXT_PUBLIC_` y `.env.local` está en `.gitignore`.

## 3. Estrategia para internet inestable (vivero móvil)

- Los borradores locales se persisten en `localStorage` segmentados por `userId` (`agronorte_drafts_v1_<userId>`).
- Si falla la conexión al registrar actividades o mediciones, el registro se conserva con etiqueta visible **"Pendiente de sincronizar"** y reintenta con su `idempotency_key` al recuperarse la señal, pasando a **"Guardado en el servidor"** tras confirmación HTTP 2xx.
- **Compuerta estricta en línea:** liberación, descarte, entrega y estorno (`onlineOnly: true`) jamás se dan por confirmados sin conexión; se preserva el borrador para evitar pérdida de carga, pero requieren confirmación explícita con validación online en el servidor.

## 4. Brechas conocidas para pasar a producción

1. **Gestión de usuarios e invitaciones:** en el MVP los usuarios se crean mediante script de seed/Supabase Auth; en producción agregar pantalla de administración de altas/bajas, recuperación de contraseña vía SMTP real y MFA para Administrador/Calidad.
2. **Almacenamiento binario de comprobantes/fotos:** la tabla `attachments` está creada con RLS por organización, pero falta conectar el bucket privado de Supabase Storage con URLs firmadas de corta duración (`createSignedUrl`) y validación de tamaño/MIME.
3. **Escaneo de QR con cámara integrada:** actualmente cualquier lector QR nativo del celular abre `/q/<código>` directamente y la interfaz ofrece búsqueda rápida; se puede añadir lector en vivo dentro de la web app (WebRTC/`BarcodeDetector`).
4. **Respaldos y monitoreo:** en producción configurar backups automáticos PITR de Postgres, rotación de `SENSOR_INGEST_SHARED_TOKEN` a tokens por dispositivo y alertas operacionales hacia n8n/WhatsApp una vez habilitado `INTEGRATIONS_ENABLED=true`.
5. **Endurecimiento de rate limiting y headers:** agregar rate limiting en `/api/auth/login` y `/api/sensors/ingest` y CSP estricta detrás del proxy HTTPS en producción.
