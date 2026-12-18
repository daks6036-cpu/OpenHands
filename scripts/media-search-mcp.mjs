#!/usr/bin/env node
/**
 * Keyless media search MCP server for Agent Canvas.
 *
 * Speaks the Model Context Protocol over stdio (newline-delimited JSON-RPC).
 * No API keys are needed: it reads open catalogues.
 *
 *   search_media  photos, GIFs, videos and audio (Openverse, Wikimedia
 *                 Commons, Internet Archive)
 *   save_media    download a result into the workspace so a page can use it
 *   search_web    keyless reference lookup (Wikipedia)
 *   fetch_page    read the title and text of a page
 *
 * Register it in Extensions -> MCP servers as a stdio server:
 *   command: node
 *   args:    <absolute path to this file>
 */

import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";

const SERVER_NAME = "media-search";
const SERVER_VERSION = "1.0.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const USER_AGENT =
  "AgentCanvasMediaSearch/1.0 (keyless MCP server; +https://github.com/OpenHands)";
const REQUEST_TIMEOUT_MS = 25_000;

const RESULTS_PER_SOURCE = 12;
/** Files up to 1 GB can be saved; pass max_bytes to raise the cap. */
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024;
/** Above this size a file is real work for a slow device or link. */
const HEAVY_BYTES = 200 * 1024 * 1024;

/** JSON fetch with a timeout, a user agent and readable errors. */
async function fetchJson(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "application/json", ...extraHeaders },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText} for ${redactUrl(url)}`);
  }
  return res.json();
}

/** Plain HTML fetch with a browser user agent and a timeout. */
async function fetchText(url) {
  const res = await fetch(url, {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      "accept-language": "en-US,en;q=0.9",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText} for ${redactUrl(url)}`);
  }
  return res.text();
}

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function htmlToText(value) {
  return decodeEntities(String(value ?? "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function redactUrl(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "the request";
  }
}

const clampLimit = (value, fallback = 8, max = 24) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), 1), max);
};

function stripHtml(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* ------------------------------------------------------------------ photos */

async function searchOpenverseImages(query, limit) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(
    query,
  )}&page_size=${Math.min(limit, 20)}&license_type=all`;
  const data = await fetchJson(url);
  return (data.results ?? []).slice(0, limit).map((item) => ({
    kind: item.url?.toLowerCase().endsWith(".gif") ? "gif" : "image",
    title: item.title || "Untitled",
    source: "Openverse",
    author: item.creator || undefined,
    license: item.license ? `${item.license}${item.license_version ? ` ${item.license_version}` : ""}` : undefined,
    width: item.width || undefined,
    height: item.height || undefined,
    bytes: item.filesize || undefined,
    preview_url: item.thumbnail || item.url,
    download_url: item.url,
    page_url: item.foreign_landing_url || undefined,
  }));
}

/* --------------------------------------------------------------- commons */

async function searchCommons(query, extraFilter, limit) {
  const search = extraFilter ? `${query} ${extraFilter}` : query;
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search" +
    `&gsrsearch=${encodeURIComponent(search)}&gsrnamespace=6&gsrlimit=${limit}` +
    "&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1200";
  const data = await fetchJson(url);
  const pages = Object.values(data?.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0),
  );
  return pages
    .map((page) => {
      const info = page.imageinfo?.[0];
      if (!info?.url) return null;
      const meta = info.extmetadata ?? {};
      const mime = info.mime ?? "";
      const kind = mime.startsWith("video/")
        ? "video"
        : mime.startsWith("audio/")
          ? "audio"
          : mime === "image/gif"
            ? "gif"
            : "image";
      return {
        kind,
        title: page.title?.replace(/^File:/, "") || "Untitled",
        source: "Wikimedia Commons",
        author: stripHtml(meta.Artist?.value) || undefined,
        license: stripHtml(meta.LicenseShortName?.value) || undefined,
        width: info.width || undefined,
        height: info.height || undefined,
        bytes: info.size || undefined,
        preview_url: info.thumburl || info.url,
        download_url: info.url,
        page_url: `https://commons.wikimedia.org/wiki/${encodeURIComponent(
          page.title ?? "",
        )}`,
      };
    })
    .filter(Boolean);
}

/* --------------------------------------------------------- internet archive */

async function searchArchiveVideos(query, limit) {
  const rows = Math.min(limit, 5);
  const url =
    "https://archive.org/advancedsearch.php?output=json&rows=" +
    `${rows}&page=1&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=description` +
    `&q=${encodeURIComponent(`${query} AND mediatype:(movies)`)}`;
  const data = await fetchJson(url);
  const docs = data?.response?.docs ?? [];
  const results = [];
  for (const doc of docs) {
    try {
      const meta = await fetchJson(`https://archive.org/metadata/${doc.identifier}`);
      const file = (meta.files ?? []).find(
        (f) =>
          typeof f.name === "string" &&
          f.name.toLowerCase().endsWith(".mp4") &&
          !f.name.includes("_512kb") &&
          !f.name.includes("_64kb"),
      );
      if (!file) continue;
      results.push({
        kind: "video",
        title: doc.title || doc.identifier,
        source: "Internet Archive",
        description: stripHtml(doc.description).slice(0, 200) || undefined,
        preview_url: `https://archive.org/download/${doc.identifier}/${encodeURIComponent(file.name)}`,
        download_url: `https://archive.org/download/${doc.identifier}/${encodeURIComponent(file.name)}`,
        page_url: `https://archive.org/details/${doc.identifier}`,
      });
    } catch {
      // A single bad item must not break the search.
    }
    if (results.length >= limit) break;
  }
  return results;
}

/* ------------------------------------------------------------------ audio */

async function searchOpenverseAudio(query, limit) {
  const url = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(
    query,
  )}&page_size=${Math.min(limit, 20)}`;
  const data = await fetchJson(url);
  return (data.results ?? []).slice(0, limit).map((item) => ({
    kind: "audio",
    title: item.title || "Untitled",
    source: "Openverse",
    author: item.creator || undefined,
    license: item.license || undefined,
    duration_ms: item.duration ? Math.round(item.duration) : undefined,
    preview_url: item.url,
    download_url: item.url,
    page_url: item.foreign_landing_url || undefined,
  }));
}

const KINDS = ["all", "image", "gif", "video", "audio"];

async function searchMedia({ query, kind = "all", limit = 8 } = {}) {
  const text = String(query ?? "").trim();
  if (!text) throw new Error("Pass a search query, for example {\"query\":\"city skyline at night\"}.");
  const wanted = KINDS.includes(kind) ? kind : "all";
  const perSource = clampLimit(limit, 8);

  const jobs = [];
  const want = (k) => wanted === "all" || wanted === k;

  if (want("image")) {
    jobs.push(searchOpenverseImages(text, perSource));
    jobs.push(searchCommons(text, "filetype:bitmap", perSource));
  }
  if (wanted === "gif") {
    jobs.push(searchCommons(text, "filemime:image/gif", perSource));
    jobs.push(searchOpenverseImages(`${text} gif`, perSource));
  }
  if (want("video")) {
    jobs.push(searchCommons(text, "filetype:video", perSource));
    jobs.push(searchArchiveVideos(text, Math.min(perSource, 4)));
  }
  if (want("audio")) {
    jobs.push(searchOpenverseAudio(text, perSource));
  }

  const settled = await Promise.allSettled(jobs);
  const problems = [];
  const seen = new Set();
  const results = [];
  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      problems.push(outcome.reason?.message ?? String(outcome.reason));
      continue;
    }
    for (const item of outcome.value) {
      const key = `${item.download_url}`;
      if (!item.download_url || seen.has(key)) continue;
      seen.add(key);
      if (wanted !== "all" && item.kind !== wanted) continue;
      results.push(item);
    }
  }
  results.splice(perSource * (wanted === "all" ? 2 : 1));

  return {
    query: text,
    kind: wanted,
    count: results.length,
    results,
    ...(problems.length > 0 && { warnings: problems }),
    hint: "Use save_media with a download_url to put a file in the workspace, then reference the saved path from the page. Files up to 1 GB are allowed. Prefer results under 5 MB so the page stays fast on slow devices.",
  };
}

/* --------------------------------------------------------------- saving */

function safeTargetPath(rawPath, downloadUrl) {
  let name = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!name) {
    try {
      const parsed = new URL(downloadUrl);
      name = decodeURIComponent(parsed.pathname.split("/").pop() || "");
    } catch {
      name = "";
    }
  }
  const absolute = isAbsolute(name);
  name = name.replace(/[^A-Za-z0-9._/-]/g, "-").replace(/-+/g, "-");
  name = name.replace(/^\.+/, "");
  if (!absolute) name = name.replace(/^\/+/, "");
  if (!name || name.endsWith("/")) name = `${name}media-${Date.now()}`;
  if (!extname(name)) name += ".bin";
  return { name, absolute };
}

async function saveMedia({ url, path, folder, max_bytes } = {}) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    throw new Error("Pass a full http(s) url to download.");
  }
  const { name, absolute: isAbsolutePath } = safeTargetPath(
    path || (folder ? join(String(folder), "") : ""),
    url,
  );
  // An absolute path is used as given: the agent must save media inside the
  // project folder, which is not this process's working directory.
  const absolute = isAbsolutePath ? name : resolve(process.cwd(), name);
  await mkdir(dirname(absolute), { recursive: true });

  const requestedMax = Number(max_bytes);
  const cap =
    Number.isFinite(requestedMax) && requestedMax > 0
      ? requestedMax
      : DEFAULT_MAX_BYTES;

  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    redirect: "follow",
    signal: AbortSignal.timeout(30 * 60_000),
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  }
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > cap) {
    throw new Error(
      `This file is ${(declared / (1024 * 1024)).toFixed(1)} MB, over the ${(cap / (1024 * 1024)).toFixed(0)} MB limit. Pass max_bytes to allow it.`,
    );
  }

  // Count the bytes as they stream so a server that under-reports its size
  // cannot fill the disk, and remove a partial file when the cap is hit.
  const reader = res.body.getReader();
  const out = createWriteStream(absolute);
  const drain = () => new Promise((done) => out.once("drain", done));
  let written = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      written += value.byteLength;
      if (written > cap) {
        await reader.cancel().catch(() => {});
        throw new Error(
          `The file is larger than the ${(cap / (1024 * 1024)).toFixed(0)} MB limit. Pass max_bytes to allow it.`,
        );
      }
      if (!out.write(Buffer.from(value))) await drain();
    }
  } catch (error) {
    out.destroy();
    await rm(absolute, { force: true }).catch(() => {});
    throw error;
  }
  await new Promise((done, fail) => {
    out.end(() => done());
    out.on("error", fail);
  });
  const info = await stat(absolute);
  const megabytes = info.size / (1024 * 1024);

  return {
    saved: absolute,
    absolute_path: absolute,
    bytes: info.size,
    content_type: res.headers.get("content-type") || undefined,
    ...(info.size > HEAVY_BYTES
      ? {
          warning: `This file is ${megabytes.toFixed(1)} MB. It is heavy for slow devices and slow connections. Downscale or compress it before the page uses it.`,
        }
      : {}),
    ...(isAbsolutePath
      ? {}
      : {
          warning:
            "A relative path is saved next to the agent server, not in your project. Pass the full path inside the project folder next time.",
        }),
    hint: "Reference this file from HTML/CSS with a path relative to the page, for example <img src=\"media/city.jpg\" alt=\"City at night\">.",
  };
}

/* ------------------------------------------------------------- web text */

/* ------------------------------------------------------------- web search */

/** Bing wraps result links in a redirect with a base64 `u=a1…` payload. */
function decodeBingLink(href) {
  const match = /[?&]u=a1([A-Za-z0-9_-]+)/.exec(href);
  if (!match) return /^https?:\/\//i.test(href) ? href : undefined;
  try {
    const base64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(base64, "base64").toString("utf8");
    return /^https?:\/\//i.test(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

async function searchBing(text, count) {
  const url =
    `https://www.bing.com/search?q=${encodeURIComponent(text)}` +
    `&count=${Math.min(count * 2, 20)}&setlang=en&cc=us`;
  const html = await fetchText(url);
  const results = [];
  const blocks = html.split(/<li class="b_algo"/i).slice(1);
  for (const block of blocks) {
    const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(block);
    if (!heading) continue;
    const link = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(
      heading[1],
    );
    if (!link) continue;
    const target = decodeBingLink(decodeEntities(link[1]));
    const title = htmlToText(link[2]);
    if (!target || !title) continue;
    const snippetMatch =
      /<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(
        block,
      ) ??
      /<div[^>]*class="[^"]*b_caption[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(
        block,
      );
    results.push({
      title,
      url: target,
      snippet: htmlToText(snippetMatch?.[1]).slice(0, 320),
      source: "Web",
    });
    if (results.length >= count) break;
  }
  return results;
}

async function searchWikipedia(text, count) {
  const url =
    "https://en.wikipedia.org/w/api.php?action=query&format=json&list=search" +
    `&srsearch=${encodeURIComponent(text)}&srlimit=${count}`;
  const data = await fetchJson(url);
  return (data?.query?.search ?? []).map((item) => ({
    title: item.title,
    snippet: stripHtml(item.snippet),
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`,
    source: "Wikipedia",
  }));
}

/**
 * One call for a whole research pass: web pages, photos, and videos.
 * Web pages come from Bing, with Wikipedia as a fallback. Media comes from
 * Openverse, Wikimedia Commons and the Internet Archive, with no API key.
 */
async function searchWeb({
  query,
  limit = 6,
  include_media = true,
  media_limit = 4,
} = {}) {
  const text = String(query ?? "").trim();
  if (!text) throw new Error("Pass a search query.");
  const count = clampLimit(limit, 6);
  const mediaCount = clampLimit(media_limit, 4, 12);

  const jobs = [
    searchBing(text, count).catch(() => []),
    searchWikipedia(text, Math.min(count, 4)).catch(() => []),
    include_media
      ? searchMedia({ query: text, kind: "image", limit: mediaCount }).catch(
          () => null,
        )
      : Promise.resolve(null),
    include_media
      ? searchMedia({ query: text, kind: "video", limit: mediaCount }).catch(
          () => null,
        )
      : Promise.resolve(null),
  ];
  const [webPages, wikiPages, imageResult, videoResult] =
    await Promise.all(jobs);

  const seen = new Set();
  const results = [];
  for (const item of [...webPages, ...wikiPages]) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    results.push(item);
    if (results.length >= count) break;
  }

  return {
    query: text,
    count: results.length,
    results,
    images: imageResult?.results ?? [],
    videos: videoResult?.results ?? [],
    ...(results.length === 0 && {
      warning:
        "No web pages came back. Try fewer words, or call search_media for photos, GIFs, videos and audio.",
    }),
    hint: "Use fetch_page on a result url to read it. Use save_media with an image or video download_url to put the file in the project, then use that local path in the page.",
  };
}

async function fetchPage({ url, max_chars = 6000 } = {}) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    throw new Error("Pass a full http(s) url.");
  }
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain" },
    redirect: "follow",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
  const raw = await res.text();
  const title = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const body = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const text = body.replace(/\s+/g, " ").trim().slice(0, clampLimit(max_chars, 6000));
  return { url, title: stripHtml(title), text };
}

/* ------------------------------------------------------------- MCP wiring */

const TOOLS = [
  {
    name: "search_media",
    description:
      "Search photos, GIFs, videos and audio that are free to reuse. Works without API keys. Returns direct download URLs and licences from Openverse, Wikimedia Commons and the Internet Archive.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for, for example \"city skyline at night\"." },
        kind: { type: "string", enum: KINDS, description: "Media type. Default all." },
        limit: { type: "integer", minimum: 1, maximum: 24, description: "Results per source. Default 8." },
      },
      required: ["query"],
    },
  },
  {
    name: "save_media",
    description:
      "Download any file (image, GIF, video, audio, PDF, archive, font, anything) from a search_media result or a direct URL into the project folder so a page can use it locally. Files up to 1 GB are allowed; pass max_bytes to raise the cap. Always pass a full absolute path inside the project working directory, for example /path/to/project/media/hero.jpg.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The download_url from search_media." },
        path: {
          type: "string",
          description:
            "Full path to save to, inside the project working directory, for example /path/to/project/media/hero.jpg. A relative path is saved next to the agent server instead of your project.",
        },
        folder: { type: "string", description: "Folder to save into when path is not given." },
        max_bytes: {
          type: "integer",
          minimum: 1,
          description:
            "Largest size to accept, in bytes. Default 1 GB (1073741824). Raise it for a bigger file.",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "search_web",
    description:
      "Web search without API keys. Returns web pages (title, url, snippet) plus photos and videos for the same query. Use it to research a topic or to collect media for a page. Then use fetch_page or save_media.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to search for." },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Number of web pages, default 6." },
        include_media: {
          type: "boolean",
          description: "Also return photos and videos. Default true.",
        },
        media_limit: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Results per media kind, default 4.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "fetch_page",
    description: "Read the title and the text of a web page. Useful to collect facts for a project page.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Page address." },
        max_chars: { type: "integer", minimum: 200, maximum: 20000, description: "Text limit, default 6000." },
      },
      required: ["url"],
    },
  },
];

const HANDLERS = {
  search_media: searchMedia,
  save_media: saveMedia,
  search_web: searchWeb,
  fetch_page: fetchPage,
};

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function serverInfo() {
  return { name: SERVER_NAME, version: SERVER_VERSION };
}

async function handle(request) {
  const { id, method, params } = request;
  const isNotification = id === undefined || id === null;

  if (method === "initialize") {
    const requested = params?.protocolVersion;
    reply(id, {
      protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: serverInfo(),
      instructions:
        "Keyless web and media search. For a normal website, use real photos and videos: call search_web {query} to get web pages, photos and videos in one step, or search_media for media only. Download picks with save_media and a full absolute path inside the project folder, then use those local files in the page. Do not use grey placeholder boxes when real media is available.",
    });
    return;
  }
  if (method === "notifications/initialized" || method === "initialized") return;
  if (method === "ping") {
    reply(id, {});
    return;
  }
  if (method === "tools/list") {
    reply(id, { tools: TOOLS });
    return;
  }
  if (method === "tools/call") {
    const name = params?.name;
    const handler = HANDLERS[name];
    if (!handler) {
      replyError(id, -32602, `Unknown tool: ${name}`);
      return;
    }
    try {
      const data = await handler(params?.arguments ?? {});
      reply(id, {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        isError: false,
      });
    } catch (error) {
      reply(id, {
        content: [{ type: "text", text: `error: ${error?.message ?? error}` }],
        isError: true,
      });
    }
    return;
  }
  if (method === "resources/list") {
    reply(id, { resources: [] });
    return;
  }
  if (method === "prompts/list") {
    reply(id, { prompts: [] });
    return;
  }
  if (!isNotification) {
    replyError(id, -32601, `Method not found: ${method}`);
  }
}

let buffer = "";
let queue = Promise.resolve();

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf("\n");
  while (index !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf("\n");
    if (!line) continue;
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      replyError(null, -32700, "Parse error");
      continue;
    }
    const batch = Array.isArray(request) ? request : [request];
    queue = queue
      .then(async () => {
        for (const item of batch) await handle(item);
      })
      .catch(() => {});
  }
});

process.stdin.on("end", () => {
  queue.finally(() => process.exit(0));
});
