// The guest merge (#56) and the account deletion (#81) run every registered step or refuse (fail
// closed). Steps register when their feature's index is evaluated, and `next dev` gives each route graph
// its own registry instance, so the sign-in and sign-up actions (and `/settings`' delete action) only see
// the steps this graph imports (#36). Import every feature that registers one (its index registers its
// deletion steps too): identity's own merge steps come with its merge (`identity/merge/steps.ts`), its
// deletion steps with `deleteUser`. Every module imported bare here, and this file, is listed in
// package.json `sideEffects` (#986), or the bundler drops it.
import "@/features/lobby";
import "@/features/results";
import "@/features/stats";
