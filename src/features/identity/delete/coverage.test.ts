import path from "node:path";
import { describe, expect, it } from "vitest";
import { createPrismaClient } from "@/server/db-client";
import { MODEL_NAMES } from "@/server/db-models";
import { MODELS_WITHOUT_USER } from "../merge/registry";
import { allDeletionSteps } from "./delete-user";
import {
  featureDeletionStepFiles,
  indexRegisters,
  loadFeatureDeletionSteps,
} from "./feature-steps";
import { DELETION_IGNORED_MODELS, modelsWithoutDeletionStep, type DeletionStep } from "./registry";

// #81 C4: every model holding a `userId` field or a relation to User has a deletion step, or deleting an
// account would leave rows pointing at it (or lose them to an unreviewed cascade). DMMF-driven: Prisma 7
// carries the models and fields in the client's runtime data model (never connected here).

type Field = { name: string; kind: string; type: string };
type DataModel = { models: Record<string, { fields: Field[] }> };
const datamodel = (
  createPrismaClient("postgresql://unused@localhost:1/none") as unknown as {
    _runtimeDataModel: DataModel;
  }
)._runtimeDataModel;

const FEATURES = path.resolve(__dirname, "../..");

const touchesUser = (fields: Field[]) =>
  fields.some((f) => f.name === "userId" || (f.kind === "object" && f.type === "User"));

/** Models that need a step, read from the schema. */
const userModels = () =>
  Object.entries(datamodel.models)
    .filter(([name, m]) => !DELETION_IGNORED_MODELS.includes(name) && touchesUser(m.fields))
    .map(([name]) => name);

/** The coverage rule, naming every model without a step. */
function uncovered(steps: readonly DeletionStep[]): string[] {
  const covered = new Set(steps.map((s) => s.model));
  return userModels().filter((m) => !covered.has(m));
}

describe("account deletion coverage (#81 C4)", () => {
  it("reads a data model that matches Prisma.ModelName", () => {
    expect(Object.keys(datamodel.models).sort()).toEqual([...MODEL_NAMES].sort());
    expect(userModels().length).toBeGreaterThan(0);
  });

  it("has a deletion step for every model with a userId field or a User relation", async () => {
    const steps = allDeletionSteps(await loadFeatureDeletionSteps(FEATURES));
    const missing = uncovered(steps);
    expect(missing, `no deletion step registered for: ${missing.join(", ")}`).toEqual([]);
    expect(modelsWithoutDeletionStep(MODEL_NAMES, MODELS_WITHOUT_USER, steps)).toEqual([]);
  });

  it("fails naming the model when a step is missing", async () => {
    const steps = allDeletionSteps(await loadFeatureDeletionSteps(FEATURES)).filter(
      (s) => s.model !== "PersonalBest",
    );
    expect(uncovered(steps)).toEqual(["PersonalBest"]);
    expect(modelsWithoutDeletionStep(MODEL_NAMES, MODELS_WITHOUT_USER, steps)).toEqual([
      "PersonalBest",
    ]);
  });

  it("has one step per model, each for a real model", async () => {
    const models = allDeletionSteps(await loadFeatureDeletionSteps(FEATURES)).map((s) => s.model);
    expect(new Set(models).size).toBe(models.length);
    for (const m of models) expect(MODEL_NAMES).toContain(m);
  });

  it("registers every feature's step file from that feature's index", () => {
    const files = featureDeletionStepFiles(FEATURES);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => !indexRegisters(FEATURES, f))).toEqual([]);
  });
});
