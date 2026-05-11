import { useEffect, useState } from "react";
import { Button, TextInput, Select, Alert } from "@bonobo/ui";
import { IconDatabase, IconSparkles } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api";
import { SettingSection, SettingBlock } from "../SettingSection";
import classes from "./KbPanel.module.css";

// Suggested hosts (from network-hosts.json, hardcoded for now)
const QDRANT_HOSTS = [
  { label: "Melmbox Qdrant", value: "http://192.168.30.50:6333" },
  { label: "Local Qdrant", value: "http://localhost:6333" },
];
const OLLAMA_HOSTS = [
  { label: "Melmbox Ollama", value: "http://192.168.30.50:11434" },
  { label: "Local Ollama", value: "http://localhost:11434" },
];

export function KnowledgeConfigPanel() {
  const [, setConfig] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<any>(null);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    apiFetch("/api/knowledge/config").then(async (res) => {
      const data = await res.json();
      setConfig(data);
      setForm({
        vectorStore: { ...data.vectorStore },
        embeddings: { ...data.embeddings },
      });
    });
  }, []);

  const handleChange = (section: string, key: string, value: any) => {
    setForm((prev: any) => ({
      ...prev,
      [section]: { ...prev[section], [key]: value },
    }));
  };

  const handleTest = async () => {
    setSaving(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch("/api/knowledge/config/test", {
        method: "POST",
        body: JSON.stringify(form),
      });
      const data = await res.json();
      setProbe(data);
      if (data.vectorStore?.ok && data.embeddings?.ok) {
        setBanner("Test succeeded. Ready to save.");
      } else {
        setBanner("Test failed. Check config and try again.");
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch("/api/knowledge/config", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      if (res.status === 409) {
        const data = await res.json();
        setBanner(
          `Re-embed required: Existing collection has ${data.existingVectorSize} dims, but model produces ${data.expectedVectorSize}. Points: ${data.pointCount}`
        );
        setError("VECTOR_DIM_MISMATCH");
      } else if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Unknown error");
      } else {
        setBanner("Saved and applied.");
        setError(null);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (!form) return <div>Loading...</div>;

  return (
    <div>
      {banner && <Alert color={error ? "red" : "green"}>{banner}</Alert>}
      <SettingSection icon={<IconDatabase size={12} />} title="Vector Store">
        <SettingBlock>
          <Select
            label="Qdrant Host"
            value={form.vectorStore.url}
            onChange={(v) => handleChange("vectorStore", "url", v)}
            data={QDRANT_HOSTS}
          />
          <TextInput
            label="Collection"
            value={form.vectorStore.collection}
            onChange={(e) => handleChange("vectorStore", "collection", e.target.value)}
          />
        </SettingBlock>
      </SettingSection>
      <SettingSection icon={<IconSparkles size={12} />} title="Embeddings">
        <SettingBlock>
          <Select
            label="Ollama Host"
            value={form.embeddings.baseUrl}
            onChange={(v) => handleChange("embeddings", "baseUrl", v)}
            data={OLLAMA_HOSTS}
          />
          <TextInput
            label="Model"
            value={form.embeddings.model}
            onChange={(e) => handleChange("embeddings", "model", e.target.value)}
          />
          <TextInput
            label="Dimensions (null = auto)"
            value={form.embeddings.dimensions ?? ""}
            onChange={(e) => handleChange("embeddings", "dimensions", e.target.value === "" ? null : Number(e.target.value))}
          />
        </SettingBlock>
      </SettingSection>
      <div className={classes.knowledgeConfigActions}>
        <Button onClick={handleTest} loading={saving} variant="default">Test</Button>
        <Button onClick={handleSave} loading={saving} color="green">Save</Button>
      </div>
      {error && <Alert color="red" className={classes.knowledgeConfigAlert}>{error}</Alert>}
      {probe && (
        <Alert
          color={probe.vectorStore?.ok && probe.embeddings?.ok ? "green" : "red"}
          className={classes.knowledgeConfigAlert}
        >
          <div>Probe result:</div>
          <pre className={classes.probeResult}>{JSON.stringify(probe, null, 2)}</pre>
        </Alert>
      )}
    </div>
  );
}
