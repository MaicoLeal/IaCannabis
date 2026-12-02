-- ==============================================================================
-- Migration 0003: Immutability triggers, balance views, auth helpers & atomic RPCs
-- ==============================================================================

-- 1. Helper functions for RLS & RPCs
CREATE OR REPLACE FUNCTION public.current_user_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.organization_id
  FROM public.profiles p
  WHERE p.id = auth.uid() AND p.active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid() AND p.active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_role(allowed_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = ANY(allowed_roles), false);
$$;

-- 2. Immutability trigger: traceability ledgers can NEVER be updated or deleted
CREATE OR REPLACE FUNCTION public.prevent_immutable_modification()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD: No se permite modificar ni eliminar registros de trazabilidad (%). Registre una corrección o estorno explícito.', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_lot_movements ON public.lot_movements;
CREATE TRIGGER trg_immutable_lot_movements
  BEFORE UPDATE OR DELETE ON public.lot_movements
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

DROP TRIGGER IF EXISTS trg_immutable_trace_events ON public.trace_events;
CREATE TRIGGER trg_immutable_trace_events
  BEFORE UPDATE OR DELETE ON public.trace_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

DROP TRIGGER IF EXISTS trg_immutable_mother_plant_history ON public.mother_plant_history;
CREATE TRIGGER trg_immutable_mother_plant_history
  BEFORE UPDATE OR DELETE ON public.mother_plant_history
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_modification();

-- 3. Event-sourced lot balances view (respects caller RLS via security_invoker)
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
  MAX(m.recorded_at) AS last_movement_at
FROM public.seedling_lots l
JOIN public.mother_plants mp ON mp.id = l.mother_plant_id
JOIN public.genetics g ON g.id = mp.genetic_id
JOIN public.sectors s ON s.id = l.sector_id
JOIN public.greenhouses gh ON gh.id = s.greenhouse_id
LEFT JOIN public.lot_movements m ON m.lot_id = l.id
GROUP BY
  l.id, mp.id, g.id, s.id, gh.id;

-- 4. Atomic RPC: Create mother plant + initial immutable history record
CREATE OR REPLACE FUNCTION public.rpc_create_mother_plant(
  p_code text,
  p_genetic_id uuid,
  p_sector_id uuid,
  p_registered_at timestamptz DEFAULT now(),
  p_status text DEFAULT 'activa',
  p_notes text DEFAULT NULL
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
  v_clean_code text;
  v_qr_code text;
  v_mother_id uuid;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role <> 'admin' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo el Administrador puede registrar plantas madre.';
  END IF;

  v_clean_code := upper(trim(p_code));
  IF v_clean_code = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: El código de la planta madre es obligatorio.';
  END IF;

  IF p_status NOT IN ('activa', 'en_cuarentena', 'inactiva', 'descartada') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Estado de planta madre inválido.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.genetics WHERE id = p_genetic_id AND organization_id = v_org_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: La genética no pertenece a la organización.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.sectors WHERE id = p_sector_id AND organization_id = v_org_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: El sector no pertenece a la organización.';
  END IF;

  v_qr_code := 'MP-' || v_clean_code;

  INSERT INTO public.mother_plants (
    organization_id, code, qr_code, genetic_id, sector_id, registered_at, status, notes, created_by
  )
  VALUES (
    v_org_id, v_clean_code, v_qr_code, p_genetic_id, p_sector_id, COALESCE(p_registered_at, now()), p_status, p_notes, v_user_id
  )
  RETURNING id INTO v_mother_id;

  INSERT INTO public.mother_plant_history (
    organization_id, mother_plant_id, change_type, new_sector_id, new_status, reason, occurred_at, recorded_by
  )
  VALUES (
    v_org_id, v_mother_id, 'registro', p_sector_id, p_status, 'Registro inicial de planta madre', COALESCE(p_registered_at, now()), v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_mother_id,
    'code', v_clean_code,
    'qr_code', v_qr_code,
    'status', p_status
  );
END;
$$;

-- 5. Atomic RPC: Change mother plant sector or status with immutable history
CREATE OR REPLACE FUNCTION public.rpc_update_mother_plant_state(
  p_mother_plant_id uuid,
  p_new_sector_id uuid DEFAULT NULL,
  p_new_status text DEFAULT NULL,
  p_reason text DEFAULT NULL,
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
  v_current public.mother_plants%ROWTYPE;
  v_target_sector uuid;
  v_target_status text;
  v_change_type text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'calidad') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador o Calidad pueden actualizar sector/estado de plantas madre.';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Debe indicar el motivo del cambio.';
  END IF;

  SELECT * INTO v_current
  FROM public.mother_plants
  WHERE id = p_mother_plant_id AND organization_id = v_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Planta madre no encontrada en la organización.';
  END IF;

  v_target_sector := COALESCE(p_new_sector_id, v_current.sector_id);
  v_target_status := COALESCE(p_new_status, v_current.status);

  IF v_target_sector <> v_current.sector_id AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador puede trasladar una planta madre de sector.';
  END IF;

  IF v_target_status NOT IN ('activa', 'en_cuarentena', 'inactiva', 'descartada') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Estado inválido.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.sectors WHERE id = v_target_sector AND organization_id = v_org_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: Sector destino no pertenece a la organización.';
  END IF;

  IF v_target_sector = v_current.sector_id AND v_target_status = v_current.status THEN
    RAISE EXCEPTION 'NO_CHANGE: No hay cambios de sector ni estado para registrar.';
  END IF;

  IF v_target_sector <> v_current.sector_id AND v_target_status <> v_current.status THEN
    v_change_type := 'actualizacion';
  ELSIF v_target_sector <> v_current.sector_id THEN
    v_change_type := 'cambio_sector';
  ELSE
    v_change_type := 'cambio_estado';
  END IF;

  UPDATE public.mother_plants
  SET sector_id = v_target_sector,
      status = v_target_status,
      updated_at = now()
  WHERE id = v_current.id;

  INSERT INTO public.mother_plant_history (
    organization_id, mother_plant_id, change_type,
    previous_sector_id, new_sector_id,
    previous_status, new_status,
    reason, occurred_at, recorded_by
  )
  VALUES (
    v_org_id, v_current.id, v_change_type,
    v_current.sector_id, v_target_sector,
    v_current.status, v_target_status,
    trim(p_reason), COALESCE(p_occurred_at, now()), v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_current.id,
    'sector_id', v_target_sector,
    'status', v_target_status,
    'change_type', v_change_type
  );
END;
$$;

-- 6. Atomic RPC: Create seedling lot + initial 'entrada' movement (1 mother per lot)
CREATE OR REPLACE FUNCTION public.rpc_create_seedling_lot(
  p_code text,
  p_mother_plant_id uuid,
  p_sector_id uuid,
  p_initial_quantity integer,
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
  v_lot_id uuid;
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
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador u Operador pueden crear lotes de plantines.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_org_id::text || ':create_lot:' || trim(p_idempotency_key)));
    SELECT response_payload INTO v_existing
    FROM public.idempotency_records
    WHERE organization_id = v_org_id AND operation = 'create_lot' AND idempotency_key = trim(p_idempotency_key);
    IF FOUND THEN
      RETURN v_existing || jsonb_build_object('idempotent_replay', true);
    END IF;
  END IF;

  IF p_initial_quantity IS NULL OR p_initial_quantity <= 0 THEN
    RAISE EXCEPTION 'INVALID_QUANTITY: La cantidad inicial debe ser mayor a cero.';
  END IF;

  v_clean_code := upper(trim(p_code));
  IF v_clean_code = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: El código del lote es obligatorio.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.mother_plants
    WHERE id = p_mother_plant_id AND organization_id = v_org_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: La planta madre no pertenece a la organización.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.sectors
    WHERE id = p_sector_id AND organization_id = v_org_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: El sector no pertenece a la organización.';
  END IF;

  v_qr_code := 'LT-' || v_clean_code;

  INSERT INTO public.seedling_lots (
    organization_id, code, qr_code, mother_plant_id, sector_id, initial_quantity, occurred_at, created_by, notes
  )
  VALUES (
    v_org_id, v_clean_code, v_qr_code, p_mother_plant_id, p_sector_id, p_initial_quantity, COALESCE(p_occurred_at, now()), v_user_id, p_notes
  )
  RETURNING id INTO v_lot_id;

  INSERT INTO public.lot_movements (
    organization_id, lot_id, movement_type, quantity,
    delta_en_evaluacion, delta_liberada_disponible, delta_descartada, delta_entregada,
    reason, occurred_at, created_by
  )
  VALUES (
    v_org_id, v_lot_id, 'entrada', p_initial_quantity,
    p_initial_quantity, 0, 0, 0,
    'Entrada inicial de lote desde planta madre', COALESCE(p_occurred_at, now()), v_user_id
  );

  v_payload := jsonb_build_object(
    'id', v_lot_id,
    'code', v_clean_code,
    'qr_code', v_qr_code,
    'initial_quantity', p_initial_quantity,
    'en_evaluacion', p_initial_quantity,
    'liberada_disponible', 0,
    'descartada', 0,
    'entregada', 0
  );

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
    VALUES (v_org_id, 'create_lot', trim(p_idempotency_key), v_user_id, v_payload);
  END IF;

  RETURN v_payload;
END;
$$;

-- 7. Atomic RPC: Quality movement (liberacion, descarte_evaluacion, descarte_liberado, ajuste)
CREATE OR REPLACE FUNCTION public.rpc_record_lot_movement(
  p_lot_id uuid,
  p_movement_type text,
  p_quantity integer,
  p_reason text DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT now(),
  p_idempotency_key text DEFAULT NULL,
  p_ajuste_sign integer DEFAULT 1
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
  v_eval integer;
  v_lib integer;
  v_desc integer;
  v_ent integer;
  v_d_eval integer := 0;
  v_d_lib integer := 0;
  v_d_desc integer := 0;
  v_d_ent integer := 0;
  v_movement_id uuid;
  v_payload jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'calidad') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador o Calidad pueden liberar, descartar o ajustar saldos de lotes.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_org_id::text || ':lot_movement:' || trim(p_idempotency_key)));
    SELECT response_payload INTO v_existing
    FROM public.idempotency_records
    WHERE organization_id = v_org_id AND operation = 'lot_movement' AND idempotency_key = trim(p_idempotency_key);
    IF FOUND THEN
      RETURN v_existing || jsonb_build_object('idempotent_replay', true);
    END IF;
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'INVALID_QUANTITY: La cantidad debe ser un entero positivo.';
  END IF;

  IF p_movement_type NOT IN ('liberacion', 'descarte_evaluacion', 'descarte_liberado', 'ajuste') THEN
    RAISE EXCEPTION 'INVALID_MOVEMENT_TYPE: Tipo de movimiento no permitido en esta operación.';
  END IF;

  IF p_movement_type IN ('descarte_evaluacion', 'descarte_liberado', 'ajuste')
     AND (p_reason IS NULL OR length(trim(p_reason)) = 0) THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Debe indicar un motivo para descartes o ajustes.';
  END IF;

  -- Lock the lot row to serialize concurrent balance changes
  PERFORM 1 FROM public.seedling_lots
  WHERE id = p_lot_id AND organization_id = v_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Lote no encontrado en la organización.';
  END IF;

  SELECT
    COALESCE(SUM(delta_en_evaluacion), 0)::integer,
    COALESCE(SUM(delta_liberada_disponible), 0)::integer,
    COALESCE(SUM(delta_descartada), 0)::integer,
    COALESCE(SUM(delta_entregada), 0)::integer
  INTO v_eval, v_lib, v_desc, v_ent
  FROM public.lot_movements
  WHERE lot_id = p_lot_id;

  IF p_movement_type = 'liberacion' THEN
    IF p_quantity > v_eval THEN
      RAISE EXCEPTION 'INSUFFICIENT_EVALUATION_BALANCE: Saldo en evaluación (%) insuficiente para liberar %.', v_eval, p_quantity;
    END IF;
    v_d_eval := -p_quantity;
    v_d_lib := p_quantity;
  ELSIF p_movement_type = 'descarte_evaluacion' THEN
    IF p_quantity > v_eval THEN
      RAISE EXCEPTION 'INSUFFICIENT_EVALUATION_BALANCE: Saldo en evaluación (%) insuficiente para descartar %.', v_eval, p_quantity;
    END IF;
    v_d_eval := -p_quantity;
    v_d_desc := p_quantity;
  ELSIF p_movement_type = 'descarte_liberado' THEN
    IF p_quantity > v_lib THEN
      RAISE EXCEPTION 'INSUFFICIENT_RELEASED_BALANCE: Saldo liberado disponible (%) insuficiente para descartar %.', v_lib, p_quantity;
    END IF;
    v_d_lib := -p_quantity;
    v_d_desc := p_quantity;
  ELSIF p_movement_type = 'ajuste' THEN
    IF p_ajuste_sign NOT IN (1, -1) THEN
      RAISE EXCEPTION 'INVALID_INPUT: El signo de ajuste debe ser 1 o -1.';
    END IF;
    v_d_eval := p_quantity * p_ajuste_sign;
    IF (v_eval + v_d_eval) < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_BALANCE_FORBIDDEN: El ajuste dejaría saldo negativo en evaluación.';
    END IF;
  END IF;

  INSERT INTO public.lot_movements (
    organization_id, lot_id, movement_type, quantity,
    delta_en_evaluacion, delta_liberada_disponible, delta_descartada, delta_entregada,
    reason, occurred_at, created_by, idempotency_key
  )
  VALUES (
    v_org_id, p_lot_id, p_movement_type, p_quantity,
    v_d_eval, v_d_lib, v_d_desc, v_d_ent,
    NULLIF(trim(COALESCE(p_reason, '')), ''), COALESCE(p_occurred_at, now()), v_user_id,
    NULLIF(trim(COALESCE(p_idempotency_key, '')), '')
  )
  RETURNING id INTO v_movement_id;

  v_payload := jsonb_build_object(
    'movement_id', v_movement_id,
    'lot_id', p_lot_id,
    'movement_type', p_movement_type,
    'quantity', p_quantity,
    'balances', jsonb_build_object(
      'en_evaluacion', v_eval + v_d_eval,
      'liberada_disponible', v_lib + v_d_lib,
      'descartada', v_desc + v_d_desc,
      'entregada', v_ent + v_d_ent
    )
  );

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
    VALUES (v_org_id, 'lot_movement', trim(p_idempotency_key), v_user_id, v_payload);
  END IF;

  RETURN v_payload;
END;
$$;

-- 8. Atomic RPC: Explicit reversal (estorno) of a prior movement (never deletes history)
CREATE OR REPLACE FUNCTION public.rpc_reverse_lot_movement(
  p_movement_id uuid,
  p_reason text,
  p_occurred_at timestamptz DEFAULT now(),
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
  v_orig public.lot_movements%ROWTYPE;
  v_eval integer;
  v_lib integer;
  v_desc integer;
  v_ent integer;
  v_new_eval integer;
  v_new_lib integer;
  v_new_desc integer;
  v_new_ent integer;
  v_estorno_id uuid;
  v_delivery_id uuid;
  v_total_items integer;
  v_reversed_items integer;
  v_payload jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'calidad') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: Solo Administrador o Calidad pueden registrar estornos.';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: El estorno requiere un motivo explícito.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_org_id::text || ':reverse_movement:' || trim(p_idempotency_key)));
    SELECT response_payload INTO v_existing
    FROM public.idempotency_records
    WHERE organization_id = v_org_id AND operation = 'reverse_movement' AND idempotency_key = trim(p_idempotency_key);
    IF FOUND THEN
      RETURN v_existing || jsonb_build_object('idempotent_replay', true);
    END IF;
  END IF;

  SELECT * INTO v_orig
  FROM public.lot_movements
  WHERE id = p_movement_id AND organization_id = v_org_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Movimiento original no encontrado en la organización.';
  END IF;

  IF v_orig.movement_type IN ('entrada', 'estorno') THEN
    RAISE EXCEPTION 'INVALID_REVERSAL: No se puede estornar una entrada inicial ni un estorno previo.';
  END IF;

  -- Lock parent lot row
  PERFORM 1 FROM public.seedling_lots
  WHERE id = v_orig.lot_id AND organization_id = v_org_id
  FOR UPDATE;

  IF EXISTS (SELECT 1 FROM public.lot_movements WHERE reverses_movement_id = v_orig.id) THEN
    RAISE EXCEPTION 'ALREADY_REVERSED: Este movimiento ya fue estornado anteriormente.';
  END IF;

  SELECT
    COALESCE(SUM(delta_en_evaluacion), 0)::integer,
    COALESCE(SUM(delta_liberada_disponible), 0)::integer,
    COALESCE(SUM(delta_descartada), 0)::integer,
    COALESCE(SUM(delta_entregada), 0)::integer
  INTO v_eval, v_lib, v_desc, v_ent
  FROM public.lot_movements
  WHERE lot_id = v_orig.lot_id;

  v_new_eval := v_eval - v_orig.delta_en_evaluacion;
  v_new_lib  := v_lib  - v_orig.delta_liberada_disponible;
  v_new_desc := v_desc - v_orig.delta_descartada;
  v_new_ent  := v_ent  - v_orig.delta_entregada;

  IF v_new_eval < 0 OR v_new_lib < 0 OR v_new_desc < 0 OR v_new_ent < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_BALANCE_FORBIDDEN: No se puede estornar este movimiento porque dejaría un saldo negativo (eval: %, lib: %, desc: %, ent: %).',
      v_new_eval, v_new_lib, v_new_desc, v_new_ent;
  END IF;

  INSERT INTO public.lot_movements (
    organization_id, lot_id, movement_type, quantity,
    delta_en_evaluacion, delta_liberada_disponible, delta_descartada, delta_entregada,
    reason, delivery_item_id, reverses_movement_id, occurred_at, created_by, idempotency_key
  )
  VALUES (
    v_org_id, v_orig.lot_id, 'estorno', v_orig.quantity,
    -v_orig.delta_en_evaluacion, -v_orig.delta_liberada_disponible, -v_orig.delta_descartada, -v_orig.delta_entregada,
    trim(p_reason), v_orig.delivery_item_id, v_orig.id, COALESCE(p_occurred_at, now()), v_user_id,
    NULLIF(trim(COALESCE(p_idempotency_key, '')), '')
  )
  RETURNING id INTO v_estorno_id;

  -- If this reversed a delivery item, update parent delivery status
  IF v_orig.delivery_item_id IS NOT NULL THEN
    SELECT delivery_id INTO v_delivery_id FROM public.delivery_items WHERE id = v_orig.delivery_item_id;
    SELECT COUNT(*) INTO v_total_items FROM public.delivery_items WHERE delivery_id = v_delivery_id;
    SELECT COUNT(*) INTO v_reversed_items
    FROM public.delivery_items di
    JOIN public.lot_movements lm ON lm.delivery_item_id = di.id AND lm.movement_type = 'entrega'
    JOIN public.lot_movements rev ON rev.reverses_movement_id = lm.id
    WHERE di.delivery_id = v_delivery_id;

    UPDATE public.deliveries
    SET status = CASE WHEN v_reversed_items >= v_total_items THEN 'estornada_total' ELSE 'estornada_parcial' END
    WHERE id = v_delivery_id;
  END IF;

  v_payload := jsonb_build_object(
    'estorno_id', v_estorno_id,
    'reversed_movement_id', v_orig.id,
    'lot_id', v_orig.lot_id,
    'balances', jsonb_build_object(
      'en_evaluacion', v_new_eval,
      'liberada_disponible', v_new_lib,
      'descartada', v_new_desc,
      'entregada', v_new_ent
    )
  );

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
    VALUES (v_org_id, 'reverse_movement', trim(p_idempotency_key), v_user_id, v_payload);
  END IF;

  RETURN v_payload;
END;
$$;

-- 9. Atomic RPC: Create multi-lot delivery with strict deadlock-free row locking & idempotency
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

  -- Serialize concurrent retries carrying the same idempotency key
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

  -- Validate item structure and detect duplicate lots in same delivery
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

  -- Lock ALL target lots in deterministic UUID order (deadlock-free concurrency guard!)
  PERFORM id
  FROM public.seedling_lots
  WHERE organization_id = v_org_id AND id = ANY(v_lot_ids)
  ORDER BY id ASC
  FOR UPDATE;

  GET DIAGNOSTICS v_locked_count = ROW_COUNT;
  IF v_locked_count <> array_length(v_lot_ids, 1) THEN
    RAISE EXCEPTION 'NOT_FOUND: Uno o más lotes no pertenecen a la organización.';
  END IF;

  -- Verify available released balance for every lot BEFORE writing anything
  FOR v_item IN
    SELECT x.lot_id, x.quantity, l.code AS lot_code
    FROM jsonb_to_recordset(p_items) AS x(lot_id uuid, quantity integer)
    JOIN public.seedling_lots l ON l.id = x.lot_id
    ORDER BY x.lot_id ASC
  LOOP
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
    occurred_at, responsible_profile_id, notes, idempotency_key
  )
  VALUES (
    v_org_id, v_clean_code, v_qr_code, p_producer_id, trim(p_receipt_reference),
    COALESCE(p_occurred_at, now()), v_user_id, p_notes, trim(p_idempotency_key)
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
    'items', v_items_out,
    'idempotent_replay', false
  );

  INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
  VALUES (v_org_id, 'create_delivery', trim(p_idempotency_key), v_user_id, v_payload);

  RETURN v_payload;
END;
$$;

-- 10. Atomic RPC: Record trace event / measurement (supports offline idempotent sync & scheduled completion)
CREATE OR REPLACE FUNCTION public.rpc_record_trace_event(
  p_category text,
  p_event_type text,
  p_target_type text,
  p_target_id uuid,
  p_occurred_at timestamptz DEFAULT now(),
  p_greenhouse_id uuid DEFAULT NULL,
  p_sector_id uuid DEFAULT NULL,
  p_measurement_value numeric DEFAULT NULL,
  p_measurement_unit text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_source text DEFAULT 'manual',
  p_scheduled_activity_id uuid DEFAULT NULL,
  p_corrects_event_id uuid DEFAULT NULL,
  p_correction_reason text DEFAULT NULL,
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
  v_full_name text;
  v_existing jsonb;
  v_event_id uuid;
  v_resolved_sector uuid := p_sector_id;
  v_resolved_greenhouse uuid := p_greenhouse_id;
  v_payload jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Debe iniciar sesión.';
  END IF;

  SELECT organization_id, role, full_name INTO v_org_id, v_role, v_full_name
  FROM public.profiles
  WHERE id = v_user_id AND active = true;

  IF v_org_id IS NULL OR v_role NOT IN ('admin', 'operador', 'calidad') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE: El perfil Consulta no puede registrar eventos ni mediciones.';
  END IF;

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_org_id::text || ':trace_event:' || trim(p_idempotency_key)));
    SELECT response_payload INTO v_existing
    FROM public.idempotency_records
    WHERE organization_id = v_org_id AND operation = 'trace_event' AND idempotency_key = trim(p_idempotency_key);
    IF FOUND THEN
      RETURN v_existing || jsonb_build_object('idempotent_replay', true);
    END IF;
  END IF;

  IF p_category NOT IN ('manejo', 'nutricion', 'inspeccion', 'medicion') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: Categoría de evento inválida.';
  END IF;

  IF p_target_type NOT IN ('greenhouse', 'sector', 'mother_plant', 'lot') THEN
    RAISE EXCEPTION 'INVALID_TARGET: Tipo de objetivo inválido.';
  END IF;

  -- Verify target belongs to organization and auto-resolve location if omitted
  IF p_target_type = 'greenhouse' THEN
    IF NOT EXISTS (SELECT 1 FROM public.greenhouses WHERE id = p_target_id AND organization_id = v_org_id) THEN
      RAISE EXCEPTION 'NOT_FOUND: Invernadero no encontrado en la organización.';
    END IF;
    v_resolved_greenhouse := COALESCE(v_resolved_greenhouse, p_target_id);
  ELSIF p_target_type = 'sector' THEN
    SELECT greenhouse_id INTO v_resolved_greenhouse
    FROM public.sectors WHERE id = p_target_id AND organization_id = v_org_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Sector no encontrado en la organización.';
    END IF;
    v_resolved_sector := COALESCE(v_resolved_sector, p_target_id);
  ELSIF p_target_type = 'mother_plant' THEN
    SELECT mp.sector_id, s.greenhouse_id INTO v_resolved_sector, v_resolved_greenhouse
    FROM public.mother_plants mp
    JOIN public.sectors s ON s.id = mp.sector_id
    WHERE mp.id = p_target_id AND mp.organization_id = v_org_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Planta madre no encontrada en la organización.';
    END IF;
  ELSIF p_target_type = 'lot' THEN
    SELECT l.sector_id, s.greenhouse_id INTO v_resolved_sector, v_resolved_greenhouse
    FROM public.seedling_lots l
    JOIN public.sectors s ON s.id = l.sector_id
    WHERE l.id = p_target_id AND l.organization_id = v_org_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Lote no encontrado en la organización.';
    END IF;
  END IF;

  IF p_corrects_event_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.trace_events WHERE id = p_corrects_event_id AND organization_id = v_org_id) THEN
      RAISE EXCEPTION 'NOT_FOUND: Evento a corregir no pertenece a la organización.';
    END IF;
    IF p_correction_reason IS NULL OR length(trim(p_correction_reason)) = 0 THEN
      RAISE EXCEPTION 'REASON_REQUIRED: Toda corrección requiere un motivo explícito.';
    END IF;
  END IF;

  INSERT INTO public.trace_events (
    organization_id, category, event_type, occurred_at,
    greenhouse_id, sector_id, target_type, target_id,
    responsible_profile_id, responsible_name,
    measurement_value, measurement_unit, notes, source,
    scheduled_activity_id, corrects_event_id, correction_reason, idempotency_key
  )
  VALUES (
    v_org_id, p_category, trim(p_event_type), COALESCE(p_occurred_at, now()),
    v_resolved_greenhouse, v_resolved_sector, p_target_type, p_target_id,
    v_user_id, v_full_name,
    p_measurement_value, NULLIF(trim(COALESCE(p_measurement_unit, '')), ''), p_notes, COALESCE(p_source, 'manual'),
    p_scheduled_activity_id, p_corrects_event_id, NULLIF(trim(COALESCE(p_correction_reason, '')), ''),
    NULLIF(trim(COALESCE(p_idempotency_key, '')), '')
  )
  RETURNING id INTO v_event_id;

  IF p_scheduled_activity_id IS NOT NULL THEN
    UPDATE public.scheduled_activities
    SET status = 'realizada',
        completed_event_id = v_event_id,
        updated_at = now()
    WHERE id = p_scheduled_activity_id AND organization_id = v_org_id AND status = 'pendiente';
  END IF;

  v_payload := jsonb_build_object(
    'id', v_event_id,
    'category', p_category,
    'event_type', trim(p_event_type),
    'target_type', p_target_type,
    'target_id', p_target_id,
    'idempotent_replay', false
  );

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    INSERT INTO public.idempotency_records (organization_id, operation, idempotency_key, actor_id, response_payload)
    VALUES (v_org_id, 'trace_event', trim(p_idempotency_key), v_user_id, v_payload);
  END IF;

  RETURN v_payload;
END;
$$;

-- 11. Grant EXECUTE on RPCs to authenticated users (anon is denied!)
REVOKE ALL ON FUNCTION public.rpc_create_mother_plant(text, uuid, uuid, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_update_mother_plant_state(uuid, uuid, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_create_seedling_lot(text, uuid, uuid, integer, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_record_lot_movement(uuid, text, integer, text, timestamptz, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_reverse_lot_movement(uuid, text, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_create_delivery(text, uuid, text, jsonb, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_record_trace_event(text, text, text, uuid, timestamptz, uuid, uuid, numeric, text, text, text, uuid, uuid, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.current_user_org_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_mother_plant(text, uuid, uuid, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_update_mother_plant_state(uuid, uuid, text, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_seedling_lot(text, uuid, uuid, integer, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_lot_movement(uuid, text, integer, text, timestamptz, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_reverse_lot_movement(uuid, text, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_delivery(text, uuid, text, jsonb, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_trace_event(text, text, text, uuid, timestamptz, uuid, uuid, numeric, text, text, text, uuid, uuid, text, text) TO authenticated;
