import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { DeletionStep } from "./registry";

// Outside the app (the operator script, tests): every feature exports its deletion steps from
// src/features/<feature>/deletion-steps.ts (`deletionSteps`) and its index.ts registers them. Code that
// cannot load the feature indexes (plain Node, no Next) loads the same arrays by path here.

const FILE = "deletion-steps.ts";

/** Feature step files, relative to `featuresDir`, e.g. `lobby/deletion-steps.ts`. */
export function featureDeletionStepFiles(featuresDir: string): string[] {
  return readdirSync(featuresDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(featuresDir, d.name, FILE)))
    .map((d) => `${d.name}/${FILE}`);
}

/** True when the feature's index.ts registers its deletion steps. */
export function indexRegisters(featuresDir: string, file: string): boolean {
  const index = path.join(featuresDir, file.split("/")[0]!, "index.ts");
  if (!existsSync(index)) return false;
  const source = readFileSync(index, "utf8");
  return (
    source.includes('import { deletionSteps } from "./deletion-steps";') &&
    source.includes("registerDeletionSteps(deletionSteps);")
  );
}

/** Every feature's exported deletion steps, in feature-name order. */
export async function loadFeatureDeletionSteps(featuresDir: string): Promise<DeletionStep[]> {
  const out: DeletionStep[] = [];
  for (const file of featureDeletionStepFiles(featuresDir).sort()) {
    const mod = (await import(pathToFileURL(path.join(featuresDir, file)).href)) as {
      deletionSteps?: readonly DeletionStep[];
    };
    out.push(...(mod.deletionSteps ?? []));
  }
  return out;
}
