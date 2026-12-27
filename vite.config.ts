import path from 'node:path';
import { defineConfig } from 'vite';
import { mockServer } from './server/plugin.ts';

/** The antd checkout to run against: the experiment branch with the WebMCP registration. */
const antdDir = path.resolve(import.meta.dirname, process.env.ANTD_DIR ?? '../antd-webmcp');
const fromAntd = (name: string) => path.join(antdDir, 'node_modules', name);

export default defineConfig({
  plugins: [mockServer()],
  resolve: {
    alias: [
      { find: /^antd$/, replacement: path.join(antdDir, 'components/index.ts') },
      { find: /^antd\/(?:es\/|(?=locale\/))(.*)$/, replacement: path.join(antdDir, 'components/$1') },
      // The app and antd have to share one copy of these.
      { find: /^(react|react-dom|dayjs|@ant-design\/icons)(?=\/|$)/, replacement: fromAntd('$1') },
    ],
  },
  server: {
    port: 5273,
    strictPort: true,
    fs: { allow: [import.meta.dirname, antdDir] },
  },
});
