/**
 * Static preview server for the built Agent Canvas frontend.
 *
 * Serves the `build/` directory as a single-page app on 0.0.0.0 and proxies
 * backend paths to a running Agent Server.
 * - Brotli/gzip on the fly for text assets, with an in-memory cache, so slow
 *   links transfer less data.
 * - Hashed files under /assets get a long immutable cache; index.html and
 *   other files stay revalidated.
 * - Injects the launcher session key into index.html before app code runs.
 * - Routes `--route <prefix>=<url>` paths (HTTP and WebSocket) to the
 *   backend, the same way scripts/static-server.mjs does.
 *
 * Usage:
 *   node scripts/serve-static-preview.mjs --dir build --port 3000 \
 *     --route /api=http://127.0.0.1:18000 --route /sockets=http://127.0.0.1:18000
 */

import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat, readFile } from "node:fs/promises";
import { join, extname, normalize, resolve } from "node:path";
import { brotliCompress, gzip, constants } from "node:zlib";
import { promisify } from "node:util";

import {
  createProxyHandlers,
  createRouter,
  isServerInfoRequest,
  proxyServerInfoRequest,
} from "./proxy-utils.mjs";
import { createControlPlane } from "./evercode-control-plane.mjs";

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const argv = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const getRouteArgs = () => {
  const routes = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--route") continue;
    const value = argv[i + 1] ?? "";
    const separator = value.indexOf("=");
    if (separator < 1) {
      console.error(`[preview] ignoring invalid --route ${value}`);
      continue;
    }
    routes[value.slice(0, separator)] = value.slice(separator + 1);
  }
  return routes;
};

const root = resolve(process.cwd(), getArg("dir", "build"));
const port = Number.parseInt(getArg("port", "3000"), 10);
const host = getArg("host", "0.0.0.0");
// The app seeds its default local backend from a launcher-provided session key
// (scripts/static-server.mjs does the same through --session-api-key).
const sessionApiKey =
  getArg("session-api-key", process.env.SESSION_API_KEY || "") || "preview";
// Keyless connectors that ship in this folder. The app shows them on the MCP
// page as one-click installs; the agent server spawns them from here, so the
// paths are absolute.
const bundledConnectors = [
  {
    key: "media_search",
    name: "media_search",
    description:
      "Photos, GIFs, videos and audio from Openverse, Wikimedia Commons and the Internet Archive. Saves files up to 1 GB.",
    command: "node",
    args: [resolve(root, "..", "scripts", "media-search-mcp.mjs")],
    tags: ["photos", "GIFs", "videos", "audio"],
  },
  {
    key: "documents",
    name: "documents",
    description:
      "Reads PDF, Word, PowerPoint, Excel, HTML and text files, lists project files, and downloads any file up to 1 GB.",
    command: "node",
    args: [resolve(root, "..", "scripts", "documents-mcp.mjs")],
    tags: ["PDF", "Word", "Excel", "downloads"],
  },
];
const routes = getRouteArgs();
// Tells agents which local services they can reach, such as automations.
const runtimeServicesInfo = getArg("runtime-services-info", "");
const route = createRouter(routes, null);

// Server-side features (key vault, model routing, MCP upload, git, swarm,
// 24/7 loops) live behind /evercode/api on this same origin. They need the
// backend URL and the session key the browser already uses.
const controlPlane = createControlPlane({
  backendUrl: routes["/api"] ?? "http://127.0.0.1:18000",
  sessionKey: sessionApiKey,
  projectRoot: resolve(root, ".."),
});

// Every sandbox restart gives the preview a new hostname, so the browser has
// no saved "onboarding done" mark for that origin and the app opens on its
// setup wizard again. When the agent server already holds a model key, seed
// the mark so the preview opens on the real app instead of the wizard.
let onboardedSeed = null;
async function shouldSeedOnboarded() {
  if (onboardedSeed !== null) return onboardedSeed;
  const apiBase = routes["/api"];
  if (!apiBase) return false;
  try {
    const response = await fetch(`${apiBase}/api/settings`, {
      headers: sessionApiKey
        ? { "X-Session-API-Key": sessionApiKey }
        : undefined,
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return false;
    const body = await response.json();
    onboardedSeed = body?.llm_api_key_is_set === true;
    return onboardedSeed;
  } catch {
    return false;
  }
}
const proxy = createProxyHandlers({ label: "preview" });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const COMPRESSIBLE = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".txt",
  ".webmanifest",
  ".map",
]);

// path -> { mtimeMs, size, brotli, gzip }
const compressionCache = new Map();

async function compressedBody(path, encoding) {
  const info = await stat(path);
  let cached = compressionCache.get(path);
  if (!cached || cached.mtimeMs !== info.mtimeMs || cached.size !== info.size) {
    const source = await readFile(path);
    cached = {
      mtimeMs: info.mtimeMs,
      size: info.size,
      brotli: await brotli(source, {
        params: {
          // Quality 9 keeps compression good and CPU per asset bounded; the
          // result is cached after the first request.
          [constants.BROTLI_PARAM_QUALITY]: 9,
        },
      }),
      gzip: await gzipAsync(source, { level: 9 }),
    };
    compressionCache.set(path, cached);
  }
  return cached[encoding];
}

let indexCache = null;

async function injectedIndexHtml(indexPath) {
  const info = await stat(indexPath);
  const seedOnboarded = await shouldSeedOnboarded();
  if (
    indexCache &&
    indexCache.mtimeMs === info.mtimeMs &&
    indexCache.seedOnboarded === seedOnboarded
  )
    return indexCache;

  const template = await readFile(indexPath, "utf8");
  const key = JSON.stringify(sessionApiKey).replace(/</g, "\\u003c");
  const bundled = JSON.stringify(bundledConnectors).replace(/</g, "\\u003c");
  const script =
    `<script>window.__AGENT_CANVAS_SESSION_API_KEY__=${key};` +
    `window.__BUNDLED_CONNECTORS__=${bundled};` +
    `try{var c=JSON.parse(localStorage.getItem("openhands-agent-server-config")||"{}");` +
    `if(c.sessionApiKey!==${key}){c.sessionApiKey=${key};` +
    `localStorage.setItem("openhands-agent-server-config",JSON.stringify(c));}` +
    `}catch(e){}` +
    (seedOnboarded
      ? `try{if(localStorage.getItem("openhands-onboarded")===null){` +
        `localStorage.setItem("openhands-onboarded","1");}}catch(e){}`
      : "") +
    `</script>`;
  const html = template.includes("</head>")
    ? template.replace("</head>", `${script}\n</head>`)
    : template.replace("</body>", `${script}\n</body>`);
  const buffer = Buffer.from(html, "utf8");
  indexCache = {
    mtimeMs: info.mtimeMs,
    seedOnboarded,
    html: buffer,
    brotli: await brotli(buffer, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 9 },
    }),
    gzip: await gzipAsync(buffer, { level: 9 }),
  };
  return indexCache;
}

async function resolveFile(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const relative = normalize(decoded).replace(/^([/\\])+/, "");
  const candidate = join(root, relative);
  if (!candidate.startsWith(root)) return null; // no path traversal
  try {
    const info = await stat(candidate);
    if (info.isFile()) return candidate;
    if (info.isDirectory()) {
      const index = join(candidate, "index.html");
      if ((await stat(index)).isFile()) return index;
    }
  } catch {
    // fall through
  }
  return null;
}

const STD_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  // Opt out only to show the app inside another page, such as a live preview:
  // a page that frames the app can trick a visitor into clicking in it.
  ...(process.env.EVERCODE_ALLOW_FRAMING === "1"
    ? {}
    : { "X-Frame-Options": "DENY" }),
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Permitted-Cross-Domain-Policies": "none",
  // DNS protection: stop the browser from prefetching or resolving extra hosts.
  "X-DNS-Prefetch-Control": "off",
  // Report-only for now: it watches without blocking the app's own scripts.
  "Content-Security-Policy-Report-Only":
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: wss: http://127.0.0.1:* http://localhost:*; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

// Simple in-process flood guard. Books one slot per open request and answers
// 503 when the server is far past what it can hold.
const MAX_OPEN_REQUESTS = 800;
let openRequests = 0;

const server = createServer(async (req, res) => {
  if (openRequests >= MAX_OPEN_REQUESTS) {
    res.writeHead(503, {
      "content-type": "text/plain; charset=utf-8",
      "retry-after": "5",
    });
    res.end("The server is busy. Try again in a moment.");
    return;
  }
  openRequests += 1;
  res.once("close", () => {
    openRequests = Math.max(0, openRequests - 1);
  });
  for (const [name, value] of Object.entries(STD_SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  if (req.headers["x-forwarded-proto"] === "https") {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }
  req.setTimeout(60_000, () => {
    if (!res.headersSent) res.writeHead(408).end();
    req.destroy();
  });
  let requestUrl = null;
  try {
    requestUrl = new URL(req.url ?? "/", "http://localhost");
  } catch {
    requestUrl = null;
  }

  // smartoai.agents control-plane routes are handled here, never proxied.
  if (requestUrl && (await controlPlane(req, res, requestUrl))) return;

  // Backend paths (API, sockets, /server_info, ...) go to the Agent Server.
  const target = route(req.url ?? "/");
  if (target) {
    if (
      runtimeServicesInfo &&
      isServerInfoRequest(req) &&
      (req.method === "GET" || req.method === "HEAD")
    ) {
      proxyServerInfoRequest(req, res, target, runtimeServicesInfo);
      return;
    }
    proxy.proxyHttp(req, res, target);
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  let filePath = await resolveFile(req.url ?? "/");
  const isFallback = !filePath;
  if (!filePath) filePath = join(root, "index.html");

  const ext = extname(filePath).toLowerCase();
  const headers = {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };

  const accept = req.headers["accept-encoding"] ?? "";
  const useBrotli = COMPRESSIBLE.has(ext) && /\bbr\b/.test(accept);
  const useGzip =
    !useBrotli && COMPRESSIBLE.has(ext) && /\bgzip\b/.test(accept);

  if (ext === ".html") {
    // Inject the launcher session key before any app code runs.
    const index = await injectedIndexHtml(filePath);
    const body = useBrotli ? index.brotli : useGzip ? index.gzip : index.html;
    if (useBrotli || useGzip) {
      headers["Content-Encoding"] = useBrotli ? "br" : "gzip";
    }
    headers["Cache-Control"] = "no-cache";
    headers["Content-Length"] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }

  if (isFallback) {
    headers["Cache-Control"] = "no-cache";
  } else if (filePath.includes(`${normalize("/assets")}`)) {
    headers["Cache-Control"] = "public, max-age=31536000, immutable";
  } else {
    headers["Cache-Control"] = "public, max-age=0, must-revalidate";
  }

  try {
    if (useBrotli || useGzip) {
      const body = await compressedBody(
        filePath,
        useBrotli ? "brotli" : "gzip",
      );
      headers["Content-Encoding"] = useBrotli ? "br" : "gzip";
      headers["Content-Length"] = body.length;
      res.writeHead(200, headers);
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }

    const info = await stat(filePath);
    headers["Content-Length"] = info.size;
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(filePath).pipe(res);
  } catch (error) {
    console.error(`[preview] failed to serve ${req.url}:`, error.message);
    res.writeHead(500, { "Content-Type": "text/plain" }).end("Server error");
  }
});

server.on("upgrade", (req, socket, head) => {
  const target = route(req.url ?? "/");
  if (!target) {
    socket.destroy();
    return;
  }
  proxy.proxyWebSocket(req, socket, head, target);
});

server.listen(port, host, () => {
  console.log(`[preview] Agent Canvas served from ${root}`);
  console.log(
    `[preview] http://${host === "0.0.0.0" ? "localhost" : host}:${port}/`,
  );
  for (const [prefix, target] of Object.entries(routes)) {
    console.log(`[preview] proxy ${prefix} -> ${target}`);
  }
});
