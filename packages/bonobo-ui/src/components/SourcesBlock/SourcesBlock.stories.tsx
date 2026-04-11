import { SourcesBlock } from "./SourcesBlock";
import type { SourceCitation } from "../../types/tools";

const sources: SourceCitation[] = [
  { url: "https://react.dev/reference/react/useState", title: "useState - React" },
  { url: "https://mantine.dev/core/button/", title: "Button - Mantine" },
  { url: "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API", title: "Fetch API - MDN" },
];

export const Default = () => <SourcesBlock sources={sources} />;
