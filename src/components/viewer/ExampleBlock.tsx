import { type ComponentType, type ReactNode } from "react";
import { ErrorBoundary, StreamingMarkdown } from "@bonobo/ui";
import styles from "./viewer.module.css";

interface Props {
  name: string;
  source: string;
  render: () => ReactNode;
}

export function ExampleBlock({ name, source, render }: Props) {
  const fenced = "```tsx\n" + source + "\n```";
  const StoryComponent = render as ComponentType;

  return (
    <section className={styles.example}>
      <header className={styles.exampleHeader}>
        <span className={styles.exampleName}>{name}</span>
      </header>
      <div className={styles.exampleSplit}>
        <div className={styles.previewPane}>
          <ErrorBoundary>
            <StoryComponent />
          </ErrorBoundary>
        </div>
        <div className={styles.codePane}>
          {source ? (
            <StreamingMarkdown content={fenced} />
          ) : (
            <pre>(source unavailable)</pre>
          )}
        </div>
      </div>
    </section>
  );
}
