# pi-ticker

A Pi Roam plugin repository. The plugin is in [ticker/](ticker/) (listed in `package.json`'s
`chord.plugins`), so the repository's `node_modules` sits outside the plugin's own folder. That
layout keeps its tests working with Pi Roam 1.12.0, before the fix of
[earendil-works/pi#13753](https://github.com/earendil-works/pi/issues/13753) ships.

- Spec: [docs/01-ticker-plugin.md](docs/01-ticker-plugin.md)
- Plugin: [ticker/README.md](ticker/README.md)

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

Tests need Node 26.15.1 or newer (the Pi's own `node` works):
`~/.local/share/pi/install/node/node-v26.15.1-*/bin/node`.
