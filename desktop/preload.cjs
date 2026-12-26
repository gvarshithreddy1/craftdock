const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('craftdockDesktop', {
  isDesktop: true,
  platform: process.platform,
});
