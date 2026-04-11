import { FileAttachmentChip } from "./FileAttachmentChip";

export const ImageFile = () => {
  const file = new File(["image-data"], "photo.jpg", { type: "image/jpeg" });
  // 1x1 red pixel PNG as a placeholder preview
  const previewUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
  return (
    <FileAttachmentChip
      file={file}
      previewUrl={previewUrl}
      onRemove={() => console.log("remove")}
    />
  );
};

export const TextFile = () => {
  const file = new File(["# README"], "README.md", { type: "text/markdown" });
  return (
    <FileAttachmentChip
      file={file}
      previewUrl={null}
      isTextFile
      onRemove={() => console.log("remove")}
    />
  );
};
