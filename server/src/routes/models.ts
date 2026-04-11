import { Hono } from "hono";
import { LLM_BASE_URL } from "../services/llama/llmService.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const modelRoutes = new Hono();

// GET /api/models — proxy to ik_llama.cpp /v1/models
modelRoutes.get("/models", async (c) => {
  try {
    const response = await fetch(`${LLM_BASE_URL}/v1/models`);
    if (!response.ok) {
      return c.json(
        { error: "LLM server unavailable", status: response.status },
        502
      );
    }
    const data = await response.json();
    return c.json(data);
  } catch (err) {
    return c.json(
      {
        error: "Cannot connect to LLM server",
        details: getErrorMessage(err),
      },
      502
    );
  }
});

export { modelRoutes };
