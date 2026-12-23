#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF_PATH = path.resolve(fileURLToPath(import.meta.url));

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "models",
  "out",
  "public",
]);

const TEXT_EXTS = new Set([".md", ".ts", ".tsx", ".mjs", ".sh"]);

const BANNED_PATTERNS = [
  { id: "P01_testament", re: /\b(testament|pivotal|indelible mark|deeply rooted|evolving landscape)\b/i },
  { id: "P03_participle_puff", re: /\b(underscoring|symbolizing|cultivating|fostering|encompassing|showcasing)\b/i },
  { id: "P04_promo", re: /\b(boasts|vibrant|groundbreaking|breathtaking|stunning|nestled|renowned|exemplifies)\b/i },
  { id: "P07_ai_vocab", re: /\b(delve|delves|delving|seamless|seamlessly|robust|comprehensive|leverage|leveraging|empower|empowering|unlock|unlocking|tapestry|intricate|intricacies|garner|game-changer|deep dive)\b/i },
  { id: "P08_copula_avoidance", re: /\b(serves as|stands as|functions as)\b/i },
  { id: "P09_neg_parallel", re: /\b(not only\b[\s\S]{1,40}\bbut also|it's not just|not merely)\b/i },
  { id: "P14_em_dash", re: /\u2014/ },
  { id: "P18_emoji", re: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u },
  { id: "P19_curly_quotes", re: /[\u2018\u2019\u201C\u201D]/ },
  { id: "P20_chat_artifacts", re: /\b(I hope this helps|Great question|You're absolutely right|Let me know if you'd like)\b/i },
  { id: "P23_filler", re: /\b(in order to|due to the fact that|at this point in time|it is important to note)\b/i },
  { id: "P25_generic_upbeat", re: /\b(the future looks bright|exciting times lie ahead)\b/i },
  { id: "P27_authority_trope", re: /\b(at its core|the heart of the matter|what really matters is)\b/i },
  { id: "P28_signposting", re: /\b(let's dive in|let's explore|without further ado|here's what you need to know)\b/i },
  { id: "P34_reassurance", re: /\b(and that's okay|there's nothing wrong with that|you're not alone)\b/i },
  { id: "SEC_local_user_path", re: /\/Users\/[a-zA-Z0-9_-]+/ },
  { id: "SEC_api_secret", re: /\b(sk-[a-zA-Z0-9]{20,}|hf_[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,})\b/ },
];

const INLINE_BOLD_COLON_RE = /^\s*(?:[-*]|\d+\.)\s+\*\*[^*\n]{2,60}(?::\*\*|\*\*:)/gm;

function collectFiles(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      collectFiles(full, acc);
    } else if (TEXT_EXTS.has(path.extname(ent.name)) && path.resolve(full) !== SELF_PATH) {
      acc.push(full);
    }
  }
  return acc;
}

const violations = [];
const files = collectFiles(ROOT);

for (const file of files) {
  const rel = path.relative(ROOT, file);
  const content = fs.readFileSync(file, "utf8");

  for (const rule of BANNED_PATTERNS) {
    const m = content.match(rule.re);
    if (m) {
      violations.push(`${rel}: [${rule.id}] matched "${m[0]}"`);
    }
  }

  if (file.endsWith(".md")) {
    const boldMatches = content.match(INLINE_BOLD_COLON_RE);
    if (boldMatches) {
      violations.push(
        `${rel}: [P16_inline_bold_colon_list] matched "${boldMatches[0].trim()}"`
      );
    }
  }
}

// Verify strict agent/ isolation from DOM and verifier/
const agentDir = path.join(ROOT, "agent");
for (const file of collectFiles(agentDir)) {
  const rel = path.relative(ROOT, file);
  const content = fs.readFileSync(file, "utf8");
  const forbiddenAgentRefs = [
    /\bplaywright(-core)?\b/,
    /from\s+["'][^"']*verifier/,
    /\bdocument\./,
    /\bwindow\.__DOCKSIDE_STATE__/,
    /\bquerySelector(All)?\b/,
  ];
  for (const re of forbiddenAgentRefs) {
    const m = content.match(re);
    if (m) {
      violations.push(`${rel}: [AGENT_ISOLATION_BREACH] matched "${m[0]}"`);
    }
  }
}

if (violations.length > 0) {
  console.error(`[FAIL] Humanizer & isolation audit found ${violations.length} issue(s):`);
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `[PASS] Audited ${files.length} source and documentation files: 0 AI-writing pattern hits, 0 em-dashes/curly-quotes/emojis, strict agent/ isolation verified.`
);
