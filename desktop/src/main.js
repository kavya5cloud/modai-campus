/**
 * modAI for Windows and macOS: a window onto the modAI server you choose. It holds no copy of your data;
 * everything stays on the server, and the pages it shows have no access to this computer.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, net, screen, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { parseAddress, sameOrigin, opensOutside } = require("./address");

const CONFIG = () => path.join(app.getPath("userData"), "config.json");
const SETUP = path.join(__dirname, "connect.html");
const isMac = process.platform === "darwin";
let config = {};
let win = null;
let problem = "";

function readConfig() {
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG(), "utf8"));
    config = saved && typeof saved === "object" ? saved : {};
    if (config.server) config.server = parseAddress(config.server);
  } catch {
    config = {};
  }
}

function saveConfig(patch) {
  config = { ...config, ...patch };
  fs.mkdirSync(path.dirname(CONFIG()), { recursive: true });
  fs.writeFileSync(CONFIG(), JSON.stringify(config));
}

function showSetup(message = "") {
  problem = message;
  return win?.loadFile(SETUP);
}

const openServer = () => win?.loadURL(config.server).catch(() => {}); // did-fail-load reports it

/** Make sure the address really is a modAI server before remembering it. */
async function check(origin) {
  let res;
  try {
    res = await net.fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new Error(/CERT/.test(String(e)) ? "This server's security certificate isn't trusted by your computer. Ask your administrator." : "Couldn't reach that address. Check it, and your connection, then try again.");
  }
  const body = await res.json().catch(() => null);
  if (!body || body.status === undefined) throw new Error("There's no modAI server at that address.");
}

function handleSetup() {
  const fromSetup = (e) => e.senderFrame?.url.startsWith("file:") && e.sender === win?.webContents;
  ipcMain.handle("state", (e) => (fromSetup(e) ? { server: config.server ?? "", problem } : null));
  ipcMain.handle("connect", async (e, address) => {
    if (!fromSetup(e)) return { error: "Not allowed." };
    try {
      const origin = parseAddress(address);
      await check(origin);
      saveConfig({ server: origin });
      openServer();
      return {};
    } catch (err) {
      return { error: err.message };
    }
  });
}

function savedBounds() {
  const b = config.bounds;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return { width: 1360, height: 880 };
  // Ignore a position on a screen that is no longer connected.
  const on = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
  return on ? b : { width: b.width, height: b.height };
}

function createWindow() {
  win = new BrowserWindow({
    ...savedBounds(),
    minWidth: 420,
    minHeight: 560,
    title: "modAI",
    backgroundColor: "#161616",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const web = win.webContents;

  web.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url, config.server)) web.loadURL(url);
    else if (opensOutside(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // Links from modAI to other sites open in the browser. Campus sign-in pages arrive by redirect, so they
  // stay in this window and can bring you back.
  web.on("will-navigate", (e) => {
    const inApp = config.server && sameOrigin(web.getURL(), config.server);
    if (/^https?:/i.test(e.url) && (sameOrigin(e.url, config.server) || !inApp)) return;
    e.preventDefault();
    if (opensOutside(e.url)) shell.openExternal(e.url);
  });
  web.on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    // -3 is a load that was replaced, for example by a download.
    if (isMainFrame && code !== -3 && !url.startsWith("file:")) showSetup("Couldn't reach your modAI server. Check your connection, then try again.");
  });
  web.on("will-prevent-unload", (e) => {
    const leave = dialog.showMessageBoxSync(win, { type: "question", buttons: ["Stay", "Leave"], defaultId: 0, cancelId: 0, message: "Leave without saving?", detail: "Your changes on this page haven't been saved." });
    if (leave === 1) e.preventDefault();
  });
  win.on("close", () => saveConfig({ bounds: win.getNormalBounds() }));
  win.on("closed", () => (win = null));

  if (config.server) openServer();
  else showSetup();
}

function buildMenu() {
  const go = (f) => () => (win ? f() : createWindow());
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: "appMenu" }] : []),
    {
      label: "File",
      submenu: [
        { label: "Home", accelerator: "CmdOrCtrl+Shift+H", click: go(() => (config.server ? openServer() : showSetup())) },
        { label: "Change server…", click: go(() => showSetup()) },
        { type: "separator" },
        { role: isMac ? "close" : "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Back", accelerator: isMac ? "Cmd+[" : "Alt+Left", click: go(() => win.webContents.navigationHistory.goBack()) },
        { label: "Forward", accelerator: isMac ? "Cmd+]" : "Alt+Right", click: go(() => win.webContents.navigationHistory.goForward()) },
        { role: "reload" },
        { type: "separator" },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ]));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    readConfig();
    // modAI only needs to copy text; the server's pages get no camera, microphone, location and so on.
    const allowed = new Set(["clipboard-sanitized-write", "fullscreen"]);
    session.defaultSession.setPermissionRequestHandler((_w, permission, done) => done(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_w, permission) => allowed.has(permission));
    handleSetup();
    buildMenu();
    createWindow();
    app.on("activate", () => !win && createWindow());
  });
  app.on("window-all-closed", () => !isMac && app.quit());
}
