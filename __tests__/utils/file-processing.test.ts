import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processFiles, processImages } from "#/utils/file-processing";

const reads = vi.hoisted(() => ({
  dataUrls: [] as string[],
}));

class ControlledFileReader {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  private finish(file: File) {
    queueMicrotask(() => {
      if (file.name.startsWith("error")) {
        this.onerror?.();
      } else if (file.name.startsWith("abort")) {
        this.onabort?.();
      } else {
        this.onload?.();
      }
    });
  }

  readAsDataURL(file: File) {
    reads.dataUrls.push(file.name);
    this.finish(file);
  }
}

function file(name: string, type = "text/plain", size?: number) {
  const created = new File(["content"], name, { type });
  if (size !== undefined) Object.defineProperty(created, "size", { value: size });
  return created;
}

describe("file processing", () => {
  beforeEach(() => {
    reads.dataUrls = [];
    vi.stubGlobal("FileReader", ControlledFileReader);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stages regular files without reading their bytes", async () => {
    const first = file("first.txt");
    const last = file("last.zip", "application/zip", 900 * 1024 * 1024);

    const result = await processFiles([first, last]);

    expect(result.successful).toEqual([first, last]);
    expect(result.failed).toEqual([]);
    // A large archive must not be pulled into page memory.
    expect(reads.dataUrls).toEqual([]);
  });

  it("rejects a file that reports no readable bytes", async () => {
    const empty = file("empty.bin", "application/octet-stream", 0);

    await expect(processFiles([empty])).resolves.toEqual({
      successful: [],
      failed: [
        {
          file: empty,
          error: new Error("The file is empty or can no longer be read."),
        },
      ],
    });
  });

  it("reads images as data URLs and isolates errors and aborts", async () => {
    const successful = file("photo.png", "image/png");
    const failed = file("error-photo.png", "image/png");
    const aborted = file("abort-photo.png", "image/png");

    const result = await processImages([successful, failed, aborted]);

    expect(reads.dataUrls).toEqual([
      "photo.png",
      "error-photo.png",
      "abort-photo.png",
    ]);
    expect(result.successful).toEqual([successful]);
    expect(result.failed).toEqual([
      {
        file: failed,
        error: new Error("Failed to read image: error-photo.png"),
      },
      {
        file: aborted,
        error: new Error("Image reading was aborted: abort-photo.png"),
      },
    ]);
  });

  it("handles empty file and image batches without creating readers", async () => {
    await expect(processFiles([])).resolves.toEqual({
      successful: [],
      failed: [],
    });
    await expect(processImages([])).resolves.toEqual({
      successful: [],
      failed: [],
    });
    expect(reads.dataUrls).toEqual([]);
  });
});
