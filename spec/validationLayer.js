/**
/**
 * Mechanica Simulation Validation Layer
 *
 * Distinguishes initial conditions (used to run simulations) from
 * observational measurements (user-reported experimental outcomes).
 *
 * Compares calculated results against observational constraints without
 * modifying underlying simulation parameters or forcing artificial agreement.
 */

export const VALIDATION_STATUS = {
  CONSISTENT: "CONSISTENT",
  INCONSISTENT: "INCONSISTENT",
  NONE: "NONE",
};

/**
 * Metric parameter aliases mapped to canonical flightMetrics properties.
 */
export const PARAMETER_ALIASES = {
  range: "range",
  horizontalrange: "range",
  observedhorizontalrange: "range",
  distance: "range",
  horizontaldistance: "range",
  landingdistance: "range",

  maximumheight: "maximumHeight",
  maxheight: "maximumHeight",
  peakheight: "maximumHeight",
  observedmaximumheight: "maximumHeight",
  peakaltitude: "maximumHeight",
  maxaltitude: "maximumHeight",

  totalflighttime: "totalFlightTime",
  flighttime: "totalFlightTime",
  observedflighttime: "totalFlightTime",
  timeofflight: "totalFlightTime",
  duration: "totalFlightTime",
  hangtime: "totalFlightTime",
};

/**
 * Canonical parameter display metadata.
 */
export const PARAMETER_METADATA = {
  range: {
    label: "Observed range",
    simulatedLabel: "Simulated range",
    unit: "m",
    name: "Horizontal range",
  },
  maximumHeight: {
    label: "Observed maximum height",
    simulatedLabel: "Simulated maximum height",
    unit: "m",
    name: "Maximum height",
  },
  totalFlightTime: {
    label: "Observed flight time",
    simulatedLabel: "Simulated flight time",
    unit: "s",
    name: "Time of flight",
  },
};

/**
 * Configurable default validation tolerances.
 * Uses max(absoluteTolerance, relativeTolerance * |simulatedValue|).
 */
export const DEFAULT_VALIDATION_TOLERANCES = {
  range: { relative: 0.05, absolute: 1.0 }, // 5% or 1 meter
  maximumHeight: { relative: 0.05, absolute: 0.5 }, // 5% or 0.5 meter
  totalFlightTime: { relative: 0.05, absolute: 0.1 }, // 5% or 0.1 second
  default: { relative: 0.05, absolute: 1.0 },
};

/**
 * Normalizes input observations into an array of canonical observation records.
 * Accepts arrays of observation objects or key-value observation maps.
 *
 * @param {Array|Object|null|undefined} rawObservations
 * @returns {Array<{ parameter: string, observedValue: number, unit: string, originalText?: string }>}
 */
export function normalizeObservations(rawObservations) {
  if (!rawObservations) return [];

  const normalized = [];

  // 1. Array format: [{ parameter, observedValue, unit, originalText }]
  if (Array.isArray(rawObservations)) {
    for (const item of rawObservations) {
      if (!item || typeof item !== "object") continue;

      const rawKey = String(item.parameter || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
      const canonicalKey = PARAMETER_ALIASES[rawKey] || item.parameter;
      const numVal = Number(item.observedValue ?? item.value);

      if (!Number.isFinite(numVal)) continue;

      const meta = PARAMETER_METADATA[canonicalKey] || {};
      normalized.push({
        parameter: canonicalKey,
        observedValue: numVal,
        unit: item.unit || meta.unit || "",
        originalText: item.originalText || "",
      });
    }
    return normalized;
  }

  // 2. Object format: { observedHorizontalRange: 95, maximumHeight: 25 }
  if (typeof rawObservations === "object") {
    for (const [key, value] of Object.entries(rawObservations)) {
      const rawKey = key.trim().toLowerCase().replace(/[\s_-]+/g, "");
      const canonicalKey = PARAMETER_ALIASES[rawKey] || key;

      let numVal;
      let unit = "";
      let originalText = "";

      if (typeof value === "object" && value !== null) {
        numVal = Number(value.value ?? value.observedValue);
        unit = value.unit || "";
        originalText = value.originalText || "";
      } else {
        numVal = Number(value);
      }

      if (!Number.isFinite(numVal)) continue;

      const meta = PARAMETER_METADATA[canonicalKey] || {};
      normalized.push({
        parameter: canonicalKey,
        observedValue: numVal,
        unit: unit || meta.unit || "",
        originalText,
      });
    }
  }

  return normalized;
}

/**
 * Compares observational constraints against simulated flight metrics.
 *
 * @param {Object} flightMetrics - Computed metrics from solver / engine (range, maximumHeight, totalFlightTime).
 * @param {Array|Object} rawObservations - Observational constraints.
 * @param {Object} [options] - Validation configuration options.
 * @param {number} [options.relativeTolerance] - Global relative tolerance override (e.g. 0.05 for 5%).
 * @param {number} [options.absoluteTolerance] - Global absolute tolerance override.
 * @param {Object} [options.tolerances] - Per-parameter tolerance overrides.
 * @returns {Object} Validation result summary.
 */
export function validateObservations(flightMetrics, rawObservations, options = {}) {
  const observations = normalizeObservations(rawObservations);

  if (!observations || observations.length === 0) {
    return {
      hasObservations: false,
      overallStatus: VALIDATION_STATUS.NONE,
      results: [],
      consistentCount: 0,
      inconsistentCount: 0,
      unsupportedCount: 0,
    };
  }

  const results = [];
  let consistentCount = 0;
  let inconsistentCount = 0;
  let unsupportedCount = 0;

  for (const obs of observations) {
    const meta = PARAMETER_METADATA[obs.parameter];
    const simulatedVal = flightMetrics ? flightMetrics[obs.parameter] : undefined;

    if (simulatedVal === undefined || !Number.isFinite(Number(simulatedVal))) {
      unsupportedCount++;
      results.push({
        parameter: obs.parameter,
        label: meta?.name || obs.parameter,
        observedValue: obs.observedValue,
        simulatedValue: null,
        discrepancy: null,
        signedDiscrepancy: null,
        percentageDiscrepancy: null,
        tolerance: null,
        status: "UNSUPPORTED_METRIC",
        unit: obs.unit || meta?.unit || "",
        originalText: obs.originalText,
      });
      continue;
    }

    const simNum = Number(simulatedVal);
    const obsNum = Number(obs.observedValue);
    const absDiscrepancy = Math.abs(obsNum - simNum);
    const signedDiscrepancy = obsNum - simNum;

    // Tolerance determination
    const tolConfig = options.tolerances?.[obs.parameter] ||
      DEFAULT_VALIDATION_TOLERANCES[obs.parameter] ||
      DEFAULT_VALIDATION_TOLERANCES.default;

    const relTol = options.relativeTolerance !== undefined
      ? Number(options.relativeTolerance)
      : tolConfig.relative;

    const absTol = options.absoluteTolerance !== undefined
      ? Number(options.absoluteTolerance)
      : tolConfig.absolute;

    const allowedTolerance = Math.max(absTol, relTol * Math.abs(simNum));
    const isConsistent = absDiscrepancy <= allowedTolerance;
    const status = isConsistent ? VALIDATION_STATUS.CONSISTENT : VALIDATION_STATUS.INCONSISTENT;

    if (isConsistent) {
      consistentCount++;
    } else {
      inconsistentCount++;
    }

    const percentageDiscrepancy = simNum !== 0
      ? Math.round((absDiscrepancy / Math.abs(simNum)) * 10000) / 100
      : 0;

    results.push({
      parameter: obs.parameter,
      label: meta?.name || obs.parameter,
      observedLabel: meta?.label || `Observed ${obs.parameter}`,
      simulatedLabel: meta?.simulatedLabel || `Simulated ${obs.parameter}`,
      observedValue: Math.round(obsNum * 100) / 100,
      simulatedValue: Math.round(simNum * 100) / 100,
      discrepancy: Math.round(absDiscrepancy * 100) / 100,
      signedDiscrepancy: Math.round(signedDiscrepancy * 100) / 100,
      percentageDiscrepancy,
      tolerance: Math.round(allowedTolerance * 100) / 100,
      status,
      unit: obs.unit || meta?.unit || "",
      originalText: obs.originalText,
    });
  }

  const overallStatus = inconsistentCount > 0
    ? VALIDATION_STATUS.INCONSISTENT
    : (consistentCount > 0 ? VALIDATION_STATUS.CONSISTENT : VALIDATION_STATUS.NONE);

  return {
    hasObservations: true,
    overallStatus,
    results,
    consistentCount,
    inconsistentCount,
    unsupportedCount,
  };
}

/**
 * Formats a validation result into a readable markdown/text report.
 *
 * @param {Object} validationResult
 * @returns {string}
 */
export function formatValidationReport(validationResult) {
  if (!validationResult || !validationResult.hasObservations) {
    return "No observational measurements provided.";
  }

  const lines = [];
  lines.push(`SIMULATION VALIDATION: ${validationResult.overallStatus}`);
  lines.push("");

  for (const r of validationResult.results) {
    lines.push(`Parameter: ${r.label} [${r.status}]`);
    lines.push(`  Observed:  ${r.observedValue} ${r.unit}`);
    lines.push(`  Simulated: ${r.simulatedValue} ${r.unit}`);
    lines.push(`  Discrepancy: ${r.discrepancy} ${r.unit} (${r.percentageDiscrepancy}%)`);
    lines.push(`  Allowed Tolerance: ${r.tolerance} ${r.unit}`);
    lines.push("");
  }

  return lines.join("\n");
}

