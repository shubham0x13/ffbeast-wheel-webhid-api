# Reference C++ API

`ffbeast-wheel-api-lib/` contains the C++ communication library published by
FFBeast, kept here as the reference for this TypeScript port. It is not built
or shipped with the npm package.

## Source

The files are unmodified copies (apart from line endings) of the
`ffbeast-wheel-api-lib` folder in the official firmware archives, which are
linked from the [FFBeast wheel downloads page](https://ffbeast.github.io/docs/en/downloads_wheel.html):

- `ffbeast-wheel-RC.24.1.5.Patch.zip`, where the library was first published
- `ffbeast-wheel-RC.26.1.1.Full.zip`, the latest archive, with identical files

The archives do not include a license for these files.

The archive also bundles [HIDAPI](https://github.com/libusb/hidapi)
(`hidapi.c`, `hidapi.h`). It is not needed to read the reference and is not
copied here; `wheel_api.h` includes `<hidapi.h>` from that project.

## Differences from the protocol documentation

The [FFBeast protocol page](https://ffbeast.github.io/docs/en/wheel_programming.html)
documents a newer protocol than this header:

- `SETTINGS_FIELD_DYNAMIC_DAMPENING_STRENGTH = 10`, and
  `uint16_t DynamicDampeningStrength` after `DirectXPeriodicStrength` in
  `EffectSettingsTypeDef`. Firmware RC.26.1.1 supports it; RC.24.1.4 ignores
  it. The TypeScript port supports it.
- `FirmwareActivationTypeDef { uint8_t DeviceType; uint32_t SerialKey[3]; }`.
  The reference library does not implement activation. Firmware RC.26.1.1
  reads the three key values directly after the command byte, without a device
  type byte, and the TypeScript port sends them that way.
- The page describes `ForceDrop` as scaling down direct control forces too;
  the header says direct control forces are not affected, which matches
  firmware RC.26.1.1.

`DATA_COMMAND_RESET_CENTER = 0x04` is in this header but not on the protocol
page.
