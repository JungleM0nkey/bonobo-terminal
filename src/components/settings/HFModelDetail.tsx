import { useState, useEffect } from "react";
import { Stack, Text, Loader, Alert, Button } from "@bonobo/ui";
import { IconDownload } from "@tabler/icons-react";
import { getModelDetails, type HFModelDetail } from "../../services/huggingfaceApi.js";

interface Props {
  modelId: string;
  onDownload: (modelId: string, filename: string, totalBytes: number) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function HFModelDetail({ modelId, onDownload }: Props) {
  const [detail, setDetail] = useState<HFModelDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());

  useEffect(() => {
    getModelDetails(modelId)
      .then(setDetail)
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));
  }, [modelId]);

  if (loading) return <Loader size="xs" my="sm" />;
  if (error) return <Alert color="red">{error}</Alert>;
  if (!detail) return null;

  const handleDownload = (filename: string, totalBytes: number) => {
    setDownloading((prev) => new Set(prev).add(filename));
    onDownload(modelId, filename, totalBytes);
    setTimeout(() => {
      setDownloading((prev) => {
        const next = new Set(prev);
        next.delete(filename);
        return next;
      });
    }, 1000);
  };

  return (
    <Stack gap="xs" mt="sm">
      {detail.description && (
        <Text size="xs" c="dimmed" lineClamp={3}>{detail.description}</Text>
      )}

      {detail.files.length === 0 ? (
        <Text size="xs" c="dimmed">No GGUF files available</Text>
      ) : (
        <>
          <Text size="xs" fw={500}>Available quantizations:</Text>
          {detail.files.map((file) => (
            <div key={file.filename} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Text size="xs" style={{ fontFamily: "var(--font-mono)" }}>
                {file.filename} ({formatBytes(file.size)})
              </Text>
              <Button
                size="compact-xs"
                variant="light"
                leftSection={<IconDownload size={12} />}
                loading={downloading.has(file.filename)}
                onClick={() => handleDownload(file.filename, file.size)}
              >
                Download
              </Button>
            </div>
          ))}
        </>
      )}
    </Stack>
  );
}
