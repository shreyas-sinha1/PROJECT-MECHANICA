import { describe, it, expect } from "vitest";
import {
  validateObservations,
  normalizeObservations,
  formatValidationReport,
  VALIDATION_STATUS,
} from "../validationLayer.js";
import { computeProjectileMotion } from "../../modules/projectileMotion/index.js";
import { createEngine } from "../../core/engine.js";
import { loadSimulationSpec } from "../adapter.js";
import { processRawInterpretation } from "../../server/interpretationCore.js";

describe("Simulation Validation Layer", () => {
  // Test scenario base initial conditions:
  // v = 20 m/s, θ = 35°, h0 = 18 m, g = 9.81 m/s²
  const baseParameters = {
    initialVelocity: 20,
    launchAngleDegrees: 35,
    gravity: 9.81,
    launchHeight: 18,
  };

  const computedMotion = computeProjectileMotion(baseParameters, 1 / 120);
  const flightMetrics = computedMotion.flightMetrics;

  describe("Physics Engine Metric Baseline", () => {
    it("computes baseline flight metrics matching theoretical prediction (~55.93 m range)", () => {
      expect(flightMetrics.range).toBeCloseTo(55.93, 1);
      expect(flightMetrics.maximumHeight).toBeCloseTo(24.71, 1);
      expect(flightMetrics.totalFlightTime).toBeCloseTo(3.41, 1);
    });
  });

  describe("Test A — Inconsistent Observation", () => {
    it("detects inconsistent observed range of 95m against ~55.93m simulated range", () => {
      const observations = [
        {
          parameter: "range",
          observedValue: 95,
          unit: "m",
          originalText: "observed to land 95 metres horizontally from the platform's base",
        },
      ];

      const validation = validateObservations(flightMetrics, observations);

      expect(validation.hasObservations).toBe(true);
      expect(validation.overallStatus).toBe(VALIDATION_STATUS.INCONSISTENT);
      expect(validation.inconsistentCount).toBe(1);
      expect(validation.consistentCount).toBe(0);

      const result = validation.results[0];
      expect(result.parameter).toBe("range");
      expect(result.observedValue).toBe(95);
      expect(result.simulatedValue).toBeCloseTo(55.93, 2);
      expect(result.discrepancy).toBeCloseTo(39.07, 2);
      expect(result.signedDiscrepancy).toBeCloseTo(39.07, 2);
      expect(result.status).toBe(VALIDATION_STATUS.INCONSISTENT);
    });

    it("handles key-value alias 'observedHorizontalRange' as inconsistent observation", () => {
      const observations = {
        observedHorizontalRange: 95,
      };

      const validation = validateObservations(flightMetrics, observations);

      expect(validation.hasObservations).toBe(true);
      expect(validation.overallStatus).toBe(VALIDATION_STATUS.INCONSISTENT);
      expect(validation.results[0].parameter).toBe("range");
      expect(validation.results[0].discrepancy).toBeCloseTo(39.07, 2);
    });
  });

  describe("Test B — Consistent Observation", () => {
    it("passes validation when observed range matches simulated range within tolerance", () => {
      // 55.93 m is within tolerance of ~55.927 m
      const observations = [
        {
          parameter: "range",
          observedValue: 55.93,
          unit: "m",
          originalText: "lands 55.93 m horizontally",
        },
      ];

      const validation = validateObservations(flightMetrics, observations);

      expect(validation.hasObservations).toBe(true);
      expect(validation.overallStatus).toBe(VALIDATION_STATUS.CONSISTENT);
      expect(validation.consistentCount).toBe(1);
      expect(validation.inconsistentCount).toBe(0);

      const result = validation.results[0];
      expect(result.parameter).toBe("range");
      expect(result.status).toBe(VALIDATION_STATUS.CONSISTENT);
      expect(result.discrepancy).toBeLessThanOrEqual(result.tolerance);
    });

    it("passes validation when observation is within 5% relative tolerance", () => {
      // 5% of 55.93 is ~2.8m, so 57m should be consistent
      const observations = [{ parameter: "range", observedValue: 57.0, unit: "m" }];
      const validation = validateObservations(flightMetrics, observations);

      expect(validation.overallStatus).toBe(VALIDATION_STATUS.CONSISTENT);
    });
  });

  describe("Test C — Missing Observation", () => {
    it("reports no observations when null, undefined, or empty array is provided", () => {
      const vNull = validateObservations(flightMetrics, null);
      expect(vNull.hasObservations).toBe(false);
      expect(vNull.overallStatus).toBe(VALIDATION_STATUS.NONE);
      expect(vNull.results).toHaveLength(0);

      const vEmpty = validateObservations(flightMetrics, []);
      expect(vEmpty.hasObservations).toBe(false);
      expect(vEmpty.overallStatus).toBe(VALIDATION_STATUS.NONE);
      expect(vEmpty.results).toHaveLength(0);

      const vUndefined = validateObservations(flightMetrics, undefined);
      expect(vUndefined.hasObservations).toBe(false);
      expect(vUndefined.overallStatus).toBe(VALIDATION_STATUS.NONE);
    });
  });

  describe("Test D — Multiple Observations", () => {
    it("independently compares multiple observed metrics against simulated results", () => {
      const observations = [
        { parameter: "range", observedValue: 95.0, unit: "m" }, // Inconsistent (simulated ~55.93)
        { parameter: "maximumHeight", observedValue: 24.7, unit: "m" }, // Consistent (simulated ~24.71)
        { parameter: "totalFlightTime", observedValue: 3.4, unit: "s" }, // Consistent (simulated ~3.41)
      ];

      const validation = validateObservations(flightMetrics, observations);

      expect(validation.hasObservations).toBe(true);
      expect(validation.results).toHaveLength(3);
      expect(validation.inconsistentCount).toBe(1);
      expect(validation.consistentCount).toBe(2);
      expect(validation.overallStatus).toBe(VALIDATION_STATUS.INCONSISTENT);

      const rangeRes = validation.results.find((r) => r.parameter === "range");
      expect(rangeRes.status).toBe(VALIDATION_STATUS.INCONSISTENT);
      expect(rangeRes.discrepancy).toBeCloseTo(39.07, 1);

      const heightRes = validation.results.find((r) => r.parameter === "maximumHeight");
      expect(heightRes.status).toBe(VALIDATION_STATUS.CONSISTENT);
      expect(heightRes.discrepancy).toBeLessThan(0.1);

      const timeRes = validation.results.find((r) => r.parameter === "totalFlightTime");
      expect(timeRes.status).toBe(VALIDATION_STATUS.CONSISTENT);
      expect(timeRes.discrepancy).toBeLessThan(0.1);
    });

    it("reports overall CONSISTENT when all multiple observations pass", () => {
      const observations = [
        { parameter: "range", observedValue: 56.0, unit: "m" },
        { parameter: "maximumHeight", observedValue: 24.7, unit: "m" },
        { parameter: "totalFlightTime", observedValue: 3.4, unit: "s" },
      ];

      const validation = validateObservations(flightMetrics, observations);
      expect(validation.overallStatus).toBe(VALIDATION_STATUS.CONSISTENT);
      expect(validation.inconsistentCount).toBe(0);
      expect(validation.consistentCount).toBe(3);
    });
  });

  describe("Configurable Tolerances", () => {
    it("respects custom absolute tolerance override", () => {
      // Simulated range ~55.93, observed 60 -> discrepancy 4.07
      const observations = [{ parameter: "range", observedValue: 60.0, unit: "m" }];

      // Default tolerance allows ~2.8m -> inconsistent
      const defaultVal = validateObservations(flightMetrics, observations);
      expect(defaultVal.overallStatus).toBe(VALIDATION_STATUS.INCONSISTENT);

      // Relaxed absolute tolerance of 5.0m -> consistent
      const relaxedVal = validateObservations(flightMetrics, observations, {
        absoluteTolerance: 5.0,
      });
      expect(relaxedVal.overallStatus).toBe(VALIDATION_STATUS.CONSISTENT);
    });

    it("respects per-parameter tolerance overrides", () => {
      const observations = [{ parameter: "range", observedValue: 60.0, unit: "m" }];
      const val = validateObservations(flightMetrics, observations, {
        tolerances: {
          range: { relative: 0.1, absolute: 5.0 }, // 10% or 5m
        },
      });
      expect(val.overallStatus).toBe(VALIDATION_STATUS.CONSISTENT);
    });
  });

  describe("Observation Normalization & Aliases", () => {
    it("normalizes diverse alias forms into canonical names", () => {
      const raw = [
        { parameter: "Horizontal Range", observedValue: "100", unit: "m" },
        { parameter: "peak_height", observedValue: 30, unit: "m" },
        { parameter: "flightTime", observedValue: 4.5, unit: "s" },
      ];

      const normalized = normalizeObservations(raw);
      expect(normalized[0].parameter).toBe("range");
      expect(normalized[0].observedValue).toBe(100);
      expect(normalized[1].parameter).toBe("maximumHeight");
      expect(normalized[2].parameter).toBe("totalFlightTime");
    });

    it("handles key-value dictionary input", () => {
      const raw = {
        observedHorizontalRange: 95,
        observedMaximumHeight: 25,
      };

      const normalized = normalizeObservations(raw);
      expect(normalized).toHaveLength(2);
      expect(normalized.find((n) => n.parameter === "range").observedValue).toBe(95);
      expect(normalized.find((n) => n.parameter === "maximumHeight").observedValue).toBe(25);
    });
  });

  describe("Adapter Integration & Non-Interference", () => {
    it("loads spec into engine and produces validation result without altering initial conditions", () => {
      const engine = createEngine({});

      const specWithObs = {
        version: "1.0",
        module: "projectileMotion",
        parameters: {
          initialVelocity: 20,
          launchAngleDegrees: 35,
          gravity: 9.81,
          launchHeight: 18,
        },
        metadata: {
          observations: [
            { parameter: "range", observedValue: 95, unit: "m" },
          ],
        },
      };

      const result = loadSimulationSpec(engine, specWithObs, { autoLaunch: false });

      expect(result.valid).toBe(true);
      expect(result.validation).toBeDefined();
      expect(result.validation.hasObservations).toBe(true);
      expect(result.validation.overallStatus).toBe(VALIDATION_STATUS.INCONSISTENT);
      expect(result.validation.results[0].discrepancy).toBeCloseTo(39.07, 1);

      // Verify engine parameters remain original initial conditions (NOT overwritten by 95)
      const engineState = engine.getState();
      expect(engineState.parameters.initialVelocity).toBe(20);
      expect(engineState.parameters.launchAngleDegrees).toBe(35);
      expect(engineState.parameters.gravity).toBe(9.81);
      expect(engineState.parameters.launchHeight).toBe(18);

      // Verify engine calculated range is still ~55.93, NOT 95
      expect(engineState.flightMetrics.range).toBeCloseTo(55.93, 1);
    });
  });

  describe("Interpretation Core Metadata Flow", () => {
    it("propagates observations to spec.metadata.observations in processRawInterpretation", () => {
      const mockParsed = {
        isPhysicsQuestion: true,
        module: "projectileMotion",
        isSupported: true,
        isAmbiguous: false,
        isContradictory: false,
        parameters: {
          initialVelocity: 20,
          launchAngleDegrees: 35,
          gravity: 9.81,
          launchHeight: 18,
        },
        missingRequiredParameters: [],
        requestedOutputs: ["range"],
        unknowns: [],
        constraints: [],
        unitConversions: [
          { originalText: "72 km/h", parameter: "initialVelocity", convertedValue: 20, convertedUnit: "m/s" },
        ],
        observations: [
          {
            parameter: "range",
            observedValue: 95,
            unit: "m",
            originalText: "land 95 metres horizontally",
          },
        ],
        canLaunch: true,
        explanation: "Projectile launched from 18m platform at 20 m/s and 35 degrees.",
      };

      const result = processRawInterpretation(
        mockParsed,
        "A projectile is launched from an elevated platform at 72 km/h at 35°. The platform is 18m high. It is observed to land 95 metres horizontally."
      );

      expect(result.canLaunch).toBe(true);
      expect(result.spec).not.toBeNull();
      expect(result.spec.parameters.initialVelocity).toBe(20);
      expect(result.spec.parameters.launchHeight).toBe(18);

      // Observations preserved in metadata
      expect(result.spec.metadata.observations).toBeDefined();
      expect(result.spec.metadata.observations).toHaveLength(1);
      expect(result.spec.metadata.observations[0].observedValue).toBe(95);
      expect(result.spec.metadata.observations[0].parameter).toBe("range");
    });
  });

  describe("Report Formatting", () => {
    it("generates structured text report", () => {
      const observations = [{ parameter: "range", observedValue: 95.0, unit: "m" }];
      const val = validateObservations(flightMetrics, observations);
      const report = formatValidationReport(val);

      expect(report).toContain("SIMULATION VALIDATION: INCONSISTENT");
      expect(report).toContain("Observed:  95 m");
      expect(report).toContain("Simulated: 55.93 m");
      expect(report).toContain("Discrepancy: 39.07 m");
    });
  });
});

