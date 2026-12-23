import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig(({ mode }) => {
  const localDemo =
    mode === "demo" || (process.env.VITE_LOCAL_DEMO ??
      loadEnv(mode, process.cwd(), "VITE_").VITE_LOCAL_DEMO) === "true";
  return {
    define: { "import.meta.env.VITE_LOCAL_DEMO": JSON.stringify(String(localDemo)) },
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    plugins: [
      tailwindcss(),
      {
        name: "exclude-local-traffic-data",
        enforce: "pre",
        resolveId(id) {
          if (!localDemo && id === "./local-repository")
            return "\0local-storage-disabled";
        },
        load(id) {
          if (id === "\0local-storage-disabled")
            return 'export async function local() { throw Error("Локальный режим отключён") }';
        },
      },
    ],
    server: {
      host: "127.0.0.1",
      port: 5180,
      proxy: {
        "/api": {
          target: process.env.API_PROXY_TARGET || "http://127.0.0.1:8000",
        },
      },
    },
  };
});
