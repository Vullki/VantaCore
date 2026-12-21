// Secret masking, shared by the Claude Code reader and the engine. Pure and browser-safe: no dependencies.
// The reader masks every raw string before it shortens a line, so a cut can never leave a token too short
// to match; the engine masks its whole input again before anything else.

// A private key: from its BEGIN header to the first END marker after it. A header with no END after it
// (`head -2 key`, a cut paste) goes with the key lines right after it: 16+ base64 characters each, split by a real
// or JSON-escaped line break, or squashed onto one line with spaces. A line may start with its number, as `cat -n`
// and the Read tool print it (`     2<tab>`, `     2→`). One pass, so many END-less headers stay fast.
const KEY_HEADER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g
const KEY_FOOTER = /-----END [A-Z0-9 ]*PRIVATE KEY-----/g
const KEY_LINE = /(?:[ \t]*(?:\r?\n|\\r\\n|\\n)[ \t]*(?:\d{1,7}(?:\t|\\t|→|\\u2192))?|[ \t]+)[A-Za-z0-9+/=]{16,}(?=$|[\s"'`\\,;)\]}])/y

const maskPrivateKeys = (text: string): string => {
  if (!text.includes('PRIVATE KEY-----')) return text
  const pieces: string[] = []
  let kept = 0
  // Once a header has no END after it, no later header has one either, so the END search runs past the end only once.
  let closable = true
  KEY_HEADER.lastIndex = 0
  for (let header = KEY_HEADER.exec(text); header; header = KEY_HEADER.exec(text)) {
    let end = KEY_HEADER.lastIndex
    if (closable) {
      KEY_FOOTER.lastIndex = end
      if (KEY_FOOTER.exec(text)) end = KEY_FOOTER.lastIndex
      else closable = false
    }
    if (!closable) {
      for (KEY_LINE.lastIndex = end; KEY_LINE.exec(text); KEY_LINE.lastIndex = end) end = KEY_LINE.lastIndex
    }
    pieces.push(text.slice(kept, header.index), '[redacted]')
    kept = end
    KEY_HEADER.lastIndex = end
  }
  pieces.push(text.slice(kept))
  return pieces.join('')
}

// Google, Slack, GitLab, Hugging Face, npm and PyPI tokens go whole.
const PROVIDER_TOKEN_PATTERN = /\bAIza[0-9A-Za-z_-]{35,}|\bxox[abprs]-[\w-]{10,}|\bglpat-[\w-]{20,}|\bhf_[A-Za-z0-9]{30,}|\bnpm_[A-Za-z0-9]{36,}|\bpypi-[\w-]{50,}/g
// An API-key or Authorization header (plain, quoted or JSON-escaped) keeps its name and any scheme word; Bearer is
// masked earlier. With no scheme word the value needs a digit or one of _+/=- (or 24+ characters), so prose like
// "Authorization: required" stays.
const API_KEY_HEADER_PATTERN = /\b((?:x-goog-|x-)?api[-_]?key|authorization)(\\?["']?[ \t]*:[ \t]*\\?["']?)(?!bearer\b|\[redacted\])(?:((?:basic|token|digest|bot|apikey|negotiate|ntlm)[ \t]+)[^\s"'`,;\\]{6,}|(?=[^\s"'`,;\\]*[\d_+/=-])[^\s"'`,;\\]{8,}|[^\s"'`,;\\]{24,})/gi
// A TOKEN / SECRET / PASSWORD / API_KEY assignment (`PGPASSWORD=…`, `$env:FEED_TOKEN = "…"`) keeps its name.
const SECRET_ASSIGNMENT_PATTERN = /\b([A-Z0-9_]*(?:TOKEN|SECRET|SECRET_KEY|SECRET_ACCESS_KEY|PRIVATE_KEY|PASSWORD|PASSWD|API_KEY|APIKEY))([ \t]*=[ \t]*(?=["'])|=)(?!\[redacted\])(?:"[^"\n]*"|'[^'\n]*'|[^\s"'\\]+)/g

/** Masks private keys, JWTs, Bearer values, provider tokens, API-key headers and secret assignments. Same input, same output. */
export const redactSecrets = (text: string): string => maskPrivateKeys(text)
  .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
  .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}/gi, 'Bearer [redacted]')
  .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
  .replace(/\bgithub_pat_[A-Za-z0-9_]{8,}\b/g, '[redacted]')
  .replace(/\bghp_[A-Za-z0-9]{8,}\b/g, '[redacted]')
  .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
  .replace(PROVIDER_TOKEN_PATTERN, '[redacted]')
  .replace(API_KEY_HEADER_PATTERN, (_match, name: string, separator: string, scheme: string | undefined) => `${name}${separator}${scheme ?? ''}[redacted]`)
  .replace(SECRET_ASSIGNMENT_PATTERN, (_match, name: string, separator: string) => `${name}${separator}[redacted]`)
