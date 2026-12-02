import type { LotBalanceState, LotMovementLike, OperationalLimit } from "./types";

export interface BalanceReconciliationResult {
  balances: LotBalanceState;
  ajustesNetos: number;
  totalReconciliado: number;
  expectedTotal: number;
  isReconciled: boolean;
  hasNegativeBalance: boolean;
}

export function computeLotBalances(
  initialQuantity: number,
  movements: LotMovementLike[]
): BalanceReconciliationResult {
  let en_evaluacion = 0;
  let liberada_disponible = 0;
  let descartada = 0;
  let entregada = 0;
  let ajustesNetos = 0;

  for (const m of movements) {
    en_evaluacion += m.delta_en_evaluacion;
    liberada_disponible += m.delta_liberada_disponible;
    descartada += m.delta_descartada;
    entregada += m.delta_entregada;
    if (m.movement_type === "ajuste") {
      ajustesNetos += m.delta_en_evaluacion;
    }
  }

  const totalReconciliado = en_evaluacion + liberada_disponible + descartada + entregada;
  const expectedTotal = initialQuantity + ajustesNetos;
  const hasNegativeBalance =
    en_evaluacion < 0 || liberada_disponible < 0 || descartada < 0 || entregada < 0;

  return {
    balances: {
      en_evaluacion,
      liberada_disponible,
      descartada,
      entregada,
    },
    ajustesNetos,
    totalReconciliado,
    expectedTotal,
    isReconciled: !hasNegativeBalance && totalReconciliado === expectedTotal,
    hasNegativeBalance,
  };
}

export function validateQualityTransition(
  current: LotBalanceState,
  movementType: "liberacion" | "descarte_evaluacion" | "descarte_liberado" | "ajuste",
  quantity: number,
  reason?: string | null,
  ajusteSign: 1 | -1 = 1
): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { ok: false, error: "La cantidad debe ser un número entero mayor a cero." };
  }

  if (
    (movementType === "descarte_evaluacion" ||
      movementType === "descarte_liberado" ||
      movementType === "ajuste") &&
    (!reason || reason.trim().length === 0)
  ) {
    return { ok: false, error: "Debe indicar el motivo del descarte o ajuste." };
  }

  if (movementType === "liberacion" && quantity > current.en_evaluacion) {
    return {
      ok: false,
      error: `Saldo en evaluación (${current.en_evaluacion}) insuficiente para liberar ${quantity}.`,
    };
  }

  if (movementType === "descarte_evaluacion" && quantity > current.en_evaluacion) {
    return {
      ok: false,
      error: `Saldo en evaluación (${current.en_evaluacion}) insuficiente para descartar ${quantity}.`,
    };
  }

  if (movementType === "descarte_liberado" && quantity > current.liberada_disponible) {
    return {
      ok: false,
      error: `Saldo liberado disponible (${current.liberada_disponible}) insuficiente para descartar ${quantity}.`,
    };
  }

  if (movementType === "ajuste" && current.en_evaluacion + quantity * ajusteSign < 0) {
    return {
      ok: false,
      error: "El ajuste dejaría un saldo negativo en evaluación.",
    };
  }

  return { ok: true };
}

export interface LimitEvaluation {
  configured: boolean;
  displayText: string;
  limit: OperationalLimit | null;
  exceedsReference: boolean;
  actualTotal: number;
}

/**
 * Evaluates optional reference limit for a mother plant / genetic / org.
 * Rule: Without configuration, always displays "Sin límite configurado".
 * Rule: A limit NEVER replaces the real count.
 */
export function evaluateOperationalLimit(
  actualTotal: number,
  limits: OperationalLimit[],
  context: { motherPlantId?: string; geneticId?: string; referenceDateIso?: string }
): LimitEvaluation {
  const refDate = (context.referenceDateIso ?? new Date().toISOString()).slice(0, 10);

  const activeMatching = limits.filter((l) => {
    if (!l.active) return false;
    if (l.valid_from > refDate) return false;
    if (l.valid_to && l.valid_to < refDate) return false;
    if (l.scope_type === "mother_plant") {
      return Boolean(context.motherPlantId && l.mother_plant_id === context.motherPlantId);
    }
    if (l.scope_type === "genetic") {
      return Boolean(context.geneticId && l.genetic_id === context.geneticId);
    }
    return l.scope_type === "organization";
  });

  // Priority: mother_plant > genetic > organization
  const chosen =
    activeMatching.find((l) => l.scope_type === "mother_plant") ??
    activeMatching.find((l) => l.scope_type === "genetic") ??
    activeMatching.find((l) => l.scope_type === "organization") ??
    null;

  if (!chosen) {
    return {
      configured: false,
      displayText: "Sin límite configurado",
      limit: null,
      exceedsReference: false,
      actualTotal,
    };
  }

  return {
    configured: true,
    displayText: `${chosen.limit_value} ${chosen.limit_unit} (${chosen.source_reference})`,
    limit: chosen,
    exceedsReference: actualTotal > Number(chosen.limit_value),
    actualTotal,
  };
}
