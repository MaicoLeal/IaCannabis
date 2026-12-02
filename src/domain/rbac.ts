import type { UserRole } from "./types";

export const ROLE_LABELS_ES_PY: Record<UserRole, string> = {
  admin: "Administrador",
  operador: "Operador",
  calidad: "Calidad",
  consulta: "Consulta",
};

export const PERMISSIONS = {
  manageCatalogs: ["admin"] as UserRole[],
  createMotherPlant: ["admin"] as UserRole[],
  moveMotherPlantSector: ["admin"] as UserRole[],
  changeMotherPlantStatus: ["admin", "calidad"] as UserRole[],
  configureLimits: ["admin", "calidad"] as UserRole[],
  createLot: ["admin", "operador"] as UserRole[],
  recordEvent: ["admin", "operador", "calidad"] as UserRole[],
  manageSchedule: ["admin", "operador", "calidad"] as UserRole[],
  releaseOrDiscardLot: ["admin", "calidad"] as UserRole[],
  reverseMovement: ["admin", "calidad"] as UserRole[],
  confirmDelivery: ["admin", "operador"] as UserRole[],
  manageSensorsAndCameras: ["admin"] as UserRole[],
  recordSensorSimulation: ["admin", "operador", "calidad"] as UserRole[],
  manageIntegrations: ["admin"] as UserRole[],
  readTraceability: ["admin", "operador", "calidad", "consulta"] as UserRole[],
};

export function canPerform(role: UserRole | null | undefined, allowed: UserRole[]): boolean {
  if (!role) return false;
  return allowed.includes(role);
}
