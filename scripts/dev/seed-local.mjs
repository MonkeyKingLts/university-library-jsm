// Offline-friendly seed for local development.
//
// The repo's database/seed.ts uploads media to ImageKit, which needs real cloud
// credentials. This script seeds an APPROVED user and a handful of books
// directly into the local Postgres (over TCP) so the app can be exercised
// end-to-end without any external services.
//
// Idempotent: the user is upserted by email; books are only inserted when the
// books table is empty.
//
// Requires NODE_PATH to include both the project node_modules (for bcryptjs)
// and the dev-tools node_modules (for pg).

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pg = require("pg");
const bcrypt = require("bcryptjs");

const { Client } = pg;

const PG_CONN =
  process.env.NEON_PROXY_PG_URL || "postgres://app:app@127.0.0.1:5432/main";

const DEMO_USER = {
  fullName: "Ada Lovelace",
  email: "student@uni.edu",
  universityId: 123456,
  password: "password123",
  universityCard: "/ids/demo-card.png",
};

const BOOKS = [
  {
    title: "The Midnight Library",
    author: "Matt Haig",
    genre: "Fantasy / Fiction",
    rating: 5,
    coverUrl: "/books/covers/midnight-library.png",
    coverColor: "#1c1f40",
    description:
      "A dazzling novel about all the choices that go into a life well lived.",
    totalCopies: 20,
    availableCopies: 10,
    videoUrl: "/books/videos/sample.mp4",
    summary:
      "Between life and death there is a library, and within that library, the shelves go on forever.",
  },
  {
    title: "Atomic Habits",
    author: "James Clear",
    genre: "Self-Help / Productivity",
    rating: 5,
    coverUrl: "/books/covers/atomic-habits.png",
    coverColor: "#f1d6a4",
    description:
      "An easy and proven way to build good habits and break bad ones.",
    totalCopies: 99,
    availableCopies: 50,
    videoUrl: "/books/videos/sample.mp4",
    summary:
      "Tiny changes, remarkable results: a practical guide to getting 1% better every day.",
  },
  {
    title: "Clean Code",
    author: "Robert C. Martin",
    genre: "Computer Science / Programming",
    rating: 5,
    coverUrl: "/books/covers/clean-code.png",
    coverColor: "#0b0c0d",
    description:
      "A handbook of agile software craftsmanship for writing maintainable code.",
    totalCopies: 56,
    availableCopies: 56,
    videoUrl: "/books/videos/sample.mp4",
    summary:
      "Best practices and principles for writing clean, readable, and maintainable code.",
  },
  {
    title: "Deep Work",
    author: "Cal Newport",
    genre: "Self-Help / Productivity",
    rating: 4,
    coverUrl: "/books/covers/deep-work.png",
    coverColor: "#3a6ea5",
    description:
      "Rules for focused success in a distracted world.",
    totalCopies: 23,
    availableCopies: 23,
    videoUrl: "/books/videos/sample.mp4",
    summary:
      "How to cultivate deep focus to produce high-value work and thrive professionally.",
  },
  {
    title: "The Pragmatic Programmer",
    author: "Andrew Hunt, David Thomas",
    genre: "Computer Science / Programming",
    rating: 5,
    coverUrl: "/books/covers/pragmatic-programmer.png",
    coverColor: "#100f15",
    description:
      "A timeless guide for developers to hone their skills and craft.",
    totalCopies: 25,
    availableCopies: 3,
    videoUrl: "/books/videos/sample.mp4",
    summary:
      "From journeyman to master: pragmatic approaches to software development.",
  },
  {
    title: "The Psychology of Money",
    author: "Morgan Housel",
    genre: "Finance / Self-Help",
    rating: 5,
    coverUrl: "/books/covers/psychology-of-money.png",
    coverColor: "#2cc171",
    description:
      "Timeless lessons on wealth, greed, and happiness.",
    totalCopies: 10,
    availableCopies: 5,
    videoUrl: "/books/videos/sample.mp4",
    summary:
      "How behaviour and mindset shape financial success more than raw intelligence.",
  },
];

async function main() {
  const client = new Client({ connectionString: PG_CONN });
  await client.connect();

  try {
    const hashed = await bcrypt.hash(DEMO_USER.password, 10);
    await client.query(
      `INSERT INTO users (full_name, email, university_id, password, university_card, status, role)
       VALUES ($1,$2,$3,$4,$5,'APPROVED','USER')
       ON CONFLICT (email) DO UPDATE
         SET status = 'APPROVED', password = EXCLUDED.password`,
      [
        DEMO_USER.fullName,
        DEMO_USER.email,
        DEMO_USER.universityId,
        hashed,
        DEMO_USER.universityCard,
      ],
    );
    console.log(`Upserted user ${DEMO_USER.email} (password: ${DEMO_USER.password})`);

    const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM books");
    if (rows[0].n > 0) {
      console.log(`Books table already has ${rows[0].n} rows; skipping book seed.`);
    } else {
      for (const b of BOOKS) {
        await client.query(
          `INSERT INTO books (title, author, genre, rating, cover_url, cover_color, description, total_copies, available_copies, video_url, summary)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            b.title,
            b.author,
            b.genre,
            b.rating,
            b.coverUrl,
            b.coverColor,
            b.description,
            b.totalCopies,
            b.availableCopies,
            b.videoUrl,
            b.summary,
          ],
        );
        console.log(`Inserted book: ${b.title}`);
      }
    }

    console.log("Local seed completed.");
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("Seed failed:", e);
  process.exit(1);
});
