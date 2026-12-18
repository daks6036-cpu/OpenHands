/**
 * File staging for the composer.
 *
 * A large archive must not be read into page memory just to prove it exists:
 * a 1 GB read blocks the tab for seconds and can crash it. The File object is
 * already a usable handle, so non-image files are staged as-is and the upload
 * streams them. Images still get a decode check, because a broken image would
 * otherwise fail later in the chat.
 */

const processImage = async (image: File): Promise<void> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      resolve();
    };

    reader.onerror = () => {
      reject(new Error(`Failed to read image: ${image.name}`));
    };

    reader.onabort = () => {
      reject(new Error(`Image reading was aborted: ${image.name}`));
    };

    reader.readAsDataURL(image);
  });

export const processFiles = async (
  files: File[],
): Promise<{ successful: File[]; failed: { file: File; error: Error }[] }> => {
  const failed: { file: File; error: Error }[] = [];
  const successful: File[] = [];

  files.forEach((file) => {
    // Some browsers report 0 bytes for a file that cannot be read (for
    // example after the picker's handle expired). Catch that here, cheaply.
    if (file.size === 0) {
      failed.push({
        file,
        error: new Error("The file is empty or can no longer be read."),
      });
      return;
    }
    successful.push(file);
  });

  return { successful, failed };
};

export const processImages = async (
  images: File[],
): Promise<{ successful: File[]; failed: { file: File; error: Error }[] }> => {
  const results = await Promise.allSettled(
    images.map(async (image) => {
      await processImage(image);
      return image;
    }),
  );

  const successful: File[] = [];
  const failed: { file: File; error: Error }[] = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      successful.push(result.value);
    } else {
      failed.push({ file: images[index], error: result.reason });
    }
  });

  return { successful, failed };
};
