# FFBeast Wheel WebHID API

[![Build Status](https://img.shields.io/github/actions/workflow/status/shubham0x13/ffbeast-wheel-webhid-api/ci.yml?branch=main)](https://github.com/shubham0x13/ffbeast-wheel-webhid-api/actions/workflows/ci.yml)
[![NPM Version](https://img.shields.io/npm/v/@shubham0x13/ffbeast-wheel-webhid-api)](https://www.npmjs.com/package/@shubham0x13/ffbeast-wheel-webhid-api)
[![Documentation](https://img.shields.io/badge/docs-online-blue)](https://shubham0x13.github.io/ffbeast-wheel-webhid-api/)
[![License](https://img.shields.io/npm/l/@shubham0x13/ffbeast-wheel-webhid-api)](https://github.com/shubham0x13/ffbeast-wheel-webhid-api/blob/main/LICENSE)

TypeScript library for configuring and controlling [FFBeast](https://ffbeast.github.io/) force feedback wheel controllers from the browser over [WebHID](https://developer.mozilla.org/en-US/docs/Web/API/WebHID_API). It is a port of FFBeast's C++ API, which is kept in [`reference-cpp`](https://github.com/shubham0x13/ffbeast-wheel-webhid-api/tree/main/reference-cpp).

## Features

- Read effect, hardware, GPIO, ADC and license settings, and write individual settings
- Receive the wheel position and torque in real time
- Send direct force feedback control
- Save settings, reboot, reset the wheel center, switch to DFU mode and activate the firmware

## Installation

```bash
npm i @shubham0x13/ffbeast-wheel-webhid-api
```

## Usage

```typescript
import { SettingField, WheelApi } from "@shubham0x13/ffbeast-wheel-webhid-api";

const wheel = new WheelApi();

wheel.on("deviceConnected", async () => {
  const settings = await wheel.readAllSettings();
  console.log("Motion range:", settings.effects.motionRange);

  await wheel.sendSetting(SettingField.MotionRange, 0, 900);
});

wheel.on("stateReceived", (state) => {
  console.log("Position:", state.positionDegrees);
  console.log("Torque:", state.torqueNormalized);
});

// Reconnect to a previously authorized wheel without a prompt.
const reconnected = await wheel.tryAutoConnect();

// Otherwise, open the browser's device picker from a user action.
if (!reconnected) {
  connectButton.addEventListener("click", () => {
    wheel.connect().catch(console.error);
  });
}

// Later, for example when the page or component unmounts.
// destroy() also disconnects.
await wheel.destroy();
```

## Documentation

The [API reference](https://shubham0x13.github.io/ffbeast-wheel-webhid-api/) covers every method, event, setting and type. Release notes are in [CHANGELOG.md](https://github.com/shubham0x13/ffbeast-wheel-webhid-api/blob/main/CHANGELOG.md).

## Requirements

- An FFBeast wheel controller
- A page served over HTTPS or from `localhost` (WebHID requires a secure context)
- A browser with WebHID support:

| Browser                                                | Supported |
| ------------------------------------------------------ | --------- |
| Chrome, Brave, Edge and other Chromium-based (desktop) | Yes       |
| Firefox                                                | No        |
| Safari                                                 | No        |

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/shubham0x13/ffbeast-wheel-webhid-api/blob/main/CONTRIBUTING.md) for development instructions.

## License

This project is licensed under the **MIT License**. See [LICENSE](https://github.com/shubham0x13/ffbeast-wheel-webhid-api/blob/main/LICENSE) for details.
