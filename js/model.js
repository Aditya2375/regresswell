// Embedding backend. The browser loads transformers.js from a CDN and runs the
// model locally in WebAssembly; Node loads the same package from npm. Nothing
// leaves the machine in either case.
let cached = null;

export function isNode() {
  return typeof process !== "undefined" && !!(process.versions && process.versions.node);
}

export async function getEmbedder(onProgress) {
  if (!cached) {
    cached = (async () => {
      const mod = isNode()
        ? await import("@xenova/transformers")
        : await import("https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2");
      const { pipeline, env } = mod;
      if (env) {
        env.allowLocalModels = false;
        // The browser caches weights in Cache Storage; Node writes them to disk.
        env.useBrowserCache = !isNode();
      }
      const extract = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
        quantized: true,
        progress_callback: onProgress
      });
      return async (texts) => {
        const out = await extract(texts, { pooling: "mean", normalize: true });
        return out.tolist();
      };
    })();
  }
  return cached;
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
