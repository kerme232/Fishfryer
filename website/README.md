# fishfryer.org

Static files for the FishFryer website: one page, `index.html`, that says "Coming Soon" and
links to the source on GitHub. No build step and no external requests: the font is in this
folder.

## Deploy on Cloudflare Pages

1. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git, pick this repository.
2. Production branch: `website`. Framework preset: None. Build command: *(none)*.
   Build output directory: `website`.
3. Add the custom domain `fishfryer.org` under the project's Custom domains.

Every push to the production branch then redeploys the site within a minute or two. There's
no 404 page, so Cloudflare Pages answers any other address with `index.html`.

`_headers` sets a strict Content-Security-Policy and other security headers on every page.

## Files

- `index.html`: the page, with its styles inline.
- `logo.png`, `favicon.png`: the logo.
- `fonts/`: Inter (SIL Open Font License 1.1, text included).
