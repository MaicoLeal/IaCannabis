-- ==============================================================================
-- Migration 0005: Lot Retention Control & Dispatched vs. Received Control
-- 1. Retained lots CANNOT be dispatched even with liberada_disponible > 0.
-- 2. Dispatched (expedido) is distinct from Received (recibido); supports
--    partial reception and requires an explicit discrepancy reason.
-- ==============================================================================

-- 1. Lot retention fields & immutable retention audit log
ALTER TABLE public.seedling_lots
  ADD COLUMN IF NOT EXISTS is_retained boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retention_reason text,
  ADD COLUMN IF NOT EXISTS retained_at timestamptz,
  ADD COLUMN IF NOT EXISTS retained_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS public.lot_retention_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.seedling_lots(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('retener', 'levantar_retencion')),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_lot_retention_events_lot
  ON public.lot_retention_events(lot_id, occurred_at DESC);

DROP TRIGGER IF EXISTS trg_immutable_lot_retention_events ON public.lot_retention_events;
CREATE TRIGGER trg_immutable_lot_retention_events
  BEFORE UPDATE OR DELETE ON public.lot_retention_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

-- 2. Delivery reception fields & immutable receipt audit log
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS receipt_status text NOT NULL DEFAULT 'pendiente_recepcion'
    CHECK (receipt_status IN ('pendiente_recepcion', 'recibida_completa', 'recibida_parcial')),
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS received_recorded_at timestamptz,
  ADD COLUMN IF NOT EXISTS received_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS receipt_notes text;

ALTER TABLE public.delivery_items
  ADD COLUMN IF NOT EXISTS received_quantity integer
    CHECK (received_quantity IS NULL OR (received_quantity >= 0 AND received_quantity <= quantity)),
  ADD COLUMN IF NOT EXISTS discrepancy_quantity integer
    GENERATED ALWAYS AS (
      CASE WHEN received_quantity IS NULL THEN NULL ELSE quantity - received_quantity END
    ) STORED,
  ADD COLUMN IF NOT EXISTS discrepancy_reason text,
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS received_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.delivery_items
  DROP CONSTRAINT IF EXISTS delivery_items_discrepancy_reason_required;
ALTER TABLE public.delivery_items
  ADD CONSTRAINT delivery_items_discrepancy_reason_required CHECK (
    received_quantity IS NULL
    OR received_quantity = quantity
    OR (discrepancy_reason IS NOT NULL AND length(trim(discrepancy_reason)) > 0)
  );

CREATE TABLE IF NOT EXISTS public.delivery_receipt_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE RESTRICT,
  delivery_item_id uuid NOT NULL REFERENCES public.delivery_items(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL REFERENCES public.seedling_lots(id) ON DELETE RESTRICT,
  dispatched_quantity integer NOT NULL CHECK (dispatched_quantity > 0),
  received_quantity integer NOT NULL CHECK (received_quantity >= 0 AND received_quantity <= dispatched_quantity),
  discrepancy_quantity integer NOT NULL CHECK (discrepancy_quantity = dispatched_quantity - received_quantity),
  discrepancy_reason text,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  idempotency_key text,
  CONSTRAINT delivery_receipt_events_reason_check CHECK (
    discrepancy_quantity = 0 OR (discrepancy_reason IS NOT NULL AND length(trim(discrepancy_reason)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_delivery_receipt_events_lot
  ON public.delivery_receipt_events(lot_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_receipt_events_delivery
  ON public.delivery_receipt_events(delivery_id, occurred_at DESC);

DROP TRIGGER IF EXISTS trg_immutable_delivery_receipt_events ON public.delivery_receipt_events;
CREATE TRIGGER trg_immutable_delivery_receipt_events
  BEFORE UPDATE OR DELETE ON public.delivery_receipt_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

-- 3. RLS on new audit tables (SELECT org-scoped; writes strictly via RPC)
REVOKE ALL ON public.lot_retention_events, public.delivery_receipt_events FROM anon;
GRANT SELECT ON public.lot_retention_events, public.delivery_receipt_events TO authenticated;

ALTER TABLE public.lot_retention_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lot_retention_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lot_retention_events_select_org ON public.lot_retention_events;
CREATE POLICY lot_retention_events_select_org ON public.lot_retention_events
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

ALTER TABLE public.delivery_receipt_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_receipt_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS delivery_receipt_events_select_org ON public.delivery_receipt_events;
CREATE POLICY delivery_receipt_events_select_org ON public.delivery_receipt_events
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

-- 4. Extend lot_balances_v cleanly (preserving exact order of existing columns!)
CREATE OR REPLACE VIEW public.lot_balances_v
WITH (security_invoker = true) AS
SELECT
  l.id AS lot_id,
  l.organization_id,
  l.code AS lot_code,
  l.qr_code AS lot_qr_code,
  l.mother_plant_id,
  mp.code AS mother_plant_code,
  mp.qr_code AS mother_plant_qr_code,
  mp.status AS mother_plant_status,
  mp.genetic_id,
  g.code AS genetic_code,
  g.name AS genetic_name,
  g.documentary_origin AS genetic_documentary_origin,
  l.sector_id,
  s.code AS sector_code,
  s.name AS sector_name,
  gh.id AS greenhouse_id,
  gh.code AS greenhouse_code,
  gh.name AS greenhouse_name,
  l.initial_quantity,
  l.occurred_at,
  l.recorded_at,
  l.notes,
  COALESCE(SUM(m.delta_en_evaluacion), 0)::integer AS en_evaluacion,
  COALESCE(SUM(m.delta_liberada_disponible), 0)::integer AS liberada_disponible,
  COALESCE(SUM(m.delta_descartada), 0)::integer AS descartada,
  COALESCE(SUM(m.delta_entregada), 0)::integer AS entregada,
  COALESCE(SUM(CASE WHEN m.movement_type = 'ajuste' THEN m.delta_en_evaluacion ELSE 0 END), 0)::integer AS ajustes_netos,
  (
    COALESCE(SUM(m.delta_en_evaluacion), 0) +
    COALESCE(SUM(m.delta_liberada_disponible), 0) +
    COALESCE(SUM(m.delta_descartada), 0) +
    COALESCE(SUM(m.delta_entregada), 0)
  )::integer AS total_reconciliado,
  (
    l.initial_quantity +
    COALESCE(SUM(CASE WHEN m.movement_type = 'ajuste' THEN m.delta_en_evaluacion ELSE 0 END), 0)
  )::integer AS expected_total,
  (
    (
      COALESCE(SUM(m.delta_en_evaluacion), 0) +
      COALESCE(SUM(m.delta_liberada_disponible), 0) +
      COALESCE(SUM(m.delta_descartada), 0) +
      COALESCE(SUM(m.delta_entregada), 0)
    ) = (
      l.initial_quantity +
      COALESCE(SUM(CASE WHEN m.movement_type = 'ajuste' THEN m.delta_en_evaluacion ELSE 0 END), 0)
    )
  ) AS is_reconciled,
  MAX(m.recorded_at) AS last_movement_at,
  -- New appended columns (0005): retention & dispatched vs received breakdown
  l.is_retained,
  l.retention_reason,
  l.retained_at,
  COALESCE((
    SELECT SUM(COALESCE(di.received_quantity, 0))::integer
    FROM public.delivery_items di
    JOIN public.deliveries d ON d.id = di.delivery_id
    WHERE di.lot_id = l.id AND d.status <> 'estornada_total'
  ), 0)::integer AS recibido_total,
  COALESCE((
    SELECT SUM(CASE WHEN di.received_quantity IS NULL THEN di.quantity ELSE 0 END)::integer
    FROM public.delivery_items di
    JOIN public.deliveries d ON d.id = di.delivery_id
    WHERE di.lot_id = l.id AND d.status <> 'estornada_total'
  ), 0)::integer AS pendiente_recepcion_total,
  COALESCE((
    SELECT SUM(COALESCE(di.discrepancy_quantity, 0))::integer
    FROM public.delivery_items di
    JOIN public.deliveries d ON d.id = di.delivery_id
    WHERE di.lot_id = l.id AND d.status <> 'estornada_total'
  ), 0)::integer AS divergencia_total
FROM public.seedling_lots l
JOIN public.mother_plants mp ON mp.id = l.mother_plant_id
JOIN public.genetics g ON g.id = mp.genetic_id
JOIN public.sectors s ON s.id = l.sector_id
JOIN public.greenhouses gh ON gh.id = s.greenhouse_id
LEFT JOIN public.lot_movements m ON m.lot_id = l.id
GROUP BY
  l.id, mp.id, g.id, s.id, gh.id;

-- 5. Atomic RPC: Retain or lift retention on a lot (Admin or Calidad only)
CREATE OR REPLACE FUNCTION public.rpc_set_lot_retention(
  p_lot_id uuid,
  p_retain boolean,
  p_reason text,
  p_occurred_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_org_id uuid;
  v_role text;
  v_lot public.seedling_lots%ROWTYPE;
  v_action text;
  v_event_id uuid;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'calidad') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador o Calidad pueden retener o levantar retención de un lote.';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Debe indicar el motivo de la retención o levantamiento.';
  END IF;

  SELECT * INTO v_lot
  FROM public.seedling_lots
  WHERE id = p_lot_id AND organization_id = v_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Lote no encontrado en la organización.';
  END IF;

  IF v_lot.is_retained = p_retain THEN
    RAISE EXCEPTION 'NO_CHANGE: El lote ya se encuentra en ese estado de retención.';
  END IF;

  v_action := CASE WHEN p_retain THEN 'retener' ELSE 'levantar_retencion' END;

  UPDATE public.seedling_lots
  SET is_retained = p_retain,
      retention_reason = CASE WHEN p_retain THEN trim(p_reason) ELSE NULL END,
      retained_at = CASE WHEN p_retain THEN COALESCE(p_occurred_at, now()) ELSE NULL END,
      retained_by = CASE WHEN p_retain THEN v_user_id ELSE NULL END
  WHERE id = v_lot.id;

  INSERT INTO public.lot_retention_events (
    organization_id, lot_id, action, reason, occurred_at, actor_id
  )
  VALUES (
    v_org_id, v_lot.id, v_action, trim(p_reason), COALESCE(p_occurred_at, now()), v_user_id
  )
  RETURNING id INTO v_event_id;

  RETURN jsonb_build_object(
    'event_id', v_event_id,
    'lot_id', v_lot.id,
    'lot_code', v_lot.code,
    'is_retained', p_retain,
    'action', v_action,
    'reason', trim(p_reason)
  );
END;
$$;

-- 6. Update rpc_create_delivery to STRICTLY block retained lots!
CREATE OR REPLACE FUNCTION public.rpc_create_delivery(
  p_code text,
  p_producer_id uuid,
  p_receipt_reference text,
  p_items jsonb,
  p_occurred_at timestamptz DEFAULT now(),
  p_notes text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_org_id uuid;
  v_role text;
  v_existing jsonb;
  v_clean_code text;
  v_qr_code text;
  v_delivery_id uuid;
  v_lot_ids uuid[];
  v_locked_count integer;
  v_item record;
  v_lib integer;
  v_item_id uuid;
  v_items_out jsonb := '[]'::jsonb;
  v_payload jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'operador') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador u Operador pueden confirmar entregas.';
  END IF;

  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED: Se requiere una clave de idempotencia para confirmar la entrega.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_org_id::text || ':create_delivery:' || trim(p_idempotency_key)));
  SELECT response_payload INTO v_existing
  FROM public.idempotency_records
  WHERE organization_id = v_org_id AND operation = 'create_delivery' AND idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing || jsonb_build_object('idempotent_replay', true);
  END IF;

  v_clean_code := upper(trim(COALESCE(p_code, '')));
  IF v_clean_code = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: El código de entrega es obligatorio.';
  END IF;

  IF p_receipt_reference IS NULL OR length(trim(p_receipt_reference)) = 0 THEN
    RAISE EXCEPTION 'INVALID_INPUT: La referencia del comprobante es obligatoria.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.producers
    WHERE id = p_producer_id AND organization_id = v_org_id AND active = true
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: Productor no encontrado o inactivo en la organización.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_ITEMS: La entrega debe incluir al menos un lote con cantidad positiva.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS x(lot_id uuid, quantity integer)
    WHERE x.lot_id IS NULL OR x.quantity IS NULL OR x.quantity <= 0
  ) THEN
    RAISE EXCEPTION 'INVALID_ITEMS: Cada ítem debe tener un lote válido y cantidad mayor a cero.';
  END IF;

  IF (
    SELECT COUNT(*) <> COUNT(DISTINCT x.lot_id)
    FROM jsonb_to_recordset(p_items) AS x(lot_id uuid, quantity integer)
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_LOT_IN_DELIVERY: No repita el mismo lote en una entrega; consolide la cantidad.';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT (x.lot_id)
    FROM jsonb_to_recordset(p_items) AS x(lot_id uuid, quantity integer)
    ORDER BY x.lot_id ASC
  ) INTO v_lot_ids;

  -- Lock ALL target lots in deterministic UUID order (deadlock-free concurrency guard)
  PERFORM id
  FROM public.seedling_lots
  WHERE organization_id = v_org_id AND id = ANY(v_lot_ids)
  ORDER BY id ASC
  FOR UPDATE;

  GET DIAGNOSTICS v_locked_count = ROW_COUNT;
  IF v_locked_count <> array_length(v_lot_ids, 1) THEN
    RAISE EXCEPTION 'NOT_FOUND: Uno o más lotes no pertenecen a la organización.';
  END IF;

  -- Verify NOT RETAINED and available released balance for every lot BEFORE writing
  FOR v_item IN
    SELECT x.lot_id, x.quantity, l.code AS lot_code, l.is_retained, l.retention_reason
    FROM jsonb_to_recordset(p_items) AS x(lot_id uuid, quantity integer)
    JOIN public.seedling_lots l ON l.id = x.lot_id
    ORDER BY x.lot_id ASC
  LOOP
    IF v_item.is_retained THEN
      RAISE EXCEPTION 'LOT_RETAINED: El lote % está retenido (%) y no puede ser expedido.',
        v_item.lot_code, COALESCE(v_item.retention_reason, 'retención activa');
    END IF;

    SELECT COALESCE(SUM(delta_liberada_disponible), 0)::integer INTO v_lib
    FROM public.lot_movements
    WHERE lot_id = v_item.lot_id;

    IF v_item.quantity > v_lib THEN
      RAISE EXCEPTION 'INSUFFICIENT_RELEASED_BALANCE: Lote % tiene % plantines liberados disponibles; se intentó entregar %.',
        v_item.lot_code, v_lib, v_item.quantity;
    END IF;
  END LOOP;

  v_qr_code := 'ENT-' || v_clean_code;

  INSERT INTO public.deliveries (
    organization_id, code, qr_code, producer_id, receipt_reference,
    occurred_at, responsible_profile_id, notes, idempotency_key, receipt_status
  )
  VALUES (
    v_org_id, v_clean_code, v_qr_code, p_producer_id, trim(p_receipt_reference),
    COALESCE(p_occurred_at, now()), v_user_id, p_notes, trim(p_idempotency_key), 'pendiente_recepcion'
  )
  RETURNING id INTO v_delivery_id;

  FOR v_item IN
    SELECT x.lot_id, x.quantity, l.code AS lot_code
    FROM jsonb_to_recordset(p_items) AS x(lot_id uuid, quantity integer)
    JOIN public.seedling_lots l ON l.id = x.lot_id
    ORDER BY x.lot_id ASC
  LOOP
    INSERT INTO public.delivery_items (organization_id, delivery_id, lot_id, quantity)
    VALUES (v_org_id, v_delivery_id, v_item.lot_id, v_item.quantity)
    RETURNING id INTO v_item_id;

    INSERT INTO public.lot_movements (
      organization_id, lot_id, movement_type, quantity,
      delta_en_evaluacion, delta_liberada_disponible, delta_descartada, delta_entregada,
      reason, delivery_item_id, occurred_at, created_by
    )
    VALUES (
      v_org_id, v_item.lot_id, 'entrega', v_item.quantity,
      0, -v_item.quantity, 0, v_item.quantity,
      'Entrega ' || v_clean_code || ' (comprobante ' || trim(p_receipt_reference) || ')',
      v_item_id, COALESCE(p_occurred_at, now()), v_user_id
    );

    v_items_out := v_items_out || jsonb_build_object(
      'delivery_item_id', v_item_id,
      'lot_id', v_item.lot_id,
      'lot_code', v_item.lot_code,
      'quantity', v_item.quantity
    );
  END LOOP;

  v_payload := jsonb_build_object(
    'id', v_delivery_id,
    'code', v_clean_code,
    'qr_code', v_qr_code,
    'producer_id', p_producer_id,
    'receipt_reference', trim(p_receipt_reference),
    'status', 'confirmada',
    'receipt_status', 'pendiente_recepcion',
    'items', v_items_out,
    'idempotent_replay', false
  );

  INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
  VALUES (v_org_id, 'create_delivery', trim(p_idempotency_key), v_user_id, v_payload);

  RETURN v_payload;
END;
$$;

-- 7. Atomic RPC: Confirm full or partial delivery receipt with mandatory discrepancy reason
CREATE OR REPLACE FUNCTION public.rpc_confirm_delivery_receipt(
  p_delivery_id uuid,
  p_items jsonb,
  p_occurred_at timestamptz DEFAULT now(),
  p_notes text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_org_id uuid;
  v_role text;
  v_existing jsonb;
  v_delivery public.deliveries%ROWTYPE;
  v_req record;
  v_di public.delivery_items%ROWTYPE;
  v_disc integer;
  v_clean_reason text;
  v_total_items integer;
  v_received_items integer;
  v_discrepant_items integer;
  v_new_receipt_status text;
  v_items_out jsonb := '[]'::jsonb;
  v_payload jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'operador', 'calidad') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: El perfil Consulta no puede confirmar recepciones.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_org_id::text || ':confirm_receipt:' || trim(p_idempotency_key)));
    SELECT response_payload INTO v_existing
    FROM public.idempotency_records
    WHERE organization_id = v_org_id AND operation = 'confirm_receipt' AND idempotency_key = trim(p_idempotency_key);
    IF FOUND THEN
      RETURN v_existing || jsonb_build_object('idempotent_replay', true);
    END IF;
  END IF;

  SELECT * INTO v_delivery
  FROM public.deliveries
  WHERE id = p_delivery_id AND organization_id = v_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Entrega no encontrada en la organización.';
  END IF;

  IF v_delivery.status = 'estornada_total' THEN
    RAISE EXCEPTION 'INVALID_STATE: No se puede confirmar recepción de una entrega estornada totalmente.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_ITEMS: Debe enviar al menos un ítem para confirmar recepción.';
  END IF;

  FOR v_req IN
    SELECT x.delivery_item_id, x.received_quantity, x.discrepancy_reason
    FROM jsonb_to_recordset(p_items) AS x(
      delivery_item_id uuid,
      received_quantity integer,
      discrepancy_reason text
    )
  LOOP
    SELECT * INTO v_di
    FROM public.delivery_items
    WHERE id = v_req.delivery_item_id
      AND delivery_id = v_delivery.id
      AND organization_id = v_org_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Ítem de entrega no encontrado.';
    END IF;

    IF v_di.received_quantity IS NOT NULL THEN
      RAISE EXCEPTION 'ALREADY_RECEIVED: Este ítem ya tiene recepción confirmada (% recibidos de % expedidos).',
        v_di.received_quantity, v_di.quantity;
    END IF;

    IF v_req.received_quantity IS NULL OR v_req.received_quantity < 0 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY: La cantidad recibida debe ser cero o mayor.';
    END IF;

    IF v_req.received_quantity > v_di.quantity THEN
      RAISE EXCEPTION 'RECEIVED_EXCEEDS_DISPATCHED: No se puede recibir % plantines cuando se expidieron %.',
        v_req.received_quantity, v_di.quantity;
    END IF;

    v_disc := v_di.quantity - v_req.received_quantity;
    v_clean_reason := NULLIF(trim(COALESCE(v_req.discrepancy_reason, '')), '');

    IF v_disc > 0 AND v_clean_reason IS NULL THEN
      RAISE EXCEPTION 'DISCREPANCY_REASON_REQUIRED: La recepción parcial (% de % expedidos) requiere registrar el motivo de la divergencia.',
        v_req.received_quantity, v_di.quantity;
    END IF;

    UPDATE public.delivery_items
    SET received_quantity = v_req.received_quantity,
        discrepancy_reason = v_clean_reason,
        received_at = COALESCE(p_occurred_at, now()),
        received_by = v_user_id
    WHERE id = v_di.id;

    INSERT INTO public.delivery_receipt_events (
      organization_id, delivery_id, delivery_item_id, lot_id,
      dispatched_quantity, received_quantity, discrepancy_quantity, discrepancy_reason,
      occurred_at, recorded_by, idempotency_key
    )
    VALUES (
      v_org_id, v_delivery.id, v_di.id, v_di.lot_id,
      v_di.quantity, v_req.received_quantity, v_disc, v_clean_reason,
      COALESCE(p_occurred_at, now()), v_user_id, NULLIF(trim(COALESCE(p_idempotency_key, '')), '')
    );

    v_items_out := v_items_out || jsonb_build_object(
      'delivery_item_id', v_di.id,
      'lot_id', v_di.lot_id,
      'dispatched_quantity', v_di.quantity,
      'received_quantity', v_req.received_quantity,
      'discrepancy_quantity', v_disc,
      'discrepancy_reason', v_clean_reason
    );
  END LOOP;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE received_quantity IS NOT NULL),
    COUNT(*) FILTER (WHERE received_quantity IS NOT NULL AND received_quantity < quantity)
  INTO v_total_items, v_received_items, v_discrepant_items
  FROM public.delivery_items
  WHERE delivery_id = v_delivery.id;

  IF v_received_items = v_total_items AND v_discrepant_items = 0 THEN
    v_new_receipt_status := 'recibida_completa';
  ELSE
    v_new_receipt_status := 'recibida_parcial';
  END IF;

  UPDATE public.deliveries
  SET receipt_status = v_new_receipt_status,
      received_at = COALESCE(p_occurred_at, now()),
      received_recorded_at = now(),
      received_by = v_user_id,
      receipt_notes = COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), receipt_notes)
  WHERE id = v_delivery.id;

  v_payload := jsonb_build_object(
    'delivery_id', v_delivery.id,
    'delivery_code', v_delivery.code,
    'receipt_status', v_new_receipt_status,
    'items', v_items_out,
    'idempotent_replay', false
  );

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
    VALUES (v_org_id, 'confirm_receipt', trim(p_idempotency_key), v_user_id, v_payload);
  END IF;

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_set_lot_retention(uuid, boolean, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_confirm_delivery_receipt(uuid, jsonb, timestamptz, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_set_lot_retention(uuid, boolean, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_confirm_delivery_receipt(uuid, jsonb, timestamptz, text, text) TO authenticated;
