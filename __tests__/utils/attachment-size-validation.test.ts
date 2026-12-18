import { describe, expect, it } from "vitest";
import {
  validateFiles,
  validateIndividualFileSizes,
  validateTotalFileSize,
} from "#/utils/file-validation";

const GIBIBYTE = 1024 * 1024 * 1024;
const LIMIT = 5 * GIBIBYTE;

function fileWithSize(name: string, size: number): File {
  const file = new File([], name);
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("attachment size validation", () => {
  it("accepts a file at the 5GB boundary and rejects one byte over it", () => {
    expect(
      validateIndividualFileSizes([fileWithSize("at-limit.zip", LIMIT)]),
    ).toEqual({ isValid: true });

    expect(
      validateIndividualFileSizes([fileWithSize("over-limit.zip", LIMIT + 1)]),
    ).toEqual({
      isValid: false,
      errorMessage: "Files exceeding 5GB are not allowed: over-limit.zip",
      oversizedFiles: ["over-limit.zip"],
    });
  });

  it("reports every oversized file by name in selection order", () => {
    const result = validateIndividualFileSizes([
      fileWithSize("first.bin", LIMIT + 1),
      fileWithSize("allowed.bin", LIMIT),
      fileWithSize("second.bin", 2 * LIMIT),
    ]);

    expect(result).toEqual({
      isValid: false,
      errorMessage: "Files exceeding 5GB are not allowed: first.bin, second.bin",
      oversizedFiles: ["first.bin", "second.bin"],
    });
  });

  it("accepts new and existing files whose combined size is exactly 5GB", () => {
    expect(
      validateTotalFileSize(
        [fileWithSize("new.bin", 2.5 * GIBIBYTE)],
        [fileWithSize("existing.bin", 2.5 * GIBIBYTE)],
      ),
    ).toEqual({ isValid: true });
  });

  it("rejects a new and existing aggregate one byte over the limit", () => {
    expect(
      validateTotalFileSize(
        [fileWithSize("new.bin", 2.5 * GIBIBYTE + 1)],
        [fileWithSize("existing.bin", 2.5 * GIBIBYTE)],
      ),
    ).toEqual({
      isValid: false,
      errorMessage:
        "Total file size would be 5.00GB, exceeding the 5GB limit. Please select fewer or smaller files.",
    });
  });

  it("formats an oversized aggregate to two decimal places", () => {
    expect(
      validateTotalFileSize(
        [fileWithSize("new.bin", 4.5 * GIBIBYTE)],
        [fileWithSize("existing.bin", 1.25 * GIBIBYTE)],
      ),
    ).toEqual({
      isValid: false,
      errorMessage:
        "Total file size would be 5.75GB, exceeding the 5GB limit. Please select fewer or smaller files.",
    });
  });

  it("uses an empty existing-file list when none is provided", () => {
    expect(
      validateTotalFileSize([fileWithSize("new.bin", 6 * GIBIBYTE)]),
    ).toEqual({
      isValid: false,
      errorMessage:
        "Total file size would be 6.00GB, exceeding the 5GB limit. Please select fewer or smaller files.",
    });
  });

  it("returns the individual-file error before the aggregate-size error", () => {
    expect(
      validateFiles(
        [fileWithSize("too-large.bin", LIMIT + 1)],
        [fileWithSize("existing.bin", 2.5 * GIBIBYTE)],
      ),
    ).toEqual({
      isValid: false,
      errorMessage: "Files exceeding 5GB are not allowed: too-large.bin",
      oversizedFiles: ["too-large.bin"],
    });
  });

  it("checks the aggregate after every new file passes individually", () => {
    expect(
      validateFiles([
        fileWithSize("first.bin", 4.75 * GIBIBYTE),
        fileWithSize("second.bin", 2.5 * GIBIBYTE),
      ]),
    ).toEqual({
      isValid: false,
      errorMessage:
        "Total file size would be 7.25GB, exceeding the 5GB limit. Please select fewer or smaller files.",
    });
  });

  it("accepts an aggregate at the limit through the combined validator", () => {
    expect(
      validateFiles(
        [fileWithSize("new.bin", 2.5 * GIBIBYTE)],
        [fileWithSize("existing.bin", 2.5 * GIBIBYTE)],
      ),
    ).toEqual({ isValid: true });
  });
});
