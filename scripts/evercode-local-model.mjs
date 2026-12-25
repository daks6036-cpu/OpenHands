/**
 * The free model: it runs on this server, so the app works without an API key.
 *
 * Nothing is downloaded until someone asks for it in the app. Then `install`
 * fetches two pinned files and checks them against their SHA-256: the
 * llama.cpp server from its GitHub release, and the Qwen3.5 4B weights
 * (Apache-2.0) from Hugging Face.
 *
 * Two processes share this file. The control plane installs the model and
 * writes the launch file; scripts/serve-preview-stack.mjs sees the launch file
 * and keeps the server running, also after a restart.
 *
 * Settings, all optional:
 *   EVERCODE_LOCAL_MODEL_PORT   port of the model server (18002)
 *   EVERCODE_LOCAL_MODEL_FILE   a GGUF file to use instead of the download
 *   EVERCODE_LLAMA_SERVER       a `llama-server` to use instead of the download
 */

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { availableParallelism, homedir, totalmem } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import { answers } from "./service-supervisor.mjs";

const GB = 1e9;
const LAUNCH_FILE = "launch.json";
const DOWNLOAD_ATTEMPTS = 5;

/** Name the model server answers to. */
export const LOCAL_MODEL_NAME = "qwen3.5-4b";

export const localModelPort = (env = process.env) =>
  Number.parseInt(env.EVERCODE_LOCAL_MODEL_PORT ?? "", 10) || 18002;

export const localModelDir = (env = process.env) =>
  join(env.EVERCODE_STATE_DIR || join(homedir(), ".evercode"), "local-model");

/**
 * Best first. An agent needs a context of more than 16384 tokens (the Agent
 * Server refuses less), and its instructions alone take about 11000.
 */
const HUGGING_FACE =
  "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523";
const WEIGHTS = [
  {
    minMemory: 6 * GB,
    contextSize: 32768,
    file: "Qwen3.5-4B-Q4_K_M.gguf",
    url: `${HUGGING_FACE}/Qwen3.5-4B-Q4_K_M.gguf`,
    bytes: 2_740_937_888,
    sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
  },
  {
    minMemory: 3.5 * GB,
    contextSize: 20480,
    file: "Qwen3.5-4B-Q3_K_S.gguf",
    url: `${HUGGING_FACE}/Qwen3.5-4B-Q3_K_S.gguf`,
    bytes: 2_105_791_648,
    sha256: "7e2dd96b6141226b62fa88c775db06e0e9ff0aa84130805d7091a768868a3353",
  },
];

// Published 2026-12-16. The flags in `serverArgs` were checked against it.
const RUNTIME_VERSION = "b13393";
const runtime = (name, bytes, sha256) => ({
  file: `llama-${RUNTIME_VERSION}-bin-${name}.tar.gz`,
  url: `https://github.com/ggml-org/llama.cpp/releases/download/${RUNTIME_VERSION}/llama-${RUNTIME_VERSION}-bin-${name}.tar.gz`,
  bytes,
  sha256,
});
const RUNTIMES = {
  "linux-x64": runtime(
    "ubuntu-x64",
    24_612_540,
    "a1f258e484b67039655f90c7820751a160f9a1444819fad21622824c7d8fce73",
  ),
  "linux-arm64": runtime(
    "ubuntu-arm64",
    20_010_053,
    "bd5faf4bb3d577b72bb381da1970df68b454f3b383cc4fa7138ae702010b19b9",
  ),
  "darwin-arm64": runtime(
    "macos-arm64",
    17_713_974,
    "44a25b013feaf22ff7d38d4b851b822ff9c4c38e9fa43c2cf43cca33f10088e7",
  ),
};

const run = promisify(execFile);
const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function sha256(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

const sizeOf = (file) =>
  stat(file).then(
    (info) => info.size,
    () => 0,
  );

/**
 * Fetch a file and keep it only when its checksum is right. An interrupted
 * download goes on where it stopped, also after a restart.
 */
async function download({ file, url, sha256: expected }, dir, onProgress) {
  const target = join(dir, file);
  if (await sizeOf(target)) return target;
  const partial = `${target}.part`;

  for (let attempt = 1; ; attempt += 1) {
    try {
      const have = await sizeOf(partial);
      const response = await fetch(url, {
        headers: have ? { range: `bytes=${have}-` } : {},
      });
      // 416: everything is there already, only the check is left.
      if (response.status !== 416) {
        if (!response.ok) {
          throw new Error(`${new URL(url).host} answered ${response.status}`);
        }
        const resumed = response.status === 206;
        let received = resumed ? have : 0;
        onProgress(received);
        await pipeline(
          Readable.fromWeb(response.body),
          async function* count(chunks) {
            for await (const chunk of chunks) {
              received += chunk.length;
              onProgress(received);
              yield chunk;
            }
          },
          createWriteStream(partial, { flags: resumed ? "a" : "w" }),
        );
      }
      break;
    } catch (cause) {
      if (attempt >= DOWNLOAD_ATTEMPTS) {
        throw new Error(
          `The download of ${file} failed: ${cause.cause?.message ?? cause.message}`,
        );
      }
      await wait(1000 * attempt);
    }
  }

  if ((await sha256(partial)) !== expected) {
    await rm(partial, { force: true });
    throw new Error(
      `${file} does not match its checksum, so it was deleted. Try again.`,
    );
  }
  await rename(partial, target);
  return target;
}

async function findFile(dir, name) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const entry = entries.find(
    (item) => item.name === name && !item.isDirectory(),
  );
  return entry ? join(entry.parentPath, entry.name) : null;
}

/** Arguments for `llama-server`. */
function serverArgs({ model, contextSize, port, smallMemory }) {
  // Measured with 4 GB of memory: with the larger values the instructions of
  // the agent push the weights out of memory, and it writes a word in seconds.
  const [batch, cacheType, checkpoints] = smallMemory
    ? ["128", "q4_0", "2"]
    : ["256", "q8_0", "4"];
  // By default it leaves out half of the processors of a rented server.
  const cpus = availableParallelism();
  return [
    ...["--model", model, "--alias", LOCAL_MODEL_NAME],
    ...(cpus <= 4 ? ["--threads", String(cpus)] : []),
    ...["--host", "127.0.0.1", "--port", String(port)],
    // Two requests share one context. The app asks for a title next to each
    // chat; with one slot that would throw away the text the chat already read.
    ...["--parallel", "2", "--kv-unified", "--ctx-size", String(contextSize)],
    ...["--ctx-checkpoints", checkpoints, "--cache-ram", "0"],
    ...["--batch-size", "512", "--ubatch-size", batch, "--flash-attn", "on"],
    ...["--cache-type-k", cacheType, "--cache-type-v", cacheType],
    ...["--fit", "off", "--jinja", "--reasoning-budget", "0"],
    // What its makers advise for code. With the defaults of the server it can
    // repeat one line until the answer is cut off, and the file is lost.
    ...["--temp", "0.6", "--top-p", "0.95", "--top-k", "20", "--min-p", "0"],
    // Repacked weights are faster, but take the memory twice.
    ...(smallMemory ? ["--no-repack"] : []),
    // No web page may talk to it, and it needs the key.
    ...["--offline", "--no-ui", "--cors-origins", "localhost"],
    // Give the memory back after an hour without work.
    ...["--sleep-idle-seconds", "3600"],
  ];
}

function readLaunchFile(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, LAUNCH_FILE), "utf8"));
  } catch {
    return null;
  }
}

/** What to start, or null while the model is not installed. */
export function readLocalModelLaunch(dir = localModelDir()) {
  const launch = readLaunchFile(dir);
  if (!launch) return null;
  // Lower priority than the app and the agent: the model uses every processor
  // it can get, and without this the preview and the chat stall while it works.
  return {
    command: "nice",
    args: ["-n", "10", launch.command, ...serverArgs(launch)],
    cwd: dir,
    env: { LLAMA_API_KEY: launch.apiKey },
    healthUrl: `http://127.0.0.1:${launch.port}/health`,
  };
}

/**
 * @param {object} options
 * @param {boolean} options.supervised - The launcher starts the server. Without
 *   it an installed model would never run.
 * @param {string} [options.dir]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.platform]
 * @param {number} [options.memory]
 * @param {typeof WEIGHTS} [options.weights]
 * @param {Record<string, typeof RUNTIMES["linux-x64"]>} [options.runtimes]
 * @param {number} [options.startTimeoutMs]
 */
export function createLocalModel({
  dir = localModelDir(),
  supervised,
  env = process.env,
  platform = `${process.platform}-${process.arch}`,
  memory = totalmem(),
  weights = WEIGHTS,
  runtimes = RUNTIMES,
  startTimeoutMs = 10 * 60_000,
}) {
  const port = localModelPort(env);
  const ownModel = env.EVERCODE_LOCAL_MODEL_FILE;
  const ownServer = env.EVERCODE_LLAMA_SERVER;
  const choice = weights.find((item) => memory >= item.minMemory);
  const engine = runtimes[platform];
  const downloads = [
    ...(ownServer || !engine ? [] : [engine]),
    ...(ownModel || !choice ? [] : [choice]),
  ];
  const total = downloads.reduce((sum, item) => sum + item.bytes, 0);

  let unavailable = null;
  if (!supervised) {
    unavailable = "Start the app with `npm run serve:real` to use it.";
  } else if (!choice) {
    unavailable = `It needs 4 GB of memory. This server has ${(memory / GB).toFixed(1)} GB.`;
  } else if (!engine && !ownServer) {
    unavailable = `There is no ready-made model server for ${platform}. Set EVERCODE_LLAMA_SERVER to your own llama-server.`;
  }

  let state = readLaunchFile(dir) ? "ready" : "off";
  let error = null;
  let received = 0;

  async function prepare() {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (downloads.length) {
      const disk = await statfs(dir);
      const have = await Promise.all(
        downloads.flatMap(({ file }) => [
          sizeOf(join(dir, file)),
          sizeOf(join(dir, `${file}.part`)),
        ]),
      );
      const needed = total - have.reduce((sum, size) => sum + size, 0);
      if (disk.bavail * disk.bsize < needed) {
        throw new Error(
          `It needs ${(needed / GB).toFixed(1)} GB of free disk space.`,
        );
      }
    }

    let done = 0;
    const fetchFile = async (item) => {
      const file = await download(item, dir, (bytes) => {
        received = done + bytes;
      });
      done += item.bytes;
      received = done;
      return file;
    };

    let command = ownServer;
    if (!command) {
      const archive = await fetchFile(engine);
      const home = join(dir, `llama-${RUNTIME_VERSION}`);
      await mkdir(home, { recursive: true });
      command = await findFile(home, "llama-server");
      if (!command) {
        await run("tar", ["-xzf", archive, "-C", home]);
        command = await findFile(home, "llama-server");
      }
      if (!command)
        throw new Error(`${engine.file} has no llama-server in it.`);
      await chmod(command, 0o755);
    }
    return { command, model: ownModel ?? (await fetchFile(choice)) };
  }

  async function install(onReady) {
    state = "downloading";
    error = null;
    received = 0;
    const files = await prepare();
    state = "starting";
    const file = join(dir, LAUNCH_FILE);
    // Keep the key: accounts that use the model already have it stored.
    const apiKey =
      readLaunchFile(dir)?.apiKey ?? randomBytes(24).toString("hex");
    const launch = {
      ...files,
      port,
      apiKey,
      contextSize: choice.contextSize,
      smallMemory: memory < 8 * GB,
    };
    await writeFile(`${file}.new`, JSON.stringify(launch), { mode: 0o600 });
    await rename(`${file}.new`, file);

    const deadline = Date.now() + startTimeoutMs;
    while (!(await answers(`http://127.0.0.1:${port}/health`))) {
      if (Date.now() > deadline) {
        throw new Error(
          "The model server did not start. The log of the app says why.",
        );
      }
      await wait(500);
    }
    await onReady({ apiKey, contextSize: choice.contextSize });
    state = "ready";
  }

  return {
    status: () => ({
      available: !unavailable,
      reason: unavailable,
      state,
      error,
      totalBytes: total,
      receivedBytes: received,
    }),

    /**
     * Start the install in the background. `onReady` runs when the model
     * server answers, before the state becomes `ready`.
     */
    install(onReady) {
      if (unavailable) throw new Error(unavailable);
      if (state === "downloading" || state === "starting") return;
      void install(onReady).catch((cause) => {
        state = "failed";
        error = cause.message;
      });
    },
  };
}
