'use strict';

const { build } = require('esbuild');

// The private test runner has no general admin UI, SDK or network client.
// Leave settings dialogs and their application-wide dependencies out of it.
build({
  absWorkingDir: require('node:path').resolve(__dirname, '..'),
  entryPoints: ['test/metaLiveInbox.cjs'],
  outfile: '.vite/connect/metaLiveInbox.cjs',
  // Native CommonJS lets React.act use Node timers and release its event loop.
  external: ['react', 'react-dom'],
  bundle: true, jsx: 'automatic', platform: 'node',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  plugins: [{ name: 'omit-settings-dialog', setup(builder) {
    builder.onResolve({ filter: /^\.\.\/operations\/WorkspaceUI$/ },
      () => ({ path: 'no-dialog', namespace: 'qa' }));
    builder.onLoad({ filter: /^no-dialog$/, namespace: 'qa' },
      () => ({ contents: 'export function WorkspaceDialog(){ throw new Error("No account changes in QA"); }' }));
  } }],
}).catch(() => { process.exitCode = 1; });
