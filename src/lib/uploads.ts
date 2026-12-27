import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, getUploadsDir } from "@/db";
import { bodyMeasurements, foodLogs } from "@/db/schema";

const ABANDONED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastPruneAt = 0;

function resolveSafeUploadPath(relativePath: string): string | null {
  const root = path.resolve(getUploadsDir());
  const normalized = relativePath.replace(/^\/+/, "");
  const full = path.resolve(root, normalized);
  if (!full.startsWith(`${root}${path.sep}`)) return null;
  return full;
}

function extractMealImagePaths(row: {
  imagePath: string | null;
  imagePathsJson: string | null;
}): string[] {
  const paths: string[] = [];
  if (row.imagePath) paths.push(row.imagePath);
  if (row.imagePathsJson) {
    try {
      const parsed = JSON.parse(row.imagePathsJson);
      if (Array.isArray(parsed)) {
        for (const p of parsed) {
          if (typeof p === "string" && p && !paths.includes(p)) paths.push(p);
        }
      }
    } catch {
      // Ignore malformed JSON.
    }
  }
  return paths;
}

/**
 * Deletes an uploaded image from disk only if no food_logs or body_measurements row references it.
 */
export async function deleteUploadIfUnreferenced(
  relativePath: string | null | undefined
): Promise<boolean> {
  if (!relativePath) return false;
  const fullPath = resolveSafeUploadPath(relativePath);
  if (!fullPath) return false;

  const [mealRef, mealJsonRows, scaleRef] = await Promise.all([
    db
      .select({ id: foodLogs.id })
      .from(foodLogs)
      .where(eq(foodLogs.imagePath, relativePath))
      .limit(1),
    db
      .select({ imagePath: foodLogs.imagePath, imagePathsJson: foodLogs.imagePathsJson })
      .from(foodLogs),
    db
      .select({ id: bodyMeasurements.id })
      .from(bodyMeasurements)
      .where(eq(bodyMeasurements.imagePath, relativePath))
      .limit(1),
  ]);
  if (mealRef.length > 0 || scaleRef.length > 0) return false;
  if (mealJsonRows.some((r) => extractMealImagePaths(r).includes(relativePath))) return false;

  try {
    await fs.unlink(fullPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
    console.warn("Failed to remove unreferenced upload:", relativePath, error);
    return false;
  }
}

/**
 * Periodically removes abandoned draft uploads (older than 24h) that were never saved to SQLite.
 */
export async function maybePruneAbandonedUploads(maxAgeMs = ABANDONED_MAX_AGE_MS): Promise<number> {
  const now = Date.now();
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return 0;
  lastPruneAt = now;

  const root = path.resolve(getUploadsDir());
  const [mealPaths, scalePaths] = await Promise.all([
    db
      .select({ imagePath: foodLogs.imagePath, imagePathsJson: foodLogs.imagePathsJson })
      .from(foodLogs),
    db.select({ imagePath: bodyMeasurements.imagePath }).from(bodyMeasurements),
  ]);

  const referenced = new Set<string>();
  for (const row of mealPaths) {
    for (const p of extractMealImagePaths(row)) referenced.add(p);
  }
  for (const row of scalePaths) if (row.imagePath) referenced.add(row.imagePath);

  let removed = 0;
  for (const subdir of ["meals", "scales"]) {
    const dir = path.join(root, subdir);
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      const rel = `${subdir}/${name}`;
      if (referenced.has(rel)) continue;
      const full = path.join(dir, name);
      try {
        const stat = await fs.stat(full);
        if (!stat.isFile()) continue;
        if (now - stat.mtimeMs >= maxAgeMs) {
          await fs.unlink(full);
          removed += 1;
        }
      } catch {
        // Ignore transient races.
      }
    }
  }
  return removed;
}
