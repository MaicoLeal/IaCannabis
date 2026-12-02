# Reglas de Movimentación de Saldos e Integridad

## 1. Cuatro estados cuantitativos distintos (no editables libremente)

Los saldos de cada lote jamás se editan como campos sueltos. Se calculan sumando los deltas inmutables de `public.lot_movements`:

1. `en_evaluacion`: plantines recién ingresados esperando inspección/calidad.
2. `liberada_disponible`: plantines aprobados por Calidad/Admin disponibles para entrega.
3. `descartada`: plantines descartados (desde evaluación o desde liberada) con motivo obligatorio.
4. `entregada`: plantines entregados a productores registrados con comprobante.

## 2. Transiciones permitidas

| Movimiento | Quién autoriza | Delta Eval. | Delta Lib. | Delta Desc. | Delta Ent. | Validación obligatoria |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `entrada` | Admin, Operador | `+Q` | `0` | `0` | `0` | Creación de lote (`Q > 0`) |
| `liberacion` | Admin, Calidad | `-Q` | `+Q` | `0` | `0` | `Q <= en_evaluacion` |
| `descarte_evaluacion` | Admin, Calidad | `-Q` | `0` | `+Q` | `0` | `Q <= en_evaluacion` y motivo obligatorio |
| `descarte_liberado` | Admin, Calidad | `0` | `-Q` | `+Q` | `0` | `Q <= liberada_disponible` y motivo obligatorio |
| `entrega` | Admin, Operador | `0` | `-Q` | `0` | `+Q` | `Q <= liberada_disponible`, productor activo, comprobante e `idempotency_key` |
| `ajuste` | Admin, Calidad | `±Q` | `0` | `0` | `0` | `en_evaluacion ± Q >= 0` y motivo obligatorio |
| `estorno` | Admin, Calidad | `-orig` | `-orig` | `-orig` | `-orig` | Movimiento no estornado previamente, motivo obligatorio, ningún saldo queda `< 0` |

## 3. Fórmula de reconciliación

Para todo lote en todo instante:

$$\text{en\_evaluacion} + \text{liberada\_disponible} + \text{descartada} + \text{entregada} = \text{initial\_quantity} + \sum \text{ajustes\_netos}$$

Además, cada uno de los 4 estados cumple $\ge 0$.

## 4. Concurrencia e Idempotencia

- **Bloqueo determinístico sin deadlocks:** `rpc_create_delivery` ordena los `lot_id` ascendentemente y ejecuta `SELECT id FROM seedling_lots WHERE ... ORDER BY id ASC FOR UPDATE` antes de leer `lot_movements`. Dos entregas simultáneas sobre el mismo lote se serializan en el motor Postgres; si la suma excede el saldo liberado, la segunda falla limpiamente con `INSUFFICIENT_RELEASED_BALANCE`.
- **Idempotencia contra doble clic y reenvíos:** Todas las operaciones críticas aceptan `idempotency_key` (obligatoria en entregas) con bloqueo transaccional `pg_advisory_xact_lock` y tabla `idempotency_records`. Un reenvío repetido devuelve el resultado original (`idempotent_replay: true`) sin volver a descontar saldo.
- **Límites operacionales/documentales:** Si no hay límite configurado se muestra **"Sin límite configurado"**. Un límite configurado es puramente referencial y nunca reemplaza el conteo real.
