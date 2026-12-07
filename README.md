# DaevaMeter

[![Release](https://img.shields.io/github/v/release/nemekw/DaevaMeter?style=flat-square)](https://github.com/nemekw/DaevaMeter/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/nemekw/DaevaMeter/total?style=flat-square)](https://github.com/nemekw/DaevaMeter/releases)
[![License](https://img.shields.io/github/license/nemekw/DaevaMeter?style=flat-square)](LICENSE)

[![Discord](https://img.shields.io/badge/Discord-Join-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.com/invite/4TaQcZjJkr)

DaevaMeter is an open-source DPS and healing meter for AION 2 on Windows. The overlay shows your party’s damage, healing and damage taken during a fight. Select a player to see which skills they used and what happened in the moments before a death.

## Download

1. Download `DaevaMeter-Setup-<version>.exe` from the [latest release](https://github.com/nemekw/DaevaMeter/releases/latest). The installer is for Windows 10 and 11 on x64.
2. Run the installer. It offers to install [Npcap](https://npcap.com/) if it’s missing. The installer is unsigned, so Windows SmartScreen may show an unknown-publisher warning.
3. Open DaevaMeter and start AION 2. The meter appears over the game.

To update, run the installer from the newer release.

## Features

### DPS Meter

- Switch between Damage, Healing and Taken. Choose My party to include your group and its pets, or Everyone nearby to include other players the meter can see. The meter keeps counting while hidden.
- Compare average DPS, current DPS over the last five seconds, active DPS, damage share, skill uptime and estimated stagger. Healing shows HPS, total healing and overheal. Taken shows incoming damage per second, total damage taken and deaths.
- Turn on rDPS to estimate how much damage each player contributed through buffs and debuffs. A player's breakdown shows how much they gave and received, by skill.
- Show party average DPS, group DPS and group total. Boss bars show HP, estimated time to kill, the frenzy timer and stagger. On a shared boss, Others shows HP loss the meter couldn't attribute to individual players.
- Sort players by a column, or right-click a heading for more choices, including crit rate and biggest hit. Choose, reorder and rename columns separately for each tab. Optional columns include Gear Score, Combat Power and party ping indicators.
- Highlight your row, show rank numbers and choose a class icon or short name. Toggle the frame, tabs, column names and status line. The status line can show your ping in milliseconds and game FPS.

### Fight history

- Set separate inactivity timers for regular fights and bosses. Start a new fight on a boss pull, count only boss damage in dungeons, reset manually or clear the meter ten seconds after combat ends.
- Open Fight history to revisit a fight by name, location, time and duration. Switch back to the live fight or use Copy summary for chat.
- Keep the last few fights, set a storage limit or keep the current fight only. Save finished fights locally as JSON with replay data when available. Open the saved fights folder or clear the history from the meter.

### Player details

- Click a player to inspect the whole fight or a single phase. Skills shows damage per skill, hit counts, average and biggest hits, specializations, and crit, back, perfect and double hit rates. Copy the player's skill summary to the clipboard.
- Rotation shows the opener and cast order. Check uses per minute, gaps between casts, buff uptime, dodges, potions and casts that never landed. Toggle passives, ally boons, DPS and estimated stagger on the timeline.
- Timeline plots average DPS or HPS since the pull. Targets breaks damage down by enemy. Healing lists heals, ticks and direct overheal where the target's HP was known. Damage taken lists the attacker and skill.
- Hit log lists each recorded hit with its time, skill, target and damage. Deaths shows HP, hits, heals and potions in the ten seconds before each death, including the killing blow when known.
- Replay plays supported dungeon boss fights on a top-down map. Follow a player, show group skills and watch boss attacks, hits and stagger breaks. Scrub the fight at 0.5× to 4× speed or jump straight to a death.
- Profile shows data from NC's character pages when available, including gear and item details, stats, skills, Arcana, Daevanion boards, titles, rankings, wings, pet and appearance.

### Combat Assist and System alerts

- Boss casts tracker shows up to three casts with the skill, target and time left. It flags area attacks, lethal casts and stagger break checks. Built-in timings and timings learned during play show when delayed and repeated hits are due.
- Show every cast, attacks aimed at you plus area attacks, or only attacks aimed at you. Limit bars to combat, adjust for ping and play a sound at cast start or before each hit.
- Alerts shows low HP for you and your party at a threshold from 20% to 50%, optionally only in combat. Mechanic alerts show your aura on Eternal Ludra and the boss's aura on Thamon. In the Abyss, party distance includes arrows for members above or below you.
- System alerts covers party invitations, party finder requests, friend requests and ready checks. Notices show the sender's class, level, Combat Power and Gear Score when known. Set how long notices stay up or use sound while the game is in the background.
- Choose a built-in or custom sound for casts, low HP, mechanics, system alerts, event reminders and node notices. Adjust the volume and test the sound in Settings.

### Event Tracker

- Next up lists upcoming events in local time. Browse Shugo Festival, Dimensional Invasion, Spacetime Rifts, world bosses, Artifact Siege, Arena of Tactics and daily or weekly resets. Open an event for its schedule, entry window, how to join and rewards where listed.
- Detect the region from your server or select it manually. Choose a 12-hour or 24-hour clock, set the Abyss time group where applicable and pick which events and bosses appear.
- World bosses shows sightings, kills and expected respawns for your server. Use Killed just now to start a timer or Forget to clear it. Boss details include drops, item levels and drop chances where known.
- Set reminders per event for the next occurrence, once a day, once a week or every time. Choose a lead time, a notice at the start, or both. Keep reminders on screen until dismissed or the event starts, and choose whether they appear in dungeons or while the game is closed.

### Interactive map and Minimap markers

- Pan and zoom the Interactive map, switch zones or use Follow me to stay centered on your character. Browse Elyos and Asmodian lands, the Abyss, Expeditions, Transcendence and Raids. Set the map's refresh rate and hide its frame.
- Search the current zone or pick which markers to show. Layers cover pets, bosses, monsters, gathering nodes, travel points, dungeons, services, quests and collectibles such as hidden cubes and Empyrean Traces. Filter to bosses in your Event Tracker or nodes you track.
- In Node/Cube Tracking, select gathering nodes, Hidden cube and Large hidden cube separately. Node notices report the nearest match, its distance and how far above or below you it is.
- Use Place on minimap to line up Minimap markers with your character arrow. Markers show nearby cubes and selected nodes, with arrows at the edge for those outside the minimap.

### Pet Tracker

- Search by pet or monster name. Filter by Tracked, Not maxed or pet type: Fera, Cogni, Natura and Varian. Track individual pets or select all pets matching the filter.
- Watch soul gains, current level and souls needed for the next level. Stop tracking pets once maxed removes completed pets from the list. Killed pet shows progress for the monster you just killed.
- Find pet spawn spots on the Interactive map. Minimap markers distinguish known spawn spots from nearby live monsters. Dungeon pet markers can be turned on separately.
- Show my progress in the shop labels pets in the in-game shop with their type, level and soul count, including locked and maxed pets.

### Character panel and Abyss stats

- The Character panel shows your class, level, Gear Score and Combat Power. Expand it to check other characters and when you last played them. Hide the panel during combat or remove a character until you play it again.
- Choose which balances to show, including Kina, Kina (Bound), Abyss Points, coins, tokens and materials. Track Odyle Energy, Shugo Festival Keys, Dimensional Invasion Keys, Nightmare and Ascension Trial entries, including caps and bonus entries where available.
- Warn before a reset gives 30 minutes' notice when a daily or weekly reset would waste a character's Nightmare, Dimensional Invasion or Ascension Trial entries.
- Abyss stats shows your rank, rank points, kills, deaths and assists while in the Abyss. See the last hourly figures, gains since then and the countdown to the next update. Choose which figures appear.

### Edit HUD layout and Appearance

- Drag, resize and toggle HUD pieces in Edit HUD layout. Snap them to a grid, screen edges or each other. Nudge a piece with the arrow keys, bring an off-screen piece back, or reset its position and size.
- Choose Classic, Compact, Bars only or Two lines for the meter. Set width, scale, opacity, text size, row height and maximum rows. Fit height to players, anchor the meter to the screen or lock its position. The Event Tracker can fit its height to its list.
- Stack cast bars, place them side by side or move each one separately. Adjust spacing and skill and target text sizes. Place Reminders at the top, in the middle, by the meter or at a custom position. Node notices can share that location or use their own.
- Set scale and opacity per window. Supported pieces offer Bars only or Text only styles and independent Click-through controls.
- Appearance includes Dark, Daeva, Glass, Light and High contrast themes. Set accent, background and text colors. Choose gradient, solid or thin bars, color them by class or role, or set custom class colors. Display full or abbreviated numbers.

### Windows, hotkeys and streaming

- Start with Windows in the tray. Use Only show over AION 2, Hide during game menus or Stay on screen while AION 2 is closed. Menu hiding works with AION 2 style controls.
- Use the tray to toggle windows, lock the meter, switch Click-through, reset a fight or edit the HUD. Assign hotkeys for the meter, reset, Click-through, My skill breakdown, Settings, Event Tracker, Interactive map, Character panel, Abyss stats, Boss casts tracker and recording.
- Stream Window for Discord combines the game, meter and visible overlays in one shareable window named DaevaMeter Stream.
- Stream Overlay provides separate transparent browser-source links for the meter, Event Tracker, Character panel and Abyss stats in OBS or Streamlabs.

### Settings and capture

- Search Settings by option name or restore defaults. Adjust the meter from 1 to 20 updates per second, toggle Use the graphics card or enable Always run as administrator.
- Capture shows the game connection, Npcap status and capture gaps. Data check reports how much observed monster HP loss matches recorded hits. Restart capture, run it as administrator or open the Npcap installer.
- Record raw capture saves a local recording for later playback. Replay a recording, copy diagnostics or open the recordings and data folders from Settings.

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
