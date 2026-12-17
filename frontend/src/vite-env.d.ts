/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Only for setups without the /api rewrite or dev proxy; defaults to the same origin. */
  readonly VITE_API_ORIGIN?: string;
}
