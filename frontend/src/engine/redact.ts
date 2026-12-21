// Secret masking, shared by the Claude Code reader and the engine. Pure and browser-safe: no dependencies.
// The reader masks every raw string before it shortens a line, so a cut can never leave a token too short
// to match; the engine masks its whole input again before anything else.

// Google, Slack, GitLab, Hugging Face, npm and PyPI tokens go whole.
const PROVIDER_TOKEN_PATTERN = /\bAIza[0-9A-Za-z_-]{35,}|\bxox[abprs]-[\w-]{10,}|\bglpat-[\w-]{20,}|\bhf_[A-Za-z0-9]{30,}|\bnpm_[A-Za-z0-9]{36,}|\bpypi-[\w-]{50,}/g
// A value that only names where the secret lives ($VAR, ${VAR}, $(cmd), process.env.X, import.meta.env.X) is not
// the secret: it stays as written.
const REFERENCE = String.raw`\$[{(A-Za-z_]|process\.env\.|import\.meta\.env\.`
// A bare value ends at whitespace, a quote, a backslash and the shell's ; & | < > ( ) and backtick, so the rest of
// the command still prints. A header value also ends at a comma.
const HEADER_VALUE = String.raw`[^\s"'\x60,;\\&|<>()]`
const ASSIGNED_VALUE = String.raw`[^\s"'\x60;\\&|<>()]`
// An API-key or Authorization header (plain, quoted or JSON-escaped) keeps its name and any scheme word; Bearer is
// masked earlier. With no scheme word the value needs a digit or one of _+/=- (or 24+ characters), so prose like
// "Authorization: required" stays.
const API_KEY_HEADER_PATTERN = new RegExp(
  String.raw`\b((?:x-goog-|x-)?api[-_]?key|authorization)(\\?["']?[ \t]*:[ \t]*\\?["']?)(?!bearer\b|\[redacted\]|${REFERENCE})`
  + String.raw`(?:((?:basic|token|digest|bot|apikey|negotiate|ntlm)[ \t]+)(?!${REFERENCE})${HEADER_VALUE}{6,}|(?=${HEADER_VALUE}*[\d_+/=-])${HEADER_VALUE}{8,}|${HEADER_VALUE}{24,})`,
  'gi',
)
// A TOKEN / SECRET / PASSWORD / API_KEY assignment (`PGPASSWORD=…`, `$env:FEED_TOKEN = "…"`) keeps its name.
const SECRET_ASSIGNMENT_PATTERN = new RegExp(
  String.raw`\b([A-Z0-9_]*(?:TOKEN|SECRET|SECRET_KEY|SECRET_ACCESS_KEY|PRIVATE_KEY|PASSWORD|PASSWD|API_KEY|APIKEY))([ \t]*=[ \t]*(?=["'])|=)`
  + String.raw`(?!\[redacted\]|["']?(?:${REFERENCE}))(?:"[^"\n]*"|'[^'\n]*'|${ASSIGNED_VALUE}+)`,
  'g',
)

/** Masks private keys, JWTs, Bearer values, provider tokens, API-key headers and secret assignments. Same input, same output. */
export const redactSecrets = (text: string): string => text
  .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[redacted]')
  .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
  .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}/gi, 'Bearer [redacted]')
  .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
  .replace(/\bgithub_pat_[A-Za-z0-9_]{8,}\b/g, '[redacted]')
  .replace(/\bghp_[A-Za-z0-9]{8,}\b/g, '[redacted]')
  .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
  .replace(PROVIDER_TOKEN_PATTERN, '[redacted]')
  .replace(API_KEY_HEADER_PATTERN, (_match, name: string, separator: string, scheme: string | undefined) => `${name}${separator}${scheme ?? ''}[redacted]`)
  .replace(SECRET_ASSIGNMENT_PATTERN, (_match, name: string, separator: string) => `${name}${separator}[redacted]`)
