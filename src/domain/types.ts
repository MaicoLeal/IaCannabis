export type UserRole = "admin" | "operador" | "calidad" | "consulta";

export type MotherPlantStatus = "activa" | "en_cuarentena" | "inactiva" | "descartada";

export type EventCategory = "manejo" | "nutricion" | "inspeccion" | "medicion";

export type TargetType = "greenhouse" | "sector" | "mother_plant" | "lot";

export type MovementType =
  | "entrada"
  | "liberacion"
  | "descarte_evaluacion"
  | "descarte_liberado"
  | "entrega"
  | "estorno"
  | "ajuste";

export interface UserProfile {
  id: string;
  organization_id: string;
  organization_name?: string;
  organization_code?: string;
  full_name: string;
  email: string;
  role: UserRole;
  active: boolean;
}

export interface LotBalanceState {
  en_evaluacion: number;
  liberada_disponible: number;
  descartada: number;
  entregada: number;
}

export interface LotMovementLike {
  id?: string;
  movement_type: MovementType;
  quantity: number;
  delta_en_evaluacion: number;
  delta_liberada_disponible: number;
  delta_descartada: number;
  delta_entregada: number;
  reverses_movement_id?: string | null;
}

export interface OperationalLimit {
  id: string;
  scope_type: "organization" | "genetic" | "mother_plant";
  genetic_id: string | null;
  mother_plant_id: string | null;
  limit_value: number;
  limit_unit: string;
  valid_from: string;
  valid_to: string | null;
  source_reference: string;
  responsible_name?: string | null;
  active: boolean;
}

export interface OfflineDraft<TPayload = Record<string, unknown>> {
  id: string;
  idempotencyKey: string;
  userId: string;
  kind: "trace_event" | "create_lot" | "quality_movement" | "delivery" | "reversal";
  endpoint: string;
  method: "POST";
  payload: TPayload;
  summary: string;
  status: "pendiente_sincronizar" | "error_validacion" | "guardado_servidor";
  onlineOnly: boolean;
  lastError?: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}
