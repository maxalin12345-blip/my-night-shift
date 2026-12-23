import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { EvalSuite, SimulationScenario } from "@future-agi/omega-core";
import evalJson from "../omega.eval.json" with { type: "json" };
import simulationJson from "../omega.simulation.json" with { type: "json" };
import { createNightShiftApp, runNightShiftWithReceipt } from "../quickstart.js";

const mode = process.argv[2];

if (mode === "eval") {
  const app = createNightShiftApp();
  const result = await app.evaluate(evalJson as EvalSuite);
  const proof = {
    id: result.id,
    passed: result.passed,
    score: result.score,
    passedCases: result.passedCases,
    failedCases: result.failedCases,
    cases: result.caseResults.map((testCase) => ({
      id: testCase.id,
      passed: testCase.passed,
      score: testCase.score,
      traceId: testCase.traceId,
      judges: testCase.judgeResults.map((judge) => ({
        id: judge.id,
        passed: judge.passed,
        score: judge.score,
        reason: judge.reason
      }))
    })),
    failures: result.caseResults
      .filter((testCase) => !testCase.passed)
      .map((testCase) => ({
        id: testCase.id,
        error: testCase.error,
        judges: testCase.judgeResults.map((judge) => ({
          id: judge.id,
          reason: judge.reason
        }))
      }))
  };
  persistProof(".omega/proofs/eval-result.json", proof);
  console.log(JSON.stringify(proof, null, 2));
  if (!result.passed) process.exitCode = 1;
} else if (mode === "simulate") {
  const app = createNightShiftApp();
  const result = await app.simulate(simulationJson as SimulationScenario);
  const proof = {
    id: result.id,
    passed: result.passed,
    score: result.score,
    passedTurns: result.passedTurns,
    failedTurns: result.failedTurns,
    turns: result.turnResults.map((turn) => ({
      id: turn.id,
      passed: turn.passed,
      score: turn.score,
      traceId: turn.traceId,
      judges: turn.judgeResults.map((judge) => ({
        id: judge.id,
        passed: judge.passed,
        score: judge.score,
        reason: judge.reason
      }))
    })),
    failures: result.turnResults
      .filter((turn) => !turn.passed)
      .map((turn) => ({
        id: turn.id,
        judges: turn.judgeResults.map((judge) => ({
          id: judge.id,
          reason: judge.reason
        }))
      }))
  };
  persistProof(".omega/proofs/simulation-result.json", proof);
  console.log(JSON.stringify(proof, null, 2));
  if (!result.passed) process.exitCode = 1;
} else if (mode === "trace") {
  const marker = "OMEGA_RUNTIME_GEMINI_OK";
  const result = await runNightShiftWithReceipt(`Reply exactly: ${marker}`);
  const proof = {
    id: "night-shift-runtime-smoke",
    passed: result.content.trim() === marker,
    traceId: result.traceId,
    model: result.model
  };
  persistProof(".omega/proofs/workflow-run.json", proof);
  console.log(JSON.stringify(proof, null, 2));
  if (!proof.passed) process.exitCode = 1;
} else {
  console.error("Usage: npm run trace | npm run eval | npm run simulate");
  process.exitCode = 2;
}

function persistProof(path: string, value: unknown): void {
  const file = resolve(path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
