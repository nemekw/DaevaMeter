'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = new Set(['snapshot', 'settings', 'close-pop', 'stream-layout', 'settings-tab', 'win-state', 'npcap-progress', 'draw-trouble',
  'tracker-dirty', 'toast', 'casts', 'castbar-mode', 'alerts', 'alerts-test', 'tracking', 'toast-mode', 'tracker-view', 'track-toast', 'track-mode', 'sys-toast', 'sys-mode',
  'ring-radar', 'ring-mode', 'ring-track', 'ring-shown', 'hud-mode', 'hud-items', 'pets', 'pets-state']);
CHANNELS.add('characters');
CHANNELS.add('chars-room');
CHANNELS.add('abyss');
CHANNELS.add('map-over');
CHANNELS.add('piece-over');
CHANNELS.add('cap-stats');
CHANNELS.add('cast-test');
CHANNELS.add('ring-peek');
CHANNELS.add('map-nudge');
CHANNELS.add('ring-pic');
CHANNELS.add('ring-gray');
CHANNELS.add('petshop');
CHANNELS.add('stream-picture');
CHANNELS.add('hud-save');
CHANNELS.add('enc-live');
const INVOKES = new Set([
  'interactive-regions', 'get-locales',
  'get-settings', 'set-settings', 'enc-rows', 'reset-settings', 'undo-reset-settings', 'get-snapshot', 'details', 'hit-log', 'rotation', 'diag', 'view', 'reset', 'clear-history',
  'record', 'restart-capture', 'replay', 'test-sysalert', 'open-details', 'open-settings', 'hide', 'quit', 'open-folder',
  'copy', 'set-ignore-mouse', 'overlay-size', 'pop-place', 'pop-state', 'hotkey-errors', 'copy-stream-overlay-link', 'app-version', 'dismiss-pop',
  'menu-status', 'details-fit', 'win-ctl', 'npcap-install', 'meter-press', 'combat-replay', 'fights-info', 'gpu-state', 'relaunch',
  'frame-wait', 'draw-trouble-answer',
  'tracker-data', 'tracker-regions', 'tracker-press', 'tracker-close', 'toggle-tracker', 'tracker-size', 'world-boss', 'tracker-view',
  'toast-move', 'toast-regions', 'toast-drag', 'toast-ready', 'toast-idle', 'toast-dismiss', 'castbar-move', 'castbar-ready', 'castbar-drag', 'castbar-regions', 'castbar-size', 'toast-size', 'test-notice',
  'test-track-notice', 'test-cast',
  'alerts-ready', 'alerts-size', 'test-alert',
  'player-info', 'player-profile', 'player-profile-items', 'player-profile-item', 'player-profile-board',
  'tracking-list', 'features',
  'ring-state', 'ring-moved',
  'hud-edit', 'hud-state', 'hud-move', 'hud-reset', 'hud-bring', 'tracker-fit',
  'pets-ready', 'pets-size', 'pets-data', 'stream-pets-size', 'pets-regions', 'pets-gear', 'pets-ct', 'pets-close',
  'tracker-drops', 'map-data', 'map-where', 'map-regions', 'map-press', 'map-close', 'toggle-map', 'map-size', 'map-tracked', 'map-keys',
  'characters-get', 'characters-remove',
  'chars-size', 'chars-regions', 'chars-press', 'toggle-chars',
  'abyss-get', 'abyss-size', 'abyss-regions', 'abyss-press', 'toggle-abyss',
  'ring-peek', 'ring-peek-pic',
  'petshop-ready',
  'sound-played',
  'sound-pick', 'sound-use', 'sound-clear', 'sound-file',
]);

contextBridge.exposeInMainWorld('meter', {
  on(channel, fn) {
    if (!CHANNELS.has(channel)) return () => {};
    const h = (_e, data) => fn(data);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
  invoke(name, ...args) {
    if (!INVOKES.has(name)) return Promise.reject(new Error('blocked'));
    return ipcRenderer.invoke(name, ...args);
  },
});
