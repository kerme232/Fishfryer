// The site lives at fishfryer.org only. Cloudflare also serves every deployment at a pages.dev
// address (fishfryer.pages.dev, and one per deployment or branch); a visit to any of them is
// sent to the same path on fishfryer.org. Everything else passes through unchanged.
//
// It runs before the pages and the server part; website/_routes.json leaves out the files a
// page loads, which pages.dev visitors never reach once they are sent on.

export const SITE = "fishfryer.org";

export function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname !== "pages.dev" && !url.hostname.endsWith(".pages.dev")) return next();
  url.protocol = "https:";
  url.hostname = SITE;
  url.port = "";
  return Response.redirect(url.href, 301);
}
