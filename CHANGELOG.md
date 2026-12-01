# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Releases up to and including 0.1.1 are not covered.

## [Unreleased]

## [1.0.0] - 2026-12-01

### Added

- `SettingField.DynamicDampeningStrength` and
  `EffectSettings.dynamicDampeningStrength`, as documented on the
  [FFBeast protocol page](https://ffbeast.github.io/docs/en/wheel_programming.html).
- A `WheelApi` constructor option, `autoConnect`, to turn off connecting
  automatically when a previously authorized wheel is plugged in. The setting
  is readable as `WheelApi.autoConnect`.
- Releases are published from version tags with npm trusted publishing and
  provenance attestations.

### Changed

- **Breaking:** `sendFirmwareActivation()` resolves to `undefined` instead of
  `true`. It could only ever resolve to `true`; failures throw.
- **Breaking:** the `motionRange` parameter of `convertPositionToDegrees()` is
  required. The previous default of 900 degrees gave wrong results for other
  motion ranges.
- **Breaking:** `connect()` and `tryAutoConnect()` now reject when the selected
  device cannot be opened, instead of resolving to `false`. The original
  `DOMException` is available as the error's `cause`. `false` still means that
  no device was selected or found.
- `@types/w3c-web-hid` is now a dependency, and the published typings reference
  it, so `HIDDevice` and the other WebHID types resolve for consumers. Before,
  consumers got a `TS2304` error, or `any` with `skipLibCheck`.
- `amplifierGain`, `extensionMode`, `pinMode`, `buttonMode`, `spiMode` and
  `spiLatchMode` are typed with their enums instead of `number`.
- The error thrown when WebHID is unavailable now mentions that WebHID requires
  a supported browser and a secure context (HTTPS or localhost).
- Opening a different device disconnects the current one first.
- The package is marked `sideEffects: false`, and the build targets ES2022
  explicitly.
- `sendFirmwareActivation()` accepts key segments of 1 to 8 hex digits, as
  FFBeast Wheel Setup does.
- Development uses Node.js 26 LTS, TypeScript 6.0, ESLint 10, tsdown 0.23 and
  Vitest 5, with a test suite for report encoding, parsing and connection
  handling.

### Removed

- **Breaking:** `FieldType`, `FIELD_TYPE_MAP`, `ReportData`, `ReportType`,
  `REPORT_SIZE`, `INTERFACE_0_USAGE` and `INTERFACE_0_USAGE_PAGE` are no longer
  exported. They are internal protocol details.
- The vendored HIDAPI sources in `reference_cpp/` (now `reference-cpp/`), which
  the port does not use.

### Fixed

- `NaN` and `Infinity` are rejected with a `RangeError` instead of being written
  to the device as `0`. Fractional values are rounded instead of truncated.
- A settings index outside `0`–`255` is rejected instead of wrapping to another
  slot.
- The motion range cached after `sendSetting(SettingField.MotionRange, …)` is
  the value actually written.
- Feature reports are parsed correctly whether or not the browser includes the
  report ID byte.
- Connecting and disconnecting run one at a time, in call order. Overlapping
  calls, plug and unplug events, and reconnecting while a device is still
  closing no longer leave a device open, add duplicate input report listeners,
  or emit unbalanced `deviceConnected` and `deviceDisconnected` events.
- A wheel unplugged while connecting is no longer reported as connected.
- `WheelApi.isSupported()` returns `false` instead of throwing when `navigator`
  is undefined, for example during server-side rendering.
- Input reports from a previously connected device no longer reach listeners.
- A `connect()` or `tryAutoConnect()` call still pending when `destroy()` is
  called rejects instead of leaving the device open.
- `sendFirmwareActivation()` rejects a malformed key even when the device is
  already registered.
- `sendSetting()` rejects an unknown setting field with a `RangeError` that
  names the field.
- `lastState` also copies the nested `firmwareVersion`.

[Unreleased]: https://github.com/shubham0x13/ffbeast-wheel-webhid-api/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/shubham0x13/ffbeast-wheel-webhid-api/compare/v0.1.1...v1.0.0
