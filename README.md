# DaevaMeter

<h1 align="center">DaevaMeter</h1>

<p align="center">
  <a href="https://github.com/nemekw/DaevaMeter/releases/latest"><img alt="Download" src="https://img.shields.io/github/v/release/nemekw/DaevaMeter?style=for-the-badge&label=Download&logo=windows&logoColor=white&labelColor=1f2328&color=2ea44f"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/nemekw/DaevaMeter?style=for-the-badge&logo=gnu&logoColor=white&labelColor=1f2328&color=3b82f6"></a>
  <a href="https://discord.com/invite/4TaQcZjJkr"><img alt="Discord" src="https://img.shields.io/badge/Discord-Join-5865F2?style=for-the-badge&logo=discord&logoColor=white&labelColor=1f2328"></a>
</p>

DaevaMeter is an open-source DPS and healing meter for AION 2 on Windows. The overlay shows your party’s damage, healing and damage taken during a fight. Select a player to see which skills they used and what happened in the moments before a death.

## Download

1. Download `DaevaMeter-Setup-<version>.exe` from the [latest release](https://github.com/nemekw/DaevaMeter/releases/latest). The installer is for Windows 10 and 11 on x64.
2. Run the installer. It offers to install [Npcap](https://npcap.com/) if it’s missing. The installer is unsigned, so Windows SmartScreen may show an unknown-publisher warning.
3. Open DaevaMeter and start AION 2. The meter appears over the game.

To update, run the installer from the newer release.

## Features

- **DPS meter**: damage, healing and damage taken for your party in each fight. Pick, sort and rename the columns: DPS, current DPS, damage share, crits, biggest hit, uptime, stagger, Gear Score, Combat Power, ping and rDPS (an estimate of what each player's buffs and debuffs added).
- **Boss bar**: the boss's HP, time to kill, frenzy timer and stagger.
- **Fight history**: your earlier fights, kept on your PC.
- **Player details**: click a player to see their skills, a damage timeline, every hit, what led to each death, and a replay of dungeon boss fights on a map. The Profile tab shows the player's public character page from NC.
- **Boss casts tracker/Combat assist**: the boss's next attacks, who they target and when they land, with a warning for lethal casts and stagger checks.
- **Alerts**: low HP for you and your party, Eternal Ludra's and Thamon's colours, party invites, party finder requests, friend requests and ready checks, each with an optional sound.
- **Event tracker**: Shugo Festival, Dimensional Invasion, Spacetime Rifts, world bosses, Artifact Siege, Arena of Tactics and the daily and weekly resets in your local time, with reminders.
- **Interactive map**: the game's zones, the Abyss and dungeons, with pets, bosses, gathering nodes, hidden cubes and more, following your character.
- **Minimap markers**: hidden cubes, tracked gathering nodes and pet spots drawn on the game's minimap.
- **Pet tracker**: souls and levels of the pets you track, where they spawn, and labels on the in-game pet shop.
- **Character panel**: each character's Gear Score, Combat Power, currencies and entries, with a warning before a reset wastes entries.
- **Abyss stats**: your Abyss rank, points, kills, deaths and assists, and what changed since the game's last hourly update.
- **Your layout**: move and resize every window over the game in Edit HUD layout, and pick a theme, colours and a meter style.

## Build from source

Use an x64 Windows machine with Node.js 24 or later, Go 1.24 or later and PowerShell 7. From the repository root, run:

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
```

If you use npm, run `npm install --ignore-scripts` followed by `npm run build`.

The build runs the Go tests for the capture helper and installer, builds the helper and packages the Electron app. The finished installer is `build/DaevaMeter-Setup-<version>.exe`.

### Project layout

| Directory | Contents |
| --- | --- |
| `capture/` | Go source for the Windows capture helper, `a2cap.exe` |
| `installer/` | Go source for the Windows installer |
| `src/core/` | Packet decoding, player and NPC tracking, combat totals and boss cast timing |
| `src/worker/` | Worker thread that runs capture and manages fight history and recordings |
| `src/main/` | Electron windows, tray menu, hotkeys and settings |
| `src/renderer/` | Meter, fight details, trackers, map and settings screens |
| `src/shared/` | Code shared across app components, including event schedules and node definitions |
| `data/` | Game data tables and built-in boss skill timings |
| `assets/` | Images and icons bundled with the app |
| `tools/` | Build and packaging scripts |

## Contributing

For help, ask in the [project Discord](https://discord.com/invite/4TaQcZjJkr). To report a bug, [open an issue](https://github.com/nemekw/DaevaMeter/issues) with your DaevaMeter version, what happened and how to reproduce it. Pull requests are welcome.

If you attach `%LOCALAPPDATA%\DaevaMeter\meter.log`, review it first. It can contain your character name, other players’ character names and the path to your Windows user folder. Remove anything you want to keep private before posting.

## License

DaevaMeter is made by Nemesis and licensed under the [GNU General Public License v3.0 or later](LICENSE).

DaevaMeter is an independent fan project. NCSOFT does not sponsor or endorse it. AION and AION 2 are trademarks of NCSOFT Corporation. Game names, icons and data belong to NCSOFT. See [NOTICE.md](NOTICE.md).
