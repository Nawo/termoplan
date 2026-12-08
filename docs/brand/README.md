# Brand images

`icon.svg`, `logo.svg` and `dark_logo.svg` are the sources. The motif is the stepped plan line of
the cards. Home Assistant 2026.3 and later reads the PNG files from
`custom_components/termoplan/brand/` (icon 256 px and 512 px; logos 128 px and 256 px high).

After changing a source, render the PNG files with Chromium from the frontend's Playwright:

```sh
cd frontend && node ../docs/brand/render.mjs "$PWD/.."
```
