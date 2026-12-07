import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    server: {
      port: 5373,
      strictPort: true,
      proxy: { '/api': { target: env.DASHBOARD_DEV_API || 'http://127.0.0.1:3100', changeOrigin: true } },
    },
  };
});
