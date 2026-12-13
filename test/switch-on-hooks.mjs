// Module hook for test/switch-on.mjs: hands out test/available-on.js for shared/available.js.
// The "?shipped" form (used by available-on.js itself) gets the real file.

const ON = new URL("./available-on.js", import.meta.url).href;

export async function resolve(specifier, context, next) {
  const found = await next(specifier, context);
  return found.url.endsWith("/shared/available.js") ? { ...found, url: ON } : found;
}
