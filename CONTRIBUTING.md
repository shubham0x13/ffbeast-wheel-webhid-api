# Contributing

Issues and pull requests are welcome.

## Reporting issues

Please include:

- The library version
- The wheel's firmware version (`firmwareVersion` from `WheelApi`)
- The browser and operating system
- Steps to reproduce the problem

## Development

Use the Node.js version in `.nvmrc`.

```bash
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm run docs
```

A pre-commit hook, installed by `npm ci`, runs ESLint and Prettier on staged files and sorts `package.json`. The type check and tests run in CI.

Changes that affect the device should also be tested on a wheel: run `npm pack`, install the generated `.tgz` in a test app (for example, a Vite app) served from `localhost`, and open it in a Chromium-based browser.

## Project structure

- `src/`: the public API (`WheelApi`, types, enums and conversions)
- `src/internal/`: the wire protocol (report layouts, encoders and decoders), not exported
- `test/`: Vitest tests, using a fake WebHID device
- `reference-cpp/`: FFBeast's C++ library, kept as the reference for the protocol

## Pull requests

- Run the checks above before opening a pull request.
- Write commit messages following [Conventional Commits](https://www.conventionalcommits.org/).
- Don't edit `CHANGELOG.md`; the maintainer updates it when preparing a release.

## Updating for new firmware

The wire protocol lives in `src/internal/protocol.ts`. When FFBeast publishes a new firmware or API version:

1. Compare the new `wheel_api.h` and the [protocol page](https://ffbeast.github.io/docs/en/wheel_programming.html) with `src/enums.ts` and `src/internal/protocol.ts`: setting fields and their wire types, report IDs and struct layouts.
2. For a new setting, add it to `SettingField` and `FIELD_TYPE_MAP` and, if the device reports it, to the matching parser and type. The type check fails until `FIELD_TYPE_MAP` covers every field.
3. Update the tests that write bytes at the struct offsets.
4. Replace the files in `reference-cpp/` and note any differences in its README.
5. Test on a wheel running the new firmware.

## Releasing

Maintainers: see [RELEASING.md](RELEASING.md) for the release process.
