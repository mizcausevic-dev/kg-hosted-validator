#!/usr/bin/env node
/*
 * Build the single-page validator behind validator.kineticgain.com.
 *
 * The page runs under a strict Content-Security-Policy with NO 'unsafe-eval'.
 * Ajv's runtime `.compile()` uses `new Function`, which that CSP blocks — so
 * the schemas are compiled AT BUILD TIME into standalone (source-only, eval-
 * free) validator functions via Ajv's standalone code generator, then bundled
 * with esbuild (which inlines ajv-formats + jsonc-parser). The resulting
 * assets/validators.js is plain JS with zero `eval`/`new Function` and zero
 * external imports, so it loads fine under `script-src 'self'`.
 *
 * Inputs (siblings of this repo):
 *   ../<spec-repo>/<schema>            # JSON Schema per spec
 *   ../<spec-repo>/examples|fixtures/  # one canonical example per spec
 *
 * Outputs:
 *   assets/validators.js               # precompiled, eval-free validators (IIFE)
 *   index.html                         # template + example bundle, ready to deploy
 *
 * Run:  npm run build
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import standaloneCode from "ajv/dist/standalone/index.js";
import * as esbuild from "esbuild";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PARENT = path.dirname(HERE);
const BUILD_DIR = path.join(HERE, ".build");
const ASSETS_DIR = path.join(HERE, "assets");

// [short_key, spec_repo, schema_rel_path, example_basename]
const SPECS = [
  ["aeo", "aeo-protocol-spec", "aeo.schema.json", "aeo-organization.json"],
  ["provenance", "prompt-provenance-spec", "provenance.schema.json", "deprecated-version.json"],
  ["agent-card", "agent-cards-spec", "agent-card.schema.json", "customer-support-agent.json"],
  ["evidence", "ai-evidence-format-spec", "evidence.schema.json", "background-citation.json"],
  ["tool-card", "mcp-tool-card-spec", "tool-card.schema.json", "admin-reset.json"],
  ["tutor-card", "ai-tutor-card-spec", "tutor-card.schema.json", "college-cs-assistant.json"],
  ["student-ai-disclosure", "student-ai-disclosure-spec", "student-ai-disclosure.schema.json", "ai-edit-hashed-prompts.json"],
  ["aup", "classroom-ai-aup-spec", "aup.schema.json", "district-k12-strict.json"],
  ["clinical-ai-card", "clinical-ai-disclosure-spec", "clinical-ai-card.schema.json", "research-molecule-design.json"],
  ["incident-card", "ai-incident-card-spec", "incident-card.schema.json", "pii-leak-cite-check.json"],
  ["decision-card", "ai-procurement-decision-spec", "decision-card.schema.json", "district-edtech-approved-conditions.json"],
  // AI Claims Decision Card (InsurTech, 12th Suite spec). This spec repo keeps its
  // schema under schemas/ and its example under fixtures/ (not the root/examples layout
  // the others use); the loader handles the fixtures/ fallback and $schema normalization.
  ["claims-decision-card", "ai-claims-decision-card-spec", "schemas/ai-claims-decision-card.schema.json", "sample-claims-decision-card.json"],
];

const DISPLAY_NAMES = {
  "aeo": "AEO Protocol",
  "provenance": "Prompt Provenance",
  "agent-card": "Agent Card",
  "evidence": "AI Evidence Format",
  "tool-card": "MCP Tool Card",
  "tutor-card": "AI Tutor Card",
  "student-ai-disclosure": "Student AI Disclosure",
  "aup": "Classroom AI AUP",
  "clinical-ai-card": "Clinical AI Card",
  "incident-card": "AI Incident Card",
  "decision-card": "AI Procurement Decision Card",
  "claims-decision-card": "AI Claims Decision Card",
};

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
// export identifier for a schema key ("agent-card" -> "kg_agent_card")
const ident = (key) => "kg_" + key.replace(/[^a-zA-Z0-9]/g, "_");

function main() {
  const missing = [];
  const examples = {};
  const exportsMap = {}; // export-ident -> schema $id

  const ajv = new Ajv2020({
    code: { source: true, esm: true },
    strict: false,
    allErrors: true,
    allowUnionTypes: true,
  });
  addFormats(ajv);

  for (const [key, repo, schemaRel, exName] of SPECS) {
    const schemaPath = path.join(PARENT, repo, schemaRel);
    let examplePath = path.join(PARENT, repo, "examples", exName);
    if (!fs.existsSync(examplePath)) examplePath = path.join(PARENT, repo, "fixtures", exName);
    if (!fs.existsSync(schemaPath)) { missing.push(schemaPath); continue; }
    if (!fs.existsSync(examplePath)) { missing.push(examplePath); continue; }

    const schema = readJson(schemaPath);
    // Normalize $schema so a draft-07-authored spec (e.g. AI Claims Decision Card)
    // compiles under the page's 2020-12 Ajv without registering the draft-07 meta-
    // schema; the keyword semantics these specs use are identical across drafts.
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema";
    if (!schema["$id"]) schema["$id"] = `urn:kg:${key}`;
    ajv.addSchema(schema, schema["$id"]);
    exportsMap[ident(key)] = schema["$id"];

    examples[key] = { label: DISPLAY_NAMES[key], doc: readJson(examplePath) };
  }

  if (missing.length) {
    console.error("error: missing input files:");
    for (const m of missing) console.error("  " + m);
    process.exit(1);
  }

  // 1) Standalone (eval-free) validator source for all schemas, one ESM module.
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const standalone = standaloneCode(ajv, exportsMap);
  fs.writeFileSync(path.join(BUILD_DIR, "validators.gen.mjs"), standalone);

  // 2) Entry: remap safe idents back to the hyphenated schema keys the page uses,
  //    pull in jsonc-parser (marker/line-jump), and expose one global.
  let entry = 'import * as V from "./validators.gen.mjs";\n';
  entry += 'import { parseTree, findNodeAtLocation } from "jsonc-parser";\n';
  entry += "const validators = {\n";
  for (const [key] of SPECS) entry += `  ${JSON.stringify(key)}: V.${ident(key)},\n`;
  entry += "};\n";
  entry += "globalThis.__KG_VALIDATORS = { validators, parseTree, findNodeAtLocation };\n";
  fs.writeFileSync(path.join(BUILD_DIR, "entry.mjs"), entry);

  // 3) Bundle to a single self-contained, eval-free IIFE.
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const outFile = path.join(ASSETS_DIR, "validators.js");
  const result = esbuild.buildSync({
    entryPoints: [path.join(BUILD_DIR, "entry.mjs")],
    bundle: true,
    format: "iife",
    minify: true,
    target: ["es2019"],
    legalComments: "none",
    outfile: outFile,
    logLevel: "warning",
    metafile: false,
  });
  if (result.errors && result.errors.length) {
    console.error("esbuild failed"); process.exit(1);
  }

  // Safety gate: the whole point is a CSP-safe, eval-free artifact.
  const bundle = fs.readFileSync(outFile, "utf8");
  const banned = /\beval\s*\(|new\s+Function\s*\(/;
  if (banned.test(bundle)) {
    console.error("error: bundled validators contain eval/new Function — would break under strict CSP.");
    process.exit(1);
  }

  // 4) Template -> index.html (only the example bundle is substituted now; the
  //    validators ship as the separate assets/validators.js loaded by the page).
  const templatePath = path.join(HERE, "template.html");
  const template = fs.readFileSync(templatePath, "utf8");
  if (template.includes("__SCHEMAS_PLACEHOLDER__")) {
    console.error("error: template still references __SCHEMAS_PLACEHOLDER__ (schemas are precompiled now).");
    process.exit(1);
  }
  const html = template.replaceAll("__EXAMPLES_PLACEHOLDER__", JSON.stringify(examples));
  const outHtml = path.join(HERE, "index.html");
  fs.writeFileSync(outHtml, html);

  console.log(`wrote ${outFile}: ${bundle.length} bytes (eval-free)`);
  console.log(`wrote ${outHtml}: ${html.length} bytes`);
  console.log(`  schemas:  ${Object.keys(exportsMap).length} precompiled`);
  console.log(`  examples: ${Object.keys(examples).length} embedded`);
}

main();
