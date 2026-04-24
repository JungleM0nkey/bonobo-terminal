/**
 * Ingress schemas — what HuggingFace sends the Bonobo server. These schemas
 * describe the *external* contract we do not own; all use `.passthrough()`
 * so HF adding a field upstream doesn't fail-stop our ingest. Populated in
 * task B.3.
 */

export {};
