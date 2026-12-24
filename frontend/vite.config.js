import { defineConfig } from "vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

// FE chạy độc lập (Vite dev / static host / CDN). KHÔNG proxy, KHÔNG do backend phục vụ.
// FE gọi trực tiếp backend qua VITE_API_BASE_URL (frontend/.env hoặc env khi build) — không hardcode host/cổng.
// 2 entry: index.html (game + room shell) và admin.html (trang quản trị riêng).
export default defineConfig({
  server: { host: "0.0.0.0", port: 5173, strictPort: true },
  preview: { host: "0.0.0.0", port: 4173, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        main: resolve(root, "index.html"),
        admin: resolve(root, "admin.html")
      }
    }
  }
});
