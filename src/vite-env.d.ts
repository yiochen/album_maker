/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string
  /** Set by vite.config.ts. False in production. */
  readonly VITE_HAS_DUMMY_SOURCE: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
