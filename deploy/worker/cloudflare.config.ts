// Typed Cloudflare Workers configuration for `cf` CLI / reference.
// Live deployment uses Workers Static Assets + SQLite Durable Object (`SignalRoom`)
// + GitHub Release edge cache (`/sim.wasm` and `/assets/*`).
export default {
  name: 'bloodgame',
  main: './src/index.ts',
  compatibilityDate: '2026-12-31',
  assets: {
    directory: '../../web/dist',
    binding: 'ASSETS',
    runWorkerFirst: ['/signal/*', '/health', '/sim.wasm', '/assets/*'],
  },
  durableObjects: {
    bindings: [
      {
        name: 'SIGNAL_ROOM',
        className: 'SignalRoom',
      },
    ],
  },
  migrations: [
    {
      tag: 'v1',
      newSqliteClasses: ['SignalRoom'],
    },
  ],
  observability: {
    enabled: true,
    traces: {
      enabled: true,
    },
  },
}
