/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Absolute API origin. Leave empty when the API is served from the same origin (Vite proxy / Vercel rewrite). */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
