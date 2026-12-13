const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

// Storyloom — лёгкий UI-редактор, ему не нужен аппаратный GPU.
// На машинах с заблокированным/занятым GPU-кэшем Chromium падает до
// создания окна, поэтому принудительно уходим в software rendering.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-gpu-rasterization');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disk-cache-size', '1');

// Портативный профиль рядом с приложением. Если папка установлена в
// защищённое место — уходим в temp. Это заодно изолирует старый GPU-кэш.
try {
  const portableData = path.join(__dirname, '.userdata');
  fsSync.mkdirSync(portableData, { recursive: true });
  for (const cacheName of ['GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache']) {
    try {
      fsSync.rmSync(path.join(portableData, cacheName), { recursive: true, force: true });
    } catch {
      // кэш может быть занят другим экземпляром — это не критично
    }
  }
  app.setPath('userData', portableData);
} catch {
  const tempData = path.join(app.getPath('temp'), 'Storyloom');
  fsSync.mkdirSync(tempData, { recursive: true });
  for (const cacheName of ['GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache']) {
    try {
      fsSync.rmSync(path.join(tempData, cacheName), { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
  app.setPath('userData', tempData);
}

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1660,
    height: 1040,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#0c1118',
    title: 'Storyloom',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  const menu = Menu.buildFromTemplate([
    {
      label: 'Файл',
      submenu: [
        { label: 'Новый проект', accelerator: 'CmdOrCtrl+N', click: () => win.webContents.send('menu', 'new') },
        { label: 'Открыть…', accelerator: 'CmdOrCtrl+O', click: () => win.webContents.send('menu', 'open') },
        { type: 'separator' },
        { label: 'Сохранить', accelerator: 'CmdOrCtrl+S', click: () => win.webContents.send('menu', 'save') },
        { label: 'Сохранить как…', accelerator: 'CmdOrCtrl+Shift+S', click: () => win.webContents.send('menu', 'save-as') },
        { type: 'separator' },
        { label: 'Экспорт Ink и ассетов…', accelerator: 'CmdOrCtrl+E', click: () => win.webContents.send('menu', 'export') },
        { type: 'separator' },
        { label: 'Выход', role: 'quit' },
      ],
    },
    {
      label: 'Правка',
      submenu: [
        { label: 'Отменить', accelerator: 'CmdOrCtrl+Z', click: () => win.webContents.send('menu', 'undo') },
        { label: 'Повторить', accelerator: 'CmdOrCtrl+Shift+Z', click: () => win.webContents.send('menu', 'redo') },
        { type: 'separator' },
        { label: 'Playtest', accelerator: 'CmdOrCtrl+Enter', click: () => win.webContents.send('menu', 'playtest') },
      ],
    },
    {
      label: 'Вид',
      submenu: [
        { role: 'reload', label: 'Перезагрузить' },
        { role: 'toggleDevTools', label: 'Инструменты разработчика' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Обычный масштаб' },
        { role: 'togglefullscreen', label: 'Полный экран' },
      ],
    },
    {
      label: 'Справка',
      submenu: [
        { label: 'README', click: () => shell.openPath(path.join(__dirname, 'README.md')) },
        { label: 'Папка проекта', click: () => shell.openPath(__dirname) },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);

  win.on('closed', () => {
    win = null;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.storyloom.editor');
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

ipcMain.handle('project:open', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Открыть проект Storyloom',
    properties: ['openFile'],
    filters: [
      { name: 'Storyloom project', extensions: ['vstory', 'json'] },
      { name: 'Все файлы', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const filePath = result.filePaths[0];
  try {
    const data = await fs.readFile(filePath, 'utf8');
    return { path: filePath, data };
  } catch (error) {
    dialog.showErrorBox('Не удалось открыть проект', String(error));
    return null;
  }
});

ipcMain.handle('project:save', async (_event, payload) => {
  let target = payload.path;
  if (!target) {
    const result = await dialog.showSaveDialog(win, {
      title: 'Сохранить проект Storyloom',
      defaultPath: `${safeFileName(payload.title || 'story')}.vstory`,
      filters: [{ name: 'Storyloom project', extensions: ['vstory'] }],
    });
    if (result.canceled || !result.filePath) return null;
    target = result.filePath;
  }
  try {
    await fs.writeFile(target, payload.json, 'utf8');
    return { path: target };
  } catch (error) {
    dialog.showErrorBox('Не удалось сохранить проект', String(error));
    return null;
  }
});

ipcMain.handle('project:export', async (_event, payload) => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Выберите папку для экспорта',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const root = result.filePaths[0];
  try {
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, 'story.ink'), payload.ink, 'utf8');
    await fs.writeFile(path.join(root, 'project.vstory'), payload.projectJson, 'utf8');
    await fs.writeFile(
      path.join(root, 'achievements.json'),
      JSON.stringify(
        payload.achievements || { version: 1, achievements: [] },
        null,
        2
      ),
      'utf8'
    );
    await fs.writeFile(path.join(root, 'EXPORT.txt'), exportReadme(), 'utf8');
    if (payload.achievementIcons?.length) {
      const folder = path.join(root, 'assets', 'achievements');
      await fs.mkdir(folder, { recursive: true });
      for (const icon of payload.achievementIcons) {
        const name = `${safeFileName(icon.id)}.png`;
        const raw = String(icon.dataUrl || '').split(',')[1] || '';
        await fs.writeFile(path.join(folder, name), Buffer.from(raw, 'base64'));
      }
    }
    if (payload.avatars?.length) {
      const folder = path.join(root, 'assets', 'avatars');
      await fs.mkdir(folder, { recursive: true });
      for (const avatar of payload.avatars) {
        const name = `${safeFileName(avatar.id)}.png`;
        const raw = String(avatar.dataUrl || '').split(',')[1] || '';
        await fs.writeFile(path.join(folder, name), Buffer.from(raw, 'base64'));
      }
    }
    if (payload.assets?.length) {
      for (const asset of payload.assets) {
        const folder = asset.kind === 'image'
          ? path.join(root, 'assets', 'illus')
          : path.join(root, 'assets', 'audio', 'music');
        await fs.mkdir(folder, { recursive: true });
        const ext = asset.kind === 'image' ? '.png' : '.mp3';
        const name = `${safeFileName(asset.id)}${ext}`;
        const raw = String(asset.dataUrl || '').split(',')[1] || '';
        await fs.writeFile(path.join(folder, name), Buffer.from(raw, 'base64'));
      }
    }
    return { path: root };
  } catch (error) {
    dialog.showErrorBox('Не удалось экспортировать', String(error));
    return null;
  }
});

function safeFileName(value) {
  return String(value)
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'story';
}

function exportReadme() {
  return [
    'Storyloom export',
    '',
    'story.ink  — сюжет в формате Ink (основной файл).',
    'achievements.json — манифест достижений: названия, описания, Steam API и сцены.',
    'project.vstory — проект Storyloom, можно открыть обратно в редакторе.',
    'assets/illus — изображения для тега # illus.',
    'assets/audio/music — музыка для тега # music.',
    'assets/achievements — иконки достижений для игры и Steam.',
    'assets/avatars — портреты персонажей для тега # avatar.',
    '',
    'Для текущей игры HOVLH:',
    '1. Скопируйте story.ink в story/main.ink.',
    '2. Скопируйте achievements.json в story/achievements.json.',
    '3. Скопируйте assets/illus/*.png в public/assets/illus/.',
    '4. Скопируйте assets/audio/music/*.mp3 в public/assets/audio/music/.',
    '5. Скопируйте assets/achievements/*.png в public/assets/achievements/.',
    '6. Скопируйте assets/avatars/*.png в public/assets/avatars/.',
    '7. Запустите npx tsc --noEmit и npm run build в корне игры.',
    '',
    'Важно: замки в игре используют теги # lock / # cost / # need.',
    'Storyloom экспортирует эти теги, но не дублирует списание ресурсов в Ink-коде,',
    'чтобы игровой движок не списал стоимость дважды.',
  ].join('\n');
}
