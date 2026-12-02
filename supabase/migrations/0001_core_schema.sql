-- ==============================================================================
-- Migration 0001: Core traceability schema for Cooperativa Agronorte MVP
-- All timestamps stored in UTC (timestamptz). UI renders in America/Asuncion.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Organizations (multi-tenant isolation boundary)
CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'America/Asuncion',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. User profiles (linked 1:1 with Supabase Auth users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  full_name text NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'operador', 'calidad', 'consulta')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_org ON public.profiles(organization_id);

-- 3. Greenhouses (Invernaderos / Estufas)
CREATE TABLE IF NOT EXISTS public.greenhouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  location_notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT greenhouses_org_code_unique UNIQUE (organization_id, code)
);

-- 4. Sectors (Sectores dentro de cada invernadero)
CREATE TABLE IF NOT EXISTS public.sectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  greenhouse_id uuid NOT NULL REFERENCES public.greenhouses(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sectors_org_code_unique UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_sectors_greenhouse ON public.sectors(greenhouse_id);

-- 5. Genetics (Genéticas / Variedades)
CREATE TABLE IF NOT EXISTS public.genetics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  species_or_type text,
  documentary_origin text,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT genetics_org_code_unique UNIQUE (organization_id, code)
);

-- 6. Mother plants (Plantas madre / Matrizes)
CREATE TABLE IF NOT EXISTS public.mother_plants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  qr_code text NOT NULL,
  genetic_id uuid NOT NULL REFERENCES public.genetics(id) ON DELETE RESTRICT,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE RESTRICT,
  registered_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'activa' CHECK (status IN ('activa', 'en_cuarentena', 'inactiva', 'descartada')),
  notes text,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mother_plants_org_code_unique UNIQUE (organization_id, code),
  CONSTRAINT mother_plants_org_qr_unique UNIQUE (organization_id, qr_code)
);

CREATE INDEX IF NOT EXISTS idx_mother_plants_genetic ON public.mother_plants(genetic_id);
CREATE INDEX IF NOT EXISTS idx_mother_plants_sector ON public.mother_plants(sector_id);

-- 7. Immutable history of mother plant sector/status changes
CREATE TABLE IF NOT EXISTS public.mother_plant_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  mother_plant_id uuid NOT NULL REFERENCES public.mother_plants(id) ON DELETE RESTRICT,
  change_type text NOT NULL CHECK (change_type IN ('registro', 'cambio_sector', 'cambio_estado', 'actualizacion')),
  previous_sector_id uuid REFERENCES public.sectors(id) ON DELETE RESTRICT,
  new_sector_id uuid REFERENCES public.sectors(id) ON DELETE RESTRICT,
  previous_status text,
  new_status text,
  reason text,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_mother_history_mother ON public.mother_plant_history(mother_plant_id, occurred_at DESC);

-- 8. Optional operational/documentary reference limits (never replace real counts)
CREATE TABLE IF NOT EXISTS public.operational_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  scope_type text NOT NULL CHECK (scope_type IN ('organization', 'genetic', 'mother_plant')),
  genetic_id uuid REFERENCES public.genetics(id) ON DELETE RESTRICT,
  mother_plant_id uuid REFERENCES public.mother_plants(id) ON DELETE RESTRICT,
  limit_value numeric(14,2) NOT NULL CHECK (limit_value > 0),
  limit_unit text NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  source_reference text NOT NULL,
  responsible_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operational_limits_date_order CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT operational_limits_scope_target CHECK (
    (scope_type = 'organization' AND genetic_id IS NULL AND mother_plant_id IS NULL) OR
    (scope_type = 'genetic' AND genetic_id IS NOT NULL AND mother_plant_id IS NULL) OR
    (scope_type = 'mother_plant' AND mother_plant_id IS NOT NULL AND genetic_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_operational_limits_org ON public.operational_limits(organization_id, active);

-- 9. Seedling lots (Lotes de plantines: 1 mother plant per lot; genetics derived from mother)
CREATE TABLE IF NOT EXISTS public.seedling_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  qr_code text NOT NULL,
  mother_plant_id uuid NOT NULL REFERENCES public.mother_plants(id) ON DELETE RESTRICT,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE RESTRICT,
  initial_quantity integer NOT NULL CHECK (initial_quantity > 0),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  notes text,
  CONSTRAINT seedling_lots_org_code_unique UNIQUE (organization_id, code),
  CONSTRAINT seedling_lots_org_qr_unique UNIQUE (organization_id, qr_code)
);

CREATE INDEX IF NOT EXISTS idx_seedling_lots_mother ON public.seedling_lots(mother_plant_id);
CREATE INDEX IF NOT EXISTS idx_seedling_lots_org_occurred ON public.seedling_lots(organization_id, occurred_at DESC);

-- 10. Registered producers (Productores socios / destinatarios)
CREATE TABLE IF NOT EXISTS public.producers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  document_ref text,
  community_or_zone text,
  phone text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT producers_org_code_unique UNIQUE (organization_id, code)
);

-- 11. Deliveries (Expedición / Entregas)
CREATE TABLE IF NOT EXISTS public.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  qr_code text NOT NULL,
  producer_id uuid NOT NULL REFERENCES public.producers(id) ON DELETE RESTRICT,
  receipt_reference text NOT NULL,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  responsible_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'confirmada' CHECK (status IN ('confirmada', 'estornada_parcial', 'estornada_total')),
  notes text,
  idempotency_key text,
  CONSTRAINT deliveries_org_code_unique UNIQUE (organization_id, code),
  CONSTRAINT deliveries_org_qr_unique UNIQUE (organization_id, qr_code)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_deliveries_org_idempotency
  ON public.deliveries(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_deliveries_producer ON public.deliveries(producer_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_org_occurred ON public.deliveries(organization_id, occurred_at DESC);

-- 12. Delivery items (Preserves exact quantity per lot inside a multi-lot delivery)
CREATE TABLE IF NOT EXISTS public.delivery_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.seedling_lots(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_items_unique_lot UNIQUE (delivery_id, lot_id)
);

CREATE INDEX IF NOT EXISTS idx_delivery_items_lot ON public.delivery_items(lot_id);

-- 13. Immutable event-sourced lot movement ledger
CREATE TABLE IF NOT EXISTS public.lot_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.seedling_lots(id) ON DELETE RESTRICT,
  movement_type text NOT NULL CHECK (
    movement_type IN (
      'entrada',
      'liberacion',
      'descarte_evaluacion',
      'descarte_liberado',
      'entrega',
      'estorno',
      'ajuste'
    )
  ),
  quantity integer NOT NULL CHECK (quantity > 0),
  delta_en_evaluacion integer NOT NULL DEFAULT 0,
  delta_liberada_disponible integer NOT NULL DEFAULT 0,
  delta_descartada integer NOT NULL DEFAULT 0,
  delta_entregada integer NOT NULL DEFAULT 0,
  reason text,
  delivery_item_id uuid REFERENCES public.delivery_items(id) ON DELETE RESTRICT,
  reverses_movement_id uuid REFERENCES public.lot_movements(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  idempotency_key text,
  CONSTRAINT lot_movements_reconciliation_check CHECK (
    CASE
      WHEN movement_type = 'entrada' THEN
        delta_en_evaluacion = quantity AND delta_liberada_disponible = 0 AND delta_descartada = 0 AND delta_entregada = 0
      WHEN movement_type = 'liberacion' THEN
        delta_en_evaluacion = -quantity AND delta_liberada_disponible = quantity AND delta_descartada = 0 AND delta_entregada = 0
      WHEN movement_type = 'descarte_evaluacion' THEN
        delta_en_evaluacion = -quantity AND delta_liberada_disponible = 0 AND delta_descartada = quantity AND delta_entregada = 0
      WHEN movement_type = 'descarte_liberado' THEN
        delta_en_evaluacion = 0 AND delta_liberada_disponible = -quantity AND delta_descartada = quantity AND delta_entregada = 0
      WHEN movement_type = 'entrega' THEN
        delta_en_evaluacion = 0 AND delta_liberada_disponible = -quantity AND delta_descartada = 0 AND delta_entregada = quantity AND delivery_item_id IS NOT NULL
      WHEN movement_type = 'estorno' THEN
        reverses_movement_id IS NOT NULL AND reason IS NOT NULL AND length(trim(reason)) > 0
      WHEN movement_type = 'ajuste' THEN
        reason IS NOT NULL AND length(trim(reason)) > 0 AND delta_liberada_disponible = 0 AND delta_descartada = 0 AND delta_entregada = 0 AND abs(delta_en_evaluacion) = quantity
      ELSE false
    END
  )
);

CREATE INDEX IF NOT EXISTS idx_lot_movements_lot_time ON public.lot_movements(lot_id, recorded_at ASC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_movements_unique_reversal
  ON public.lot_movements(reverses_movement_id)
  WHERE reverses_movement_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_movements_org_idempotency
  ON public.lot_movements(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 14. Scheduled activities (Agenda separada de actividades efectivamente realizadas)
CREATE TABLE IF NOT EXISTS public.scheduled_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  title text NOT NULL,
  category text NOT NULL CHECK (category IN ('manejo', 'nutricion', 'inspeccion', 'medicion')),
  event_type text NOT NULL,
  greenhouse_id uuid REFERENCES public.greenhouses(id) ON DELETE RESTRICT,
  sector_id uuid REFERENCES public.sectors(id) ON DELETE RESTRICT,
  target_type text NOT NULL CHECK (target_type IN ('greenhouse', 'sector', 'mother_plant', 'lot')),
  target_id uuid NOT NULL,
  scheduled_for timestamptz NOT NULL,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'realizada', 'cancelada')),
  completed_event_id uuid,
  notes text,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_org_status ON public.scheduled_activities(organization_id, status, scheduled_for ASC);

-- 15. Immutable trace events & measurements (Actividades realizadas y mediciones)
CREATE TABLE IF NOT EXISTS public.trace_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('manejo', 'nutricion', 'inspeccion', 'medicion')),
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  greenhouse_id uuid REFERENCES public.greenhouses(id) ON DELETE RESTRICT,
  sector_id uuid REFERENCES public.sectors(id) ON DELETE RESTRICT,
  target_type text NOT NULL CHECK (target_type IN ('greenhouse', 'sector', 'mother_plant', 'lot')),
  target_id uuid NOT NULL,
  responsible_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  responsible_name text,
  measurement_value numeric(14,4),
  measurement_unit text,
  notes text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'automatico')),
  scheduled_activity_id uuid REFERENCES public.scheduled_activities(id) ON DELETE RESTRICT,
  corrects_event_id uuid REFERENCES public.trace_events(id) ON DELETE RESTRICT,
  correction_reason text,
  idempotency_key text,
  CONSTRAINT trace_events_measurement_unit_check CHECK (
    measurement_value IS NULL OR (measurement_unit IS NOT NULL AND length(trim(measurement_unit)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_trace_events_target ON public.trace_events(organization_id, target_type, target_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_trace_events_org_occurred ON public.trace_events(organization_id, occurred_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_trace_events_org_idempotency
  ON public.trace_events(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.scheduled_activities
  DROP CONSTRAINT IF EXISTS scheduled_activities_completed_event_fk;
ALTER TABLE public.scheduled_activities
  ADD CONSTRAINT scheduled_activities_completed_event_fk
  FOREIGN KEY (completed_event_id) REFERENCES public.trace_events(id) ON DELETE RESTRICT;

-- 16. Idempotency store for transactional server mutations
CREATE TABLE IF NOT EXISTS public.idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  operation text NOT NULL,
  idempotency_key text NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  response_payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT idempotency_records_unique UNIQUE (organization_id, operation, idempotency_key)
);
