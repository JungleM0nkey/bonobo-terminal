import type { Story } from "@ladle/react";
import { ChatSidebar } from "./ChatSidebar";
import type { ChatSidebarItem } from "../../types";

const conversations: ChatSidebarItem[] = [
  { id: "1", title: "Debugging the auth flow", messageCount: 24, updatedAt: Date.now() - 60_000 },
  { id: "2", title: "Deploy to production", messageCount: 8, updatedAt: Date.now() - 3_600_000 },
  { id: "3", title: "CSS grid layout help", messageCount: 3, updatedAt: Date.now() - 86_400_000 },
  { id: "4", title: "Refactor database schema", messageCount: 42, updatedAt: Date.now() - 604_800_000 },
];

export const Default: Story = () => (
  <div style={{ width: 280, height: 500 }}>
    <ChatSidebar
      conversations={conversations}
      activeId="1"
      onSelect={(id) => console.log("Select:", id)}
      onDelete={(id) => console.log("Delete:", id)}
      onClearAll={() => console.log("Clear all")}
      onExportJSON={(id) => console.log("Export JSON:", id)}
      onExportMarkdown={(id) => console.log("Export MD:", id)}
    />
  </div>
);

export const Empty: Story = () => (
  <div style={{ width: 280, height: 500 }}>
    <ChatSidebar
      conversations={[]}
      activeId={null}
      onSelect={() => {}}
      onDelete={() => {}}
      onClearAll={() => {}}
    />
  </div>
);
