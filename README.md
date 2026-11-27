# noteral excalidraw

A Noteral plugin.

## Develop

```sh
npm run build        # src/main.ts → main.js
npm run check        # validate manifest.json and the build, like the store does
```

To try it, zip `manifest.json` and `main.js` and use **Plugins → Install from file** in Noteral.

## Publish

Needs the GitHub CLI (`gh auth login`).

```sh
npm run release      # bump the version, tag, push and publish a GitHub Release
npm run submit       # first time only: open the pull request that lists it in the store
```

After the first listing, every `npm run release` reaches users as an update.

Docs: https://github.com/neurh/noteral-plugins/blob/main/docs/plugins/README.md
