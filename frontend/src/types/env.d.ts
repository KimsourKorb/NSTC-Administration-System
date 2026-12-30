// Things Vite provides that TypeScript does not know about by itself. Type checking only; nothing here runs.

/** The app version from package.json, set by vite.config.js (define). */
declare const __APP_VERSION__: string;

// Stylesheets and fonts imported for their side effect (Vite bundles them).
declare module '*.css';
declare module '@fontsource/*';
