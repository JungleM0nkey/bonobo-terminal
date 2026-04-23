import { useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Group, Modal, TextInput } from "@bonobo/ui";
import {
  IconSquare,
  IconArrowRight,
  IconTextSize,
  IconTrash,
  IconCheck,
  IconX,
} from "@tabler/icons-react";
import classes from "./AnnotationCanvas.module.css";

export type AnnotationTool = "rectangle" | "arrow" | "text";

interface Point { x: number; y: number; }

interface Annotation {
  tool: AnnotationTool;
  points: Point[];
  color: string;
  text?: string;
}

interface Props {
  imageUrl: string;
  onSave: (annotatedBlob: Blob) => void;
  onCancel: () => void;
}

export function AnnotationCanvas({ imageUrl, onSave, onCancel }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<AnnotationTool>("rectangle");
  const [color, setColor] = useState("#FF6B6B");
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [currentAnnotation, setCurrentAnnotation] = useState<Annotation | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [textInput, setTextInput] = useState<{ x: number; y: number; value: string; displayX: number; displayY: number } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    const img = new Image();
    img.onload = () => {
      if (!cancelled) {
        imageRef.current = img;
        setSize({ width: img.naturalWidth, height: img.naturalHeight });
      }
    };
    img.onerror = () => {
      if (!cancelled) setLoadError(true);
    };
    img.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = size.width;
    canvas.height = size.height;

    ctx.drawImage(img, 0, 0);

    for (const ann of annotations) {
      ctx.strokeStyle = ann.color;
      ctx.fillStyle = ann.color;
      ctx.lineWidth = 3;

      if (ann.tool === "rectangle" && ann.points.length >= 2) {
        const [p1, p2] = ann.points;
        ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
      } else if (ann.tool === "arrow" && ann.points.length >= 2) {
        const [start, end] = ann.points;
        drawArrow(ctx, start.x, start.y, end.x, end.y);
      } else if (ann.tool === "text" && ann.text) {
        ctx.font = "bold 16px sans-serif";
        ctx.fillText(ann.text, ann.points[0].x, ann.points[0].y);
      }
    }

    if (currentAnnotation) {
      ctx.strokeStyle = currentAnnotation.color;
      ctx.fillStyle = currentAnnotation.color;
      ctx.lineWidth = 3;

      if (currentAnnotation.tool === "rectangle" && currentAnnotation.points.length >= 2) {
        const [p1, p2] = currentAnnotation.points;
        ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
      } else if (currentAnnotation.tool === "arrow" && currentAnnotation.points.length >= 2) {
        const [start, end] = currentAnnotation.points;
        drawArrow(ctx, start.x, start.y, end.x, end.y);
      } else if (currentAnnotation.tool === "text" && currentAnnotation.text) {
        ctx.font = "bold 16px sans-serif";
        ctx.fillText(currentAnnotation.text, currentAnnotation.points[0].x, currentAnnotation.points[0].y);
      }
    }
  }, [annotations, currentAnnotation, size]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  function drawArrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
    const headLen = 15;
    const angle = Math.atan2(y2 - y1, x2 - x1);

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - headLen * Math.cos(angle - Math.PI / 6),
      y2 - headLen * Math.sin(angle - Math.PI / 6),
    );
    ctx.lineTo(
      x2 - headLen * Math.cos(angle + Math.PI / 6),
      y2 - headLen * Math.sin(angle + Math.PI / 6),
    );
    ctx.closePath();
    ctx.fill();
  }

  function getPos(e: React.MouseEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = size.width / rect.width;
    const scaleY = size.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (tool === "text") {
        const pos = getPos(e);
        setTextInput({ x: pos.x, y: pos.y, value: "", displayX: e.nativeEvent.offsetX, displayY: e.nativeEvent.offsetY });
        return;
      }
      setDrawing(true);
      const pos = getPos(e);
      setCurrentAnnotation({ tool, points: [pos], color });
    },
    [tool, color],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!drawing || tool === "text") return;
      const pos = getPos(e);
      setCurrentAnnotation((prev) =>
        prev ? { ...prev, points: [prev.points[0], pos] } : null,
      );
    },
    [drawing, tool],
  );

  const handleMouseUp = useCallback(() => {
    if (!drawing || !currentAnnotation) return;
    setDrawing(false);
    if (currentAnnotation.points.length >= 2) {
      setAnnotations((prev) => [...prev, currentAnnotation]);
    }
    setCurrentAnnotation(null);
  }, [drawing, currentAnnotation]);

  const handleTextSubmit = useCallback(
    (value: string) => {
      // Clearing textInput synchronously prevents the onBlur→onSubmit
      // double-fire that happens when pressing Enter inside the TextInput.
      setTextInput((current) => {
        if (value.trim() && current) {
          setAnnotations((prev) => [
            ...prev,
            { tool: "text", points: [{ x: current.x, y: current.y }], color, text: value },
          ]);
        }
        return null;
      });
    },
    [color],
  );

  const handleUndo = useCallback(() => {
    setAnnotations((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setAnnotations([]);
    setCurrentAnnotation(null);
  }, []);

  const handleSave = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) {
        onSave(blob);
      } else {
        // toBlob can fail on huge canvases or lost GPU context — unstick the user.
        onCancel();
      }
    }, "image/png");
  }, [onSave, onCancel]);

  return (
    <Modal
      opened
      onClose={onCancel}
      title="Annotate Screenshot"
      size="xl"
      centered
    >
      <Modal.Footer>
        <Group gap={8} justify="flex-end">
          <ActionIcon variant="subtle" color="red" onClick={handleClear} title="Clear all">
            <IconTrash size={14} />
          </ActionIcon>
          <ActionIcon variant="subtle" onClick={handleUndo} disabled={annotations.length === 0} title="Undo">
            <IconX size={14} />
          </ActionIcon>
          <ActionIcon variant="subtle" color="gray" onClick={onCancel}>
            <IconX size={14} />
          </ActionIcon>
          <ActionIcon variant="filled" color="teal" onClick={handleSave}>
            <IconCheck size={14} />
          </ActionIcon>
        </Group>
      </Modal.Footer>
      <div className={classes.wrapper}>
        {loadError && (
          <div className={classes.loadError}>
            Failed to load screenshot image.
          </div>
        )}
        <div className={classes.toolbar}>
          <Group gap={4}>
            <ActionIcon
              variant={tool === "rectangle" ? "filled" : "subtle"}
              size="sm"
              color={tool === "rectangle" ? "blue" : "gray"}
              onClick={() => setTool("rectangle")}
              title="Rectangle"
              aria-pressed={tool === "rectangle"}
            >
              <IconSquare size={14} />
            </ActionIcon>
            <ActionIcon
              variant={tool === "arrow" ? "filled" : "subtle"}
              size="sm"
              color={tool === "arrow" ? "blue" : "gray"}
              onClick={() => setTool("arrow")}
              title="Arrow"
              aria-pressed={tool === "arrow"}
            >
              <IconArrowRight size={14} />
            </ActionIcon>
            <ActionIcon
              variant={tool === "text" ? "filled" : "subtle"}
              size="sm"
              color={tool === "text" ? "blue" : "gray"}
              onClick={() => setTool("text")}
              title="Text"
              aria-pressed={tool === "text"}
            >
              <IconTextSize size={14} />
            </ActionIcon>
          </Group>
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.currentTarget.value)}
            className={classes.colorPicker}
            title="Annotation color"
            aria-label="Annotation color"
          />
        </div>
        <div className={classes.canvasWrapper}>
          <canvas
            ref={canvasRef}
            className={classes.canvas}
            style={{ maxWidth: "100%", cursor: tool === "text" ? "text" : "crosshair" }}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            role="img"
            aria-label="Screenshot annotation canvas"
          />
          {textInput && (
            <TextInput
              autoFocus
              size="xs"
              className={classes.textInput}
              style={{ left: textInput.displayX, top: textInput.displayY }}
              value={textInput.value}
              onChange={(e) => setTextInput((prev) => prev ? { ...prev, value: e.currentTarget.value } : null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleTextSubmit(e.currentTarget.value);
                if (e.key === "Escape") setTextInput(null);
              }}
              onBlur={(e) => handleTextSubmit(e.currentTarget.value)}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
