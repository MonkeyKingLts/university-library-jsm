// Upload real book covers (and a sample preview video) to ImageKit and update
// the local DB cover_url/video_url to the returned ImageKit paths, so the app's
// IKImage/IKVideo components render real media.
//
// Idempotent: uses fixed file names with overwriteFile, so re-runs replace the
// same files and keep cover_url/video_url stable.
//
// Requires real ImageKit env vars (load .env.local first) and NODE_PATH that
// includes both the project node_modules (imagekit) and dev-tools (pg).

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pg = require("pg");
const ImageKit = require("imagekit");
const { Client } = pg;

const PG_CONN =
  process.env.NEON_PROXY_PG_URL || "postgres://app:app@127.0.0.1:5432/main";

const publicKey = process.env.NEXT_PUBLIC_IMAGEKIT_PUBLIC_KEY;
const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
const urlEndpoint = process.env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT;

if (!publicKey || !privateKey || !urlEndpoint || privateKey.includes("dummy")) {
  console.error(
    "Missing real ImageKit credentials. Load .env.local before running.",
  );
  process.exit(1);
}

const imagekit = new ImageKit({ publicKey, privateKey, urlEndpoint });

// Real cover image sources (fetched server-side by ImageKit).
const COVERS = {
  "The Midnight Library":
    "https://m.media-amazon.com/images/I/81J6APjwxlL.jpg",
  "Atomic Habits": "https://m.media-amazon.com/images/I/81F90H7hnML.jpg",
  "Clean Code":
    "https://m.media-amazon.com/images/I/71T7aD3EOTL._UF1000,1000_QL80_.jpg",
  "Deep Work": "https://m.media-amazon.com/images/I/81JJ7fyyKyS.jpg",
  "The Pragmatic Programmer":
    "https://m.media-amazon.com/images/I/71VStSjZmpL._AC_UF1000,1000_QL80_.jpg",
  "The Psychology of Money":
    "https://m.media-amazon.com/images/I/81Dky+tD+pL._AC_UF1000,1000_QL80_.jpg",
};

const SAMPLE_VIDEO =
  "https://www.shutterstock.com/shutterstock/videos/3482284603/preview/stock-footage-new-book-opening-green-screen-k-video-animation-chrome-key.webm";

const slug = (s) =>
  s.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

async function uploadFromUrl(url, fileName, folder) {
  const res = await imagekit.upload({
    file: url,
    fileName,
    folder,
    useUniqueFileName: false,
    overwriteFile: true,
  });
  return res.filePath;
}

async function main() {
  const client = new Client({ connectionString: PG_CONN });
  await client.connect();
  try {
    // Upload the shared sample video once.
    let videoPath = null;
    try {
      videoPath = await uploadFromUrl(
        SAMPLE_VIDEO,
        "sample-book.webm",
        "/books/videos",
      );
      console.log(`Uploaded sample video -> ${videoPath}`);
    } catch (e) {
      console.warn(`Sample video upload failed (continuing): ${e.message}`);
    }

    const { rows } = await client.query("SELECT id, title FROM books");
    for (const book of rows) {
      const src = COVERS[book.title];
      if (!src) {
        console.log(`= no cover mapping for "${book.title}", skipping`);
        continue;
      }
      const coverPath = await uploadFromUrl(
        src,
        `${slug(book.title)}.jpg`,
        "/books/covers",
      );
      await client.query(
        `UPDATE books SET cover_url = $1${videoPath ? ", video_url = $3" : ""} WHERE id = $2`,
        videoPath ? [coverPath, book.id, videoPath] : [coverPath, book.id],
      );
      console.log(`Updated "${book.title}" cover -> ${coverPath}`);
    }
    console.log("Cover upload completed.");
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("Upload failed:", e.message || e);
  process.exit(1);
});
