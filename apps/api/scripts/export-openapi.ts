import { writeFileSync } from "node:fs";
import path from "node:path";
import { openApiDocument } from "../src/core/openapi.js";

const target = path.resolve(process.cwd(), "openapi.json");
writeFileSync(target, `${JSON.stringify(openApiDocument, null, 2)}\n`, "utf8");
console.log(`Wrote ${target}`);
