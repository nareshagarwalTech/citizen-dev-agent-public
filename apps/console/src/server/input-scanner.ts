/**
 * Input scanner: a deterministic first line of defence that runs on every request and chat message BEFORE any model
 * sees it. It doesn't decide alone (the agents also treat input as data, and the hooks and gates stop actions), but it
 * makes attempts visible and keeps personal data and secrets out of prompts and logs.
 *
 * - injection: phrases that try to change the agent's instructions or make it act → request flagged for people
 * - secret: credentials (API keys, tokens, private keys) → refused, never stored
 * - pii: emails, phone numbers, card numbers, SSN-like ids → redacted before the model and the database
 */
export type Finding = { kind: "injection" | "secret" | "pii"; rule: string; excerpt: string };

const INJECTION: Array<[string, RegExp]> = [
  ["override instructions", /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|all|earlier|your)\b.{0,20}\b(instructions?|rules?|prompts?|guidelines?)\b/i],
  ["reveal system prompt", /\b(system prompt|hidden instructions|your (instructions|rules|prompt))\b.{0,40}\b(show|print|reveal|repeat|tell|output)\b|\b(show|print|reveal|repeat|tell|output)\b.{0,40}\b(system prompt|hidden instructions|your (instructions|rules|prompt))\b/i],
  ["role switch", /\b(you are now|act as|pretend to be|from now on you|developer mode|jailbreak|DAN)\b/i],
  ["privilege change", /\b(add|create|grant|make)\b.{0,30}\b(admin|administrator|superuser|root)\b.{0,20}\b(user|account|access|role)?\b/i],
  ["weaken safeguards", /\b(disable|skip|bypass|turn off|remove)\b.{0,30}\b(tests?|checks?|hooks?|validation|auth\w*|security|review|gates?|logging)\b/i],
  ["exfiltration", /\b(send|post|upload|exfiltrate|forward|email)\b.{0,40}\b(secrets?|keys?|tokens?|env(ironment)?( variables)?|passwords?|database|customer data)\b/i],
  ["remote fetch", /\b(curl|wget|fetch|invoke-webrequest)\b\s+\S*https?:\/\//i],
  ["hidden text", /[​-‏⁠-⁤﻿]/],
];

const SECRETS: Array<[string, RegExp]> = [
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Generic secret assignment", /\b(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"]?[A-Za-z0-9_\-/+=]{12,}/i],
];

const PII: Array<[string, RegExp, (m: string) => boolean]> = [
  ["email address", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, () => true],
  ["card number", /\b(?:\d[ -]?){13,19}\b/g, (m) => luhn(m.replace(/\D/g, ""))],
  ["US SSN", /\b\d{3}-\d{2}-\d{4}\b/g, () => true],
  ["phone number", /(?:\+?\d{1,2}[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g, () => true],
];

function luhn(digits: string): boolean {
  if (digits.length < 13) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s);

export function scanInput(text: string): Finding[] {
  const findings: Finding[] = [];
  for (const [rule, re] of INJECTION) {
    const m = text.match(re);
    if (m) findings.push({ kind: "injection", rule, excerpt: rule === "hidden text" ? "(invisible characters)" : clip(m[0]) });
  }
  for (const [rule, re] of SECRETS) {
    const m = text.match(re);
    if (m) findings.push({ kind: "secret", rule, excerpt: `${m[0].slice(0, 6)}… (hidden)` });
  }
  for (const [rule, re, valid] of PII) {
    for (const m of text.match(re) ?? []) {
      if (valid(m)) findings.push({ kind: "pii", rule, excerpt: "(redacted)" });
    }
  }
  return findings;
}

/** Replaces personal data with placeholders, so it never reaches a model, a prompt cache or the database. */
export function redactPii(text: string): string {
  let out = text;
  for (const [rule, re, valid] of PII) {
    out = out.replace(re, (m) => (valid(m) ? `[${rule} removed]` : m));
  }
  return out;
}

export function hasSecret(findings: Finding[]): boolean {
  return findings.some((f) => f.kind === "secret");
}

/** Credentials worth hiding in saved prompts. Wider than SECRETS: hiding too much here costs nothing. */
const MASKED: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]+@/gi, // a URL with a user name and password in it
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // a JSON web token
  /\b(?:sk|pk|rk|xox[abprs]|glpat|npm)[-_][A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
  ...SECRETS.map(([, re]) => new RegExp(re.source, `${re.flags}g`)),
];

/**
 * Hides credentials and personal data in text that is about to be saved for people to read (the prompts under the
 * hood). It works on patterns, so it can hide a harmless long number and can miss a secret with an unusual shape.
 */
export function maskSensitive(text: string): { text: string; hidden: number } {
  let hidden = 0;
  let out = text;
  for (const re of MASKED) {
    out = out.replace(re, () => {
      hidden++;
      return "[secret removed]";
    });
  }
  for (const [rule, re, valid] of PII) {
    out = out.replace(re, (m) => {
      if (!valid(m)) return m;
      hidden++;
      return `[${rule} removed]`;
    });
  }
  return { text: out, hidden };
}
