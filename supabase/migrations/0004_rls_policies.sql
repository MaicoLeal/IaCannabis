-- ==============================================================================
-- Migration 0004: Strict Row Level Security (RLS) by Organization and Role
-- Zero anonymous table access. Every table enforces tenant & role boundaries.
-- ==============================================================================

-- Revoke all default table access from anon
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- Grant controlled base privileges to authenticated (RLS policies enforce actual row/role access)
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT INSERT, UPDATE ON
  public.greenhouses,
  public.sectors,
  public.genetics,
  public.producers,
  public.operational_limits,
  public.scheduled_activities,
  public.sensor_devices,
  public.sensor_readings,
  public.cameras,
  public.attachments,
  public.integration_configs,
  public.alert_events
TO authenticated;

-- Notice: lot_movements, deliveries, delivery_items, mother_plants, mother_plant_history,
-- seedling_lots, trace_events, idempotency_records do NOT allow direct INSERT/UPDATE/DELETE
-- from authenticated role; mutations MUST flow through the validated atomic RPC functions!

-- Enable and FORCE RLS on every single table
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'organizations',
      'profiles',
      'greenhouses',
      'sectors',
      'genetics',
      'mother_plants',
      'mother_plant_history',
      'operational_limits',
      'seedling_lots',
      'producers',
      'deliveries',
      'delivery_items',
      'lot_movements',
      'scheduled_activities',
      'trace_events',
      'idempotency_records',
      'sensor_devices',
      'sensor_readings',
      'cameras',
      'attachments',
      'integration_configs',
      'alert_events'
    ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END
$$;

-- Organizations: users can only read their own organization
DROP POLICY IF EXISTS org_select_own ON public.organizations;
CREATE POLICY org_select_own ON public.organizations
  FOR SELECT TO authenticated
  USING (id = public.current_user_org_id());

-- Profiles: users can read profiles within their own organization
DROP POLICY IF EXISTS profiles_select_org ON public.profiles;
CREATE POLICY profiles_select_org ON public.profiles
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

-- Catalog tables (Admin writes; all org members read)
-- Greenhouses
DROP POLICY IF EXISTS greenhouses_select_org ON public.greenhouses;
CREATE POLICY greenhouses_select_org ON public.greenhouses
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS greenhouses_admin_insert ON public.greenhouses;
CREATE POLICY greenhouses_admin_insert ON public.greenhouses
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS greenhouses_admin_update ON public.greenhouses;
CREATE POLICY greenhouses_admin_update ON public.greenhouses
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

-- Sectors
DROP POLICY IF EXISTS sectors_select_org ON public.sectors;
CREATE POLICY sectors_select_org ON public.sectors
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS sectors_admin_insert ON public.sectors;
CREATE POLICY sectors_admin_insert ON public.sectors
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS sectors_admin_update ON public.sectors;
CREATE POLICY sectors_admin_update ON public.sectors
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

-- Genetics
DROP POLICY IF EXISTS genetics_select_org ON public.genetics;
CREATE POLICY genetics_select_org ON public.genetics
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS genetics_admin_insert ON public.genetics;
CREATE POLICY genetics_admin_insert ON public.genetics
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS genetics_admin_update ON public.genetics;
CREATE POLICY genetics_admin_update ON public.genetics
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

-- Producers
DROP POLICY IF EXISTS producers_select_org ON public.producers;
CREATE POLICY producers_select_org ON public.producers
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS producers_admin_insert ON public.producers;
CREATE POLICY producers_admin_insert ON public.producers
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS producers_admin_update ON public.producers;
CREATE POLICY producers_admin_update ON public.producers
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

-- Operational limits (Admin & Calidad can configure reference limits)
DROP POLICY IF EXISTS limits_select_org ON public.operational_limits;
CREATE POLICY limits_select_org ON public.operational_limits
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS limits_write_org ON public.operational_limits;
CREATE POLICY limits_write_org ON public.operational_limits
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'calidad']));

DROP POLICY IF EXISTS limits_update_org ON public.operational_limits;
CREATE POLICY limits_update_org ON public.operational_limits
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'calidad']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'calidad']));

-- Core traceability tables (SELECT scoped to org; mutations via validated RPCs)
DROP POLICY IF EXISTS mother_plants_select_org ON public.mother_plants;
CREATE POLICY mother_plants_select_org ON public.mother_plants
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS mother_history_select_org ON public.mother_plant_history;
CREATE POLICY mother_history_select_org ON public.mother_plant_history
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS lots_select_org ON public.seedling_lots;
CREATE POLICY lots_select_org ON public.seedling_lots
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS lot_movements_select_org ON public.lot_movements;
CREATE POLICY lot_movements_select_org ON public.lot_movements
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS deliveries_select_org ON public.deliveries;
CREATE POLICY deliveries_select_org ON public.deliveries
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS delivery_items_select_org ON public.delivery_items;
CREATE POLICY delivery_items_select_org ON public.delivery_items
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS trace_events_select_org ON public.trace_events;
CREATE POLICY trace_events_select_org ON public.trace_events
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS idempotency_select_org ON public.idempotency_records;
CREATE POLICY idempotency_select_org ON public.idempotency_records
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id() AND actor_id = auth.uid());

-- Scheduled activities (Admin, Operador, Calidad can create/manage schedule; Consulta read-only)
DROP POLICY IF EXISTS scheduled_select_org ON public.scheduled_activities;
CREATE POLICY scheduled_select_org ON public.scheduled_activities
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS scheduled_insert_org ON public.scheduled_activities;
CREATE POLICY scheduled_insert_org ON public.scheduled_activities
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'operador', 'calidad']));

DROP POLICY IF EXISTS scheduled_update_org ON public.scheduled_activities;
CREATE POLICY scheduled_update_org ON public.scheduled_activities
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'operador', 'calidad']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'operador', 'calidad']));

-- Sensors (Admin configures devices; Admin/Operador/Calidad can log manual/simulated readings)
DROP POLICY IF EXISTS sensor_devices_select_org ON public.sensor_devices;
CREATE POLICY sensor_devices_select_org ON public.sensor_devices
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS sensor_devices_admin_insert ON public.sensor_devices;
CREATE POLICY sensor_devices_admin_insert ON public.sensor_devices
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS sensor_devices_admin_update ON public.sensor_devices;
CREATE POLICY sensor_devices_admin_update ON public.sensor_devices
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS sensor_readings_select_org ON public.sensor_readings;
CREATE POLICY sensor_readings_select_org ON public.sensor_readings
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS sensor_readings_insert_org ON public.sensor_readings;
CREATE POLICY sensor_readings_insert_org ON public.sensor_readings
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'operador', 'calidad']));

-- Cameras (Admin writes; all org members read non-sensitive catalog)
DROP POLICY IF EXISTS cameras_select_org ON public.cameras;
CREATE POLICY cameras_select_org ON public.cameras
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS cameras_admin_insert ON public.cameras;
CREATE POLICY cameras_admin_insert ON public.cameras
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS cameras_admin_update ON public.cameras;
CREATE POLICY cameras_admin_update ON public.cameras
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

-- Attachments (Private per org)
DROP POLICY IF EXISTS attachments_select_org ON public.attachments;
CREATE POLICY attachments_select_org ON public.attachments
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS attachments_insert_org ON public.attachments;
CREATE POLICY attachments_insert_org ON public.attachments
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'operador', 'calidad']));

-- Integrations & alerts
DROP POLICY IF EXISTS integrations_select_org ON public.integration_configs;
CREATE POLICY integrations_select_org ON public.integration_configs
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS integrations_admin_write ON public.integration_configs;
CREATE POLICY integrations_admin_write ON public.integration_configs
  FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS integrations_admin_update ON public.integration_configs;
CREATE POLICY integrations_admin_update ON public.integration_configs
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin']));

DROP POLICY IF EXISTS alerts_select_org ON public.alert_events;
CREATE POLICY alerts_select_org ON public.alert_events
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org_id());

DROP POLICY IF EXISTS alerts_update_org ON public.alert_events;
CREATE POLICY alerts_update_org ON public.alert_events
  FOR UPDATE TO authenticated
  USING (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'calidad']))
  WITH CHECK (organization_id = public.current_user_org_id() AND public.has_role(ARRAY['admin', 'calidad']));
