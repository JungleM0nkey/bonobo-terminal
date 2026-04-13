import { test, expect } from "bun:test";
import { mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildManifest } from "./build-federation-manifest";

const TMP = join(import.meta.dir, "__tmp__");

function setup(metaContent?: string) {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(join(TMP, "src/components/Foo"), { recursive: true });
  mkdirSync(join(TMP, "src/federation"), { recursive: true });

  writeFileSync(
    join(TMP, "src/components/Foo/Foo.stories.tsx"),
    `export const Basic = () => <div>hi</div>;\n\nexport const Alt: StoryFn = () => <div>alt</div>;\n`,
  );
  writeFileSync(
    join(TMP, "src/components/_meta.ts"),
    metaContent ??
      `export const COMPONENT_META = [\n  { slug: "foo", name: "Foo", category: "Inputs" as const, description: "Foo." },\n];\n`,
  );
}

test("emits manifest.generated.ts with imports + source strings", () => {
  setup();
  buildManifest({ root: TMP });

  const out = readFileSync(join(TMP, "src/federation/manifest.generated.ts"), "utf8");
  expect(out).toContain('import * as FooStories from "../components/Foo/Foo.stories"');
  expect(out).toContain("export const components: ComponentBundle[]");
  expect(out).toContain('"Basic"');
  expect(out).toContain('"Alt"');
  expect(out).toContain("FooStories as any).Basic");
  expect(out).toContain("export const Alt: StoryFn");
});

test("fails when a _meta entry has no stories file", () => {
  setup(
    `export const COMPONENT_META = [{ slug: "gone", name: "Gone", category: "Inputs" as const, description: "" }];\n`,
  );
  expect(() => buildManifest({ root: TMP })).toThrow(/Gone.*missing/i);
});
