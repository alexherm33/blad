'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const listen = (channel) => (callback) => ipcRenderer.on(channel, (_event, ...args) => callback(...args));

contextBridge.exposeInMainWorld('blad', {
  pickFiles: call('files:pick'),
  readFile: call('files:read'),
  pathOf: (file) => webUtils.getPathForFile(file),
  save: call('files:save'),
  saveAs: call('files:save-as'),
  showInFolder: call('files:show'),
  recents: call('recents:list'),
  forgetRecent: call('recents:forget'),
  clearRecents: call('recents:clear'),
  rememberView: call('recents:view'),
  writeRecovery: call('recovery:write'),
  removeRecovery: call('recovery:remove'),
  listRecovery: call('recovery:list'),
  readRecovery: call('recovery:read'),
  getSettings: call('settings:get'),
  setSettings: call('settings:set'),
  timer: call('timer'),
  update: { state: call('update:state'), check: call('update:check'), install: call('update:install') },
  getSignatures: call('signatures:get'),
  setSignatures: call('signatures:set'),
  print: call('window:print'),
  toPdf: call('window:pdf'),
  setFullScreen: call('window:fullscreen'),
  openDefaultApps: call('system:default-apps'),
  about: call('system:about'),
  ready: call('window:ready'),
  closeWindow: call('window:close-confirmed'),
  onOpenFiles: listen('open-files'),
  onCloseRequest: listen('close-request'),
  onFullScreen: listen('fullscreen'),
  onTimer: listen('timer'),
  onUpdate: listen('update'),
});
