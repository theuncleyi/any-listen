/* eslint-disable @typescript-eslint/triple-slash-reference */
/// <reference types="svelte" />
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_IS_WEB?: string
  readonly VITE_IS_DESKTOP?: string
  readonly VITE_IS_MAC?: string
  readonly VITE_IS_WINDOWS?: string
  readonly VITE_IS_LINUX?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'svelte' {
  export type ComponentExports<TComponent extends Component<any, any>> =
    TComponent extends Component<any, infer TExports> ? TExports : never
}

// vite define：SW 内容 hash（构建时注入，用于 sw.js?v=<hash> 破 CDN 缓存）
declare const __SW_VERSION__: string
