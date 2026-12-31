/** Publish useful diagnostics without Auth fixture credentials or action-link tokens. */
exports.redact = (text) => text
  .replace(/(\/connect#)[A-Za-z0-9_-]{43}/g, '$1[REDACTED]')
  .replace(/("code"\s*:\s*")[A-Za-z0-9_-]{43}"/gi, '$1[REDACTED]"')
  .replace(/(\b(?:set-cookie|cookie|x-csrf-token|x-xsrf-token|x-chat-context|x-statistics-snapshot|x-statistics-cursor)[ \t]*:[ \t]*)[^\r\n]*/gi, '$1[REDACTED]')
  .replace(/([?&](?:token|resetToken|accessToken)=)[^&\s"'<>]+/gi, '$1[REDACTED]')
  .replace(/("(?:token|verificationToken|resetToken|accessToken|refreshToken|password|newPassword|confirmPassword|proof|context|snapshot|nextCursor|image|csrfToken|cookie|set-cookie|x-csrf-token|x-xsrf-token|x-chat-context|x-statistics-snapshot|x-statistics-cursor)"\s*:\s*")(?:\\.|[^"\\])*"/gi, '$1[REDACTED]"')
  .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+/gi, 'Bearer [REDACTED]')
  .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED JWT]')
  .replace(/E2e!Passw0rd123/g, '[REDACTED FIXTURE PASSWORD]');
