import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const destinationDir = join(root, "dist", "db");
mkdirSync(destinationDir, { recursive: true });
copyFileSync(join(root, "src", "db", "schema.sql"), join(destinationDir, "schema.sql"));
