// What the Integrações page checks before linking a store to Anota AI. Pure, so the unit tests import
// it. The same rules as anota-ai-connect's (supabase/functions/_shared/anota-ai/api.ts).

/** Anota AI's store ids are MongoDB ids. */
export const ANOTA_AI_PAGE_ID = /^[A-Za-z0-9_-]{6,64}$/;
/** The store's "Chave de integração": printable text, no spaces, never shorter than 16. */
export const ANOTA_AI_PAGE_TOKEN = /^[\x21-\x7e]{16,4096}$/;
