import type { ReactNode } from "react";
import { PageHeader } from "@bonobo/ui";
import type { ComponentBundle } from "./remoteLoader";
import { ExampleBlock } from "./ExampleBlock";
import styles from "./viewer.module.css";

interface Props {
  entry: ComponentBundle;
  headerExtra?: ReactNode;
}

export function ComponentPage({ entry, headerExtra }: Props) {
  return (
    <div className={styles.content}>
      <PageHeader
        overline={entry.category}
        title={entry.name}
        description={entry.description}
        actions={headerExtra}
      />

      {entry.examples.length === 0 ? (
        <div className={styles.empty}>
          No stories yet for <code>{entry.name}</code>.
        </div>
      ) : (
        entry.examples.map((example) => (
          <ExampleBlock
            key={example.name}
            name={example.name}
            source={example.source}
            render={example.render as () => ReactNode}
          />
        ))
      )}
    </div>
  );
}
