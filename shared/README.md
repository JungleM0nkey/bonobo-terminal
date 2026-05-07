# @bonobo/shared-schemas

Zod schemas and live HuggingFace response fixtures shared between the `server/` and `src/` workspaces. Single source of truth for the modelPortal API surface types.

## Layout

| Path | Purpose |
|---|---|
| `index.ts` | Re-exports every schema + `z.infer` type |
| `src/modelPortal.ts` | **Egress schemas** — what our `/api/models/*` routes send to the frontend |
| `src/modelCapabilities.ts` | **Capability derivation** — single source of truth for `vision`/`tool use`/`thinking`/etc. tags. Three derivers (`capabilitiesFromHFResult`, `capabilitiesFromPreset`, `capabilitiesFromGguf`) all return the same `ModelCapabilities` shape so any renderer can stay decoupled from the input type. |
| `src/hfIngress.ts` | **Ingress schemas** — what HuggingFace sends us; used by service functions before they trust the payload |
| `src/__tests__/schemas.test.ts` | Round-trip tests: ingress fixtures `.parse()` cleanly; egress schemas accept valid synthetic examples + reject invalid |
| `src/__tests__/fixtures/hf/*.json` | Canonical live HF responses. Ground truth for ingress schemas. |

## Design principle: ingress ≠ egress

HF owns the shape of their responses; we own the shape of our API. Keeping ingress and egress schemas deliberately separate means:
- HF adds a field → ingress schema accepts it (via `.passthrough()`); egress schema doesn't leak it to the frontend unless we add it ourselves.
- No coordinated client-server deploys when HF drifts.
- The service layer becomes the single place where HF's shape is projected into our internal shape — intentional, not accidental.

## Adding a new schema

1. **Know the actual shape.** Read the existing type or JSON response. For egress, grep the backend route handler. For ingress, `curl` live HF with appropriate params and read the body.
2. **Define the schema** in the right file:
   - Egress → `src/modelPortal.ts`
   - Ingress → `src/hfIngress.ts`
3. **Derive the TS type** via `z.infer`:
   ```ts
   export const FooSchema = z.object({ ... });
   export type Foo = z.infer<typeof FooSchema>;
   ```
4. **Re-export** both from `index.ts`.
5. **Capture a fixture** if ingress: `curl ... > src/__tests__/fixtures/hf/foo.json`.
6. **Add a round-trip test** in `schemas.test.ts`:
   ```ts
   it("FooSchema.parse(fixture) does not throw", () => {
     const fixture = JSON.parse(readFileSync("...foo.json", "utf8"));
     expect(() => FooSchema.parse(fixture)).not.toThrow();
   });
   ```
7. Wire the schema into the consumer:
   - Backend route: `jsonValidated(c, FooSchema, body)` in `server/src/routes/models.ts`
   - Backend service: `FooSchema.parse(await res.json())` at the HF boundary
   - Frontend: `withHint(res, FooSchema)` in `src/services/modelPortalApi.ts`

## Refreshing HF fixtures when they drift

If an ingress schema test starts failing, HF probably changed something. The correct response:

1. `curl` the live HF endpoint with the exact params used in production; save over the stale fixture.
2. Diff the old vs new fixture — is the change expected? Is anything removed/renamed? A new required field?
3. Update the ingress schema to match reality. Run the schema test — passes.
4. Check consumers: does `checkForUpdates` (or whoever reads the field) still work? The shape test passes but the semantic may have shifted.

Do NOT `.passthrough()` a broken schema just to make the test green. The fixture drift is the signal.

## Consumers

- `server/src/lib/jsonValidated.ts` — egress gate for route handlers. Every `modelPortal` route emits through this helper.
- `server/src/services/modelPortal.ts` — ingress `.parse()` in `searchModels`, `getRepoInfo`, `getRepoTree`.
- `src/services/modelPortalApi.ts` — frontend `withHint(res, schema)` via `.safeParse`; throws `PortalError{kind:"shape-drift"}` on failure.
- `src/stores/modelsStore.ts` — catches `PortalError`, propagates to `shapeDriftError` state.
- `src/views/models/components/ShapeDriftBanner.tsx` — dev-facing banner when drift hits.

`src/types/modelPortal.ts` used to exist as a manually-maintained copy of the server types; **deleted** during Cluster C. Frontend now imports types from this package.

## Dependencies

- `zod@^3.24.0`. Pinned; Zod v4 migration is explicitly future work (breaking changes in `.safeParse` error shape that banner formatting depends on).

## Reference

Full origin story + design rationale: `../docs/archive/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md`. Particularly Appendix A (endpoint enumeration) and Appendix B (synthetic-drift trip-wire procedure).
