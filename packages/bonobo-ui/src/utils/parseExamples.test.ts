import { test, expect } from "bun:test";
import { splitStorySource } from "./parseExamples";

test("splits two story exports", () => {
  const raw = [
    'export const Basic = () => <div>basic</div>;',
    '',
    'export const WithProps: StoryFn = () => <div>props</div>;',
  ].join("\n");
  const chunks = splitStorySource(raw);
  expect(chunks).toEqual([
    { name: "Basic", source: "export const Basic = () => <div>basic</div>;" },
    { name: "WithProps", source: "export const WithProps: StoryFn = () => <div>props</div>;" },
  ]);
});

test("returns empty array when no exports", () => {
  expect(splitStorySource("// just a comment\n")).toEqual([]);
});
