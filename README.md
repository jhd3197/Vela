<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/vela-hero.png" />
  <img src="docs/images/vela-hero.gif" width="100%" alt="Vela — Install apps from the Marketplace, run them on your computer, and open them in a browser on your devices." />
</picture>

# Vela

**Virtual Environment for Local Apps**

**Your apps and files, on your computer.**

Open Vela Desktop, name your first device and start adding apps.
Create another device whenever you want a separate space for work, school or home.

**[Download Vela Desktop for Windows](https://github.com/jhd3197/vela/releases/latest/download/Vela-Desktop-Setup.exe)** · [Desktop guide](docs/DESKTOP.md) · [Server downloads](https://github.com/jhd3197/vela/releases)

<br>

![macOS](https://img.shields.io/badge/macOS-000000?style=for-the-badge&logo=apple&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-FCC624?style=for-the-badge&logo=linux&logoColor=black)
![iOS](https://img.shields.io/badge/iOS_PWA-000000?style=for-the-badge&logo=apple&logoColor=white)

[![License](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/jhd3197/vela?style=flat-square&color=8b7ff6&label=release)](https://github.com/jhd3197/vela/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/jhd3197/vela/total?style=flat-square&color=2ea44f&label=downloads)](https://github.com/jhd3197/vela/releases)
[![Last release](https://img.shields.io/github/release-date/jhd3197/vela?style=flat-square&label=released)](https://github.com/jhd3197/vela/releases/latest)

<br>

[Quick Start](#-quick-start) · [Your Devices](#-your-devices) · [The Idea](#-the-idea) · [Architecture](#-architecture) · [Platforms](#-platforms) · [Changelog](CHANGELOG.md) · [Develop](#-develop) · [Contributing](#-contributing) · [Support](#-support-vela)

</div>

---

## 🚀 Quick Start

### Windows · Vela Desktop

1. Open [the latest release](https://github.com/jhd3197/vela/releases/latest) and choose **Vela-Desktop-Setup.exe**.
2. Run the installer. Open **Vela Desktop** from the Start menu.
3. Type a name like **Home**, choose **Create and open**, then open **Marketplace**.

Desktop includes its own server. No terminal or separate server setup is needed.
Use **New device** to add another space. **Sleep** stops one device and keeps
its files. **Wake and open** brings it back.

![Vela Desktop with its section bar, toolbar and two devices, Studio and Travel, each with Sleep and Open controls](docs/images/desktop-devices.png)

[See how to use Desktop](docs/DESKTOP.md) · [Already have a server?](docs/SERVER.md)

If the latest release only lists Server files, the Desktop installer has
not yet shipped in that release. Earlier versions such as 0.3.0 are server-only.

### Prefer a browser or need access from your phone?

Choose **Vela Server** from the [same downloads page](https://github.com/jhd3197/vela/releases/latest).
On Windows, use the file that starts with `vela-server-` and ends in
`windows-x64-setup.exe`. Open the dashboard from the tray beside the clock.
On macOS or Linux, extract the matching archive and run `./Vela`.
Keep the server running while you use your apps.

### Install with ServerKit

Already running [ServerKit](https://serverkit.ai)? Import
`https://github.com/jhd3197/vela` as a new service using the repository's
[serverkit.yaml](serverkit.yaml). It builds the dashboard and server together
and keeps your apps and data on a persistent disk.

Set your HTTPS address and trusted proxy address, retrieve the generated
password, and configure the domain in ServerKit. Follow the
[ServerKit setup guide](docs/SERVER.md#serverkit) for the settings and first sign-in.

## 📲 Your Devices

For phone or tablet access, run **Vela Server** on one computer.
You do not need a separate server installation on every phone, tablet or laptop.

On the server computer, open **http://localhost:7700**. To connect another device,
follow [network setup](docs/SERVER.md#another-device). This preview requires a
password and HTTPS for network access; automatic setup is still to come.

Once connected, save Vela to your home screen or dock for quick access. The
server computer needs to stay on while you use its apps.

## 💡 The Idea

Most app hubs are built for their owner. Vela is built for **everyone**.

| | |
|---|---|
| **Open access**<br>No gatekeeping, no accounts required to start. If you can open a browser, you can use Vela. | **A browser is all you need**<br>Vela lives in the browser. No heavy installs to get started. |
| **Your apps, your machine**<br>An *app* in Vela is something that runs **locally** — you keep your data, your config, your apps. | **A hub, not a store**<br>Vela is a launcher and manager for local apps, not a marketplace with walls around it. |

The name "Vela" continues our tradition of names inspired by Venezuela,
reflecting our origins and cultural background — a *vela* (sail) is what
carries you wherever you want to go.

## ⚙️ How It Works

<img width="100%" alt="How Vela Works: install Vela on your computer or server, host your apps there while your data stays with you, and connect from anywhere — phone, browser, tablet, or laptop" src="docs/images/how-it-works.png" />

```
┌─────────────┐      ┌──────────────┐      ┌─────────────┐
│   Browser   │ ───> │   Vela Hub   │ ───> │  Local Apps  │
│  (anyone)   │      │ (open access)│      │ (your device)│
└─────────────┘      └──────────────┘      └─────────────┘
```

1. **Open the hub** in your browser.
2. **Browse available apps** — each app is a self-contained package with its own config.
3. **Run an app locally** — Vela launches it on your machine and gives you a place to manage it.
4. **Keep your apps** — they live with you, not on someone else's server.

Vela makes one request of its own: once a day it asks GitHub which release is
newest, so it can tell you when there is an update. That request is anonymous —
no identifier, no version report, nothing about your apps or your data — and
**Settings → Updates** turns it off, after which Vela contacts nothing. There is
no telemetry and no crash reporting; when something breaks, the record stays on
your computer for you to read.

An app is just a folder with an `app.json` manifest (name, icon, run command,
per-platform config — see the standalone `vela-hello` repository for a legacy example,
or `vela-templates` for a v2 starter). Installed apps live in `~/.vela/` (override with `VELA_DATA_DIR`).
The full format and REST API are documented in
[docs/CONTRACT.md](docs/CONTRACT.md).

Apps open in **windows on your desk**. Each window can be moved, resized,
snapped to a half or minimized into the rail, and every desktop keeps its own set.
A desktop can also be handed to an **agent**: it gets its own browser on the server
computer, uses only the apps, websites and files you allow, and stops to ask you
before it sends anything a website would act on. See the
[agent desktops guide](docs/AGENT-DESKTOPS.md).

Apps can also be wired together. **Automations** builds a set of steps visually —
on a schedule, on an authenticated web request, or when you press Run — and Vela
runs them on the server computer while the browser is closed. An automation that
wants to change an app's data shows the exact request and waits for you to allow
it. See the [automations guide](docs/AUTOMATIONS.md).

Ask can be more than one assistant. Create **bots** with their own instructions,
model and read-only access, chat with one, or put two to four of them in a
**room** where they answer in turn. See the [bots and rooms guide](docs/BOTS.md).

The [repository guide](docs/REPOSITORIES.md) describes the current split into
the hub, public SDK, contracts, templates, catalog and independent apps.

## 🏗️ Architecture

<img width="100%" alt="Vela architecture: desktop, browser, and mobile clients reach the hub over HTTPS or LAN; the hub runs on your Mac, PC, or server with the Vela core (app shell, library, launcher, search, settings, auth, notifications, and app registry); platform services (local storage, SQLite, file system, backups, permissions, shared APIs) sit underneath; the app runtime runs static, Node, Python, container, and external apps; installed apps like Health, Meals, Notes, Files, Finance, and Tasks live in your personal app space" src="docs/images/architecture.png" />

The hub is a **FastAPI backend** serving a **React frontend**, with a
config-driven app registry on top of per-platform runners
(`vela/runners/`: POSIX, Windows, and an Android stub). Every app declares
itself in an `app.json` manifest; the hub installs it into `~/.vela/`, launches
it as a local process or serves it as a web app — after that the hub stays out
of the way, and apps and their data never leave the machine.

## 🧰 Running it

Manage your devices and apps from the dashboard.

- **Health** — a set of checks over this computer: room where your data lives,
  whether Vela is reachable, a certificate about to expire, an app it wrongly
  thinks is running, runtimes it needs, how long since the last backup. Several
  come with a Repair button.
- **Backups** — on a schedule you choose, with a restore that verifies the
  backup, stops running apps, saves a copy of what it replaces, and starts them
  again.
- **Logs and errors** — Vela's own logs, readable and searchable in System, and
  a record of what has failed, so a problem is something you can look at.
- **Support bundle** — one redacted file describing this server, built on your
  computer for you to share if and when you want to.
- **Server updates** — Vela Server notices new releases, checks the download against its
  published checksum, backs up, and installs it, with a way back if you need
  one. For Desktop, close your devices and run the latest Desktop installer.

Nothing in that list sends anything anywhere except the update check, which is
one anonymous request a day and can be turned off.

## 🖥️ Platforms

| Platform | Status |
|----------|--------|
| iPhone / iPad | Browser access to your Vela Server — [device setup](#-your-devices) |
| macOS / Linux | ✅ Local-process apps + web apps |
| Windows x64 | Vela Desktop for local devices or Vela Server for browser access |
| Android | 🔜 Native runner next (web apps already work via Chrome) |

## 🧭 Design Principles

Borrowed from our previous hub project and extended for everyone:

- **Config-driven**: apps and views are declared in config, not hardcoded.
- **Plugin/mixin architecture**: backends, runners, and platforms are swappable pieces.
- **Local-first**: the hub is a window; the apps and their data belong on your device.
- **Open by default**: open source, open access, open to community apps.

## 🛠️ Develop

The [developer guide](docs/DEVELOPMENT.md) covers source setup, tests and building
server downloads. The [design system guide](docs/DESIGN.md) covers how Vela is
coloured, spaced and drawn, and how to write a theme. The
[repository guide](docs/REPOSITORIES.md) maps the hub, SDK, contracts, templates
and independent apps.

This repository owns the Python server, React dashboard and compatibility tests.
The separate `vela-*` repositories are for app and SDK development; users do not
need to clone them to run the packaged server.

## 🤝 Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup,
verification and pull request guidance. See [CONTRIBUTORS.md](CONTRIBUTORS.md)
for credits and [CHANGELOG.md](CHANGELOG.md) for notable changes.

```text
fork → branch → change → verify → pull request
```

**Useful links:** [Server guide](docs/SERVER.md) · [App guide](docs/APPS.md) ·
[Automations](docs/AUTOMATIONS.md) · [Bots and rooms](docs/BOTS.md) ·
[Agent desktops](docs/AGENT-DESKTOPS.md) ·
[Developer guide](docs/DEVELOPMENT.md) · [Report a vulnerability](SECURITY.md)

---

## 💛 Support Vela

Vela is free and open source. If it saves you time, you can help keep it going:

- ⭐ [Star the repo](https://github.com/jhd3197/vela) — it costs nothing and helps a lot
- 💖 [GitHub Sponsors](https://github.com/sponsors/jhd3197)
- ☕ [Buy Me a Coffee](https://buymeacoffee.com/jhd3197)

### 💎 Crypto

| | Asset | Network | Address |
|:---:|---|---|---|
| <img src="docs/images/funding/usdt-trc20.png" width="110" alt="QR code for the USDT TRC-20 donation address" /> | **USDT** | **TRC-20** · Tron | `TTiCtqLauF1iSW2YGB3b78KmRxRqoLCgeL` |
| <img src="docs/images/funding/usdt-erc20.png" width="110" alt="QR code for the USDT and ETH ERC-20 donation address" /> | **USDT / ETH** | **ERC-20** · Ethereum | `0xD13D5355Fa214e8317fea2ff192a065BaeC13527` |
| <img src="docs/images/funding/btc.png" width="110" alt="QR code for the Bitcoin donation address" /> | **BTC** | **Bitcoin** | `bc1qatx67n3qxdvuv3arc9j8aytk34f22g02k9c7vr` |
| <img src="docs/images/funding/sol.png" width="110" alt="QR code for the Solana donation address" /> | **SOL** | **Solana** | `AWXzqtBEgUfteHPQtDegsZ6D5y57M3GGdKPD8rR7h6xu` |


---

## 📄 License

MIT — see [LICENSE](LICENSE).

---

<div align="center">

**Vela** — Your apps, your machine, your hub.

Made with ❤️ by [Juan Denis](https://juandenis.com)

</div>
