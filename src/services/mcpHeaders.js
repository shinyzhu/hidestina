'use strict';

// Header names must be valid RFC 7230 tokens.
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

// Headers owned by the MCP transport / fetch layer. Letting users override
// these would break the session, content negotiation or the HTTP framing.
const FORBIDDEN_HEADERS = new Set([
  'accept',
  'connection',
  'content-length',
  'content-type',
  'expect',
  'host',
  'keep-alive',
  'last-event-id',
  'mcp-protocol-version',
  'mcp-session-id',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const MAX_HEADERS = 50;
const MAX_NAME_LENGTH = 256;
const MAX_VALUE_LENGTH = 8192;
const MAX_TOTAL_LENGTH = 64 * 1024;

/**
 * Validate and normalise a header map before persisting it or sending it.
 * Returns a null-prototype object so names such as "__proto__" cannot mutate
 * the object prototype. Duplicate names are matched case-insensitively and the
 * last value wins, mirroring how HTTP header maps behave.
 */
function sanitizeHeaders(input) {
  if (input == null) return Object.create(null);
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Headers must be an object of name/value pairs');
  }

  const result = Object.create(null);
  const canonicalNames = new Map();
  let count = 0;
  let totalLength = 0;

  for (const [rawName, rawValue] of Object.entries(input)) {
    const name = String(rawName).trim();
    if (!name) throw new Error('Header name cannot be empty');
    if (!HEADER_NAME_PATTERN.test(name)) {
      throw new Error(`Invalid header name: ${name.slice(0, 80)}`);
    }
    if (name.length > MAX_NAME_LENGTH) {
      throw new Error(`Header name is too long: ${name.slice(0, 80)}`);
    }

    const lowerName = name.toLowerCase();
    if (FORBIDDEN_HEADERS.has(lowerName)) {
      throw new Error(`Header not allowed: ${name}`);
    }

    if (rawValue === null || rawValue === undefined) {
      throw new Error(`Header value is required for ${name}`);
    }
    if (typeof rawValue === 'object') {
      throw new Error(`Invalid header value for ${name}`);
    }

    const rawString = String(rawValue);
    if (/[\r\n\0]/.test(rawString)) {
      throw new Error(`Invalid header value for ${name}`);
    }

    const value = rawString.trim();
    if (value.length > MAX_VALUE_LENGTH) {
      throw new Error(`Header value is too long for ${name}`);
    }

    totalLength += name.length + value.length;
    if (totalLength > MAX_TOTAL_LENGTH) {
      throw new Error('Headers are too large');
    }

    if (canonicalNames.has(lowerName)) {
      delete result[canonicalNames.get(lowerName)];
      count--;
    }
    result[name] = value;
    canonicalNames.set(lowerName, name);
    count++;

    if (count > MAX_HEADERS) {
      throw new Error(`Too many headers (max ${MAX_HEADERS})`);
    }
  }

  return result;
}

/**
 * Build the final request headers for an MCP server.
 * A user-provided Authorization header takes precedence over the legacy Bearer
 * Token field, otherwise the Bearer Token is added as a fallback.
 */
function buildMCPHeaders(server) {
  const headers = sanitizeHeaders(server && server.headers ? server.headers : {});
  const hasAuthorization = Object.keys(headers)
    .some((name) => name.toLowerCase() === 'authorization');

  if (!hasAuthorization && server && typeof server.authToken === 'string') {
    const token = server.authToken.replace(/[\r\n]/g, '').trim();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

module.exports = { sanitizeHeaders, buildMCPHeaders, FORBIDDEN_HEADERS };
