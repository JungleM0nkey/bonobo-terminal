import { registerProvider } from "../registry.js";
import { openaiCompatProvider } from "./provider.js";

registerProvider(openaiCompatProvider);
