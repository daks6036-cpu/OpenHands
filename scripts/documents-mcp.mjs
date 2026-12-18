#!/usr/bin/env node
/**
 * Keyless documents MCP server for Agent Canvas.
 *
 * Reads the text of project files and downloads any file type, with no API
 * keys. Speaks the Model Context Protocol over stdio (newline-delimited
 * JSON-RPC).
 *
 *   list_files     files in a folder, with type and size
 *   read_document  text of PDF, Word, PowerPoint, Excel, OpenDocument,
 *                  HTML, Markdown, CSV, JSON and plain text files
 *   file_info      type and size of one file
 *   fetch_file     download any URL into the project folder, up to 1 GB
 *
 * Register it in Extensions -> MCP servers as a stdio server:
 *   command: node
 *   args:    <absolute path to this file>
 */

import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";

const SERVER_NAME = "documents";
const SERVER_VERSION = "1.0.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const USER_AGENT = "AgentCanvasDocuments/1.0 (keyless MCP server; +https://github.com/OpenHands)";
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const DEFAULT_MAX_CHARS = 12_000;
const MAX_CHARS = 200_000;

const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".yaml",
  ".yml", ".toml", ".ini", ".log", ".xml", ".html", ".htm", ".css", ".js",
  ".mjs", ".ts", ".tsx", ".jsx", ".py", ".sh", ".sql", ".svg", ".rtf",
]);
const DOCUMENT_EXTENSIONS = new Set([
  ".pdf", ".docx", ".doc", ".pptx", ".xlsx", ".odt", ".odp", ".ods",
  ".epub", ".pages", ".key", ".numbers",
]);

const clampChars = (value, fallback = DEFAULT_MAX_CHARS) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), 200), MAX_CHARS);
};

const humanBytes = (bytes) => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
};

function absolutePath(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) throw new Error("Pass a file or folder path.");
  if (!isAbsolute(value)) {
    throw new Error(
      `Pass a full absolute path, for example ${join(process.cwd(), "docs", "report.pdf")}. A relative path is read next to the agent server, not in your project.`,
    );
  }
  return resolve(value);
}

/* --------------------------------------------------------- text extraction */

// python3 ships with the agent image. Its standard library reads every
// document container used here (zip + xml) and inflates PDF streams, so no
// extra package is needed.
const PYTHON_EXTRACTOR = String.raw`
import json, os, re, sys, zlib, zipfile

path, text_limit = sys.argv[1], int(sys.argv[2])
ext = os.path.splitext(path)[1].lower()
name = os.path.basename(path)

def clean(text):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()

def xml_text(xml):
    xml = re.sub(r"<\?[^>]*\?>", " ", xml)
    xml = re.sub(r"<(w:p|a:p|text:p|p|br|tr|w:tr|li)\b[^>]*>", "\n", xml)
    xml = re.sub(r"</(w:p|a:p|text:p|p|tr|w:tr|li)>", "\n", xml)
    xml = re.sub(r"<[^>]+>", " ", xml)
    for entity, char in (("&amp;","&"),("&lt;","<"),("&gt;",">"),("&quot;",'"'),("&apos;","'"),("&#10;","\n")):
        xml = xml.replace(entity, char)
    return xml

def zip_text(path):
    parts = []
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        inner = [n for n in names if n == "word/document.xml"
                 or n.startswith("ppt/slides/slide") or n.startswith("ppt/notesSlides/")
                 or n.startswith("xl/sharedStrings") or n.startswith("xl/worksheets/sheet")
                 or n == "content.xml" or n.startswith("EPUB/") or n.endswith(".xhtml")]
        for inner_name in sorted(inner):
            try:
                parts.append(xml_text(archive.read(inner_name).decode("utf-8", "ignore")))
            except Exception:
                continue
        if not parts:
            for inner_name in names:
                if inner_name.lower().endswith((".xml", ".txt", ".html")):
                    try:
                        parts.append(xml_text(archive.read(inner_name).decode("utf-8", "ignore")))
                    except Exception:
                        continue
    return "\n".join(parts)

def pdf_text(path):
    with open(path, "rb") as handle:
        data = handle.read()
    chunks = []
    for match in re.finditer(rb"stream\r?\n", data):
        start = match.end()
        end = data.find(b"endstream", start)
        if end == -1:
            continue
        raw = data[start:end]
        try:
            raw = zlib.decompress(raw)
        except Exception:
            pass
        if b"Tj" not in raw and b"TJ" not in raw:
            continue
        for op in re.finditer(rb"\((?:\\.|[^\\()])*\)\s*Tj|\[(?:[^\]]*)\]\s*TJ|T\*|TD|Td|ET", raw):
            token = op.group(0)
            if token in (b"T*", b"TD", b"Td", b"ET") or token.endswith(b"Td"):
                chunks.append("\n")
                continue
            for literal in re.findall(rb"\((?:\\.|[^\\()])*\)", token):
                body = literal[1:-1]
                body = body.replace(b"\\(", b"(").replace(b"\\)", b")").replace(b"\\\\", b"\\")
                body = body.replace(b"\\n", b"\n").replace(b"\\r", b"")
                chunks.append(body.decode("latin-1"))
            if token.endswith(b"TJ"):
                chunks.append(" ")
    return "".join(chunks)

try:
    if ext in (".pdf",):
        text = clean(pdf_text(path))
    elif ext in (".docx", ".doc", ".pptx", ".xlsx", ".odt", ".odp", ".ods", ".epub"):
        text = clean(zip_text(path))
    else:
        with open(path, "r", encoding="utf-8", errors="ignore") as handle:
            text = clean(handle.read())
except Exception as error:
    print(json.dumps({"error": "{}: {}".format(type(error).__name__, error)}))
    sys.exit(0)

empty_hint = ""
if not text:
    empty_hint = ("No selectable text was found. A scanned PDF or an image needs OCR, "
                  "and a legacy .doc/.pages file needs a newer format.")

print(json.dumps({
    "text": text[:text_limit],
    "chars": len(text),
    "truncated": len(text) > text_limit,
    "hint": empty_hint,
}))
`;

function runPython(args, timeoutMs = 120_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("python3", ["-c", PYTHON_EXTRACTOR, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      rejectPromise(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) {
        rejectPromise(new Error(stderr.trim() || `python3 exited with code ${code}`));
        return;
      }
      try {
        resolvePromise(JSON.parse(stdout.trim() || "{}"));
      } catch {
        rejectPromise(new Error(stdout.trim() || "Could not read the document."));
      }
    });
  });
}

/* ------------------------------------------------------------------- tools */

async function listFiles({ path, depth = 1, limit = 100, recursive } = {}) {
  const root = absolutePath(path);
  const info = await stat(root);
  if (info.isFile()) {
    return {
      path: root,
      count: 1,
      files: [
        {
          name: basename(root),
          path: root,
          bytes: info.size,
          size: humanBytes(info.size),
          extension: extname(root).toLowerCase(),
        },
      ],
    };
  }
  const maxDepth = Number.isFinite(Number(depth)) ? Math.min(Math.max(Number(depth), 1), 6) : recursive ? 3 : 1;
  const maxFiles = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const files = [];

  async function walk(dir, level) {
    if (files.length >= maxFiles) return;
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (level === 0) throw error;
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (level + 1 < maxDepth) await walk(full, level + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      let entryInfo;
      try {
        entryInfo = await stat(full);
      } catch {
        continue;
      }
      files.push({
        name: entry.name,
        path: full,
        bytes: entryInfo.size,
        size: humanBytes(entryInfo.size),
        extension: extname(entry.name).toLowerCase(),
        readable: TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase()) || DOCUMENT_EXTENSIONS.has(extname(entry.name).toLowerCase()),
      });
    }
  }

  await walk(root, 0);
  return {
    path: root,
    count: files.length,
    ...(files.length >= maxFiles ? { truncated: true } : {}),
    files,
  };
}

async function readDocument({ path, max_chars } = {}) {
  const target = absolutePath(path);
  const info = await stat(target);
  if (info.isDirectory()) throw new Error("That path is a folder. Use list_files, then read_document on a file.");
  const limit = clampChars(max_chars);
  const extension = extname(target).toLowerCase();

  if (TEXT_EXTENSIONS.has(extension) || DOCUMENT_EXTENSIONS.has(extension)) {
    const result = await runPython([target, String(limit)]);
    if (result.error) {
      throw new Error(`${basename(target)} could not be read: ${result.error}`);
    }
    const text = typeof result.text === "string" ? result.text.trim() : "";
    return {
      path: target,
      bytes: info.size,
      extension,
      chars: result.chars ?? text.length,
      truncated: Boolean(result.truncated),
      text,
      ...(result.hint ? { warning: result.hint } : {}),
      ...(text ? {} : { warning: result.hint || "No text came out of this file." }),
      hint: "Use facts, headings and numbers from this text in the page copy. Keep the wording your own.",
    };
  }

  const binaryHint = `No text reader for ${extension || "this type"}. Use fetch_file to download a document, or read a supported type.`;
  throw new Error(binaryHint);
}

async function fileInfo({ path } = {}) {
  const target = absolutePath(path);
  const info = await stat(target);
  const extension = extname(target).toLowerCase();
  return {
    path: target,
    name: basename(target),
    directory: dirname(target),
    kind: info.isDirectory() ? "folder" : "file",
    bytes: info.size,
    size: humanBytes(info.size),
    extension,
    readable_text: TEXT_EXTENSIONS.has(extension) || DOCUMENT_EXTENSIONS.has(extension),
    modified: info.mtime?.toISOString?.() ?? undefined,
  };
}

function safeFileName(rawPath, url) {
  let candidate = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!candidate) {
    try {
      candidate = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    } catch {
      candidate = "";
    }
  }
  const absolute = isAbsolute(candidate);
  candidate = candidate.replace(/[^A-Za-z0-9._/-]/g, "-").replace(/-+/g, "-").replace(/^\.+/, "");
  if (!absolute && candidate.startsWith("/")) candidate = candidate.replace(/^\/+/, "");
  if (!candidate || candidate.endsWith("/")) candidate = `${candidate}file-${Date.now()}`;
  if (!extname(candidate)) candidate += ".bin";
  return { candidate, absolute };
}

async function fetchFile({ url, path, max_bytes } = {}) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    throw new Error("Pass a full http(s) url to download.");
  }
  const { candidate, absolute: isAbsolutePath } = safeFileName(path, url);
  const target = isAbsolutePath ? candidate : resolve(process.cwd(), candidate);
  const requestedMax = Number(max_bytes);
  const cap = Number.isFinite(requestedMax) && requestedMax > 0 ? requestedMax : DEFAULT_MAX_BYTES;
  await mkdir(dirname(target), { recursive: true });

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
      `This file is ${humanBytes(declared)}, over the ${humanBytes(cap)} limit. Pass max_bytes to allow it.`,
    );
  }

  // Read the body by hand so a file over the cap is cancelled cleanly instead
  // of leaving a half-read socket behind.
  const reader = res.body.getReader();
  const out = createWriteStream(target);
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
          `The file is larger than the ${humanBytes(cap)} limit. Pass max_bytes to allow it.`,
        );
      }
      if (!out.write(Buffer.from(value))) await drain();
    }
  } catch (error) {
    out.destroy();
    await rm(target, { force: true }).catch(() => {});
    throw error;
  }
  await new Promise((done, fail) => {
    out.end(() => done());
    out.on("error", fail);
  });
  const info = await stat(target);
  return {
    saved: target,
    absolute_path: target,
    bytes: info.size,
    size: humanBytes(info.size),
    content_type: res.headers.get("content-type") || undefined,
    ...(isAbsolutePath
      ? {}
      : {
          warning:
            "A relative path is saved next to the agent server, not in your project. Pass the full path inside the project folder next time.",
        }),
  };
}

/* ------------------------------------------------------------- MCP wiring */

const TOOLS = [
  {
    name: "list_files",
    description:
      "List files in a project folder with type, size and whether the text can be read. Use it to find a document before reading it.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Full absolute folder path." },
        depth: { type: "integer", minimum: 1, maximum: 6, description: "Folder depth, default 1." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Most files to return, default 100." },
      },
      required: ["path"],
    },
  },
  {
    name: "read_document",
    description:
      "Read the text of a PDF, Word, PowerPoint, Excel, OpenDocument, HTML, Markdown, CSV, JSON or plain text file. Use the facts in the page copy. Files up to 1 GB are allowed.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Full absolute file path." },
        max_chars: { type: "integer", minimum: 200, maximum: MAX_CHARS, description: "Text limit, default 12000." },
      },
      required: ["path"],
    },
  },
  {
    name: "file_info",
    description: "Return the type, size and modified time of one file or folder.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Full absolute path." } },
      required: ["path"],
    },
  },
  {
    name: "fetch_file",
    description:
      "Download any file type into the project folder: photos, videos, PDFs, fonts, models, archives. Default limit 1 GB; pass max_bytes for a bigger file. Always pass a full absolute path inside the project folder.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full http(s) url." },
        path: { type: "string", description: "Full absolute path inside the project folder." },
        max_bytes: { type: "integer", minimum: 1, description: "Largest size to accept, default 1 GB." },
      },
      required: ["url"],
    },
  },
];

const HANDLERS = {
  list_files: listFiles,
  read_document: readDocument,
  file_info: fileInfo,
  fetch_file: fetchFile,
};

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const replyError = (id, code, message) =>
  send({ jsonrpc: "2.0", id, error: { code, message } });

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
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions:
        "Read project documents and download any file without API keys. Use full absolute paths inside the project folder. Files up to 1 GB are allowed.",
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
    const handler = HANDLERS[params?.name];
    if (!handler) {
      replyError(id, -32602, `Unknown tool: ${params?.name}`);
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
  if (!isNotification) replyError(id, -32601, `Method not found: ${method}`);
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
