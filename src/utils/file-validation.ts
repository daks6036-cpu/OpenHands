const GIGABYTE = 1024 * 1024 * 1024;
// smartoai.agents raises the attachment budget to 5 GB per file and 5 GB in total.
// Files are staged, never read into page memory, so a large archive does not
// freeze the tab.
const MAX_FILE_SIZE = 5 * GIGABYTE;
const MAX_TOTAL_SIZE = 5 * GIGABYTE;
export const ATTACHMENT_LIMIT_LABEL = "5GB";

export interface FileValidationResult {
  isValid: boolean;
  errorMessage?: string;
  oversizedFiles?: string[];
}

function formatGigabytes(bytes: number): string {
  return `${(bytes / GIGABYTE).toFixed(2)}GB`;
}

/**
 * Validates individual file sizes
 */
export function validateIndividualFileSizes(
  files: File[],
): FileValidationResult {
  const oversizedFiles = files.filter((file) => file.size > MAX_FILE_SIZE);

  if (oversizedFiles.length > 0) {
    const fileNames = oversizedFiles.map((f) => f.name);
    return {
      isValid: false,
      errorMessage: `Files exceeding ${ATTACHMENT_LIMIT_LABEL} are not allowed: ${fileNames.join(", ")}`,
      oversizedFiles: fileNames,
    };
  }

  return { isValid: true };
}

/**
 * Validates total file size including existing files
 */
export function validateTotalFileSize(
  newFiles: File[],
  existingFiles: File[] = [],
): FileValidationResult {
  const currentTotalSize = existingFiles.reduce(
    (sum, file) => sum + file.size,
    0,
  );
  const newFilesSize = newFiles.reduce((sum, file) => sum + file.size, 0);
  const totalSize = currentTotalSize + newFilesSize;

  if (totalSize > MAX_TOTAL_SIZE) {
    return {
      isValid: false,
      errorMessage: `Total file size would be ${formatGigabytes(totalSize)}, exceeding the ${ATTACHMENT_LIMIT_LABEL} limit. Please select fewer or smaller files.`,
    };
  }

  return { isValid: true };
}

/**
 * Validates both individual and total file sizes
 */
export function validateFiles(
  newFiles: File[],
  existingFiles: File[] = [],
): FileValidationResult {
  // First check individual file sizes
  const individualValidation = validateIndividualFileSizes(newFiles);
  if (!individualValidation.isValid) {
    return individualValidation;
  }

  // Then check total size
  return validateTotalFileSize(newFiles, existingFiles);
}
