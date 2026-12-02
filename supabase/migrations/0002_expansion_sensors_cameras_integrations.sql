-- ==============================================================================
-- Migration 0002: Expansion foundations (Sensors, Cameras, Attachments, Alerts/Integrations)
-- Designed to support future hardware & automations without blocking the MVP.
-- ==============================================================================

-- 1. Sensor devices (registered per sector, explicitly marking simulated devices)
CREATE TABLE IF NOT EXISTS public.sensor_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  device_code text NOT NULL,
  name text NOT NULL,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE RESTRICT,
  measurement_type text NOT NULL,
  unit text NOT NULL,
  status text NOT NULL DEFAULT 'activo' CHECK (status IN ('activo', 'inactivo', 'mantenimiento', 'sin_senal')),
  is_simulated boolean NOT NULL DEFAULT false,
  stale_after_minutes integer NOT NULL DEFAULT 60 CHECK (stale_after_minutes > 0),
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sensor_devices_org_code_unique UNIQUE (organization_id, device_code)
);

CREATE INDEX IF NOT EXISTS idx_sensor_devices_sector ON public.sensor_devices(sector_id);

-- 2. Sensor readings (separated ingestion log with deduplication & manual/automatic origin)
CREATE TABLE IF NOT EXISTS public.sensor_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL REFERENCES public.sensor_devices(id) ON DELETE RESTRICT,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE RESTRICT,
  measurement_type text NOT NULL,
  value numeric(14,4) NOT NULL,
  unit text NOT NULL,
  measured_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('manual', 'automatico')),
  is_simulated boolean NOT NULL DEFAULT false,
  external_event_id text,
  raw_meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_sensor_readings_device_time
  ON public.sensor_readings(device_id, measured_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sensor_readings_dedup
  ON public.sensor_readings(organization_id, device_id, external_event_id)
  WHERE external_event_id IS NOT NULL;

-- 3. Cameras (catalog only - NEVER stores IP addresses, stream URLs, or credentials)
CREATE TABLE IF NOT EXISTS public.cameras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'inactiva' CHECK (status IN ('activa', 'inactiva', 'mantenimiento', 'sin_conexion')),
  last_checked_at timestamptz,
  adapter_type text NOT NULL DEFAULT 'disabled_mvp',
  external_ref text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cameras_org_code_unique UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_cameras_sector ON public.cameras(sector_id);

-- 4. Private attachments metadata (receipts/photos stored in private bucket, RLS-gated)
CREATE TABLE IF NOT EXISTS public.attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  entity_type text NOT NULL CHECK (entity_type IN ('mother_plant', 'lot', 'delivery', 'trace_event', 'genetic')),
  entity_id uuid NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  storage_path text NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attachments_entity ON public.attachments(organization_id, entity_type, entity_id);

-- 5. Integration extension points (disabled by default; no outbound calls without explicit opt-in)
CREATE TABLE IF NOT EXISTS public.integration_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  integration_type text NOT NULL CHECK (integration_type IN ('alerts', 'n8n', 'reports')),
  enabled boolean NOT NULL DEFAULT false,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT integration_configs_org_type_unique UNIQUE (organization_id, integration_type)
);

-- 6. Alert events (extension point for threshold/stale sensor/limit alerts)
CREATE TABLE IF NOT EXISTS public.alert_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  alert_type text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  title text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta', 'reconocida', 'resuelta')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alert_events_org_status ON public.alert_events(organization_id, status, created_at DESC);
