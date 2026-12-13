(function () {
  'use strict';

  const U = window.StudioUtils;
  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));
  const refs = {
    app: $('#app'),
    projectTitle: $('#project-title'),
    dirtyDot: $('#dirty-dot'),
    nodeCount: $('#node-count'),
    edgeCount: $('#edge-count'),
    leftContent: $('#left-content'),
    panelTabs: $('#panel-tabs'),
    issueCount: $('#issue-count'),
    canvas: $('#canvas'),
    canvasTabs: $('#canvas-tabs'),
    world: $('#world'),
    nodesLayer: $('#nodes-layer'),
    edges: $('#edges'),
    edgesOverlay: $('#edges-overlay'),
    minimap: $('#minimap'),
    minimapCanvas: $('#minimap-canvas'),
    pinTooltip: $('#pin-tooltip'),
    searchRoot: $('#search-root'),
    canvasEmpty: $('#canvas-empty'),
    zoomValue: $('#zoom-value'),
    statusFile: $('#status-file'),
    saveState: $('#save-state'),
    selectionLabel: $('#selection-label'),
    inspector: $('#inspector'),
    toast: $('#toast'),
    modalRoot: $('#modal-root'),
    assetFile: $('#asset-file'),
    avatarFile: $('#avatar-file'),
    achievementFile: $('#achievement-file'),
    projectFile: $('#project-file'),
    workspace: $('.workspace'),
    leftPanel: $('.left-panel'),
    floatingLayer: $('#floating-layer'),
    resizeLeft: $('#resize-left'),
    resizeRight: $('#resize-right'),
    leftDetach: $('#left-detach'),
  };

  const state = {
    project: U.normalizeProject(U.demoProject()),
    selectedNodeId: 'scene_start',
    selectedNodeIds: ['scene_start'],
    selectedFunctionId: null,
    selectedChoiceId: null,
    functionViewId: null,
    panel: 'nodes',
    filePath: null,
    dirty: false,
    zoom: 0.92,
    panX: 40,
    panY: 30,
    pendingLink: null,
    linkMenu: null,
    contextMenu: null,
    hoverNodeId: null,
    hoverPort: null,
    searchOpen: false,
    clipboard: null,
    importKind: 'image',
    avatarCharacterId: null,
    achievementIconId: null,
    history: [],
    historyIndex: -1,
    restoring: false,
    drag: null,
    panning: null,
    marquee: null,
    spaceDown: false,
    waypointDrag: null,
    play: null,
    toastTimer: null,
    autosaveTimer: null,
    edgeRaf: 0,
    minimapRaf: 0,
    minimapMap: null,
    minimapDpr: 1,
    suppressHistory: false,
    viewMode: 'graph',
    treePositions: new Map(),
    treeOffsets: new Map(),
    edgeIndex: new Map(),
    ui: {
      leftWidth: 264,
      rightWidth: 376,
      leftFloating: false,
      rightFloating: false,
      leftFloat: { left: 90, top: 100, width: 360, height: 620 },
      rightFloat: { left: 520, top: 100, width: 390, height: 650 },
    },
  };

  // --------------------------------------------------------------- helpers

  function node() {
    return U.nodeById(state.project, state.selectedNodeId);
  }

  function functionById(id) {
    return (state.project.functions || []).find((fn) => fn.id === id) || null;
  }

  function selectedFunction() {
    return state.selectedFunctionId ? functionById(state.selectedFunctionId) : null;
  }

  function functionOfNode(nodeId) {
    return U.functionForNode(state.project, nodeId);
  }

  function collapsedFunctionOfNode(nodeId) {
    const fn = functionOfNode(nodeId);
    return fn && fn.collapsed ? fn : null;
  }

  function isNodeSelected(id) {
    return state.selectedNodeIds.includes(id);
  }

  function selectedNodes() {
    return state.selectedNodeIds
      .map((id) => U.nodeById(state.project, id))
      .filter(Boolean);
  }

  function nodeIsVisible(item) {
    if (state.functionViewId) {
      const fn = functionById(state.functionViewId);
      return !!fn && fn.members.includes(item.id);
    }
    return !collapsedFunctionOfNode(item.id);
  }

  function functionBounds(fn) {
    const members = fn.members
      .map((id) => U.nodeById(state.project, id))
      .filter(Boolean);
    if (!members.length) {
      return { x: fn.x || 0, y: fn.y || 0, width: 320, height: 130 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const member of members) {
      const position = nodePosition(member);
      const el = $(`.node[data-node-id="${cssEscape(member.id)}"]`, refs.nodesLayer);
      minX = Math.min(minX, position.x);
      minY = Math.min(minY, position.y);
      maxX = Math.max(maxX, position.x + (el?.offsetWidth || 304));
      maxY = Math.max(maxY, position.y + (el?.offsetHeight || 220));
    }
    return {
      x: Math.round(minX),
      y: Math.round(minY),
      width: Math.max(320, Math.round(maxX - minX)),
      height: Math.max(120, Math.round(maxY - minY)),
    };
  }

  function selectedChoice() {
    const current = node();
    return current ? current.choices.find((c) => c.id === state.selectedChoiceId) : null;
  }

  function asset(kind) {
    return (state.project.assets || []).filter((a) => a.kind === kind);
  }

  function toast(message, type) {
    clearTimeout(state.toastTimer);
    refs.toast.textContent = message;
    refs.toast.className = `toast show ${type || ''}`.trim();
    state.toastTimer = setTimeout(() => {
      refs.toast.className = 'toast';
    }, 3200);
  }

  function searchEntries() {
    const entries = [];
    for (const item of state.project.nodes) {
      entries.push({
        kind: 'node',
        nodeId: item.id,
        choiceId: null,
        title: item.title,
        sub: `${item.id} · ${item.chapter || 'без главы'}`,
        haystack: [
          item.title,
          item.id,
          item.text,
          item.chapter,
          item.log,
          ...(item.dialogues || []).map((dialogue) => `${dialogue.speaker} ${dialogue.text}`),
        ]
          .join(' ')
          .toLowerCase(),
      });
      for (const choice of item.choices || []) {
        entries.push({
          kind: 'choice',
          nodeId: item.id,
          choiceId: choice.id,
          title: choice.label,
          sub: `${item.title} → ${choice.target === 'END' ? 'END' : U.nodeById(state.project, choice.target)?.title || '—'}`,
          haystack: [choice.label, choice.description, item.title, item.id].join(' ').toLowerCase(),
        });
      }
    }
    return entries;
  }

  function openSearch() {
    if (state.searchOpen) {
      $('.search-input', refs.searchRoot)?.focus();
      return;
    }
    state.searchOpen = true;
    refs.searchRoot.innerHTML = `
      <div class="search-backdrop">
        <div class="search-panel">
          <input class="search-input" placeholder="Сцена, выбор, глава, ID…" autocomplete="off" />
          <div class="search-results"></div>
          <div class="search-hint">↑↓ — выбор · Enter — открыть · Esc — закрыть</div>
        </div>
      </div>`;
    const input = $('.search-input', refs.searchRoot);
    const results = $('.search-results', refs.searchRoot);
    input.addEventListener('input', () => renderSearchResults(input.value));
    input.addEventListener('keydown', (event) => {
      const links = $$('.search-result', results);
      const active = results.querySelector('.search-result.active');
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!links.length) return;
        const current = active ? links.indexOf(active) : -1;
        const next =
          event.key === 'ArrowDown'
            ? (current + 1) % links.length
            : (current - 1 + links.length) % links.length;
        links.forEach((link) => link.classList.remove('active'));
        links[next].classList.add('active');
        links[next].scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter' && links.length) {
        event.preventDefault();
        (active || links[0]).click();
      }
    });
    $('.search-backdrop', refs.searchRoot).addEventListener('pointerdown', (event) => {
      if (event.target.classList.contains('search-backdrop')) closeSearch();
    });
    renderSearchResults('');
    requestAnimationFrame(() => input.focus());
  }

  function renderSearchResults(query) {
    const results = $('.search-results', refs.searchRoot);
    if (!results) return;
    const q = String(query || '').trim().toLowerCase();
    const matches = searchEntries()
      .filter((entry) => !q || entry.haystack.includes(q))
      .slice(0, 50);
    if (!matches.length) {
      results.innerHTML = '<div class="search-hint">Ничего не найдено</div>';
      return;
    }
    results.innerHTML = matches
      .map(
        (entry, index) =>
          `<button class="search-result ${index === 0 ? 'active' : ''}" data-search-kind="${entry.kind}" data-node-id="${U.escapeHtml(entry.nodeId)}" data-choice-id="${U.escapeHtml(entry.choiceId || '')}">
            <span class="search-result-mark">${entry.kind === 'node' ? '▣' : '↳'}</span>
            <span class="search-result-body"><span class="search-result-title">${U.escapeHtml(entry.title)}</span><span class="search-result-sub">${U.escapeHtml(entry.sub)}</span></span>
          </button>`
      )
      .join('');
    $$('.search-result', results).forEach((button) => {
      button.addEventListener('click', () => {
        closeSearch();
        const nodeId = button.dataset.nodeId;
        if (button.dataset.choiceId) selectChoice(nodeId, button.dataset.choiceId);
        else selectNode(nodeId, { center: true });
      });
    });
  }

  function closeSearch() {
    state.searchOpen = false;
    refs.searchRoot.innerHTML = '';
  }

  function setDirty(value) {
    state.dirty = value;
    refs.dirtyDot.classList.toggle('on', value);
    refs.saveState.textContent = value ? 'Не сохранено' : 'Сохранено';
    if (value) scheduleAutosave();
  }

  function scheduleAutosave() {
    clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(() => {
      try {
        localStorage.setItem(
          'storyloom.autosave',
          JSON.stringify({
            project: state.project,
            filePath: state.filePath,
            savedAt: Date.now(),
          })
        );
        refs.saveState.textContent = 'Автосохранение';
      } catch {
        refs.saveState.textContent = 'Автосохранение недоступно';
      }
    }, 500);
  }

  function pushHistory() {
    if (state.restoring || state.suppressHistory) return;
    const snapshot = JSON.stringify(state.project);
    const current = state.history[state.historyIndex];
    if (current === snapshot) return;
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(snapshot);
    if (state.history.length > 80) state.history.shift();
    state.historyIndex = state.history.length - 1;
  }

  function restoreHistory(index) {
    if (index < 0 || index >= state.history.length) return;
    state.restoring = true;
    state.project = U.normalizeProject(JSON.parse(state.history[index]));
    state.historyIndex = index;
    if (!U.nodeById(state.project, state.selectedNodeId)) {
      state.selectedNodeId = state.project.nodes[0]?.id || null;
      state.selectedChoiceId = null;
    }
    setDirty(true);
    renderAll();
    state.restoring = false;
  }

  function undo() {
    if (state.historyIndex > 0) restoreHistory(state.historyIndex - 1);
  }

  function redo() {
    if (state.historyIndex < state.history.length - 1) restoreHistory(state.historyIndex + 1);
  }

  function setProject(project, filePath) {
    state.project = U.normalizeProject(project);
    state.filePath = filePath || null;
    state.functionViewId = null;
    state.selectedNodeId = state.project.nodes.find((n) => n.isStart)?.id || state.project.nodes[0]?.id || null;
    state.selectedChoiceId = null;
    state.history = [];
    state.historyIndex = -1;
    pushHistory();
    setDirty(false);
    scheduleAutosave();
    renderAll();
    requestAnimationFrame(fitView);
  }

  // --------------------------------------------------------- dockable layout

  function saveUi() {
    try {
      localStorage.setItem('storyloom.ui', JSON.stringify(state.ui));
    } catch {
      // ignore
    }
  }

  function loadUi() {
    try {
      const raw = localStorage.getItem('storyloom.ui');
      if (!raw) return;
      const data = JSON.parse(raw);
      state.ui = {
        ...state.ui,
        ...data,
        leftFloat: { ...state.ui.leftFloat, ...(data.leftFloat || {}) },
        rightFloat: { ...state.ui.rightFloat, ...(data.rightFloat || {}) },
      };
    } catch {
      // ignore
    }
  }

  function applySidebarLayout() {
    refs.app.style.setProperty(
      '--left-w',
      state.ui.leftFloating ? '0px' : `${state.ui.leftWidth}px`
    );
    refs.app.style.setProperty(
      '--right-w',
      state.ui.rightFloating ? '0px' : `${state.ui.rightWidth}px`
    );
    refs.workspace.classList.toggle('left-floating', state.ui.leftFloating);
    refs.workspace.classList.toggle('right-floating', state.ui.rightFloating);
    if (refs.resizeLeft) refs.resizeLeft.hidden = state.ui.leftFloating;
    if (refs.resizeRight) refs.resizeRight.hidden = state.ui.rightFloating;
    saveUi();
    applyTransform();
  }

  function floatPanel(side) {
    const floating = side === 'left' ? state.ui.leftFloating : state.ui.rightFloating;
    if (floating) return;
    const panel = side === 'left' ? refs.leftPanel : refs.inspector;
    const geometry = side === 'left' ? state.ui.leftFloat : state.ui.rightFloat;
    const shell = document.createElement('div');
    shell.className = 'floating-shell';
    shell.dataset.side = side;
    shell.style.left = `${geometry.left}px`;
    shell.style.top = `${geometry.top}px`;
    shell.style.width = `${geometry.width}px`;
    shell.style.height = `${geometry.height}px`;
    const head = document.createElement('div');
    head.className = 'floating-shell-head';
    head.innerHTML = `<span>${side === 'left' ? 'Библиотека' : 'Инспектор'}</span><button data-dock="${side}" title="Вернуть в сайдбар">◧ В сайдбар</button><button data-close-float="${side}" title="Закрыть">×</button>`;
    shell.appendChild(head);
    shell.appendChild(panel);
    refs.floatingLayer.appendChild(shell);
    if (side === 'left') state.ui.leftFloating = true;
    else state.ui.rightFloating = true;
    applySidebarLayout();
    bindFloatingShell(shell, side);
    renderAll();
    toast('Панель откреплена. Тяните за заголовок, чтобы переместить.');
  }

  function dockPanel(side) {
    const shell = refs.floatingLayer.querySelector(`.floating-shell[data-side="${side}"]`);
    if (!shell) return;
    const panel = side === 'left' ? refs.leftPanel : refs.inspector;
    refs.workspace.appendChild(panel);
    shell.remove();
    if (side === 'left') state.ui.leftFloating = false;
    else state.ui.rightFloating = false;
    applySidebarLayout();
    renderAll();
    toast('Панель закреплена в сайдбаре');
  }

  function bindFloatingShell(shell, side) {
    const head = $('.floating-shell-head', shell);
    head.addEventListener('click', (event) => {
      if (event.target.closest('[data-dock]')) {
        dockPanel(side);
      } else if (event.target.closest('[data-close-float]')) {
        dockPanel(side);
      }
    });
    head.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button')) return;
      const rect = shell.getBoundingClientRect();
      const start = {
        x: event.clientX,
        y: event.clientY,
        left: rect.left,
        top: rect.top,
      };
      const move = (moveEvent) => {
        const left = Math.max(4, Math.min(innerWidth - 120, start.left + moveEvent.clientX - start.x));
        const top = Math.max(64, Math.min(innerHeight - 80, start.top + moveEvent.clientY - start.y));
        shell.style.left = `${left}px`;
        shell.style.top = `${top}px`;
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        const next = shell.getBoundingClientRect();
        const target = side === 'left' ? state.ui.leftFloat : state.ui.rightFloat;
        target.left = next.left;
        target.top = next.top;
        target.width = next.width;
        target.height = next.height;
        saveUi();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      event.preventDefault();
    });
    const observer = new ResizeObserver(() => {
      const target = side === 'left' ? state.ui.leftFloat : state.ui.rightFloat;
      target.width = shell.offsetWidth;
      target.height = shell.offsetHeight;
      saveUi();
    });
    observer.observe(shell);
  }

  function bindSidebarResize() {
    for (const side of ['left', 'right']) {
      const handle = side === 'left' ? refs.resizeLeft : refs.resizeRight;
      if (!handle) continue;
      handle.addEventListener('pointerdown', (event) => {
        if (side === 'left' ? state.ui.leftFloating : state.ui.rightFloating) return;
        event.preventDefault();
        const startX = event.clientX;
        const startWidth = side === 'left' ? state.ui.leftWidth : state.ui.rightWidth;
        const move = (moveEvent) => {
          const delta = moveEvent.clientX - startX;
          const width =
            side === 'left'
              ? U.clamp(startWidth + delta, 210, 470)
              : U.clamp(startWidth - delta, 290, 560);
          if (side === 'left') state.ui.leftWidth = width;
          else state.ui.rightWidth = width;
          applySidebarLayout();
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          saveUi();
          setTimeout(fitView, 80);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
    }
  }

  // --------------------------------------------------------------- rendering

  function renderAll() {
    if (state.functionViewId && !functionById(state.functionViewId)) {
      state.functionViewId = null;
    }
    renderTitle();
    renderTabs();
    renderCanvas();
    renderLeft();
    renderInspector();
    renderStatus();
    applyTransform();
  }

  function renderTabs() {
    if (!refs.canvasTabs) return;
    const fn = state.functionViewId ? functionById(state.functionViewId) : null;
    refs.canvasTabs.innerHTML = `
      <button class="canvas-tab ${fn ? '' : 'active'}" data-canvas-tab="graph">
        <span class="canvas-tab-mark">▦</span> Граф
      </button>
      ${
        fn
          ? `<button class="canvas-tab active" data-canvas-tab="function">
              <span class="canvas-tab-mark">ƒ</span> ${U.escapeHtml(fn.title)}
              <span class="canvas-tab-close" data-function-tab-close title="Вернуться в граф">×</span>
            </button>`
          : ''
      }`;
  }

  function renderTitle() {
    if (document.activeElement !== refs.projectTitle) {
      refs.projectTitle.value = state.project.title || 'Без названия';
    }
    refs.dirtyDot.classList.toggle('on', state.dirty);
    refs.statusFile.textContent = state.filePath
      ? state.filePath.split(/[/\\]/).pop()
      : 'Новый проект';
  }

  function renderStatus() {
    const current = node();
    const nodeTotal = state.project.nodes.length;
    const edgeTotal = U.countLinks(state.project);
    refs.nodeCount.textContent = `${nodeTotal} ${plural(nodeTotal, 'сцена', 'сцены', 'сцен')}`;
    refs.edgeCount.textContent = `${edgeTotal} ${plural(edgeTotal, 'связь', 'связи', 'связей')}`;
    const fn = selectedFunction();
    refs.selectionLabel.textContent = fn
      ? `Функция: ${fn.title}`
      : state.selectedNodeIds.length > 1
        ? `Выбрано сцен: ${state.selectedNodeIds.length}`
        : current
          ? `${current.title}${state.selectedChoiceId ? ' · выбор' : ''}`
          : 'Ничего не выбрано';
    const validation = U.validateProject(state.project);
    const count = validation.errors.length + validation.warnings.length;
    refs.issueCount.textContent = String(count);
    refs.issueCount.classList.toggle('bad', validation.errors.length > 0);
  }

  function renderCanvas() {
    const inFunctionView = !!state.functionViewId;
    refs.canvasEmpty.hidden = inFunctionView || state.project.nodes.length > 0;
    if (state.viewMode === 'tree') computeTreeLayout();
    const frames = inFunctionView
      ? ''
      : (state.project.functions || [])
          .filter((fn) => !fn.collapsed && fn.members.length)
          .map(functionFrameHtml)
          .join('');
    const cards = inFunctionView
      ? ''
      : (state.project.functions || []).filter((fn) => fn.collapsed).map(functionCardHtml).join('');
    const nodes = state.project.nodes.filter(nodeIsVisible).map(nodeCardHtml).join('');
    refs.nodesLayer.innerHTML = frames + cards + nodes;
    applyTransform();
    scheduleEdges();
  }

  function functionFrameHtml(fn) {
    const bounds = functionBounds(fn);
    return `
      <div class="function-frame color-${U.escapeHtml(fn.color)}" data-function-frame="${U.escapeHtml(fn.id)}" style="left:${bounds.x - 18}px;top:${bounds.y - 40}px;width:${bounds.width + 36}px;height:${bounds.height + 58}px">
        <div class="function-frame-head" data-function-drag="${U.escapeHtml(fn.id)}">
          <span class="function-frame-icon">ƒ</span>
          <b>${U.escapeHtml(fn.title)}</b>
          <span>${fn.members.length} ${plural(fn.members.length, 'сцена', 'сцены', 'сцен')}</span>
          <button class="tiny-btn" data-function-toggle="${U.escapeHtml(fn.id)}" title="Свернуть функцию">Свернуть</button>
        </div>
      </div>`;
  }

  function functionPorts(fn) {
    const members = new Set(fn.members);
    const inputs = [];
    const outputs = [];
    const inputByKey = new Map();
    const outputByKey = new Map();
    for (const input of fn.inputs || []) {
      const target = U.nodeById(state.project, input.targetNodeId);
      if (!target || !members.has(target.id)) continue;
      const port = target.inputs.find((item) => item.id === input.targetPort) || target.inputs[0];
      if (!port) continue;
      const key = `${target.id}:${port.id}`;
      if (inputByKey.has(key)) continue;
      const pin = {
        id: input.id,
        name: input.name,
        manual: true,
        targetNodeId: target.id,
        targetPort: port.id,
        targetTitle: target.title,
        portName: port.name,
      };
      inputByKey.set(key, pin);
      inputs.push(pin);
    }
    for (const output of fn.outputs || []) {
      const source = U.nodeById(state.project, output.sourceNodeId);
      if (!source || !members.has(source.id)) continue;
      const link = U.nodeOutLinks(source).find((item) => item.key === output.sourceKey);
      if (!link) continue;
      const key = `${source.id}:${link.key}`;
      if (outputByKey.has(key)) continue;
      const pin = {
        id: output.id,
        name: output.name,
        manual: true,
        sourceNodeId: source.id,
        sourceKey: link.key,
        sourceTitle: source.title,
        sourceLabel: link.label,
      };
      outputByKey.set(key, pin);
      outputs.push(pin);
    }
    for (const item of state.project.nodes) {
      for (const link of U.nodeOutLinks(item)) {
        if (!link.target || link.target === 'END') continue;
        const target = U.nodeById(state.project, link.target);
        if (!target) continue;
        const sourceInside = members.has(item.id);
        const targetInside = members.has(target.id);
        if (sourceInside && !targetInside) {
          const key = `${item.id}:${link.key}`;
          if (outputByKey.has(key)) continue;
          const pin = {
            id: `auto:${key}`,
            name: link.label || 'выход',
            manual: false,
            sourceNodeId: item.id,
            sourceKey: link.key,
            sourceTitle: item.title,
            sourceLabel: link.label,
            targetTitle: target.title,
          };
          outputByKey.set(key, pin);
          outputs.push(pin);
        } else if (!sourceInside && targetInside) {
          const port =
            target.inputs.find((input) => input.id === link.targetPort) || target.inputs[0];
          if (!port) continue;
          const key = `${target.id}:${port.id}`;
          if (inputByKey.has(key)) continue;
          const pin = {
            id: `auto:${key}`,
            name: `${item.title} → ${port.name}`,
            manual: false,
            targetNodeId: target.id,
            targetPort: port.id,
            targetTitle: target.title,
            portName: port.name,
            sourceTitle: item.title,
          };
          inputByKey.set(key, pin);
          inputs.push(pin);
        }
      }
    }
    return { inputs, outputs };
  }

  function functionCardHtml(fn) {
    const bounds = functionBounds(fn);
    const { inputs, outputs } = functionPorts(fn);
    const members = fn.members
      .map((id) => U.nodeById(state.project, id))
      .filter(Boolean);
    const memberNames = members
      .slice(0, 4)
      .map((member) => `<span class="function-member-chip">${U.escapeHtml(member.title)}</span>`)
      .join('');
    const inputRows = inputs
      .map(
        (pin) => `<div class="fport-row in">
          <span class="fport in ${pin.manual ? 'manual' : ''}" data-function-id="${U.escapeHtml(fn.id)}" data-frame-port="in" data-target-node="${U.escapeHtml(pin.targetNodeId)}" data-target-port="${U.escapeHtml(pin.targetPort)}" title="${U.escapeHtml(pin.name || 'Вход функции')}"></span>
          <span class="fport-text">${U.escapeHtml(pin.name)}</span>
        </div>`
      )
      .join('');
    const outputRows = outputs
      .map(
        (pin) => `<div class="fport-row out">
          <span class="fport-text">${U.escapeHtml(pin.name)}</span>
          <span class="fport out ${pin.manual ? 'manual' : ''}" data-function-id="${U.escapeHtml(fn.id)}" data-frame-port="out" data-source-node="${U.escapeHtml(pin.sourceNodeId)}" data-out-key="${U.escapeHtml(pin.sourceKey)}" title="${U.escapeHtml(pin.name || 'Выход функции')}"></span>
        </div>`
      )
      .join('');
    return `
      <article class="function-node color-${U.escapeHtml(fn.color)} ${state.selectedFunctionId === fn.id ? 'selected' : ''}" data-function-id="${U.escapeHtml(fn.id)}" style="left:${bounds.x}px;top:${bounds.y}px">
        <div class="function-node-head" data-function-drag="${U.escapeHtml(fn.id)}">
          <span class="function-mark">ƒ</span>
          <div class="function-title-wrap">
            <b>${U.escapeHtml(fn.title)}</b>
            <span>${members.length} ${plural(members.length, 'сцена', 'сцены', 'сцен')}${fn.description ? ' · ' + U.escapeHtml(fn.description) : ''}</span>
          </div>
          <button class="tiny-btn" data-function-toggle="${U.escapeHtml(fn.id)}" title="Развернуть функцию">⤢</button>
        </div>
        <div class="function-members">${memberNames || '<span class="function-member-chip muted">пусто — добавьте сцены</span>'}</div>
        <div class="function-ports">
          <div class="function-port-column in">${inputRows || '<div class="fport-empty">входов нет</div>'}</div>
          <div class="function-port-column out">${outputRows || '<div class="fport-empty">выходов нет</div>'}</div>
        </div>
      </article>`;
  }

  function nodeCardHtml(item) {
    if (state.viewMode === 'tree') return treeNodeCardHtml(item);
    const kind = U.nodeKind(item);
    const choiceRows = kind !== 'scene' && kind !== 'multi'
      ? ''
      : item.multiSelect
      ? item.choices
          .map(
            (choice) => `
              <div class="node-choice multi ${state.selectedChoiceId === choice.id && state.selectedNodeId === item.id ? 'selected' : ''}" data-node-id="${U.escapeHtml(item.id)}" data-choice-id="${U.escapeHtml(choice.id)}">
                <span class="choice-icon">✓</span>
                <span class="choice-label">${U.escapeHtml(choice.label)}</span>
                ${choice.lock && choice.lock !== 'none' ? `<span class="choice-lock ${choice.lock}">${lockGlyph(choice.lock)}</span>` : ''}
              </div>`
          )
          .join('')
      : item.choices
          .map((choice) => {
            const target = choice.target === 'END' ? 'END' : U.nodeById(state.project, choice.target)?.title || '—';
            return `
              <div class="node-choice ${state.selectedChoiceId === choice.id && state.selectedNodeId === item.id ? 'selected' : ''}" data-node-id="${U.escapeHtml(item.id)}" data-choice-id="${U.escapeHtml(choice.id)}">
                <span class="choice-icon">›</span>
                <span class="choice-label">${U.escapeHtml(choice.label)}</span>
                ${choice.lock && choice.lock !== 'none' ? `<span class="choice-lock ${choice.lock}">${lockGlyph(choice.lock)}</span>` : ''}
                <span class="tag" title="${U.escapeHtml(target)}">${U.escapeHtml(target)}</span>
                <span class="port out choice-port" data-node-id="${U.escapeHtml(item.id)}" data-choice-id="${U.escapeHtml(choice.id)}" data-out-key="choice:${U.escapeHtml(choice.id)}" title="Потяните к входу другой сцены"></span>
              </div>`;
          })
          .join('');

    const tags = [];
    if (kind === 'scene' || kind === 'text' || kind === 'multi') {
      if (item.chapter) tags.push(`<span class="tag">${U.escapeHtml(item.chapter)}</span>`);
      if (item.illustration) tags.push(`<span class="tag">🖼 ${U.escapeHtml(assetName(item.illustration))}</span>`);
      if (item.music) tags.push(`<span class="tag">♪ ${U.escapeHtml(assetName(item.music))}</span>`);
      if (item.arcEnd) tags.push('<span class="tag">arc_end</span>');
      if (item.customTags) tags.push('<span class="tag">custom tags</span>');
    }
    const achievementBadges = (state.project.achievements || [])
      .filter((achievement) => achievement.targetNodeId === item.id)
      .map(
        (achievement) =>
          `<span class="tag achievement" title="${U.escapeHtml(achievement.description || achievement.title)}">🏆 ${U.escapeHtml(achievement.title)}</span>`
      );

    const inputs = item.inputs || [];
    const inputPorts = item.isStart
      ? ''
      : inputs
      .map((input, index) => {
        const top =
          inputs.length === 1
            ? '50%'
            : `calc(50% + ${(index - (inputs.length - 1) / 2) * 30}px)`;
        const tip = input.conditions?.length
          ? `${input.name}: ${conditionSummary(input)}`
          : input.name;
        return `<span class="port in ${input.conditions?.length ? 'conditional' : ''}" data-port="in" data-node-id="${U.escapeHtml(item.id)}" data-port-id="${U.escapeHtml(input.id)}" style="top:${top}" title="${U.escapeHtml(tip)}">${input.conditions?.length ? '?' : '•'}</span>`;
      })
      .join('');

    const outPorts = nodeOutPortsHtml(item, kind);
    const branchRows = nodeBranchRowsHtml(item, kind);
    const continuation =
      kind === 'text' || kind === 'event' || (kind === 'scene' && !item.choices.length)
        ? nodeContinuationHtml(item)
        : '';
    const kindBadge =
      kind === 'event'
        ? '<span class="badge green">event</span>'
        : kind === 'if'
          ? '<span class="badge blue">if</span>'
          : kind === 'sequencer'
            ? '<span class="badge gold">seq</span>'
            : kind === 'text'
              ? '<span class="badge">text</span>'
              : '';
    const eventMeta =
      kind === 'event'
        ? `<div class="node-event-meta"><b>⚡ ${U.escapeHtml(item.event.name || 'событие без имени')}</b>${item.event.payload ? `<code>${U.escapeHtml(item.event.payload)}</code>` : ''}${item.event.once ? '<span class="tag">once</span>' : ''}</div>`
        : '';
    const ifMeta =
      kind === 'if'
        ? `<div class="node-if-meta"><span class="node-code">${U.escapeHtml(conditionSummary(item))}</span></div>`
        : '';
    const hasDialogue = (item.dialogues || []).some((dialogue) => String(dialogue.text || '').trim());
    const dialogueHtml = (item.dialogues || [])
      .filter((dialogue) => String(dialogue.text || '').trim())
      .slice(0, 4)
      .map(
        (dialogue) =>
          `<div class="node-dialogue">${avatarMarkup(dialogue.speaker, 'avatar-xs')}${dialogue.speaker ? `<b>${U.escapeHtml(dialogue.speaker)}:</b> ` : ''}${U.escapeHtml(dialogue.text)}</div>`
      )
      .join('');

    const position = nodePosition(item);
    return `
      <article class="node kind-${kind} ${state.selectedNodeId === item.id ? 'selected' : ''} ${isNodeSelected(item.id) ? 'multi-selected' : ''} ${item.isStart ? 'start' : ''} ${item.multiSelect ? 'multi' : ''} ${item.isEnd ? 'end' : ''}" data-node-id="${U.escapeHtml(item.id)}" style="left:${position.x}px;top:${position.y}px">
        ${inputPorts}
        ${outPorts}
        <div class="node-head" data-drag="${U.escapeHtml(item.id)}">
          <span class="node-index">${item.isStart ? '▶' : item.multiSelect ? '✓' : item.isEnd ? '■' : kind === 'event' ? '⚡' : kind === 'if' ? '⑂' : kind === 'sequencer' ? '≡' : kind === 'text' ? '¶' : '•'}</span>
          <div class="node-title-wrap">
            <div class="node-title">${U.escapeHtml(item.title)}</div>
            <div class="node-id">${U.escapeHtml(item.id)}</div>
          </div>
          <div class="node-badges">
            ${item.isStart ? '<span class="badge gold">start</span>' : ''}
            ${item.multiSelect ? '<span class="badge violet">multi</span>' : ''}
            ${item.isEnd ? '<span class="badge red">end</span>' : ''}
            ${kindBadge}
          </div>
        </div>
        <div class="node-body">
          <div class="node-text">${U.escapeHtml(item.text || (hasDialogue ? '…' : 'Пустая сцена…'))}</div>
          ${dialogueHtml ? `<div class="node-dialogues">${dialogueHtml}</div>` : ''}
          ${eventMeta}
          ${ifMeta}
          ${tags.length || achievementBadges.length ? `<div class="node-tags">${tags.join('')}${achievementBadges.join('')}</div>` : ''}
        </div>
        <div class="node-choices">
          ${branchRows}
          ${choiceRows}
          ${continuation}
          ${!branchRows && !choiceRows && !continuation ? `<div class="node-empty-choices">${item.isEnd ? 'Финальная сцена' : 'Нет выходов — добавьте в инспекторе'}</div>` : ''}
        </div>
      </article>`;
  }

  function nodeOutPortsHtml(item, kind) {
    const base = `data-node-id="${U.escapeHtml(item.id)}"`;
    if (kind === 'multi') {
      return `<span class="port out multi-port" data-port="out" ${base} data-out-key="multi" title="Общий выход мультивыбора">•</span>`;
    }
    if (kind === 'if') {
      return `
        <span class="port out if-port if-true" ${base} data-out-key="if:true" style="top:38%" title="Выход true">T</span>
        <span class="port out if-port if-false" ${base} data-out-key="if:false" style="top:64%" title="Выход false">F</span>`;
    }
    if (kind === 'sequencer') {
      const count = (item.outputs?.length || 0) + 1;
      const start = 34;
      const end = 82;
      return (item.outputs || [])
        .map((output, index) => {
          const top = count > 1 ? start + ((end - start) * index) / (count - 1) : 50;
          return `<span class="port out seq-port" ${base} data-out-key="seq:${U.escapeHtml(output.id)}" style="top:${top}%" title="${index + 1}. ${U.escapeHtml(output.name)}">${index + 1}</span>`;
        })
        .join('') +
        `<span class="port out seq-port seq-after" ${base} data-out-key="seq:after" style="top:${count > 1 ? end : 50}%" title="После всех выходов">→</span>`;
    }
    return '';
  }

  function nodeContinuationHtml(item) {
    const target =
      item.next === 'END'
        ? 'END'
        : item.next
          ? U.nodeById(state.project, item.next)?.title || '—'
          : 'не задано';
    return `
      <div class="node-choice node-continuation ${isNodeSelected(item.id) ? 'selected' : ''}" data-node-id="${U.escapeHtml(item.id)}" data-continuation="1">
        <span class="choice-icon">→</span>
        <span class="choice-label">Продолжение</span>
        <span class="tag" title="${U.escapeHtml(target)}">${U.escapeHtml(target)}</span>
        <span class="port out next-port" data-node-id="${U.escapeHtml(item.id)}" data-out-key="next" title="Потяните к входу другой сцены"></span>
      </div>`;
  }

  function nodeBranchRowsHtml(item, kind) {
    if (kind === 'if') {
      return `
        <div class="node-branch-row true"><span class="branch-tag">true</span><span>${U.escapeHtml(targetTitle(item.ifTrue))}</span></div>
        <div class="node-branch-row false"><span class="branch-tag">false</span><span>${U.escapeHtml(targetTitle(item.ifFalse))}</span></div>`;
    }
    if (kind === 'sequencer') {
      return (item.outputs || [])
        .map(
          (output, index) =>
            `<div class="node-branch-row seq"><span class="branch-tag">${index + 1}</span><span>${U.escapeHtml(output.name)}</span><span class="tag">${U.escapeHtml(targetTitle(output.target))}</span></div>`
        )
        .join('') +
        `<div class="node-branch-row seq after"><span class="branch-tag">→</span><span>После всех</span><span class="tag">${U.escapeHtml(targetTitle(item.next))}</span></div>`;
    }
    return '';
  }

  function targetTitle(id) {
    if (!id) return 'не задано';
    if (id === 'END') return 'END';
    return U.nodeById(state.project, id)?.title || '—';
  }

  function treeNodeCardHtml(item) {
    const position = nodePosition(item);
    const kind = U.nodeKind(item);
    const inputPorts = item.isStart
      ? ''
      : (item.inputs || [])
      .map(
        (input) =>
          `<span class="tree-port in ${input.conditions?.length ? 'conditional' : ''}" data-port="in" data-node-id="${U.escapeHtml(item.id)}" data-port-id="${U.escapeHtml(input.id)}" title="${U.escapeHtml(input.name)}${input.conditions?.length ? ': ' + U.escapeHtml(conditionSummary(input)) : ''}">${input.conditions?.length ? '?' : ''}</span>`
      )
      .join('');
    const choices = item.choices || [];
    const links = U.nodeOutLinks(item);
    const outputPorts = links
      .map(
        (link, index) =>
          `<span class="tree-port out ${link.lock && link.lock !== 'none' ? link.lock : ''}" data-node-id="${U.escapeHtml(item.id)}" data-out-key="${U.escapeHtml(link.key)}" title="${index + 1}. ${U.escapeHtml(link.label)}"></span>`
      )
      .join('');
    return `
      <article class="node tree-node ${state.selectedNodeId === item.id ? 'selected' : ''} ${item.isStart ? 'start' : ''} ${item.multiSelect ? 'multi' : ''} ${item.isEnd ? 'end' : ''}" data-node-id="${U.escapeHtml(item.id)}" style="left:${position.x}px;top:${position.y}px">
        ${item.isStart ? '' : `<div class="tree-input-row">${inputPorts}</div>`}
        <div class="tree-node-head">
          <span class="tree-node-marker">${item.isStart ? '▶' : item.multiSelect ? '✓' : item.isEnd ? '■' : kind === 'event' ? '⚡' : kind === 'if' ? '⑂' : kind === 'sequencer' ? '≡' : '•'}</span>
          <b>${U.escapeHtml(item.title)}</b>
          <span class="tree-node-badges">${item.isStart ? 'start' : ''}${item.multiSelect ? 'multi' : ''}${item.isEnd ? 'end' : ''}</span>
        </div>
        <div class="tree-node-meta">${U.escapeHtml(item.chapter || 'без главы')} · ${links.length} ${plural(links.length, 'выход', 'выхода', 'выходов')}</div>
        <div class="tree-node-choices">
          ${
            links.length
              ? links
                  .map(
                    (link, index) =>
                      `<div class="tree-choice-line"><span>${index + 1}</span>${U.escapeHtml(link.label)}</div>`
                  )
                  .join('')
              : `<div class="tree-choice-line muted">${item.isEnd ? 'конец ветки' : 'нет выходов'}</div>`
          }
        </div>
        <div class="tree-output-row">${outputPorts}</div>
      </article>`;
  }

  function lockGlyph(lock) {
    if (lock === 'blue') return '◈';
    if (lock === 'red') return '◆';
    return '◇';
  }

  function conditionSummary(owner) {
    const expression = U.conditionsExpression(owner.conditions, owner.conditionMode);
    return expression || 'условие не задано';
  }

  function assetName(id) {
    const found = U.assetById(state.project, id);
    return found ? found.name : id;
  }

  function characterByName(name) {
    const value = String(name || '').trim();
    if (!value) return null;
    return (state.project.characters || []).find((character) => character.name === value) || null;
  }

  function avatarMarkup(name, sizeClass) {
    const character = characterByName(name);
    const initial = String(name || '').trim().charAt(0).toUpperCase() || '?';
    if (character?.avatar) {
      return `<span class="avatar ${sizeClass}"><img src="${U.escapeHtml(character.avatar)}" alt="" /></span>`;
    }
    return `<span class="avatar ${sizeClass} placeholder">${U.escapeHtml(initial)}</span>`;
  }

  function plural(count, one, few, many) {
    const n = Math.abs(Number(count) || 0) % 100;
    const n1 = n % 10;
    if (n > 10 && n < 20) return many;
    if (n1 === 1) return one;
    if (n1 >= 2 && n1 <= 4) return few;
    return many;
  }

  function scheduleEdges() {
    if (state.edgeRaf) return;
    state.edgeRaf = requestAnimationFrame(() => {
      state.edgeRaf = 0;
      renderEdges();
    });
  }

  function renderEdges() {
    const showLabels = state.zoom >= 0.82;
    const edges = collectEdges();
    state.edgeIndex = new Map(edges.map((edge) => [edge.id, edge]));
    const parts = [];
    for (const edge of edges) {
      const label = showLabels
        ? labelAt(polylineMidpoint(edge), edge.label)
        : '';
      parts.push(`
        <g class="edge-group" data-edge-id="${U.escapeHtml(edge.id)}" data-node-id="${U.escapeHtml(edge.item.id)}"${edge.link.choiceId ? ` data-choice-id="${U.escapeHtml(edge.link.choiceId)}"` : ''} style="--edge-color:${edge.color}">
          <path class="edge-glow" d="${edge.path}" />
          <path class="edge-line" d="${edge.path}" />
          <path class="edge-hit" d="${edge.path}" />
          ${label}
        </g>`);
    }
    refs.edges.innerHTML = parts.join('');
    renderWaypointPins(edges);
  }

  function linkColor(link) {
    if (link.type === 'choice') {
      return link.lock === 'blue'
        ? 'rgba(118, 166, 220, .85)'
        : link.lock === 'red'
          ? 'rgba(215, 122, 112, .85)'
          : link.lock === 'grey'
            ? 'rgba(155, 165, 178, .75)'
            : 'rgba(92, 116, 138, .85)';
    }
    if (link.type === 'multi') return 'rgba(180, 147, 216, .85)';
    if (link.type === 'if') return link.branch === 'true' ? 'rgba(119, 181, 155, .9)' : 'rgba(215, 122, 112, .9)';
    if (link.type === 'sequencer') {
      return link.key === 'seq:after' ? 'rgba(143, 168, 189, .75)' : 'rgba(216, 172, 99, .85)';
    }
    return 'rgba(143, 168, 189, .8)';
  }

  function collectEdges() {
    const tree = state.viewMode === 'tree';
    const functionView = state.functionViewId ? functionById(state.functionViewId) : null;
    const viewMembers = functionView ? new Set(functionView.members) : null;
    const nodeEls = new Map();
    $$('.node', refs.nodesLayer).forEach((el) => nodeEls.set(el.dataset.nodeId, el));
    const result = [];
    for (const item of state.project.nodes) {
      for (const link of U.nodeOutLinks(item)) {
        if (!link.target || link.target === 'END') continue;
        const targetNode = U.nodeById(state.project, link.target);
        if (!targetNode || targetNode.isStart) continue;
        if (viewMembers && (!viewMembers.has(item.id) || !viewMembers.has(targetNode.id))) {
          continue;
        }
        const sourceFn = viewMembers ? null : collapsedFunctionOfNode(item.id);
        const targetFn = viewMembers ? null : collapsedFunctionOfNode(targetNode.id);
        if (sourceFn && targetFn && sourceFn.id === targetFn.id) continue;
        const targetPort = link.targetPort || targetNode.inputs[0]?.id || 'in';
        const sourceEl = sourceFn
          ? functionPinElement(sourceFn, 'out', item.id, link.key)
          : nodeEls.get(item.id) &&
            $(`[data-out-key="${cssEscape(link.key)}"]`, nodeEls.get(item.id));
        const targetNodeEl = nodeEls.get(targetNode.id);
        const targetEl = targetFn
          ? functionPinElement(targetFn, 'in', targetNode.id, targetPort)
          : targetNodeEl &&
            $(`[data-port-id="${cssEscape(targetPort)}"]`, targetNodeEl);
        if (!sourceEl || !targetEl) continue;
        const source = portPoint(sourceEl);
        const target = portPoint(targetEl);
        if (!source || !target) continue;
        const waypoints = link.waypoints || [];
        result.push({
          id: link.id,
          link,
          item,
          targetNode,
          sourceEl,
          targetEl,
          source,
          target,
          waypoints,
          points: [source, ...waypoints.map((point) => ({ x: point.x, y: point.y })), target],
          color: linkColor(link),
          path: edgePath(source, target, waypoints, tree),
          label: link.label,
        });
      }
    }
    return result;
  }

  function functionPinElement(fn, direction, nodeId, key) {
    const card = $(`.function-node[data-function-id="${cssEscape(fn.id)}"]`, refs.nodesLayer);
    if (!card) return null;
    if (direction === 'out') {
      return $(
        `.fport.out[data-source-node="${cssEscape(nodeId)}"][data-out-key="${cssEscape(key)}"]`,
        card
      );
    }
    return $(
      `.fport.in[data-target-node="${cssEscape(nodeId)}"][data-target-port="${cssEscape(key)}"]`,
      card
    );
  }

  function edgePath(source, target, waypoints, tree) {
    if (!waypoints || !waypoints.length) return tree ? treeCurve(source, target) : curve(source, target);
    const direction = tree ? { x: 0, y: 1 } : { x: 1, y: 0 };
    return smoothPathThrough([source, ...waypoints, target], direction, direction);
  }

  /**
   * Catmull-Rom, переведённый в кубические Безье. Кривая проходит ровно через
   * все промежуточные пины, поэтому точки не «съезжают» с линии, а углы
   * получаются плавными и скруглёнными.
   */
  function smoothPathThrough(points, startDirection, endDirection) {
    if (points.length < 2) return '';
    const count = points.length;
    const controlScale = 0.14;
    const tangents = new Array(count);
    const startDistance = Math.max(
      24,
      Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) * 0.4
    );
    const endDistance = Math.max(
      24,
      Math.hypot(
        points[count - 1].x - points[count - 2].x,
        points[count - 1].y - points[count - 2].y
      ) * 0.4
    );
    tangents[0] = {
      x: startDirection.x * startDistance,
      y: startDirection.y * startDistance,
    };
    tangents[count - 1] = {
      x: endDirection.x * endDistance,
      y: endDirection.y * endDistance,
    };
    for (let index = 1; index < count - 1; index += 1) {
      const tangent = {
        x: (points[index + 1].x - points[index - 1].x) / 2,
        y: (points[index + 1].y - points[index - 1].y) / 2,
      };
      const previousLength = Math.hypot(
        points[index].x - points[index - 1].x,
        points[index].y - points[index - 1].y
      );
      const nextLength = Math.hypot(
        points[index + 1].x - points[index].x,
        points[index + 1].y - points[index].y
      );
      const limit = Math.min(previousLength, nextLength) * 0.8;
      const tangentLength = Math.hypot(tangent.x, tangent.y);
      if (limit > 0 && tangentLength > limit) {
        tangent.x = (tangent.x / tangentLength) * limit;
        tangent.y = (tangent.y / tangentLength) * limit;
      }
      tangents[index] = tangent;
    }
    const p0 = points[0];
    let path = `M ${p0.x} ${p0.y}`;
    for (let index = 0; index < count - 1; index += 1) {
      const current = points[index];
      const next = points[index + 1];
      const dx = next.x - current.x;
      const dy = next.y - current.y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      // Мягкий Catmull-Rom: контрольные точки берутся с небольшим весом,
      // поэтому линия почти не выгибается, но остаётся плавной и скруглённой.
      const cp1 = {
        x: current.x + tangents[index].x * controlScale,
        y: current.y + tangents[index].y * controlScale,
      };
      const cp2 = {
        x: next.x - tangents[index + 1].x * controlScale,
        y: next.y - tangents[index + 1].y * controlScale,
      };
      path += ` C ${cp1.x} ${cp1.y}, ${cp2.x} ${cp2.y}, ${next.x} ${next.y}`;
    }
    return path;
  }

  function polylineMidpoint(edge) {
    const points = edge.points;
    let total = 0;
    const lengths = [];
    for (let index = 1; index < points.length; index += 1) {
      const length = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
      lengths.push(length);
      total += length;
    }
    let remaining = total / 2;
    for (let index = 0; index < lengths.length; index += 1) {
      if (remaining <= lengths[index]) {
        const ratio = lengths[index] ? remaining / lengths[index] : 0;
        return {
          x: points[index].x + (points[index + 1].x - points[index].x) * ratio,
          y: points[index].y + (points[index + 1].y - points[index].y) * ratio,
        };
      }
      remaining -= lengths[index];
    }
    return mid(edge.source, edge.target);
  }

  function renderWaypointPins(edges) {
    const pins = [];
    for (const edge of edges) {
      edge.waypoints.forEach((point, index) => {
        pins.push(
          `<g class="waypoint-pin" data-edge-id="${U.escapeHtml(edge.id)}" data-waypoint-index="${index}" transform="translate(${point.x}, ${point.y})">` +
            `<circle r="7" class="waypoint-hit" />` +
            `<circle r="3.6" class="waypoint-dot" />` +
          `</g>`
        );
      });
    }
    refs.edgesOverlay.innerHTML = pins.join('');
  }

  function portPoint(el) {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const canvas = refs.canvas.getBoundingClientRect();
    return {
      x: (rect.left + rect.width / 2 - canvas.left - state.panX) / state.zoom,
      y: (rect.top + rect.height / 2 - canvas.top - state.panY) / state.zoom,
    };
  }

  function clearHoverEdges() {
    $$('.edge-group.pin-highlight', refs.edges).forEach((el) => el.classList.remove('pin-highlight'));
    refs.pinTooltip.hidden = true;
    $$('.pin-active', refs.nodesLayer).forEach((el) => el.classList.remove('pin-active'));
    state.hoverNodeId = null;
    state.hoverPort = null;
  }

  function showPinHover(portEl, event) {
    if (!portEl) return;
    const nodeId = portEl.dataset.nodeId || null;
    const outKey = portEl.dataset.outKey || null;
    const portId = portEl.dataset.portId || null;
    const functionId = portEl.dataset.functionId || null;
    const framePort = portEl.dataset.framePort || null;
    const functionSourceNode = portEl.dataset.sourceNode || null;
    const functionSourceKey = portEl.dataset.outKey || null;
    const functionTargetNode = portEl.dataset.targetNode || null;
    const functionTargetPort = portEl.dataset.targetPort || null;
    const isOut = portEl.classList.contains('out');
    state.hoverPort = { nodeId, outKey, portId, isOut, functionId };
    $$('.pin-active', refs.nodesLayer).forEach((el) => el.classList.remove('pin-active'));
    $$('.edge-group.pin-highlight', refs.edges).forEach((el) => el.classList.remove('pin-highlight'));
    portEl.classList.add('pin-active');
    const highlights = [];
    for (const [edgeId, edge] of state.edgeIndex) {
      const match = functionId
        ? framePort === 'out'
          ? edge.item.id === functionSourceNode && edge.link.key === functionSourceKey
          : edge.targetNode.id === functionTargetNode &&
            (edge.link.targetPort || 'in') === functionTargetPort
        : isOut
          ? edge.item.id === nodeId && edge.link.key === outKey
          : edge.targetNode.id === nodeId && (edge.link.targetPort || 'in') === portId;
      if (!match) continue;
      highlights.push(edgeId);
    }
    for (const edgeId of highlights) {
      const group = $(`.edge-group[data-edge-id="${cssEscape(edgeId)}"]`, refs.edges);
      if (group) group.classList.add('pin-highlight');
    }
    const current = U.nodeById(state.project, nodeId);
    const lines = [];
    if (functionId) {
      const label = $('.fport-text', portEl.closest('.fport-row'))?.textContent || '—';
      const matched = highlights.map((edgeId) => state.edgeIndex.get(edgeId)).filter(Boolean);
      if (framePort === 'out') {
        lines.push(`<b>Выход функции:</b> ${U.escapeHtml(label)}`);
        lines.push(
          matched.length
            ? matched
                .map((edge) => `<span class="pin-tooltip-dim">→</span> ${U.escapeHtml(edge.targetNode.title)}`)
                .join('<br />')
            : '<span class="pin-tooltip-dim">нет внешней связи — протяните от пина</span>'
        );
      } else {
        lines.push(`<b>Вход функции:</b> ${U.escapeHtml(label)}`);
        lines.push(
          matched.length
            ? matched
                .map((edge) => `<span class="pin-tooltip-dim">←</span> ${U.escapeHtml(edge.item.title)}: ${U.escapeHtml(edge.link.label)}`)
                .join('<br />')
            : '<span class="pin-tooltip-dim">нет входящих связей</span>'
        );
      }
    } else if (isOut) {
      const link = current ? U.nodeOutLinks(current).find((item) => item.key === outKey) : null;
      const targetNode = link ? U.nodeById(state.project, link.target) : null;
      lines.push(`<b>Выход:</b> ${U.escapeHtml(link?.label || '—')}`);
      lines.push(
        targetNode
          ? `<span class="pin-tooltip-dim">→</span> ${U.escapeHtml(targetNode.title)} <span class="pin-tooltip-dim">/ вход ${U.escapeHtml(link.targetPort || 'in')}</span>`
          : link?.target === 'END'
            ? '<span class="pin-tooltip-dim">→ END</span>'
            : '<span class="pin-tooltip-dim">связь не задана</span>'
      );
    } else {
      const input = current?.inputs.find((i) => i.id === portId);
      const incoming = highlights
        .map((edgeId) => state.edgeIndex.get(edgeId))
        .filter(Boolean)
        .map((edge) => `${edge.item.title}: ${edge.link.label}`);
      lines.push(`<b>Вход:</b> ${U.escapeHtml(input?.name || portId)}`);
      lines.push(
        incoming.length
          ? incoming.map((line) => `<span class="pin-tooltip-dim">←</span> ${U.escapeHtml(line)}`).join('<br />')
          : '<span class="pin-tooltip-dim">нет входящих связей</span>'
      );
    }
    refs.pinTooltip.innerHTML = lines.join('<br />');
    refs.pinTooltip.hidden = false;
    const rect = portEl.getBoundingClientRect();
    const left = Math.max(8, Math.min(innerWidth - 310, rect.right + 10));
    const top = Math.max(8, Math.min(innerHeight - 120, rect.top - 4));
    refs.pinTooltip.style.left = `${left}px`;
    refs.pinTooltip.style.top = `${top}px`;
  }

  function scheduleMinimap() {
    if (state.minimapRaf) return;
    state.minimapRaf = requestAnimationFrame(() => {
      state.minimapRaf = 0;
      renderMinimap();
    });
  }

  function setupMinimapCanvas() {
    const canvas = refs.minimapCanvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    state.minimapDpr = dpr;
    const width = Math.max(1, Math.round((rect.width || 210) * dpr));
    const height = Math.max(1, Math.round((rect.height || 132) * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    scheduleMinimap();
  }

  function renderMinimap() {
    const canvas = refs.minimapCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = state.minimapDpr || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(12, 20, 28, .85)';
    ctx.fillRect(0, 0, width, height);
    const nodes = state.project.nodes;
    if (!nodes.length) {
      state.minimapMap = null;
      return;
    }
    const boxes = nodes.filter(nodeIsVisible).map((item) => {
      const el = $(`.node[data-node-id="${cssEscape(item.id)}"]`, refs.nodesLayer);
      const pos = nodePosition(item);
      return {
        item,
        isFunction: false,
        x: pos.x,
        y: pos.y,
        w: el?.offsetWidth || 304,
        h: el?.offsetHeight || 220,
      };
    });
    if (!state.functionViewId) {
      for (const fn of state.project.functions || []) {
        if (!fn.collapsed) continue;
        const bounds = functionBounds(fn);
        boxes.push({
          item: fn,
          isFunction: true,
          x: bounds.x,
          y: bounds.y,
          w: Math.max(180, Math.min(320, bounds.width)),
          h: Math.max(70, Math.min(150, bounds.height)),
        });
      }
    }
    if (!boxes.length) {
      state.minimapMap = null;
      return;
    }
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w));
    const maxY = Math.max(...boxes.map((b) => b.y + b.h));
    const pad = 12;
    const scale = Math.min(
      (width - pad * 2) / Math.max(1, maxX - minX),
      (height - pad * 2) / Math.max(1, maxY - minY)
    );
    const offsetX = (width - (maxX - minX) * scale) / 2 - minX * scale;
    const offsetY = (height - (maxY - minY) * scale) / 2 - minY * scale;
    const map = { scale, offsetX, offsetY, minX, minY, width, height };
    state.minimapMap = map;
    const point = (x, y) => [offsetX + x * scale, offsetY + y * scale];
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(112, 145, 170, .35)';
    for (const item of nodes) {
      if (!nodeIsVisible(item)) continue;
      const source = boxes.find((b) => b.item.id === item.id);
      if (!source) continue;
      for (const link of U.nodeOutLinks(item)) {
        if (!link.target || link.target === 'END') continue;
        const target = boxes.find((b) => !b.isFunction && b.item.id === link.target);
        if (!target) continue;
        const [x1, y1] = point(source.x + source.w / 2, source.y + source.h / 2);
        const [x2, y2] = point(target.x + target.w / 2, target.y + target.h / 2);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
    for (const box of boxes) {
      const [x, y] = point(box.x, box.y);
      const w = Math.max(3, box.w * scale);
      const h = Math.max(2, box.h * scale);
      ctx.fillStyle = box.isFunction
        ? 'rgba(119, 181, 155, .55)'
        : box.item.isStart
          ? 'rgba(216, 172, 99, .9)'
          : box.item.isEnd
            ? 'rgba(215, 122, 112, .85)'
            : box.item.multiSelect
              ? 'rgba(180, 147, 216, .85)'
              : 'rgba(112, 142, 164, .75)';
      ctx.fillRect(x, y, w, h);
    }
    const viewX = -state.panX / state.zoom;
    const viewY = -state.panY / state.zoom;
    const viewW = refs.canvas.clientWidth / state.zoom;
    const viewH = refs.canvas.clientHeight / state.zoom;
    const [vx, vy] = point(viewX, viewY);
    ctx.strokeStyle = 'rgba(232, 201, 143, .9)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx, vy, viewW * scale, viewH * scale);
  }

  function nodeRight(el) {
    return {
      x: parseFloat(el.style.left) + el.offsetWidth,
      y: parseFloat(el.style.top) + el.offsetHeight / 2,
    };
  }

  function nodeTop(el) {
    return {
      x: parseFloat(el.style.left) + el.offsetWidth / 2,
      y: parseFloat(el.style.top),
    };
  }

  function nodeBottom(el) {
    return {
      x: parseFloat(el.style.left) + el.offsetWidth / 2,
      y: parseFloat(el.style.top) + el.offsetHeight,
    };
  }

  function treeBottomOffset(el, index, count) {
    const base = nodeBottom(el);
    return { x: base.x + (index - (count - 1) / 2) * 26, y: base.y };
  }

  function treeTopOffset(el, index, count) {
    const base = nodeTop(el);
    return { x: base.x + (index - (count - 1) / 2) * 26, y: base.y };
  }

  function nodeLeft(el) {
    return {
      x: parseFloat(el.style.left),
      y: parseFloat(el.style.top) + el.offsetHeight / 2,
    };
  }

  function treeCurve(a, b) {
    const dy = Math.max(54, Math.abs(b.y - a.y) * 0.48);
    return `M ${a.x} ${a.y} C ${a.x} ${a.y + dy}, ${b.x} ${b.y - dy}, ${b.x} ${b.y}`;
  }

  function curve(a, b) {
    const dx = Math.max(80, Math.abs(b.x - a.x) * 0.48);
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  }

  function mid(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function labelAt(point, text) {
    const label = String(text || '').slice(0, 32);
    return `<text class="edge-label" x="${point.x}" y="${point.y - 7}" text-anchor="middle">${U.escapeHtml(label)}</text>`;
  }

  function applyTransform() {
    state.panX = Math.round(state.panX);
    state.panY = Math.round(state.panY);
    refs.world.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    refs.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
    refs.world.dataset.lod = state.zoom < 0.55 ? 'far' : state.zoom < 0.85 ? 'mid' : 'near';
    const grid = $('.canvas-grid', refs.canvas);
    if (grid) {
      const size = Math.max(10, Math.round(22 * state.zoom));
      grid.style.backgroundSize = `${size}px ${size}px`;
      grid.style.backgroundPosition = `${Math.round(state.panX)}px ${Math.round(state.panY)}px`;
    }
    scheduleEdges();
    scheduleMinimap();
    if (state.hoverNodeId || state.hoverPort) clearHoverEdges();
  }

  function nodePosition(item) {
    if (state.viewMode === 'tree') {
      const base = state.treePositions.get(item.id) || { x: 0, y: 0 };
      const offset = state.treeOffsets.get(item.id) || { x: 0, y: 0 };
      return { x: base.x + offset.x, y: base.y + offset.y };
    }
    return { x: item.x, y: item.y };
  }

  function computeTreeLayout() {
    state.treePositions = new Map();
    const start = state.project.nodes.find((n) => n.isStart) || state.project.nodes[0];
    if (!start) return;
    const levels = [];
    const visited = new Set();
    let current = [start.id];
    while (current.length) {
      const level = [];
      const next = [];
      for (const id of current) {
        if (visited.has(id)) continue;
        const item = U.nodeById(state.project, id);
        if (!item) continue;
        visited.add(id);
        level.push(id);
        const children = U.nodeOutLinks(item).map((link) => link.target);
        for (const child of children) {
          if (child && child !== 'END' && !visited.has(child)) next.push(child);
        }
      }
      if (level.length) levels.push(level);
      current = next;
    }
    const unreachable = state.project.nodes
      .map((n) => n.id)
      .filter((id) => !visited.has(id));
    if (unreachable.length) levels.push(unreachable);
    const gapX = 380;
    const gapY = 330;
    levels.forEach((ids, level) => {
      const startX = -((ids.length - 1) * gapX) / 2;
      ids.forEach((id, index) => {
        state.treePositions.set(id, {
          x: Math.round(startX + index * gapX),
          y: level * gapY,
        });
      });
    });
  }

  function fitView() {
    const nodes = state.functionViewId
      ? state.project.nodes.filter(nodeIsVisible)
      : state.project.nodes;
    if (!nodes.length) {
      state.zoom = 1;
      state.panX = 80;
      state.panY = 80;
      applyTransform();
      return;
    }
    const minX = Math.min(...nodes.map((n) => nodePosition(n).x));
    const minY = Math.min(...nodes.map((n) => nodePosition(n).y));
    const maxX = Math.max(...nodes.map((n) => nodePosition(n).x + 304));
    const maxY = Math.max(
      ...nodes.map((n) => {
        const el = $(`.node[data-node-id="${cssEscape(n.id)}"]`, refs.nodesLayer);
        return nodePosition(n).y + (el ? el.offsetHeight : 220);
      })
    );
    const rect = refs.canvas.getBoundingClientRect();
    const pad = 90;
    const zoom = Math.max(
      0.3,
      Math.min(1.15, Math.min((rect.width - pad * 2) / Math.max(1, maxX - minX), (rect.height - pad * 2) / Math.max(1, maxY - minY)))
    );
    state.zoom = zoom;
    state.panX = (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom;
    state.panY = (rect.height - (maxY - minY) * zoom) / 2 - minY * zoom;
    applyTransform();
    scheduleEdges();
  }

  function centerNode(id) {
    const item = U.nodeById(state.project, id);
    if (!item) return;
    const rect = refs.canvas.getBoundingClientRect();
    state.zoom = Math.max(0.7, Math.min(1.15, state.zoom));
    const position = nodePosition(item);
    state.panX = rect.width / 2 - (position.x + 152) * state.zoom;
    const el = $(`.node[data-node-id="${cssEscape(id)}"]`, refs.nodesLayer);
    const height = el ? el.offsetHeight : 220;
    state.panY = rect.height / 2 - (position.y + height / 2) * state.zoom;
    applyTransform();
    scheduleEdges();
  }

  function zoomAt(nextZoom, clientX, clientY) {
    const rect = refs.canvas.getBoundingClientRect();
    const x = clientX == null ? rect.width / 2 : clientX - rect.left;
    const y = clientY == null ? rect.height / 2 : clientY - rect.top;
    const old = state.zoom;
    const zoom = Math.max(0.25, Math.min(1.8, nextZoom));
    const worldX = (x - state.panX) / old;
    const worldY = (y - state.panY) / old;
    state.zoom = zoom;
    state.panX = x - worldX * zoom;
    state.panY = y - worldY * zoom;
    applyTransform();
    scheduleEdges();
  }

  function selectNode(id, options) {
    if (!U.nodeById(state.project, id)) return;
    if (state.functionViewId) {
      const view = functionById(state.functionViewId);
      if (!view || !view.members.includes(id)) state.functionViewId = null;
    }
    if (options && options.additive) {
      const index = state.selectedNodeIds.indexOf(id);
      if (index >= 0) state.selectedNodeIds.splice(index, 1);
      else state.selectedNodeIds.push(id);
      if (!state.selectedNodeIds.length) state.selectedNodeIds.push(id);
    } else if (!options || !options.keepSelection) {
      state.selectedNodeIds = [id];
    } else if (!state.selectedNodeIds.includes(id)) {
      state.selectedNodeIds.push(id);
    }
    state.selectedNodeId = id;
    state.selectedFunctionId = null;
    if (!options || !options.keepChoice) state.selectedChoiceId = null;
    if (options && options.light) applySelectionState();
    else renderAll();
    refs.inspector.scrollTop = options && options.center ? refs.inspector.scrollTop : 0;
    if (options && options.center) centerNode(id);
  }

  function selectFunction(id, options) {
    if (!functionById(id)) return;
    state.selectedFunctionId = id;
    state.selectedNodeId = null;
    state.selectedNodeIds = [];
    state.selectedChoiceId = null;
    if (options && options.light) applySelectionState();
    else renderAll();
    refs.inspector.scrollTop = 0;
  }

  function openFunctionTab(id) {
    const fn = functionById(id);
    if (!fn) return;
    if (!(fn.inputs || []).length && !(fn.outputs || []).length) {
      const auto = autoFunctionDefinitions(fn.members);
      fn.inputs = auto.inputs;
      fn.outputs = auto.outputs;
      if (auto.inputs.length || auto.outputs.length) {
        setDirty(true);
        pushHistory();
      }
    }
    state.functionViewId = id;
    state.selectedFunctionId = id;
    state.selectedNodeId = null;
    state.selectedNodeIds = [];
    state.selectedChoiceId = null;
    renderAll();
    requestAnimationFrame(() => fitView());
  }

  function closeFunctionTab() {
    if (!state.functionViewId) return;
    state.functionViewId = null;
    renderAll();
    requestAnimationFrame(() => fitView());
  }

  function autoFunctionDefinitions(memberIds) {
    const members = new Set(memberIds);
    const inputs = [];
    const outputs = [];
    const inputKeys = new Set();
    const outputKeys = new Set();
    for (const item of state.project.nodes) {
      for (const link of U.nodeOutLinks(item)) {
        if (!link.target || link.target === 'END') continue;
        const target = U.nodeById(state.project, link.target);
        if (!target) continue;
        const sourceInside = members.has(item.id);
        const targetInside = members.has(target.id);
        if (sourceInside && !targetInside) {
          const key = `${item.id}:${link.key}`;
          if (outputKeys.has(key)) continue;
          outputKeys.add(key);
          outputs.push({
            id: U.uid('fout'),
            name: link.label || 'Выход',
            sourceNodeId: item.id,
            sourceKey: link.key,
          });
        } else if (!sourceInside && targetInside) {
          const port =
            target.inputs.find((input) => input.id === link.targetPort) || target.inputs[0];
          if (!port) continue;
          const key = `${target.id}:${port.id}`;
          if (inputKeys.has(key)) continue;
          inputKeys.add(key);
          inputs.push({
            id: U.uid('fin'),
            name: `${item.title} → ${port.name}`,
            targetNodeId: target.id,
            targetPort: port.id,
          });
        }
      }
    }
    return { inputs, outputs };
  }

  function clearSelection() {
    state.selectedNodeIds = [];
    state.selectedNodeId = null;
    state.selectedFunctionId = null;
    state.selectedChoiceId = null;
    renderAll();
  }

  function selectChoice(nodeId, choiceId) {
    state.selectedNodeId = nodeId;
    state.selectedNodeIds = [nodeId];
    state.selectedFunctionId = null;
    state.selectedChoiceId = choiceId;
    applySelectionState();
    requestAnimationFrame(() => {
      const el = $(`[data-choice-editor="${cssEscape(choiceId)}"]`, refs.inspector);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  function applySelectionState() {
    $$('.node', refs.nodesLayer).forEach((el) => {
      const id = el.dataset.nodeId;
      el.classList.toggle('selected', id === state.selectedNodeId);
      el.classList.toggle('multi-selected', isNodeSelected(id));
      $$('.node-choice[data-choice-id]', el).forEach((row) => {
        row.classList.toggle(
          'selected',
          id === state.selectedNodeId && row.dataset.choiceId === state.selectedChoiceId
        );
      });
    });
    $$('.function-node', refs.nodesLayer).forEach((el) => {
      el.classList.toggle('selected', el.dataset.functionId === state.selectedFunctionId);
    });
    renderInspector();
    renderLeft();
    renderStatus();
  }

  // ------------------------------------------------------------ interactions

  function bindCanvas() {
    refs.nodesLayer.addEventListener('click', (event) => {
      if (state.suppressClick) {
        state.suppressClick = false;
        return;
      }
      const choiceEl = event.target.closest('.node-choice');
      if (choiceEl && choiceEl.dataset.choiceId) {
        event.stopPropagation();
        selectChoice(choiceEl.dataset.nodeId, choiceEl.dataset.choiceId);
        return;
      }
      const fnEl = event.target.closest('.function-node');
      if (fnEl) {
        if (event.target.closest('[data-function-toggle]')) return;
        openFunctionTab(fnEl.dataset.functionId);
        return;
      }
      const frameHead = event.target.closest('.function-frame-head');
      if (frameHead && !event.target.closest('button')) {
        openFunctionTab(frameHead.dataset.functionDrag);
        return;
      }
      const nodeEl = event.target.closest('.node');
      if (nodeEl) {
        if (
          !isNodeSelected(nodeEl.dataset.nodeId) ||
          (state.selectedNodeIds.length > 1 && !event.ctrlKey && !event.metaKey && !event.shiftKey)
        ) {
          selectNode(nodeEl.dataset.nodeId, { light: true });
        }
      }
    });

    refs.nodesLayer.addEventListener('mouseover', (event) => {
      const portEl = event.target.closest('.port, .tree-port, .fport');
      if (portEl) {
        showPinHover(portEl, event);
      }
    });

    refs.nodesLayer.addEventListener('mouseout', (event) => {
      if (!event.relatedTarget || !refs.nodesLayer.contains(event.relatedTarget)) {
        clearHoverEdges();
      }
    });
    refs.nodesLayer.addEventListener('mouseleave', () => clearHoverEdges());

    refs.nodesLayer.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (state.spaceDown) return;
      if (event.target.closest('button, input, textarea, select')) return;
      const outPort = event.target.closest('.port.out, .tree-port.out, .fport.out');
      if (outPort) {
        event.stopPropagation();
        event.preventDefault();
        beginLinkDrag(outPort, event);
        return;
      }
      if (event.target.closest('.fport.in')) return;
      const fnDrag = event.target.closest('[data-function-drag]');
      if (fnDrag) {
        const fn = functionById(fnDrag.dataset.functionDrag);
        if (!fn) return;
        selectFunction(fn.id, { light: true });
        startFunctionDrag(fn, event);
        return;
      }
      if (event.target.closest('.function-frame')) return;
      const nodeEl = event.target.closest('.node');
      if (!nodeEl) return;
      if (event.target.closest('.node-choice, .port, .tree-port')) return;
      const item = U.nodeById(state.project, nodeEl.dataset.nodeId);
      if (!item) return;
      const additive = event.ctrlKey || event.metaKey || event.shiftKey;
      if (!isNodeSelected(item.id) || additive) {
        selectNode(item.id, { additive, light: true });
      }
      startNodeDrag(event);
    });

    window.addEventListener('pointermove', (event) => {
      if (state.linkDrag) {
        updateLinkDrag(event);
        return;
      }
      if (state.waypointDrag) {
        moveWaypointDrag(event);
        return;
      }
      if (state.drag) {
        const dx = (event.clientX - state.drag.startX) / state.zoom;
        const dy = (event.clientY - state.drag.startY) / state.zoom;
        if (Math.abs(event.clientX - state.drag.startX) > 2 || Math.abs(event.clientY - state.drag.startY) > 2) {
          state.drag.moved = true;
        }
        for (const id of state.drag.ids) {
          const item = U.nodeById(state.project, id);
          if (!item) continue;
          const start = state.drag.positions.get(id);
          if (!start) continue;
          if (state.drag.tree) {
            state.treeOffsets.set(id, {
              x: Math.round(start.offsetX + dx),
              y: Math.round(start.offsetY + dy),
            });
          } else {
            item.x = Math.round(start.x + dx);
            item.y = Math.round(start.y + dy);
          }
          const position = nodePosition(item);
          const el = $(`.node[data-node-id="${cssEscape(id)}"]`, refs.nodesLayer);
          if (el) {
            el.style.left = `${position.x}px`;
            el.style.top = `${position.y}px`;
          }
        }
        if (state.drag.functionId) {
          const fn = functionById(state.drag.functionId);
          const card = $(`.function-node[data-function-id="${cssEscape(state.drag.functionId)}"]`, refs.nodesLayer);
          if (fn && card) {
            if (fn.members.length) {
              const bounds = functionBounds(fn);
              card.style.left = `${bounds.x}px`;
              card.style.top = `${bounds.y}px`;
            } else {
              card.style.left = `${Math.round(state.drag.fnX + dx)}px`;
              card.style.top = `${Math.round(state.drag.fnY + dy)}px`;
            }
          }
        }
        updateFunctionFrames();
        scheduleEdges();
        return;
      }
      if (state.marquee) {
        updateMarquee(event);
        return;
      }
      if (state.panning) {
        state.panX = state.panning.panX + (event.clientX - state.panning.x);
        state.panY = state.panning.panY + (event.clientY - state.panning.y);
        if (Math.abs(event.clientX - state.panning.x) > 2 || Math.abs(event.clientY - state.panning.y) > 2) {
          state.panning.moved = true;
        }
        applyTransform();
      }
    });

    window.addEventListener('pointerup', (event) => {
      if (state.linkDrag) {
        finishLinkDrag(event);
        return;
      }
      if (state.waypointDrag) {
        finishWaypointDrag();
        return;
      }
      if (state.drag) {
        if (state.drag.moved) {
          if (state.drag.functionId && !functionById(state.drag.functionId)?.members.length) {
            const fn = functionById(state.drag.functionId);
            const card = $(`.function-node[data-function-id="${cssEscape(state.drag.functionId)}"]`, refs.nodesLayer);
            if (fn && card) {
              fn.x = parseFloat(card.style.left) || fn.x;
              fn.y = parseFloat(card.style.top) || fn.y;
            }
          }
          setDirty(true);
          pushHistory();
          state.suppressClick = true;
          setTimeout(() => {
            state.suppressClick = false;
          }, 0);
          renderCanvas();
        }
        state.drag = null;
        scheduleEdges();
      }
      if (state.marquee) {
        finishMarquee(event);
        return;
      }
      if (state.panning) {
        const moved = state.panning.moved;
        state.panning = null;
        refs.canvas.classList.remove('dragging');
        if (moved) {
          state.suppressClick = true;
          setTimeout(() => {
            state.suppressClick = false;
          }, 0);
        }
        if (!moved && event.button === 0 && !state.suppressClick) {
          const target = event.target.closest('.node, .function-node, .function-frame, .fport, .edge-hit');
          if (!target) clearSelection();
        }
      }
    });

    refs.canvas.addEventListener('pointerdown', (event) => {
      if (
        !state.spaceDown &&
        event.target.closest('.node, .function-node, .function-frame, .fport, .waypoint-pin, .edge-hit')
      ) {
        return;
      }
      if (event.button !== 0 && event.button !== 1) return;
      if (event.button === 0 && !state.spaceDown) {
        event.preventDefault();
        startMarquee(event);
        return;
      }
      state.panning = {
        x: event.clientX,
        y: event.clientY,
        panX: state.panX,
        panY: state.panY,
        moved: false,
      };
      refs.canvas.classList.add('dragging');
      event.preventDefault();
    });

    refs.canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const fnEl = event.target.closest('.function-node');
      if (fnEl) {
        const fn = functionById(fnEl.dataset.functionId);
        if (!fn) return;
        selectFunction(fn.id, { light: true });
        showContextMenu(event.clientX, event.clientY, fn.title, [
          {
            label: fn.collapsed ? 'Развернуть' : 'Свернуть',
            hint: 'Показать или скрыть сцены внутри',
            action: () => toggleFunctionCollapsed(fn.id),
          },
          {
            label: 'Разгруппировать',
            hint: 'Удалить функцию, оставив сцены',
            danger: true,
            action: () => deleteFunction(fn.id, true),
          },
        ]);
        return;
      }
      const nodeEl = event.target.closest('.node');
      if (nodeEl) {
        const item = U.nodeById(state.project, nodeEl.dataset.nodeId);
        if (!item) return;
        if (!isNodeSelected(item.id)) selectNode(item.id, { light: true });
        const items = [
          {
            label: 'Добавить выбор',
            hint: 'Новый выход из сцены',
            action: () => addChoice(),
          },
          {
            label: 'Добавить вход',
            hint: 'Ещё одна точка входа с условиями',
            action: () => addInputToNode(item),
          },
          {
            label: 'Обернуть выделенные в функцию',
            hint: 'Сгруппировать выбранные сцены',
            action: () => wrapSelectionInFunction(),
          },
          {
            label: 'Дублировать сцену',
            hint: 'Копия со всеми выборами',
            action: () => duplicateNode(item.id),
          },
          {
            label: 'Копировать сцену',
            hint: 'Ctrl+C, затем Ctrl+V',
            action: () => copyNode(item.id),
          },
          {
            label: 'Вставить копию',
            hint: 'Из буфера обмена',
            action: () => pasteNode(),
          },
          {
            label: 'Удалить сцену',
            hint: 'Удалить и очистить входящие связи',
            danger: true,
            action: () => deleteNode(item.id),
          },
        ];
        showContextMenu(event.clientX, event.clientY, item.title, items);
        return;
      }
      showContextMenu(event.clientX, event.clientY, 'Добавить в проект', [
        {
          label: 'Обычную сцену',
          hint: 'Текст и выборы',
          action: () => addNode('scene', event),
        },
        {
          label: 'Текстовый блок',
          hint: 'Текст и один выход-продолжение',
          action: () => addNode('text', event),
        },
        {
          label: 'Мультивыбор',
          hint: 'Несколько вариантов за раз',
          action: () => addNode('multi', event),
        },
        {
          label: 'Финал',
          hint: 'Завершение ветки',
          action: () => addNode('end', event),
        },
        {
          label: 'Событие',
          hint: 'Собственная Ink-схема события',
          action: () => addNode('event', event),
        },
        {
          label: 'Ветвление if',
          hint: 'Выходы true и false',
          action: () => addNode('if', event),
        },
        {
          label: 'Секвенсер',
          hint: 'Несколько выходов по очереди',
          action: () => addNode('sequencer', event),
        },
        {
          label: 'Функция',
          hint: 'Пустая группа для сцен',
          action: () => createFunction([], event),
        },
      ]);
    });

    refs.minimap?.addEventListener('pointerdown', (event) => {
      const map = state.minimapMap;
      if (!map) return;
      event.preventDefault();
      const rect = refs.minimapCanvas.getBoundingClientRect();
      const dpr = state.minimapDpr || 1;
      const scaleX = refs.minimapCanvas.width / dpr / rect.width;
      const scaleY = refs.minimapCanvas.height / dpr / rect.height;
      const px = (event.clientX - rect.left) * scaleX;
      const py = (event.clientY - rect.top) * scaleY;
      const worldX = (px - map.offsetX) / map.scale;
      const worldY = (py - map.offsetY) / map.scale;
      state.panX = refs.canvas.clientWidth / 2 - worldX * state.zoom;
      state.panY = refs.canvas.clientHeight / 2 - worldY * state.zoom;
      applyTransform();
    });

    refs.canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) {
          zoomAt(state.zoom * (event.deltaY > 0 ? 0.9 : 1.1), event.clientX, event.clientY);
        } else {
          zoomAt(state.zoom * (event.deltaY > 0 ? 0.92 : 1.08), event.clientX, event.clientY);
        }
      },
      { passive: false }
    );

    refs.edges.addEventListener('click', (event) => {
      const group = event.target.closest('.edge-group');
      if (!group) return;
      const edge = state.edgeIndex.get(group.dataset.edgeId);
      if (!edge) return;
      const sourceFunction = collapsedFunctionOfNode(edge.item.id);
      if (sourceFunction) {
        selectFunction(sourceFunction.id, { light: true });
        return;
      }
      if (edge.link.choiceId) selectChoice(edge.item.id, edge.link.choiceId);
      else selectNode(edge.item.id, { light: true });
    });

    refs.edges.addEventListener('dblclick', (event) => {
      const group = event.target.closest('.edge-group');
      if (!group) return;
      event.preventDefault();
      addWaypointToEdge(group.dataset.edgeId, event.clientX, event.clientY);
    });

    refs.edgesOverlay.addEventListener('pointerdown', (event) => {
      const pin = event.target.closest('.waypoint-pin');
      if (!pin) return;
      event.preventDefault();
      event.stopPropagation();
      startWaypointDrag(pin, event);
    });

    refs.edgesOverlay.addEventListener('dblclick', (event) => {
      const pin = event.target.closest('.waypoint-pin');
      if (!pin) return;
      event.preventDefault();
      removeWaypoint(pin.dataset.edgeId, Number(pin.dataset.waypointIndex));
    });
  }

  function startNodeDrag(event) {
    const ids = state.selectedNodeIds.length
      ? state.selectedNodeIds.slice()
      : state.selectedNodeId
        ? [state.selectedNodeId]
        : [];
    if (!ids.length) return;
    const positions = new Map();
    for (const id of ids) {
      const item = U.nodeById(state.project, id);
      if (!item) continue;
      const position = nodePosition(item);
      const offset = state.treeOffsets.get(id) || { x: 0, y: 0 };
      positions.set(id, { x: position.x, y: position.y, offsetX: offset.x, offsetY: offset.y });
    }
    if (!positions.size) return;
    pushHistory();
    state.drag = {
      kind: 'nodes',
      ids,
      positions,
      startX: event.clientX,
      startY: event.clientY,
      tree: state.viewMode === 'tree',
      moved: false,
    };
    event.preventDefault();
  }

  function startFunctionDrag(fn, event) {
    const positions = new Map();
    for (const id of fn.members) {
      const item = U.nodeById(state.project, id);
      if (!item) continue;
      const position = nodePosition(item);
      const offset = state.treeOffsets.get(id) || { x: 0, y: 0 };
      positions.set(id, { x: position.x, y: position.y, offsetX: offset.x, offsetY: offset.y });
    }
    pushHistory();
    state.drag = {
      kind: 'function',
      functionId: fn.id,
      ids: fn.members.slice(),
      positions,
      fnX: Number(fn.x) || 0,
      fnY: Number(fn.y) || 0,
      startX: event.clientX,
      startY: event.clientY,
      tree: state.viewMode === 'tree',
      moved: false,
    };
    event.preventDefault();
  }

  function updateFunctionFrames() {
    $$('.function-frame', refs.nodesLayer).forEach((el) => {
      const fn = functionById(el.dataset.functionFrame);
      if (!fn || fn.collapsed) return;
      const bounds = functionBounds(fn);
      el.style.left = `${bounds.x - 18}px`;
      el.style.top = `${bounds.y - 40}px`;
      el.style.width = `${bounds.width + 36}px`;
      el.style.height = `${bounds.height + 58}px`;
    });
  }

  function startMarquee(event) {
    const rect = refs.canvas.getBoundingClientRect();
    const div = document.createElement('div');
    div.className = 'selection-marquee';
    refs.canvas.appendChild(div);
    state.marquee = {
      x0: event.clientX - rect.left,
      y0: event.clientY - rect.top,
      x1: event.clientX - rect.left,
      y1: event.clientY - rect.top,
      rect,
      div,
      additive: event.shiftKey || event.ctrlKey || event.metaKey,
      moved: false,
    };
    updateMarquee(event);
  }

  function marqueeGeometry(marquee) {
    const left = Math.min(marquee.x0, marquee.x1);
    const top = Math.min(marquee.y0, marquee.y1);
    return {
      left,
      top,
      width: Math.abs(marquee.x1 - marquee.x0),
      height: Math.abs(marquee.y1 - marquee.y0),
    };
  }

  function updateMarquee(event) {
    const marquee = state.marquee;
    if (!marquee) return;
    marquee.x1 = event.clientX - marquee.rect.left;
    marquee.y1 = event.clientY - marquee.rect.top;
    if (Math.abs(marquee.x1 - marquee.x0) > 3 || Math.abs(marquee.y1 - marquee.y0) > 3) {
      marquee.moved = true;
    }
    const geometry = marqueeGeometry(marquee);
    marquee.div.style.left = `${geometry.left}px`;
    marquee.div.style.top = `${geometry.top}px`;
    marquee.div.style.width = `${geometry.width}px`;
    marquee.div.style.height = `${geometry.height}px`;
  }

  function finishMarquee() {
    const marquee = state.marquee;
    if (!marquee) return;
    const geometry = marqueeGeometry(marquee);
    marquee.div.remove();
    state.marquee = null;
    const canvasRect = refs.canvas.getBoundingClientRect();
    const box = {
      left: canvasRect.left + geometry.left,
      top: canvasRect.top + geometry.top,
      right: canvasRect.left + geometry.left + geometry.width,
      bottom: canvasRect.top + geometry.top + geometry.height,
    };
    const picked = [];
    $$('.node', refs.nodesLayer).forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (
        rect.right >= box.left &&
        rect.left <= box.right &&
        rect.bottom >= box.top &&
        rect.top <= box.bottom
      ) {
        picked.push(el.dataset.nodeId);
      }
    });
    if (geometry.width < 3 && geometry.height < 3) {
      if (marquee.additive) renderAll();
      else clearSelection();
      return;
    }
    const ids = marquee.additive
      ? Array.from(new Set([...state.selectedNodeIds, ...picked]))
      : picked;
    state.selectedNodeIds = ids;
    state.selectedNodeId = ids[ids.length - 1] || null;
    state.selectedFunctionId = null;
    state.selectedChoiceId = null;
    state.suppressClick = true;
    setTimeout(() => {
      state.suppressClick = false;
    }, 0);
    renderAll();
  }

  function addWaypointToEdge(edgeId, clientX, clientY) {
    const edge = state.edgeIndex.get(edgeId);
    if (!edge) return;
    const point = screenToWorld(clientX, clientY);
    let insertAt = 1;
    let best = Infinity;
    for (let index = 1; index < edge.points.length; index += 1) {
      const projection = closestPointOnSegment(point, edge.points[index - 1], edge.points[index]);
      if (projection.distance < best) {
        best = projection.distance;
        insertAt = index;
      }
    }
    pushHistory();
    edge.link.waypoints.splice(insertAt - 1, 0, {
      x: Math.round(point.x),
      y: Math.round(point.y),
    });
    setDirty(true);
    renderEdges();
    pushHistory();
    toast('Промежуточный пин добавлен. Потяните его, чтобы выровнять линию.');
  }

  function closestPointOnSegment(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) {
      return { x: a.x, y: a.y, distance: Math.hypot(point.x - a.x, point.y - a.y) };
    }
    const t = U.clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared, 0, 1);
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    return { x, y, distance: Math.hypot(point.x - x, point.y - y) };
  }

  function startWaypointDrag(pin, event) {
    const edge = state.edgeIndex.get(pin.dataset.edgeId);
    if (!edge) return;
    pushHistory();
    state.waypointDrag = {
      edgeId: pin.dataset.edgeId,
      index: Number(pin.dataset.waypointIndex),
      moved: false,
    };
    $$('.waypoint-pin.dragging', refs.edgesOverlay).forEach((el) => el.classList.remove('dragging'));
    pin.classList.add('dragging');
    event.preventDefault();
  }

  function moveWaypointDrag(event) {
    const drag = state.waypointDrag;
    if (!drag) return;
    const edge = state.edgeIndex.get(drag.edgeId);
    const waypoint = edge?.link.waypoints[drag.index];
    if (!edge || !waypoint) return;
    const point = screenToWorld(event.clientX, event.clientY);
    waypoint.x = Math.round(point.x);
    waypoint.y = Math.round(point.y);
    drag.moved = true;
    scheduleEdges();
  }

  function finishWaypointDrag() {
    const drag = state.waypointDrag;
    state.waypointDrag = null;
    if (drag?.moved) {
      setDirty(true);
      pushHistory();
    }
    scheduleEdges();
  }

  function removeWaypoint(edgeId, index) {
    const edge = state.edgeIndex.get(edgeId);
    if (!edge) return;
    pushHistory();
    edge.link.waypoints.splice(index, 1);
    setDirty(true);
    renderEdges();
    pushHistory();
  }

  function toggleFunctionCollapsed(id) {
    const fn = functionById(id);
    if (!fn) return;
    pushHistory();
    fn.collapsed = !fn.collapsed;
    setDirty(true);
    renderAll();
    pushHistory();
    toast(fn.collapsed ? 'Функция свёрнута' : 'Функция развёрнута');
  }

  function createFunction(memberIds, pointer) {
    if (state.functionViewId) {
      toast('Вернитесь в граф, чтобы создать новую функцию', 'error');
      return null;
    }
    pushHistory();
    const ids = Array.from(new Set((memberIds || []).filter((id) => U.nodeById(state.project, id))));
    for (const fn of state.project.functions || []) {
      fn.members = fn.members.filter((id) => !ids.includes(id));
    }
    let x = 0;
    let y = 0;
    if (ids.length) {
      const positions = ids.map((id) => nodePosition(U.nodeById(state.project, id)));
      x = Math.min(...positions.map((position) => position.x));
      y = Math.min(...positions.map((position) => position.y));
    } else if (pointer) {
      const world = screenToWorld(pointer.clientX, pointer.clientY);
      x = Math.round(world.x - 160);
      y = Math.round(world.y - 60);
    } else {
      x = Math.round(-state.panX / state.zoom + 200);
      y = Math.round(-state.panY / state.zoom + 200);
    }
    const autoPorts = autoFunctionDefinitions(ids);
    const fn = {
      id: U.uid('func'),
      title: `Функция ${(state.project.functions || []).length + 1}`,
      description: '',
      color: 'green',
      collapsed: true,
      members: ids,
      inputs: autoPorts.inputs,
      outputs: autoPorts.outputs,
      x,
      y,
    };
    state.project.functions.push(fn);
    state.selectedFunctionId = fn.id;
    state.selectedNodeId = null;
    state.selectedNodeIds = [];
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
    toast(ids.length ? 'Сцены обёрнуты в функцию' : 'Функция создана — добавьте в неё сцены');
    return fn;
  }

  function wrapSelectionInFunction() {
    if (state.functionViewId) {
      toast('Вернитесь в граф, чтобы обернуть выделение в новую функцию', 'error');
      return;
    }
    const ids = state.selectedNodeIds.slice();
    if (ids.length < 1) {
      toast('Выделите одну или несколько сцен', 'error');
      return;
    }
    createFunction(ids);
  }

  function deleteFunction(id, keepMembers) {
    const fn = functionById(id);
    if (!fn) return;
    if (!confirm(`Удалить функцию «${fn.title}»?`)) return;
    pushHistory();
    state.project.functions = state.project.functions.filter((item) => item.id !== id);
    if (state.functionViewId === id) state.functionViewId = null;
    state.selectedFunctionId = null;
    if (keepMembers) {
      state.selectedNodeIds = fn.members.slice(0, 1);
      state.selectedNodeId = fn.members[0] || null;
    }
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function startLink(id) {
    state.pendingLink = id;
    renderCanvas();
    toast('Выберите вход другой сцены или нажмите Esc', '');
  }

  function beginLinkDrag(portEl, event) {
    const sourceId = portEl.dataset.nodeId || portEl.dataset.sourceNode;
    const source = U.nodeById(state.project, sourceId);
    if (!source) return;
    const outKey = portEl.dataset.outKey || '';
    const choiceId = outKey.startsWith('choice:') ? outKey.slice('choice:'.length) : '';
    const from = portPoint(portEl);
    if (!from) return;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'edge-line edge-temp');
    path.setAttribute('stroke', 'rgba(216, 172, 99, .85)');
    path.setAttribute('stroke-dasharray', '7 5');
    refs.edges.appendChild(path);
    state.linkDrag = {
      sourceId,
      outKey,
      choiceId,
      source,
      from,
      path,
      moved: false,
    };
    portEl.classList.add('pending');
    refs.canvas.classList.add('linking');
    updateLinkDrag(event);
  }

  function updateLinkDrag(event) {
    const drag = state.linkDrag;
    if (!drag) return;
    const point = screenToWorld(event.clientX, event.clientY);
    const dx = Math.abs(point.x - drag.from.x);
    const dy = Math.abs(point.y - drag.from.y);
    if (dx > 4 || dy > 4) drag.moved = true;
    drag.path.setAttribute('d', curve(drag.from, point));
  }

  function finishLinkDrag(event) {
    const drag = state.linkDrag;
    if (!drag) return;
    drag.path.remove();
    $$('.port.pending, .tree-port.pending, .fport.pending', refs.nodesLayer).forEach((el) => el.classList.remove('pending'));
    refs.canvas.classList.remove('linking');
    state.linkDrag = null;
    if (!drag.moved) return;

    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const functionInput = hit?.closest('.fport.in');
    if (functionInput) {
      const targetId = functionInput.dataset.targetNode;
      const targetPort = functionInput.dataset.targetPort || 'in';
      const targetNode = U.nodeById(state.project, targetId);
      if (!targetNode || targetNode.isStart) {
        toast('Стартовая сцена не принимает входящие связи', 'error');
        return;
      }
      if (!targetId || targetId === drag.sourceId) {
        if (targetId === drag.sourceId) toast('Сцена не может ссылаться на себя', 'error');
        return;
      }
      connectDraggedLink(drag, targetId, targetPort);
      return;
    }
    const targetNodeEl = hit?.closest('.node');
    if (targetNodeEl) {
      const target = U.nodeById(state.project, targetNodeEl.dataset.nodeId);
      if (!target || target.id === drag.sourceId) {
        if (!drag.moved) return;
        if (target?.id === drag.sourceId) toast('Сцена не может ссылаться на себя', 'error');
        return;
      }
      if (target.isStart) {
        toast('Стартовая сцена не принимает входящие связи', 'error');
        return;
      }
      const portEl = hit.closest('.port.in, .tree-port.in');
      const portId = portEl?.dataset.portId || target.inputs[0].id;
      connectDraggedLink(drag, target.id, portId);
      return;
    }
    const fnBody = hit?.closest('.function-node');
    if (fnBody) {
      const firstInput = $('.fport.in', fnBody);
      if (!firstInput) {
        toast('У этой функции нет входов. Разверните её и настройте связи.', 'error');
        return;
      }
      const targetId = firstInput.dataset.targetNode;
      if (!targetId || targetId === drag.sourceId) return;
      connectDraggedLink(drag, targetId, firstInput.dataset.targetPort || 'in');
      return;
    }

    const canvasRect = refs.canvas.getBoundingClientRect();
    if (
      event.clientX < canvasRect.left ||
      event.clientX > canvasRect.right ||
      event.clientY < canvasRect.top ||
      event.clientY > canvasRect.bottom
    ) {
      return;
    }
    const world = screenToWorld(event.clientX, event.clientY);
    showLinkMenu(drag, event, world);
  }

  function connectDraggedLink(drag, targetId, targetPort) {
    pushHistory();
    const target = U.nodeById(state.project, targetId);
    if (!target || target.isStart) {
      toast('Стартовая сцена не принимает входящие связи', 'error');
      return;
    }
    const portId = target.inputs.some((input) => input.id === targetPort)
      ? targetPort
      : target.inputs[0]?.id || 'in';
    let selectedChoice = null;
    if (drag.outKey && drag.outKey !== '') {
      if (!setOutTarget(drag.source, drag.outKey, targetId, portId)) return;
      if (drag.outKey.startsWith('choice:')) selectedChoice = drag.outKey.slice('choice:'.length);
    } else if (drag.choiceId) {
      const choice = drag.source.choices.find((c) => c.id === drag.choiceId);
      if (!choice) return;
      choice.target = targetId;
      choice.targetPort = portId;
      selectedChoice = choice.id;
    } else {
      const choice = U.normalizeChoice({
        label: 'Новый выбор',
        target: targetId,
        targetPort: portId,
      });
      drag.source.choices.push(choice);
      selectedChoice = choice.id;
    }
    state.selectedNodeId = drag.sourceId;
    state.selectedNodeIds = [drag.sourceId];
    state.selectedFunctionId = null;
    state.selectedChoiceId = selectedChoice;
    const sourceFunction = collapsedFunctionOfNode(drag.sourceId);
    if (sourceFunction) {
      state.selectedFunctionId = sourceFunction.id;
      state.selectedNodeId = null;
      state.selectedNodeIds = [];
      state.selectedChoiceId = null;
    }
    setDirty(true);
    renderAll();
    pushHistory();
    if (!selectedChoice) return;
    requestAnimationFrame(() => {
      const el = $(`[data-choice-editor="${cssEscape(state.selectedChoiceId || '')}"]`, refs.inspector);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  function setOutTarget(source, outKey, targetId, targetPort) {
    if (!source) return false;
    if (outKey === 'multi') {
      source.multiTarget = targetId;
      source.multiTargetPort = targetPort;
      return true;
    }
    if (outKey === 'next' || outKey === 'seq:after') {
      source.next = targetId;
      source.nextPort = targetPort;
      return true;
    }
    if (outKey === 'if:true') {
      source.ifTrue = targetId;
      source.ifTruePort = targetPort;
      return true;
    }
    if (outKey === 'if:false') {
      source.ifFalse = targetId;
      source.ifFalsePort = targetPort;
      return true;
    }
    if (outKey.startsWith('seq:')) {
      const outputId = outKey.slice('seq:'.length);
      const output = (source.outputs || []).find((item) => item.id === outputId);
      if (!output) return false;
      output.target = targetId;
      output.targetPort = targetPort;
      return true;
    }
    if (outKey.startsWith('choice:')) {
      const choice = source.choices.find((item) => item.id === outKey.slice('choice:'.length));
      if (!choice) return false;
      choice.target = targetId;
      choice.targetPort = targetPort;
      return true;
    }
    return false;
  }

  function showLinkMenu(drag, event, world) {
    closeLinkMenu();
    const menu = document.createElement('div');
    menu.className = 'link-menu';
    const left = Math.max(8, Math.min(innerWidth - 220, event.clientX + 10));
    const top = Math.max(8, Math.min(innerHeight - 230, event.clientY + 10));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.innerHTML = `
      <div class="link-menu-title">Что создать?</div>
      <button data-link-create="scene"><b>Сцена</b><span>Обычная сцена с текстом</span></button>
      <button data-link-create="text"><b>Текстовый блок</b><span>Текст и выход-продолжение</span></button>
      <button data-link-create="multi"><b>Мультивыбор</b><span>Сцена с несколькими вариантами</span></button>
      <button data-link-create="end"><b>Финал</b><span>Завершение ветки</span></button>
      <button data-link-create="event"><b>Событие</b><span>Собственная Ink-схема</span></button>
      <button data-link-create="if"><b>Ветвление if</b><span>Выходы true/false</span></button>
      <button data-link-create="sequencer"><b>Секвенсер</b><span>Выходы по очереди</span></button>
      <button class="muted" data-link-cancel><b>Ничего</b><span>Сбросить связь</span></button>`;
    document.body.appendChild(menu);
    state.linkMenu = { drag, world, menu };
    const close = (event2) => {
      if (event2 && menu.contains(event2.target)) return;
      closeLinkMenu();
    };
    setTimeout(() => {
      document.addEventListener('pointerdown', close, { once: true });
    }, 0);
    menu.addEventListener('click', (menuEvent) => {
      const create = menuEvent.target.closest('[data-link-create]');
      if (create) {
        const kind = create.dataset.linkCreate;
        closeLinkMenu();
        createNodeFromLink(drag, world, kind);
        return;
      }
      if (menuEvent.target.closest('[data-link-cancel]')) {
        closeLinkMenu();
        toast('Связь сброшена');
      }
    });
  }

  function closeLinkMenu() {
    if (state.linkMenu?.menu) state.linkMenu.menu.remove();
    state.linkMenu = null;
  }

  function showContextMenu(x, y, title, items) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'link-menu context-menu';
    menu.style.left = `${Math.max(8, Math.min(innerWidth - 225, x + 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(innerHeight - 40 - items.length * 45, y + 8))}px`;
    menu.innerHTML = `<div class="link-menu-title">${U.escapeHtml(title)}</div>`;
    items.forEach((item, index) => {
      const button = document.createElement('button');
      if (item.danger) button.classList.add('muted');
      button.dataset.contextIndex = String(index);
      button.innerHTML = `<b>${U.escapeHtml(item.label)}</b><span>${U.escapeHtml(item.hint || '')}</span>`;
      menu.appendChild(button);
    });
    document.body.appendChild(menu);
    state.contextMenu = { menu, items };
    const close = (event) => {
      if (event && menu.contains(event.target)) return;
      closeContextMenu();
    };
    setTimeout(() => document.addEventListener('pointerdown', close, { once: true }), 0);
    menu.addEventListener('click', (menuEvent) => {
      const button = menuEvent.target.closest('[data-context-index]');
      if (!button) return;
      const item = items[Number(button.dataset.contextIndex)];
      closeContextMenu();
      item?.action();
    });
  }

  function closeContextMenu() {
    if (state.contextMenu?.menu) state.contextMenu.menu.remove();
    state.contextMenu = null;
  }

  function addInputToNode(item) {
    if (!item) return;
    if (item.isStart) {
      toast('У стартовой сцены не может быть входов', 'error');
      return;
    }
    pushHistory();
    let id = 'input';
    let index = 2;
    while (item.inputs.some((input) => input.id === id)) id = `input_${index++}`;
    item.inputs.push({
      id,
      name: `Вход ${item.inputs.length + 1}`,
      conditions: [],
      conditionMode: 'all',
    });
    setDirty(true);
    renderAll();
    pushHistory();
    toast('Вход добавлен');
  }

  function createNodeFromLink(drag, point, kind) {
    pushHistory();
    const item = nodeTemplate(kind, {
      x: Math.round(point.x - 152),
      y: Math.round(point.y - 80),
    });
    state.project.nodes.push(item);
    if (state.functionViewId) {
      const view = functionById(state.functionViewId);
      if (view && !view.members.includes(item.id)) view.members.push(item.id);
    }
    if (drag.outKey) {
      setOutTarget(drag.source, drag.outKey, item.id, item.inputs[0].id);
    } else if (drag.choiceId) {
      const choice = drag.source.choices.find((c) => c.id === drag.choiceId);
      if (choice) {
        choice.target = item.id;
        choice.targetPort = item.inputs[0].id;
      }
    } else {
      drag.source.choices.push(
        U.normalizeChoice({
          label: 'Новый выбор',
          target: item.id,
          targetPort: item.inputs[0].id,
        })
      );
    }
    state.selectedNodeId = item.id;
    state.selectedNodeIds = [item.id];
    state.selectedFunctionId = null;
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
    centerNode(item.id);
    toast('Сцена создана из пина', 'success');
  }

  function nodeTemplate(kind, extra) {
    const data = extra || {};
    const templates = {
      scene: {
        title: 'Новая сцена',
        text: 'Новая сцена. Добавьте текст и выборы.',
        color: 'gold',
      },
      text: {
        title: 'Новый текстовый блок',
        text: 'Текст без выборов. Игрок читает и идёт дальше по выходу.',
        color: 'blue',
      },
      multi: {
        title: 'Новый мультивыбор',
        text: 'Новый мультивыбор. Добавьте текст и варианты.',
        color: 'violet',
        multiPrompt: 'Выберите всё, что хотите сделать:',
      },
      end: {
        title: 'Новый финал',
        text: 'Здесь история заканчивается.',
        color: 'red',
      },
      event: {
        title: 'Новое событие',
        text: 'Событие срабатывает и передаёт управление дальше.',
        color: 'green',
        event: {
          name: nextEventName(),
          payload: '',
          once: false,
          effects: [],
        },
      },
      if: {
        title: 'Новое ветвление',
        text: '',
        color: 'blue',
        conditions: [],
      },
      sequencer: {
        title: 'Новый секвенсер',
        text: '',
        color: 'gold',
        outputs: [
          {
            id: U.uid('out'),
            name: 'Выход 1',
            target: '',
            targetPort: 'in',
            waypoints: [],
          },
        ],
      },
    };
    const template = templates[kind] || templates.scene;
    return U.normalizeNode({
      ...template,
      ...data,
      kind,
      event: {
        ...(template.event || {}),
        ...(data.event || {}),
      },
    });
  }

  function nextEventName() {
    const used = new Set(
      state.project.nodes
        .filter((item) => U.nodeKind(item) === 'event')
        .map((item) => item.event.name)
    );
    let index = 1;
    let name = `event_${index}`;
    while (used.has(name)) name = `event_${++index}`;
    return name;
  }

  function screenToWorld(clientX, clientY) {
    const rect = refs.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.panX) / state.zoom,
      y: (clientY - rect.top - state.panY) / state.zoom,
    };
  }

  function completeLink(targetId) {
    const sourceId = state.pendingLink;
    if (!sourceId) return;
    const source = U.nodeById(state.project, sourceId);
    const target = U.nodeById(state.project, targetId);
    if (!source || !target) return;
    if (source.id === target.id) {
      toast('Сцена не может ссылаться на себя в этом режиме', 'error');
      return;
    }
    pushHistory();
    if (source.multiSelect) {
      source.multiTarget = target.id;
    } else {
      source.choices.push(
        U.normalizeChoice({
          label: 'Новый выбор',
          target: target.id,
          lock: 'none',
        })
      );
      state.selectedChoiceId = source.choices[source.choices.length - 1].id;
    }
    state.pendingLink = null;
    setDirty(true);
    renderAll();
    pushHistory();
    toast(source.multiSelect ? 'Общий переход мультивыбора создан' : 'Связь создана');
  }

  function cssEscape(value) {
    return String(value).replace(/(["\\])/g, '\\$1');
  }

  // --------------------------------------------------------------- left panel

  function renderLeft() {
    renderStatus();
    $$('.panel-tab', refs.panelTabs).forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.tab === state.panel);
    });
    if (state.panel === 'nodes') renderNodesPanel();
    else if (state.panel === 'assets') renderAssetsPanel();
    else if (state.panel === 'variables') renderVariablesPanel();
    else if (state.panel === 'characters') renderCharactersPanel();
    else if (state.panel === 'achievements') renderAchievementsPanel();
    else renderIssuesPanel();
  }

  function renderNodesPanel() {
    refs.leftContent.innerHTML = `
      <div class="section-title">Сцены <span>${state.project.nodes.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="add-scene">＋ Сцена</button>
        <button class="btn small" data-action="add-text">＋ Текст</button>
        <button class="btn small" data-action="add-multi">＋ Мультивыбор</button>
        <button class="btn small" data-action="add-end">＋ Финал</button>
      </div>
      <div class="import-row">
        <button class="btn small" data-action="add-event">＋ Событие</button>
        <button class="btn small" data-action="add-if">＋ If</button>
        <button class="btn small" data-action="add-sequencer">＋ Секвенсер</button>
      </div>
      ${
        (state.project.functions || []).length
          ? `<div class="section-title" style="margin-top:16px">Функции <span>${state.project.functions.length}</span></div>
            <div class="functions-list">
              ${state.project.functions
                .map(
                  (fn) => `
                <div class="side-node function-side ${state.selectedFunctionId === fn.id ? 'active' : ''}" data-function-id="${U.escapeHtml(fn.id)}">
                  <div class="side-node-head">
                    <span class="side-node-dot function"></span>
                    <b>ƒ ${U.escapeHtml(fn.title)}</b>
                    <span class="badge green">${fn.collapsed ? 'свёрнута' : 'открыта'}</span>
                  </div>
                  <div class="side-node-meta">${fn.members.length} ${plural(fn.members.length, 'сцена', 'сцены', 'сцен')}</div>
                </div>`
                )
                .join('')}
            </div>`
          : ''
      }
      <div class="nodes-list">
        ${state.project.nodes
          .map(
            (item) => `
          <div class="side-node ${state.selectedNodeId === item.id ? 'active' : ''}" data-node-id="${U.escapeHtml(item.id)}">
            <div class="side-node-head">
              <span class="side-node-dot ${item.isStart ? 'start' : item.multiSelect ? 'multi' : item.isEnd ? 'end' : ''}"></span>
              <b>${U.escapeHtml(item.title)}</b>
              ${item.isStart ? '<span class="badge gold">start</span>' : ''}
              ${item.multiSelect ? '<span class="badge violet">multi</span>' : ''}
              ${item.isEnd ? '<span class="badge red">end</span>' : ''}
              ${U.nodeKind(item) === 'event' ? '<span class="badge green">event</span>' : ''}
              ${U.nodeKind(item) === 'if' ? '<span class="badge blue">if</span>' : ''}
              ${U.nodeKind(item) === 'sequencer' ? '<span class="badge">seq</span>' : ''}
              ${U.nodeKind(item) === 'text' ? '<span class="badge">text</span>' : ''}
            </div>
            <div class="side-node-id">${U.escapeHtml(item.id)}</div>
            <div class="side-node-meta">${U.nodeOutLinks(item).filter((link) => !!link.target).length} ${plural(U.nodeOutLinks(item).filter((link) => !!link.target).length, 'выход', 'выхода', 'выходов')} · ${item.chapter || 'без главы'}</div>
          </div>`
          )
          .join('') || '<div class="empty-note">Пока нет сцен. Добавьте первую.</div>'}
      </div>`;
  }

  function renderAssetsPanel() {
    const images = asset('image');
    const sounds = asset('audio');
    refs.leftContent.innerHTML = `
      <div class="section-title">Изображения <span>${images.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="import-image">＋ PNG / JPG</button>
      </div>
      ${images.length ? `<div class="assets-grid">${images.map(assetCardHtml).join('')}</div>` : '<div class="empty-note">Добавьте PNG или JPG. При импорте изображение конвертируется в PNG.</div>'}
      <div class="section-title" style="margin-top:20px">Звук <span>${sounds.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="import-audio">＋ MP3</button>
      </div>
      ${sounds.length ? `<div class="assets-grid">${sounds.map(assetCardHtml).join('')}</div>` : '<div class="empty-note">Добавьте MP3 для тега <code># music</code>.</div>'}
      <div class="empty-note" style="margin-top:16px">Клик по медиа привязывает его к выбранной сцене.</div>`;
  }

  function assetCardHtml(item) {
    return `
      <div class="asset-card" data-asset-id="${U.escapeHtml(item.id)}" title="${U.escapeHtml(item.name)}">
        <button class="asset-remove" data-remove-asset="${U.escapeHtml(item.id)}" title="Удалить">×</button>
        <div class="asset-preview">
          ${item.kind === 'image' ? `<img src="${item.dataUrl}" alt="" />` : `<span>♪</span>`}
        </div>
        <div class="asset-meta">
          <div class="asset-name">${U.escapeHtml(item.name)}</div>
          <div class="asset-kind">${item.kind === 'image' ? 'image' : 'audio'}</div>
        </div>
      </div>`;
  }

  function renderVariablesPanel() {
    refs.leftContent.innerHTML = `
      <div class="section-title">Переменные <span>${state.project.variables.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="add-variable">＋ Переменная</button>
      </div>
      ${state.project.variables
        .map(
          (v) => `
        <div class="var-row" data-variable="${U.escapeHtml(v.name)}">
          <div class="var-row-top">
            <input class="var-name" data-var-field="name" value="${U.escapeHtml(v.name)}" />
            <button class="tiny-btn" data-action="delete-variable" data-variable="${U.escapeHtml(v.name)}" title="Удалить">×</button>
          </div>
          <div class="var-grid">
            <input data-var-field="initial" type="number" value="${v.initial}" title="Начальное значение" />
            <input data-var-field="min" type="number" value="${v.min}" title="Минимум" />
            <input data-var-field="max" type="number" value="${v.max}" title="Максимум" />
          </div>
          <input class="var-desc" data-var-field="description" value="${U.escapeHtml(v.description || '')}" placeholder="Описание" />
        </div>`
        )
        .join('')}
      <div class="empty-note" style="margin-top:12px">Имена переменных — латиница, цифры и _. Они же используются в условиях и эффектах.</div>`;
  }

  function renderCharactersPanel() {
    const characters = state.project.characters || [];
    refs.leftContent.innerHTML = `
      <div class="section-title">Персонажи <span>${characters.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="add-character">＋ Персонаж</button>
      </div>
      ${characters
        .map(
          (character) => `
        <div class="character-row" data-character-id="${U.escapeHtml(character.id)}">
          <button class="character-avatar" data-character-avatar="${U.escapeHtml(character.id)}" title="Загрузить аватарку">
            ${character.avatar ? `<img src="${U.escapeHtml(character.avatar)}" alt="" />` : `<span>${U.escapeHtml((character.name || '?').charAt(0).toUpperCase())}</span>`}
          </button>
          ${character.avatar ? `<button class="character-avatar-clear" data-character-avatar-clear="${U.escapeHtml(character.id)}" title="Удалить аватарку">×</button>` : ''}
          <input data-character-field="name" value="${U.escapeHtml(character.name)}" aria-label="Имя персонажа" />
          <button class="tiny-btn" data-action="delete-character" data-character-id="${U.escapeHtml(character.id)}" title="Удалить персонажа">×</button>
        </div>`
        )
        .join('') || '<div class="empty-note">Персонажей пока нет. Добавьте первого — он появится в подсказках у реплик.</div>'}
      <div class="empty-note" style="margin-top:12px">Имя персонажа подставляется перед текстом реплики при экспорте в Ink. Реплики задаются в инспекторе сцены.</div>`;
  }

  function achievementIconMarkup(achievement, sizeClass) {
    if (achievement?.icon) {
      return `<img src="${U.escapeHtml(achievement.icon)}" alt="" />`;
    }
    return `<span class="${sizeClass || ''}">🏆</span>`;
  }

  function achievementTargetOptions(achievement) {
    const type = achievement.type === 'ending' ? 'ending' : 'node';
    const nodes = state.project.nodes.filter((item) => {
      if (!U.nodeHasPage(item)) return false;
      return type === 'ending' ? U.nodeKind(item) === 'end' : true;
    });
    return `<option value="">— не выбрано —</option>${nodes
      .map(
        (item) =>
          `<option value="${U.escapeHtml(item.id)}" ${achievement.targetNodeId === item.id ? 'selected' : ''}>${U.escapeHtml(item.title)} (${U.escapeHtml(item.id)})</option>`
      )
      .join('')}`;
  }

  function renderAchievementsPanel() {
    const achievements = state.project.achievements || [];
    refs.leftContent.innerHTML = `
      <div class="section-title">Достижения <span>${achievements.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="add-achievement">＋ Достижение</button>
      </div>
      ${
        achievements.length
          ? achievements
              .map(
                (achievement) => `
            <div class="achievement-row" data-achievement-id="${U.escapeHtml(achievement.id)}">
              <div class="achievement-row-head">
                <button class="achievement-icon" data-achievement-icon="${U.escapeHtml(achievement.id)}" title="Загрузить иконку">
                  ${achievementIconMarkup(achievement)}
                </button>
                ${
                  achievement.icon
                    ? `<button class="character-avatar-clear" data-achievement-icon-clear="${U.escapeHtml(achievement.id)}" title="Удалить иконку">×</button>`
                    : ''
                }
                <input data-achievement-field="title" value="${U.escapeHtml(achievement.title)}" aria-label="Название достижения" />
                <button class="tiny-btn" data-action="delete-achievement" data-achievement-id="${U.escapeHtml(achievement.id)}" title="Удалить достижение">×</button>
              </div>
              <textarea data-achievement-field="description" placeholder="За что выдаётся">${U.escapeHtml(achievement.description)}</textarea>
              <div class="achievement-trigger">
                <select data-achievement-field="type">
                  <option value="node" ${achievement.type !== 'ending' ? 'selected' : ''}>за достижение сцены</option>
                  <option value="ending" ${achievement.type === 'ending' ? 'selected' : ''}>за завершение ветки</option>
                </select>
                <select data-achievement-field="targetNodeId">${achievementTargetOptions(achievement)}</select>
              </div>
              <input class="achievement-steam" data-achievement-field="steamApi" value="${U.escapeHtml(achievement.steamApi || '')}" placeholder="Steam API Name (необязательно, по умолчанию id)" />
            </div>`
              )
              .join('')
          : '<div class="empty-note">Достижений пока нет. Добавьте первое и привяжите его к сцене или финалу.</div>'
      }
      <div class="empty-note" style="margin-top:12px">В Ink достижение экспортируется тегом <code># achievement: id</code> на странице выбранной сцены. Игра сможет выдать его, когда игрок дойдёт до этой страницы.</div>`;
  }

  function renderIssuesPanel() {
    const validation = U.validateProject(state.project);
    const issues = [
      ...validation.errors.map((i) => ({ ...i, level: 'error' })),
      ...validation.warnings.map((i) => ({ ...i, level: 'warning' })),
    ];
    refs.leftContent.innerHTML = `
      <div class="section-title">Проверка <span>${issues.length}</span></div>
      ${
        issues.length
          ? issues
              .map(
                (issue) => `
          <div class="issue ${issue.level}" data-issue-node="${U.escapeHtml(issue.nodeId || '')}" data-issue-choice="${U.escapeHtml(issue.choiceId || '')}">
            <span>${issue.level === 'error' ? '!' : '△'}</span>
            <span>${U.escapeHtml(issue.text)}</span>
          </div>`
              )
              .join('')
          : '<div class="empty-note">Ошибок не найдено. Можно экспортировать.</div>'
      }
      <div class="empty-note" style="margin-top:14px">Экспорт блокируется, если есть ошибки. Предупреждения не мешают сборке.</div>`;
  }

  // ---------------------------------------------------------------- actions

  function addNode(kind, pointer) {
    pushHistory();
    const rect = refs.canvas.getBoundingClientRect();
    const localX = pointer ? pointer.clientX - rect.left : rect.width / 2;
    const localY = pointer ? pointer.clientY - rect.top : rect.height / 2;
    const x = Math.round((localX - state.panX) / state.zoom - 152);
    const y = Math.round((localY - state.panY) / state.zoom - 100);
    const item = nodeTemplate(kind, {
      x,
      y,
      isStart: state.project.nodes.length === 0,
    });
    state.project.nodes.push(item);
    if (state.functionViewId) {
      const view = functionById(state.functionViewId);
      if (view && !view.members.includes(item.id)) view.members.push(item.id);
    }
    state.selectedNodeId = item.id;
    state.selectedNodeIds = [item.id];
    state.selectedFunctionId = null;
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
    refs.inspector.scrollTop = 0;
    centerNode(item.id);
  }

  function addChoice() {
    const current = node();
    if (!current) return;
    const kind = U.nodeKind(current);
    if (kind !== 'scene' && kind !== 'multi') {
      toast('Выборы доступны только сцене и мультивыбору', 'error');
      return;
    }
    pushHistory();
    const choice = U.normalizeChoice({
      label: current.multiSelect ? 'Новый вариант' : 'Новый выбор',
      target: '',
      lock: 'none',
    });
    current.choices.push(choice);
    state.selectedChoiceId = choice.id;
    setDirty(true);
    renderAll();
    pushHistory();
    requestAnimationFrame(() => {
      const el = $(`[data-choice-editor="${cssEscape(choice.id)}"]`, refs.inspector);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  function deleteNode(id) {
    const item = U.nodeById(state.project, id);
    if (!item) return;
    if (!confirm(`Удалить сцену «${item.title}»?`)) return;
    pushHistory();
    state.project.nodes = state.project.nodes.filter((n) => n.id !== id);
    for (const other of state.project.nodes) {
      other.choices = other.choices.filter((choice) => choice.target !== id);
      if (other.multiTarget === id) other.multiTarget = '';
      if (other.next === id) other.next = '';
      if (other.ifTrue === id) other.ifTrue = '';
      if (other.ifFalse === id) other.ifFalse = '';
      for (const output of other.outputs || []) {
        if (output.target === id) output.target = '';
      }
    }
    for (const fn of state.project.functions || []) {
      fn.members = fn.members.filter((memberId) => memberId !== id);
      sanitizeFunctionPorts(fn);
    }
    if (state.project.nodes.length && !state.project.nodes.some((n) => n.isStart)) {
      state.project.nodes[0].isStart = true;
    }
    const view = state.functionViewId ? functionById(state.functionViewId) : null;
    if (view) {
      const member = view.members.map((memberId) => U.nodeById(state.project, memberId)).find(Boolean);
      state.selectedNodeIds = member ? [member.id] : [];
      state.selectedNodeId = member?.id || null;
      state.selectedFunctionId = member ? null : view.id;
    } else {
      state.selectedNodeIds = state.project.nodes[0] ? [state.project.nodes[0].id] : [];
      state.selectedNodeId = state.project.nodes[0]?.id || null;
      state.selectedFunctionId = null;
    }
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function setStart(id) {
    const target = U.nodeById(state.project, id);
    if (!target || U.nodeKind(target) === 'end') {
      toast('Финальный узел не может быть стартовым', 'error');
      return;
    }
    pushHistory();
    for (const item of state.project.nodes) item.isStart = item.id === id;
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function duplicateNode(id) {
    const item = U.nodeById(state.project, id);
    if (!item) return;
    pushHistory();
    const copy = U.normalizeNode({
      ...U.clone(item),
      id: U.uid('scene'),
      title: `${item.title} — копия`,
      x: item.x + 50,
      y: item.y + 50,
      isStart: false,
      choices: item.choices.map((c) => ({ ...U.clone(c), id: U.uid('choice') })),
      outputs: (item.outputs || []).map((output) => ({ ...U.clone(output), id: U.uid('out') })),
      event: {
        ...U.clone(item.event),
        name: uniqueEventName(item.event.name),
      },
    });
    state.project.nodes.push(copy);
    state.selectedNodeId = copy.id;
    state.selectedNodeIds = [copy.id];
    state.selectedFunctionId = null;
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function copyNode(id) {
    const item = U.nodeById(state.project, id);
    if (!item) return;
    state.clipboard = U.clone(item);
    toast('Сцена скопирована');
  }

  function pasteNode() {
    if (!state.clipboard) {
      toast('Буфер пуст', 'error');
      return;
    }
    pushHistory();
    const copy = U.normalizeNode({
      ...U.clone(state.clipboard),
      id: U.uid('scene'),
      title: `${state.clipboard.title} — копия`,
      x: Number(state.clipboard.x || 0) + 40,
      y: Number(state.clipboard.y || 0) + 40,
      isStart: false,
      choices: (state.clipboard.choices || []).map((choice) => ({
        ...U.clone(choice),
        id: U.uid('choice'),
      })),
      outputs: (state.clipboard.outputs || []).map((output) => ({
        ...U.clone(output),
        id: U.uid('out'),
      })),
      event: {
        ...U.clone(state.clipboard.event || {}),
        name: uniqueEventName(state.clipboard.event?.name || ''),
      },
    });
    state.project.nodes.push(copy);
    state.selectedNodeId = copy.id;
    state.selectedNodeIds = [copy.id];
    state.selectedFunctionId = null;
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
    toast('Сцена вставлена');
  }

  function uniqueEventName(base) {
    const source = U.safeId(base || 'event', 'event');
    const used = new Set(
      state.project.nodes
        .filter((item) => U.nodeKind(item) === 'event')
        .map((item) => item.event.name)
    );
    if (!used.has(source)) return source;
    let index = 2;
    let name = `${source}_${index}`;
    while (used.has(name)) name = `${source}_${++index}`;
    return name;
  }

  function action(name) {
    if (name === 'search') openSearch();
    else if (name === 'add-scene') addNode('scene');
    else if (name === 'add-text') addNode('text');
    else if (name === 'add-multi') addNode('multi');
    else if (name === 'add-end') addNode('end');
    else if (name === 'add-event') addNode('event');
    else if (name === 'add-if') addNode('if');
    else if (name === 'add-sequencer') addNode('sequencer');
    else if (name === 'add-function') createFunction([], null);
    else if (name === 'wrap-function') wrapSelectionInFunction();
    else if (name === 'new') newProject();
    else if (name === 'open') openProject();
    else if (name === 'save') saveProject(false);
    else if (name === 'save-as') saveProject(true);
    else if (name === 'export') exportProject();
    else if (name === 'playtest') openPlaytest();
    else if (name === 'import-image') importAsset('image');
    else if (name === 'import-audio') importAsset('audio');
    else if (name === 'add-variable') addVariable();
    else if (name === 'add-character') addCharacter();
    else if (name === 'add-achievement') addAchievement();
  }

  // ------------------------------------------------------------ history/save

  function newProject() {
    if (state.dirty && !confirm('Несохранённые изменения будут потеряны. Создать новый проект?')) return;
    setProject(U.emptyProject(), null);
    toast('Новый проект создан');
  }

  async function openProject() {
    if (state.dirty && !confirm('Несохранённые изменения будут потеряны. Открыть другой проект?')) return;
    if (window.desktop?.openProject) {
      const result = await window.desktop.openProject();
      if (!result) return;
      try {
        setProject(JSON.parse(result.data), result.path);
        toast('Проект открыт', 'success');
      } catch (error) {
        toast(`Не удалось открыть проект: ${error.message}`, 'error');
      }
    } else {
      refs.projectFile.click();
    }
  }

  async function saveProject(asNew) {
    const json = JSON.stringify(state.project, null, 2);
    if (window.desktop?.saveProject) {
      const result = await window.desktop.saveProject({
        json,
        title: state.project.title,
        path: asNew ? null : state.filePath,
      });
      if (!result) return;
      state.filePath = result.path;
      setDirty(false);
      scheduleAutosave();
      renderTitle();
      toast('Проект сохранён', 'success');
    } else {
      downloadJson(state.project, `${U.safeId(state.project.title, 'story')}.vstory`);
      setDirty(false);
      scheduleAutosave();
      toast('Проект скачан', 'success');
    }
  }

  function downloadJson(data, name) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function exportProject() {
    const result = U.buildInk(state.project);
    if (result.errors.length) {
      state.panel = 'issues';
      renderLeft();
      toast(`Экспорт остановлен: ${result.errors[0].text}`, 'error');
      return;
    }
    const payload = {
      ink: result.ink,
      projectJson: JSON.stringify(state.project, null, 2),
      achievements: U.buildAchievementsManifest(state.project),
      achievementIcons: (state.project.achievements || [])
        .filter((achievement) => achievement.icon)
        .map((achievement) => ({
          id: U.safeId(achievement.id, 'achievement'),
          dataUrl: achievement.icon,
        })),
      avatars: (state.project.characters || [])
        .filter((character) => character.avatar)
        .map((character) => ({
          id: U.safeId(character.id, 'character'),
          dataUrl: character.avatar,
        })),
      assets: (state.project.assets || []).map((a) => ({
        id: a.id,
        kind: a.kind,
        dataUrl: a.dataUrl,
      })),
    };
    if (window.desktop?.exportProject) {
      const exported = await window.desktop.exportProject(payload);
      if (!exported) return;
      toast(`Экспортировано в ${exported.path}`, 'success');
    } else {
      const blob = new Blob([result.ink], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'story.ink';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Ink скачан. Для ассетов используйте desktop-версию.', '');
    }
  }

  // ---------------------------------------------------------------- assets

  function importAsset(kind) {
    state.importKind = kind;
    refs.assetFile.accept = kind === 'image' ? 'image/png,image/jpeg,image/webp' : 'audio/mpeg';
    refs.assetFile.value = '';
    refs.assetFile.click();
  }

  function handleAvatarFile(file) {
    const character = (state.project.characters || []).find(
      (item) => item.id === state.avatarCharacterId
    );
    if (!file || !character) return;
    if (file.size > 12 * 1024 * 1024) {
      toast('Аватарка больше 12 МБ. Выберите изображение поменьше.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const size = 160;
        const side = Math.min(image.width, image.height);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size
        );
        pushHistory();
        character.avatar = canvas.toDataURL('image/png');
        state.avatarCharacterId = null;
        setDirty(true);
        renderAll();
        pushHistory();
        toast(`Аватарка «${character.name}» обновлена`, 'success');
      };
      image.onerror = () => toast('Не удалось прочитать аватарку', 'error');
      image.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    refs.avatarFile.value = '';
  }

  function handleAchievementIconFile(file) {
    const achievement = (state.project.achievements || []).find(
      (item) => item.id === state.achievementIconId
    );
    if (!file || !achievement) return;
    if (file.size > 12 * 1024 * 1024) {
      toast('Иконка больше 12 МБ. Выберите изображение поменьше.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const size = 96;
        const side = Math.min(image.width, image.height);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size
        );
        pushHistory();
        achievement.icon = canvas.toDataURL('image/png');
        state.achievementIconId = null;
        setDirty(true);
        renderAll();
        pushHistory();
        toast('Иконка достижения обновлена', 'success');
      };
      image.onerror = () => toast('Не удалось прочитать иконку', 'error');
      image.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    refs.achievementFile.value = '';
  }

  function handleAssetFile(file) {
    if (!file) return;
    if (file.size > 24 * 1024 * 1024) {
      toast('Файл больше 24 МБ. Для проекта лучше сжать ассет.', 'error');
      return;
    }
    const kind = state.importKind;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (kind === 'image') {
        const image = new Image();
        image.onload = () => {
          const max = 1800;
          const scale = Math.min(1, max / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          addAsset({
            name: file.name.replace(/\.[^.]+$/, ''),
            kind: 'image',
            mime: 'image/png',
            dataUrl: canvas.toDataURL('image/png'),
            size: file.size,
          });
        };
        image.onerror = () => toast('Не удалось прочитать изображение', 'error');
        image.src = dataUrl;
      } else {
        if (!/audio\/mpeg/.test(file.type) && !/\.mp3$/i.test(file.name)) {
          toast('Для экспорта в игру нужен MP3.', 'error');
          return;
        }
        addAsset({
          name: file.name.replace(/\.[^.]+$/, ''),
          kind: 'audio',
          mime: 'audio/mpeg',
          dataUrl,
          size: file.size,
        });
      }
    };
    reader.readAsDataURL(file);
  }

  function addAsset(data) {
    pushHistory();
    const item = {
      id: U.uid(data.kind === 'image' ? 'img' : 'snd'),
      name: data.name || 'asset',
      kind: data.kind,
      mime: data.mime,
      dataUrl: data.dataUrl,
      size: data.size || 0,
    };
    state.project.assets.push(item);
    const current = node();
    if (current) {
      if (item.kind === 'image') current.illustration = item.id;
      else current.music = item.id;
    }
    setDirty(true);
    renderAll();
    pushHistory();
    toast(`${item.kind === 'image' ? 'Изображение' : 'Звук'} добавлен${current ? ' и привязан к сцене' : ''}`, 'success');
  }

  function deleteAsset(id) {
    const item = U.assetById(state.project, id);
    if (!item || !confirm(`Удалить «${item.name}»?`)) return;
    pushHistory();
    state.project.assets = state.project.assets.filter((a) => a.id !== id);
    for (const current of state.project.nodes) {
      if (current.illustration === id) current.illustration = '';
      if (current.music === id) current.music = '';
    }
    setDirty(true);
    renderAll();
    pushHistory();
  }

  // ------------------------------------------------------------- variables

  function addVariable() {
    pushHistory();
    let name = 'new_var';
    let index = 2;
    while (state.project.variables.some((v) => v.name === name)) name = `new_var_${index++}`;
    state.project.variables.push({ name, initial: 0, min: 0, max: 10, description: '' });
    state.panel = 'variables';
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function deleteVariable(name) {
    if (!confirm(`Удалить переменную «${name}»?`)) return;
    pushHistory();
    state.project.variables = state.project.variables.filter((v) => v.name !== name);
    for (const current of state.project.nodes) {
      for (const input of current.inputs) {
        input.conditions = input.conditions.filter(
          (condition) => !(condition.type === 'variable' && condition.variable === name)
        );
      }
      current.conditions = (current.conditions || []).filter(
        (condition) => !(condition.type === 'variable' && condition.variable === name)
      );
      current.event.effects = current.event.effects.filter((effect) => effect.variable !== name);
      for (const choice of current.choices) {
        if (choice.costVar === name) choice.costVar = '';
        if (choice.needVar === name) choice.needVar = '';
        choice.conditions = choice.conditions.filter(
          (condition) => !(condition.type === 'variable' && condition.variable === name)
        );
        choice.effects = choice.effects.filter((e) => e.variable !== name);
      }
    }
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function renameVariable(oldName, newName) {
    const safe = U.safeId(newName, '');
    if (!safe || (safe !== oldName && state.project.variables.some((v) => v.name === safe))) {
      toast('Недопустимое или занятое имя переменной', 'error');
      renderLeft();
      return;
    }
    if (safe === oldName) return;
    pushHistory();
    const variable = state.project.variables.find((v) => v.name === oldName);
    if (!variable) return;
    variable.name = safe;
    for (const current of state.project.nodes) {
      for (const condition of current.conditions || []) {
        if (condition.type === 'variable' && condition.variable === oldName) condition.variable = safe;
        if (condition.type === 'expression' && condition.expression) {
          condition.expression = condition.expression.replace(
            new RegExp(`\\b${escapeRegExp(oldName)}\\b`, 'g'),
            safe
          );
        }
      }
      for (const effect of current.event.effects) {
        if (effect.variable === oldName) effect.variable = safe;
      }
      for (const choice of current.choices) {
        if (choice.costVar === oldName) choice.costVar = safe;
        if (choice.needVar === oldName) choice.needVar = safe;
        for (const effect of choice.effects) if (effect.variable === oldName) effect.variable = safe;
        if (choice.condition) {
          choice.condition = choice.condition.replace(
            new RegExp(`\\b${escapeRegExp(oldName)}\\b`, 'g'),
            safe
          );
        }
        for (const condition of choice.conditions) {
          if (condition.type === 'variable' && condition.variable === oldName) {
            condition.variable = safe;
          }
          if (condition.type === 'expression' && condition.expression) {
            condition.expression = condition.expression.replace(
              new RegExp(`\\b${escapeRegExp(oldName)}\\b`, 'g'),
              safe
            );
          }
        }
      }
    }
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function addCharacter() {
    pushHistory();
    state.project.characters = state.project.characters || [];
    let index = 1;
    let name = `Персонаж ${index}`;
    const used = new Set(state.project.characters.map((character) => character.name));
    while (used.has(name)) name = `Персонаж ${++index}`;
    state.project.characters.push({ id: U.uid('char'), name, avatar: '' });
    state.panel = 'characters';
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function deleteCharacter(id) {
    const character = (state.project.characters || []).find((item) => item.id === id);
    if (!character) return;
    if (!confirm(`Удалить персонажа «${character.name}»? Реплики с этим именем останутся без изменений.`)) {
      return;
    }
    pushHistory();
    state.project.characters = state.project.characters.filter((item) => item.id !== id);
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function renameCharacter(id, newName) {
    const character = (state.project.characters || []).find((item) => item.id === id);
    if (!character) return;
    const name = String(newName || '').trim();
    if (!name || name === character.name) {
      renderLeft();
      return;
    }
    if ((state.project.characters || []).some((item) => item.id !== id && item.name === name)) {
      toast('Персонаж с таким именем уже есть', 'error');
      renderLeft();
      return;
    }
    pushHistory();
    const oldName = character.name;
    character.name = name;
    for (const item of state.project.nodes) {
      for (const dialogue of item.dialogues || []) {
        if (dialogue.speaker === oldName) dialogue.speaker = name;
      }
    }
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function addAchievement() {
    pushHistory();
    state.project.achievements = state.project.achievements || [];
    const target = state.project.nodes.find((item) => U.nodeHasPage(item)) || null;
    state.project.achievements.push({
      id: U.uid('ach'),
      title: `Достижение ${state.project.achievements.length + 1}`,
      description: '',
      icon: '',
      type: 'node',
      targetNodeId: target?.id || '',
      steamApi: '',
    });
    state.panel = 'achievements';
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function deleteAchievement(id) {
    const achievement = (state.project.achievements || []).find((item) => item.id === id);
    if (!achievement) return;
    if (!confirm(`Удалить достижение «${achievement.title}»?`)) return;
    pushHistory();
    state.project.achievements = state.project.achievements.filter((item) => item.id !== id);
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // ------------------------------------------------------------------ boot

  function boot() {
    bindGlobal();
    bindCanvas();
    loadUi();
    setupMinimapCanvas();
    const restoreLeftFloat = !!state.ui.leftFloating;
    const restoreRightFloat = !!state.ui.rightFloating;
    state.ui.leftFloating = false;
    state.ui.rightFloating = false;
    applySidebarLayout();
    bindSidebarResize();
    let restored = false;
    try {
      const raw = localStorage.getItem('storyloom.autosave');
      if (raw) {
        const data = JSON.parse(raw);
        if (data.project) {
          state.project = U.normalizeProject(data.project);
          state.filePath = data.filePath || null;
          restored = true;
        }
      }
    } catch {
      restored = false;
    }
    if (!restored) state.project = U.normalizeProject(U.demoProject());
    state.selectedNodeId =
      state.project.nodes.find((n) => n.isStart)?.id || state.project.nodes[0]?.id || null;
    state.selectedChoiceId = null;
    state.history = [];
    state.historyIndex = -1;
    pushHistory();
    setDirty(false);
    scheduleAutosave();
    renderAll();
    if (restoreLeftFloat) floatPanel('left');
    if (restoreRightFloat) floatPanel('right');
    requestAnimationFrame(() => setTimeout(fitView, 80));
    setTimeout(() => {
      if (!state.dirty) fitView();
    }, 420);
    if (restored) toast('Восстановлен последний автосейв');
  }

  function bindGlobal() {
    document.addEventListener('click', (event) => {
      const avatarButton = event.target.closest('[data-character-avatar]');
      if (avatarButton) {
        state.avatarCharacterId = avatarButton.dataset.characterAvatar;
        refs.avatarFile.value = '';
        refs.avatarFile.click();
        return;
      }
      const avatarClear = event.target.closest('[data-character-avatar-clear]');
      if (avatarClear) {
        const character = (state.project.characters || []).find(
          (item) => item.id === avatarClear.dataset.characterAvatarClear
        );
        if (!character) return;
        pushHistory();
        character.avatar = '';
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      const achievementIcon = event.target.closest('[data-achievement-icon]');
      if (achievementIcon) {
        state.achievementIconId = achievementIcon.dataset.achievementIcon;
        refs.achievementFile.value = '';
        refs.achievementFile.click();
        return;
      }
      const achievementIconClear = event.target.closest('[data-achievement-icon-clear]');
      if (achievementIconClear) {
        const achievement = (state.project.achievements || []).find(
          (item) => item.id === achievementIconClear.dataset.achievementIconClear
        );
        if (!achievement) return;
        pushHistory();
        achievement.icon = '';
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      const canvasTab = event.target.closest('[data-canvas-tab]');
      if (canvasTab) {
        if (event.target.closest('[data-function-tab-close]')) {
          closeFunctionTab();
          return;
        }
        if (canvasTab.dataset.canvasTab === 'graph') closeFunctionTab();
        else if (state.functionViewId) selectFunction(state.functionViewId);
        return;
      }
      const actionEl = event.target.closest('[data-action]');
      if (actionEl) {
        if (actionEl.closest('.canvas-empty') || actionEl.closest('.topbar') || actionEl.closest('.canvas-toolbar') || actionEl.closest('.left-content')) {
          if (actionEl.dataset.action === 'delete-variable') {
            deleteVariable(actionEl.dataset.variable);
            return;
          }
          if (actionEl.dataset.action === 'delete-character') {
            deleteCharacter(actionEl.dataset.characterId);
            return;
          }
          if (actionEl.dataset.action === 'delete-achievement') {
            deleteAchievement(actionEl.dataset.achievementId);
            return;
          }
          action(actionEl.dataset.action);
          return;
        }
      }
      const tab = event.target.closest('.panel-tab');
      if (tab) {
        state.panel = tab.dataset.tab;
        renderLeft();
        return;
      }
      const viewBtn = event.target.closest('[data-view]');
      if (viewBtn) {
        state.viewMode = viewBtn.dataset.view === 'tree' ? 'tree' : 'graph';
        if (state.viewMode === 'tree') computeTreeLayout();
        renderAll();
        $$('.view-btn').forEach((btn) =>
          btn.classList.toggle('active', btn.dataset.view === state.viewMode)
        );
        requestAnimationFrame(fitView);
        toast(state.viewMode === 'tree' ? 'Дерево сверху вниз' : 'Свободный граф');
        return;
      }
      const sideNode = event.target.closest('.side-node');
      if (sideNode) {
        if (sideNode.dataset.functionId) openFunctionTab(sideNode.dataset.functionId);
        else selectNode(sideNode.dataset.nodeId, { center: true });
        return;
      }
      const fnToggle = event.target.closest('[data-function-toggle]');
      if (fnToggle && !event.target.closest('.inspector')) {
        toggleFunctionCollapsed(fnToggle.dataset.functionToggle);
        return;
      }
      const assetCard = event.target.closest('.asset-card');
      if (assetCard) {
        const remove = event.target.closest('[data-remove-asset]');
        if (remove) {
          deleteAsset(remove.dataset.removeAsset);
          return;
        }
        assignAsset(assetCard.dataset.assetId);
        return;
      }
      const issue = event.target.closest('.issue');
      if (issue) {
        if (issue.dataset.issueNode) {
          selectNode(issue.dataset.issueNode, { center: true });
          if (issue.dataset.issueChoice) state.selectedChoiceId = issue.dataset.issueChoice;
          renderAll();
        }
      }
    });

    refs.projectTitle.addEventListener('input', () => {
      state.project.title = refs.projectTitle.value;
      setDirty(true);
      renderTitle();
    });

    window.addEventListener('beforeunload', () => {
      // Не блокируем закрытие окна: сохраняем снимок в автосейв и отпускаем приложение.
      try {
        localStorage.setItem(
          'storyloom.autosave',
          JSON.stringify({
            project: state.project,
            filePath: state.filePath,
            savedAt: Date.now(),
          })
        );
      } catch {
        // localStorage может быть недоступен — закрытие всё равно не блокируем.
      }
    });

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        setupMinimapCanvas();
        applyTransform();
        scheduleEdges();
      }, 100);
    });

    refs.projectTitle.addEventListener('focus', () => pushHistory());

    refs.leftDetach?.addEventListener('click', (event) => {
      event.stopPropagation();
      floatPanel('left');
    });

    document.addEventListener('input', (event) => {
      const input = event.target.closest('[data-var-field]');
      if (!input) return;
      const row = input.closest('[data-variable]');
      if (!row) return;
      const variable = state.project.variables.find((v) => v.name === row.dataset.variable);
      if (!variable) return;
      const field = input.dataset.varField;
      if (field === 'name') return;
      variable[field] = field === 'description' ? input.value : Number(input.value) || 0;
      setDirty(true);
      renderStatus();
    });

    document.addEventListener('change', (event) => {
      const input = event.target.closest('[data-var-field="name"]');
      if (!input) return;
      const row = input.closest('[data-variable]');
      if (!row) return;
      renameVariable(row.dataset.variable, input.value);
    });

    document.addEventListener('change', (event) => {
      const input = event.target.closest('[data-character-field="name"]');
      if (!input) return;
      const row = input.closest('[data-character-id]');
      if (!row) return;
      renameCharacter(row.dataset.characterId, input.value);
    });

    const handleAchievementField = (event) => {
      const input = event.target.closest('[data-achievement-field]');
      if (!input) return;
      if (input.tagName === 'SELECT' && event.type === 'input') return;
      const row = input.closest('[data-achievement-id]');
      const achievement = (state.project.achievements || []).find(
        (item) => item.id === row?.dataset.achievementId
      );
      if (!achievement) return;
      const field = input.dataset.achievementField;
      achievement[field] = input.value;
      if (field === 'type') {
        const target = U.nodeById(state.project, achievement.targetNodeId);
        if (
          (achievement.type === 'ending' && U.nodeKind(target) !== 'end') ||
          !target ||
          !U.nodeHasPage(target)
        ) {
          const fallback = state.project.nodes.find((item) => {
            if (!U.nodeHasPage(item)) return false;
            return achievement.type === 'ending' ? U.nodeKind(item) === 'end' : true;
          });
          achievement.targetNodeId = fallback?.id || '';
        }
        setDirty(true);
        renderAll();
        return;
      }
      setDirty(true);
      renderCanvas();
      renderStatus();
    };
    document.addEventListener('input', handleAchievementField);
    document.addEventListener('change', handleAchievementField);

    refs.assetFile.addEventListener('change', () => {
      handleAssetFile(refs.assetFile.files[0]);
    });

    refs.avatarFile.addEventListener('change', () => {
      handleAvatarFile(refs.avatarFile.files[0]);
    });

    refs.achievementFile.addEventListener('change', () => {
      handleAchievementIconFile(refs.achievementFile.files[0]);
    });

    refs.projectFile.addEventListener('change', () => {
      const file = refs.projectFile.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          setProject(JSON.parse(String(reader.result)), null);
          toast('Проект открыт', 'success');
        } catch (error) {
          toast(`Ошибка файла: ${error.message}`, 'error');
        }
      };
      reader.readAsText(file);
    });

    document.addEventListener('focusin', (event) => {
      if (event.target.matches('input, textarea, select')) {
        if (!event.target.closest('.playtest-modal')) pushHistory();
      }
    });

    document.addEventListener('focusout', (event) => {
      if (!event.target.matches('input, textarea, select')) return;
      if (event.target.closest('.playtest-modal')) return;
      setTimeout(() => pushHistory(), 0);
    });

    document.addEventListener('keydown', (event) => {
      const tag = document.activeElement?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const eventTarget = event.target instanceof Element ? event.target : document.body;
      if (event.code === 'Space' && !typing && !eventTarget.closest('button')) {
        state.spaceDown = true;
        refs.canvas.classList.add('space-pan');
        event.preventDefault();
        return;
      }
      if (event.key === 'Escape') {
        if (state.searchOpen) {
          event.preventDefault();
          closeSearch();
          return;
        }
        state.pendingLink = null;
        closeLinkMenu();
        closeContextMenu();
        closeModal();
        renderCanvas();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openSearch();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveProject(event.shiftKey);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        openProject();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        if (typing) return;
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        openPlaytest();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && !typing && state.selectedNodeId) {
        event.preventDefault();
        copyNode(state.selectedNodeId);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v' && !typing) {
        event.preventDefault();
        pasteNode();
        return;
      }
      if (event.key === 'Delete' && !typing && state.selectedNodeId) {
        event.preventDefault();
        deleteNode(state.selectedNodeId);
      }
    });

    document.addEventListener('keyup', (event) => {
      if (event.code === 'Space') {
        state.spaceDown = false;
        refs.canvas.classList.remove('space-pan');
      }
    });
    window.addEventListener('blur', () => {
      state.spaceDown = false;
      refs.canvas.classList.remove('space-pan');
    });

    refs.zoomValue?.addEventListener('click', () => zoomAt(1));
    $('#empty-add')?.addEventListener('click', () => addNode('scene'));
    $('#zoom-in')?.addEventListener('click', () => zoomAt(state.zoom * 1.12));
    $('#zoom-out')?.addEventListener('click', () => zoomAt(state.zoom / 1.12));
    $('#fit-view')?.addEventListener('click', fitView);

    if (window.desktop?.onMenu) {
      window.desktop.onMenu((name) => {
        if (name === 'undo') undo();
        else if (name === 'redo') redo();
        else action(name);
      });
    }
  }

  function assignAsset(id) {
    const item = U.assetById(state.project, id);
    const current = node();
    if (!item || !current) {
      toast('Сначала выберите сцену', '');
      return;
    }
    pushHistory();
    if (item.kind === 'image') current.illustration = id;
    else current.music = id;
    setDirty(true);
    renderAll();
    pushHistory();
    toast('Привязано к сцене', 'success');
  }

  // Additional panels are defined below in the same closure.
  window.Storyloom = {
    state,
    refs,
    node,
    selectedChoice,
    renderAll,
    renderCanvas,
    renderLeft,
    renderInspector,
    renderEdges,
    pushHistory,
    setDirty,
    toast,
    addChoice,
    deleteNode,
    setStart,
    duplicateNode,
    copyNode,
    pasteNode,
    action,
    addVariable,
    deleteVariable,
    renameVariable,
    assignAsset,
    deleteAsset,
    importAsset,
    openPlaytest,
    closeModal,
    saveProject,
    openProject,
    exportProject,
    fitView,
    centerNode,
    selectNode,
    selectChoice,
    U,
  };

  // ------------------------------------------------------------- inspector

  function renderInspector() {
    const previousScroll = refs.inspector.scrollTop;
    const fn = selectedFunction();
    if (fn) {
      refs.inspector.innerHTML = functionInspectorHtml(fn);
      refs.inspector.scrollTop = previousScroll;
      return;
    }
    const current = node();
    if (!current) {
      if (state.selectedNodeIds.length > 1) {
        refs.inspector.innerHTML = selectionInspectorHtml();
      } else {
        refs.inspector.innerHTML = `
          <div class="inspector-empty">
            <div class="empty-mark">✎</div>
            <h3>Выберите сцену</h3>
            <p>Кликните по карточке на холсте или в списке слева. Shift-клик и рамка на холсте выделяют несколько сцен.</p>
          </div>`;
      }
      refs.inspector.scrollTop = previousScroll;
      return;
    }
    if (state.selectedNodeIds.length > 1) {
      refs.inspector.innerHTML = selectionInspectorHtml();
      refs.inspector.scrollTop = previousScroll;
      return;
    }
    const kind = U.nodeKind(current);
    refs.inspector.innerHTML = `
      <div class="inspector-head">
        <div class="inspector-kicker">${kindTitle(kind)}</div>
        <h2>${U.escapeHtml(current.title)}</h2>
        <div class="head-actions">
          ${current.isStart ? '<button class="btn small" disabled>▶ Старт</button>' : '<button class="btn small" data-inspector-action="set-start">Сделать стартом</button>'}
          <button class="btn small" data-inspector-action="play-from" title="Запустить playtest с этой сцены">▶ С этой</button>
          <button class="btn small" data-inspector-action="duplicate-node">Дублировать</button>
          <button class="btn small danger" data-inspector-action="delete-node">Удалить</button>
          <button class="btn small" data-inspector-action="detach-panel" title="Открепить инспектор">⧉</button>
        </div>
      </div>
      <div class="inspector-body">
        ${nodeFormHtml(current)}
        ${kind === 'scene' || kind === 'multi' ? choicesFormHtml(current) : ''}
      </div>`;
    refs.inspector.scrollTop = previousScroll;
  }

  function kindTitle(kind) {
    return (
      {
        scene: 'Сцена',
        text: 'Текстовый блок',
        multi: 'Мультивыбор',
        end: 'Финал',
        event: 'Событие',
        if: 'Ветвление if',
        sequencer: 'Секвенсер',
      }[kind] || 'Сцена'
    );
  }

  function selectionInspectorHtml() {
    const nodes = selectedNodes();
    const count = nodes.length;
    return `
      <div class="inspector-head">
        <div class="inspector-kicker">Выделение</div>
        <h2>${count} ${plural(count, 'сцена', 'сцены', 'сцен')}</h2>
        <div class="head-actions">
          <button class="btn small accent" data-selection-action="wrap-function">ƒ Обернуть в функцию</button>
          <button class="btn small" data-selection-action="clear">Снять выделение</button>
        </div>
      </div>
      <div class="inspector-body">
        <div class="hint">Протяните рамку по пустому месту холста, чтобы выделить группу. Shift-клик добавляет или убирает отдельную сцену.</div>
        <div class="selection-list">
          ${nodes
            .map(
              (item) =>
                `<div class="selection-item"><span class="selection-kind">${kindTitle(U.nodeKind(item))}</span><b>${U.escapeHtml(item.title)}</b><span class="tag">${U.escapeHtml(item.id)}</span></div>`
            )
            .join('')}
        </div>
      </div>`;
  }

  function functionInspectorHtml(fn) {
    const memberNodes = fn.members.map((id) => U.nodeById(state.project, id)).filter(Boolean);
    const available = state.project.nodes.filter(
      (item) => !state.project.functions.some((group) => group.members.includes(item.id))
    );
    return `
      <div class="inspector-head">
        <div class="inspector-kicker">Функция · ${fn.members.length} ${plural(fn.members.length, 'сцена', 'сцены', 'сцен')}</div>
        <h2>${U.escapeHtml(fn.title)}</h2>
        <div class="head-actions">
          <button class="btn small" data-function-action="toggle">${fn.collapsed ? '⤢ Развернуть' : 'Свернуть'}</button>
          <button class="btn small danger" data-function-action="delete">Разгруппировать</button>
          <button class="btn small" data-inspector-action="detach-panel" title="Открепить инспектор">⧉</button>
        </div>
      </div>
      <div class="inspector-body">
        <section class="form-section">
          <div class="section-title">Функция</div>
          <div class="field"><label>Название</label><input data-function-field="title" value="${U.escapeHtml(fn.title)}" /></div>
          <div class="field"><label>Описание</label><input data-function-field="description" value="${U.escapeHtml(fn.description)}" placeholder="Например: сцены первого акта" /></div>
          <div class="field-row">
            <div class="field"><label>Цвет</label><select data-function-field="color">
              ${[
                ['green', 'Зелёный'],
                ['gold', 'Золотой'],
                ['blue', 'Синий'],
                ['violet', 'Фиолетовый'],
                ['red', 'Красный'],
                ['grey', 'Серый'],
              ]
                .map(([value, label]) => `<option value="${value}" ${fn.color === value ? 'selected' : ''}>${label}</option>`)
                .join('')}
            </select></div>
          </div>
          <div class="hint">Входы и выходы функции можно задать вручную. При обёртке они заполняются по связям сцен с остальным графом, дальше их можно переименовать, переназначить или удалить.</div>
        </section>
        <section class="form-section">
          <div class="section-title">Сцены внутри · ${memberNodes.length}</div>
          ${
            memberNodes.length
              ? memberNodes
                  .map(
                    (item) =>
                      `<div class="function-member-row"><span>${U.escapeHtml(item.title)}</span><button class="tiny-btn" data-function-remove-member="${U.escapeHtml(item.id)}" title="Убрать из функции">×</button></div>`
                  )
                  .join('')
              : '<div class="empty-note">Функция пуста. Добавьте сцены ниже.</div>'
          }
          ${
            available.length
              ? `<div class="field" style="margin-top:10px"><label>Добавить сцену</label><select data-function-add-node><option value="">— выберите —</option>${available
                  .map((item) => `<option value="${U.escapeHtml(item.id)}">${U.escapeHtml(item.title)}</option>`)
                  .join('')}</select></div>`
              : '<div class="hint">Все сцены уже распределены по функциям.</div>'
          }
        </section>
        ${functionPortsEditorHtml(fn)}
      </div>`;
  }

  function functionPortsEditorHtml(fn) {
    const inputs = (fn.inputs || [])
      .map(
        (input) => `
        <div class="function-port-editor" data-fn-input-id="${U.escapeHtml(input.id)}">
          <div class="function-port-editor-head">
            <input data-fn-input-field="name" value="${U.escapeHtml(input.name)}" aria-label="Название входа функции" />
            <button class="tiny-btn" data-function-action="remove-input" data-port-id="${U.escapeHtml(input.id)}" title="Удалить вход">×</button>
          </div>
          <div class="field-row">
            <select data-fn-input-field="targetNodeId">${memberOptions(fn, input.targetNodeId, (item) => item.inputs.length && !item.isStart)}</select>
            <select data-fn-input-field="targetPort">${memberPortOptions(input.targetNodeId, input.targetPort)}</select>
          </div>
        </div>`
      )
      .join('');
    const outputs = (fn.outputs || [])
      .map(
        (output) => `
        <div class="function-port-editor" data-fn-output-id="${U.escapeHtml(output.id)}">
          <div class="function-port-editor-head">
            <input data-fn-output-field="name" value="${U.escapeHtml(output.name)}" aria-label="Название выхода функции" />
            <button class="tiny-btn" data-function-action="remove-output" data-port-id="${U.escapeHtml(output.id)}" title="Удалить выход">×</button>
          </div>
          <div class="field-row">
            <select data-fn-output-field="sourceNodeId">${memberOptions(fn, output.sourceNodeId, (item) => U.nodeOutLinks(item).length)}</select>
            <select data-fn-output-field="sourceKey">${memberOutKeyOptions(output.sourceNodeId, output.sourceKey)}</select>
          </div>
        </div>`
      )
      .join('');
    return `
      <section class="form-section">
        <div class="section-title">
          <span>Входы функции · ${(fn.inputs || []).length}</span>
          <button class="btn small" data-function-action="add-input">＋ Вход</button>
        </div>
        <div class="hint" style="margin-bottom:8px">Вход функции указывает, к какому входу сцены внутри подключится внешняя связь.</div>
        ${inputs || '<div class="empty-note">Входов нет. Добавьте вход и выберите сцену/порт.</div>'}
      </section>
      <section class="form-section">
        <div class="section-title">
          <span>Выходы функции · ${(fn.outputs || []).length}</span>
          <button class="btn small" data-function-action="add-output">＋ Выход</button>
        </div>
        <div class="hint" style="margin-bottom:8px">Выход функции соответствует конкретному выходу сцены внутри. Именно за него будут тянуться внешние связи.</div>
        ${outputs || '<div class="empty-note">Выходов нет. Добавьте выход и выберите выход сцены.</div>'}
      </section>`;
  }

  function memberOptions(fn, selected, filter) {
    return fn.members
      .map((id) => U.nodeById(state.project, id))
      .filter(Boolean)
      .filter((item) => (filter ? filter(item) : true))
      .map(
        (item) =>
          `<option value="${U.escapeHtml(item.id)}" ${selected === item.id ? 'selected' : ''}>${U.escapeHtml(item.title)}</option>`
      )
      .join('') || '<option value="">— нет сцен —</option>';
  }

  function memberPortOptions(nodeId, selected) {
    const target = U.nodeById(state.project, nodeId);
    if (!target || !target.inputs.length) return '<option value="">— нет входов —</option>';
    return target.inputs
      .map(
        (input) =>
          `<option value="${U.escapeHtml(input.id)}" ${selected === input.id ? 'selected' : ''}>${U.escapeHtml(input.name)} (${U.escapeHtml(input.id)})</option>`
      )
      .join('');
  }

  function memberOutKeyOptions(nodeId, selected) {
    const source = U.nodeById(state.project, nodeId);
    if (!source) return '<option value="">— нет выхода —</option>';
    const links = U.nodeOutLinks(source);
    if (!links.length) return '<option value="">— нет выходов —</option>';
    return links
      .map(
        (link) =>
          `<option value="${U.escapeHtml(link.key)}" ${selected === link.key ? 'selected' : ''}>${U.escapeHtml(link.label)}</option>`
      )
      .join('');
  }

  function nodeFormHtml(current) {
    const kind = U.nodeKind(current);
    const sceneLike = kind === 'scene' || kind === 'text' || kind === 'multi';
    const hasChoices = (kind === 'scene' || kind === 'multi') && current.choices.length > 0;
    const nextFields =
      kind === 'text' ||
      kind === 'event' ||
      (kind === 'scene' && !hasChoices)
        ? `<div class="field-row">
            ${selectField('Куда ведёт', 'next', current.next, targetOptions(current.next, true))}
            ${selectField('Вход цели', 'nextPort', current.nextPort, portOptions(current.next, current.nextPort))}
          </div>`
        : '';
    return `
      <section class="form-section">
        <div class="section-title">Тип и текст</div>
        ${selectField('Тип узла', 'kind', kind, kindOptions(kind))}
        ${textField('Заголовок на холсте', 'title', current.title, 'Короткое имя сцены')}
        ${sceneLike ? `<div class="field-row">
          ${textField('Глава', 'chapter', current.chapter, 'Глава I. ...')}
          ${textField('Летопись', 'log', current.log, 'Короткое название')}
        </div>` : ''}
        <div class="field">
          <label>${kind === 'event' ? 'Текст события (необязательно)' : 'Текст страницы'}</label>
          <textarea data-node-field="text" placeholder="Что видит и слышит игрок…">${U.escapeHtml(current.text)}</textarea>
          <span class="hint">${kind === 'if' || kind === 'sequencer' ? 'У if и секвенсера текст не выводится — они управляют потоком.' : 'Этот текст уйдёт в Ink как абзац. Для реплики начните с «Имя:».'}</span>
        </div>
      </section>

      ${kind !== 'if' && kind !== 'sequencer' ? dialoguesFormHtml(current) : ''}

      ${sceneLike ? `<section class="form-section">
        <div class="section-title">Медиа</div>
        ${selectField('Иллюстрация', 'illustration', current.illustration, assetOptions('image', current.illustration))}
        ${selectField('Музыка', 'music', current.music, assetOptions('audio', current.music))}
        <div class="hint">Иллюстрация — правая страница; музыка — трек блока. Файлы хранятся внутри проекта.</div>
      </section>` : ''}

      <section class="form-section">
        <div class="section-title">Структура</div>
        ${kind === 'end' ? '' : `<label class="check-row">
          <input type="checkbox" data-node-field="isStart" ${current.isStart ? 'checked' : ''} />
          <span>Стартовая сцена<small>С неё начинается playtest и Ink.</small></span>
        </label>`}
        ${sceneLike ? `<label class="check-row">
          <input type="checkbox" data-node-field="arcEnd" ${current.arcEnd ? 'checked' : ''} />
          <span>Конец главы (# arc_end)<small>Опубликовать статы и запустить переход главы.</small></span>
        </label>` : ''}
        ${kind === 'multi' ? `
          ${selectField('Общий переход после выбора', 'multiTarget', current.multiTarget, targetOptions(current.multiTarget, true))}
          ${selectField('Вход цели мультивыбора', 'multiTargetPort', current.multiTargetPort, portOptions(current.multiTarget, current.multiTargetPort))}
          <div class="field">
            <label>Подсказка мультивыбора</label>
            <input data-node-field="multiPrompt" value="${U.escapeHtml(current.multiPrompt)}" />
          </div>` : ''}
        ${kind === 'event' ? eventFormFields(current) : ''}
        ${kind === 'if' ? ifFormFields(current) : ''}
        ${kind === 'sequencer' ? sequencerFormFields(current) : ''}
        ${nextFields}
        ${kind === 'scene' && !hasChoices ? '<div class="hint">У сцены без выборов есть отдельный выход-продолжение. Он же используется для линейных текстовых блоков.</div>' : ''}
        ${kind === 'text' ? '<div class="hint">Текстовый блок проигрывает текст и передаёт управление по выходу «Продолжение».</div>' : ''}
        ${kind === 'end' ? '<div class="hint">Финальная сцена завершает историю: у неё нет выходов.</div>' : ''}
      </section>

      ${kind === 'if' ? `<section class="form-section">
        <div class="section-title">Условие ветвления</div>
        ${conditionsEditorHtml(current, 'if', current.id)}
      </section>` : ''}

      ${kind === 'event' ? `<section class="form-section">
        <div class="section-title">Эффекты события</div>
        ${eventEffectsEditorHtml(current)}
        <button class="btn small" style="margin-top:7px" data-inspector-action="add-event-effect">＋ Эффект</button>
      </section>` : ''}

      ${kind === 'sequencer' ? `<section class="form-section">
        <div class="section-title">
          <span>Выходы · ${current.outputs.length}</span>
          <button class="btn small" data-inspector-action="add-seq-output">＋ Выход</button>
        </div>
        <div class="hint" style="margin-bottom:8px">Секвенсер проигрывает выходы по порядку: сначала всю цепочку первого выхода, затем второго и так далее.</div>
        ${current.outputs.map((output, index) => sequencerOutputEditorHtml(current, output, index)).join('') ||
          '<div class="empty-note">Выходов нет. Добавьте первый.</div>'}
      </section>` : ''}

      <section class="form-section">
        <div class="section-title">Функция</div>
        <div class="field">
          <label>Сцена входит в функцию</label>
          <select data-node-field="functionId">
            <option value="">— не входит —</option>
            ${(state.project.functions || [])
              .map((group) => {
                const selected = group.members.includes(current.id);
                return `<option value="${U.escapeHtml(group.id)}" ${selected ? 'selected' : ''}>${U.escapeHtml(group.title)}</option>`;
              })
              .join('')}
          </select>
          <span class="hint">Функция — это визуальная группа с автоматическими входами и выходами. Она не меняет Ink, но делает граф читаемее.</span>
        </div>
      </section>

      ${current.isStart ? '<div class="hint">Стартовая сцена не принимает входящие связи — входного пина у неё нет.</div>' : `<section class="form-section">
        <div class="section-title">
          <span>Входы · ${current.inputs.length}</span>
          <button class="btn small" data-input-action="add">＋ Вход</button>
        </div>
        <div class="hint" style="margin-bottom:8px">У каждого входа свои условия. Они добавляются к условиям выбора, который в него ведёт.</div>
        ${current.inputs.map((input) => inputEditorHtml(current, input)).join('')}
      </section>`}

      <section class="form-section">
        <div class="section-title">Оформление</div>
        <div class="field-row">
          ${selectField(
            'Цвет карточки',
            'color',
            current.color,
            [
              ['gold', 'Золотой'],
              ['blue', 'Синий'],
              ['green', 'Зелёный'],
              ['violet', 'Фиолетовый'],
              ['red', 'Красный'],
              ['grey', 'Серый'],
            ]
              .map(([value, label]) => `<option value="${value}" ${current.color === value ? 'selected' : ''}>${label}</option>`)
              .join('')
          )}
        </div>
        ${sceneLike ? `<div class="field">
          <label>Дополнительные Ink-теги</label>
          <textarea class="code" data-node-field="customTags" placeholder="# weather: rain&#10;# sfx: bell">${U.escapeHtml(current.customTags)}</textarea>
          <span class="hint">По одному тегу на строку. Они добавляются к странице без изменений.</span>
        </div>` : ''}
      </section>`;
  }

  function kindOptions(selected) {
    return [
      ['scene', 'Сцена с выборами'],
      ['text', 'Текстовый блок (один выход)'],
      ['multi', 'Мультивыбор'],
      ['end', 'Финал'],
      ['event', 'Событие'],
      ['if', 'Ветвление if (true/false)'],
      ['sequencer', 'Секвенсер (выходы по очереди)'],
    ]
      .map(([value, label]) => `<option value="${value}" ${selected === value ? 'selected' : ''}>${label}</option>`)
      .join('');
  }

  function dialoguesFormHtml(current) {
    return `
      <section class="form-section">
        <div class="section-title">
          <span>Диалоги · ${(current.dialogues || []).length}</span>
          <button class="btn small" data-inspector-action="add-dialogue">＋ Реплика</button>
        </div>
        <div class="hint" style="margin-bottom:8px">Персонаж подставляется в Ink перед текстом реплики. Новое имя добавляется в список персонажей автоматически.</div>
        <datalist id="character-names">
          ${(state.project.characters || [])
            .map((character) => `<option value="${U.escapeHtml(character.name)}"></option>`)
            .join('')}
        </datalist>
        ${
          (current.dialogues || []).length
            ? current.dialogues
                .map(
                  (dialogue) => `
              <div class="dialogue-row" data-dialogue-id="${U.escapeHtml(dialogue.id)}">
                <div class="dialogue-row-head">
                  ${avatarMarkup(dialogue.speaker, 'avatar-sm')}
                  <input data-dialogue-field="speaker" list="character-names" value="${U.escapeHtml(dialogue.speaker)}" placeholder="Персонаж" />
                  <button class="tiny-btn" data-inspector-action="delete-dialogue" data-dialogue-id="${U.escapeHtml(dialogue.id)}" title="Удалить реплику">×</button>
                </div>
                <textarea data-dialogue-field="text" placeholder="Текст реплики">${U.escapeHtml(dialogue.text)}</textarea>
              </div>`
                )
                .join('')
            : '<div class="empty-note">Реплик пока нет. Добавьте первую.</div>'
        }
      </section>`;
  }

  function eventFormFields(current) {
    return `
      <div class="field-row">
        <div class="field"><label>Имя события</label><input data-event-field="name" value="${U.escapeHtml(current.event.name)}" placeholder="grant_key" /></div>
      </div>
      <div class="field">
        <label>Данные события (payload)</label>
        <input data-event-field="payload" value="${U.escapeHtml(current.event.payload)}" placeholder='{"item":"key"}' />
        <span class="hint">Уйдёт в Ink тегом <code># event_payload</code> и в отдельную схему события.</span>
      </div>
      <label class="check-row">
        <input type="checkbox" data-event-field="once" ${current.event.once ? 'checked' : ''} />
        <span>Срабатывает один раз<small>В Ink появится переменная <code>event_fired_*</code>.</small></span>
      </label>`;
  }

  function ifFormFields(current) {
    return `
      <div class="field-row">
        ${selectField('Выход true', 'ifTrue', current.ifTrue, targetOptions(current.ifTrue, true))}
        ${selectField('Вход true', 'ifTruePort', current.ifTruePort, portOptions(current.ifTrue, current.ifTruePort))}
      </div>
      <div class="field-row">
        ${selectField('Выход false', 'ifFalse', current.ifFalse, targetOptions(current.ifFalse, true))}
        ${selectField('Вход false', 'ifFalsePort', current.ifFalsePort, portOptions(current.ifFalse, current.ifFalsePort))}
      </div>`;
  }

  function sequencerFormFields(current) {
    return `
      <div class="hint" style="margin:8px 0">Выходы ниже проигрываются в указанном порядке. Последний пункт — общее продолжение после всех выходов.</div>
      <div class="field-row">
        ${selectField('После всех выходов', 'next', current.next, targetOptions(current.next, true))}
        ${selectField('Вход цели', 'nextPort', current.nextPort, portOptions(current.next, current.nextPort))}
      </div>`;
  }

  function eventEffectsEditorHtml(current) {
    return `<div class="effects-list">
      ${current.event.effects
        .map(
          (effect, index) => `
        <div class="effect-row" data-event-effect-index="${index}">
          <select data-event-effect-field="variable">${variableOptions(effect.variable)}</select>
          <select data-event-effect-field="op">
            <option value="+=" ${effect.op === '+=' ? 'selected' : ''}>+</option>
            <option value="-=" ${effect.op === '-=' ? 'selected' : ''}>−</option>
            <option value="=" ${effect.op === '=' ? 'selected' : ''}>=</option>
          </select>
          <input type="number" data-event-effect-field="value" value="${effect.value}" />
          <button class="tiny-btn" data-inspector-action="delete-event-effect" data-effect-index="${index}" title="Убрать">×</button>
        </div>`
        )
        .join('') || '<div class="hint">Эффектов нет.</div>'}
    </div>`;
  }

  function sequencerOutputEditorHtml(current, output, index) {
    return `
      <div class="seq-output-row" data-seq-output-id="${U.escapeHtml(output.id)}">
        <div class="seq-output-head">
          <span class="seq-output-number">${index + 1}</span>
          <input data-seq-output-field="name" value="${U.escapeHtml(output.name)}" aria-label="Название выхода" />
          <button class="tiny-btn" data-inspector-action="move-seq-output" data-direction="-1" data-output-id="${U.escapeHtml(output.id)}" title="Выше">↑</button>
          <button class="tiny-btn" data-inspector-action="move-seq-output" data-direction="1" data-output-id="${U.escapeHtml(output.id)}" title="Ниже">↓</button>
          <button class="tiny-btn" data-inspector-action="delete-seq-output" data-output-id="${U.escapeHtml(output.id)}" title="Удалить">×</button>
        </div>
        <div class="field-row">
          ${choiceSelectField('Цель', 'seqTarget', output.target, targetOptions(output.target, true)).replace('data-choice-field="seqTarget"', `data-seq-output-field="target"`)}
          ${choiceSelectField('Вход', 'seqPort', output.targetPort, portOptions(output.target, output.targetPort)).replace('data-choice-field="seqPort"', `data-seq-output-field="targetPort"`)}
        </div>
      </div>`;
  }

  function choicesFormHtml(current) {
    const multi = U.nodeKind(current) === 'multi';
    return `
      <section class="form-section">
        <div class="section-title">
          <span>${multi ? 'Варианты мультивыбора' : 'Выборы'} · ${current.choices.length}</span>
          <button class="btn small" data-inspector-action="add-choice">＋ Выбор</button>
        </div>
        ${
          multi
            ? '<div class="hint" style="margin-bottom:8px">Каждый вариант применяет эффекты и остаётся на экране; цель задаётся общим переходом.</div>'
            : ''
        }
        ${
          current.choices.length
            ? current.choices.map((choice) => choiceEditorHtml(current, choice)).join('')
            : '<div class="empty-note">Выборов пока нет. Добавьте первый.</div>'
        }
      </section>`;
  }

  function choiceEditorHtml(current, choice) {
    const open = state.selectedChoiceId === choice.id;
    return `
      <div class="choice-editor ${open ? 'selected' : ''}" data-choice-editor="${U.escapeHtml(choice.id)}">
        <div class="choice-editor-head" data-choice-toggle="${U.escapeHtml(choice.id)}">
          <span class="choice-icon">${current.multiSelect ? '✓' : '›'}</span>
          <span class="choice-label">${U.escapeHtml(choice.label)}</span>
          ${choice.lock !== 'none' ? `<span class="choice-lock ${choice.lock}">${lockGlyph(choice.lock)}</span>` : ''}
          <button class="tiny-btn" data-inspector-action="move-choice" data-direction="-1" data-choice-id="${U.escapeHtml(choice.id)}" title="Выше">↑</button>
          <button class="tiny-btn" data-inspector-action="move-choice" data-direction="1" data-choice-id="${U.escapeHtml(choice.id)}" title="Ниже">↓</button>
          <button class="tiny-btn" data-inspector-action="duplicate-choice" data-choice-id="${U.escapeHtml(choice.id)}" title="Дублировать выбор">⧉</button>
          <button class="tiny-btn" data-inspector-action="delete-choice" data-choice-id="${U.escapeHtml(choice.id)}" title="Удалить выбор">×</button>
        </div>
        ${
          open
            ? `<div class="choice-editor-body">
          <div class="field">
            <label>Текст выбора</label>
            <input data-choice-field="label" value="${U.escapeHtml(choice.label)}" />
          </div>
          <div class="field">
            <label>Описание</label>
            <textarea data-choice-field="description" style="min-height:52px">${U.escapeHtml(choice.description)}</textarea>
          </div>
          ${current.multiSelect ? '' : choiceSelectField('Куда ведёт', 'target', choice.target, targetOptions(choice.target, true))}
          ${current.multiSelect ? '' : choiceSelectField('Вход цели', 'targetPort', choice.targetPort, portOptions(choice.target, choice.targetPort))}
          <div class="field-row">
            ${choiceSelectField(
              'Замок',
              'lock',
              choice.lock,
              [
                ['none', 'Нет'],
                ['blue', 'Синий'],
                ['red', 'Красный'],
                ['grey', 'Серый'],
              ]
                .map(([value, label]) => `<option value="${value}" ${choice.lock === value ? 'selected' : ''}>${label}</option>`)
                .join('')
            )}
          </div>
          ${
            choice.lock === 'blue' || choice.lock === 'red'
              ? `<div class="field-row">
                  ${choiceSelectField('Ресурс стоимости', 'costVar', choice.costVar, variableOptions(choice.costVar))}
                  ${numberField('Стоимость', 'costAmount', choice.costAmount)}
                </div>`
              : choice.lock === 'grey'
                ? `<div class="field-row">
                    ${choiceSelectField('Переменная условия', 'needVar', choice.needVar, variableOptions(choice.needVar))}
                    ${numberField('Минимум', 'needMin', choice.needMin)}
                  </div>`
                : ''
          }
          ${conditionsEditorHtml(choice, 'choice', choice.id)}
          <div class="section-title" style="margin-top:12px">Эффекты</div>
          <div class="effects-list">
            ${choice.effects
              .map(
                (effect, index) => `
              <div class="effect-row" data-effect-index="${index}">
                <select data-effect-field="variable">${variableOptions(effect.variable)}</select>
                <select data-effect-field="op">
                  <option value="+=" ${effect.op === '+=' ? 'selected' : ''}>+</option>
                  <option value="-=" ${effect.op === '-=' ? 'selected' : ''}>−</option>
                  <option value="=" ${effect.op === '=' ? 'selected' : ''}>=</option>
                </select>
                <input type="number" data-effect-field="value" value="${effect.value}" />
                <button class="tiny-btn" data-inspector-action="delete-effect" data-effect-index="${index}" title="Убрать">×</button>
              </div>`
              )
              .join('') || '<div class="hint">Эффектов нет.</div>'}
          </div>
          <button class="btn small" style="margin-top:7px" data-inspector-action="add-effect">＋ Эффект</button>
          <label class="check-row" style="margin-top:5px">
            <input type="checkbox" data-choice-field="showStats" ${choice.showStats ? 'checked' : ''} />
            <span>Показывать изменение в теге <code># stat</code></span>
          </label>
        </div>`
            : ''
        }
      </div>`;
  }

  function textField(label, field, value, placeholder) {
    return `<div class="field"><label>${label}</label><input data-node-field="${field}" value="${U.escapeHtml(value || '')}" placeholder="${U.escapeHtml(placeholder || '')}" /></div>`;
  }

  function numberField(label, field, value) {
    return `<div class="field"><label>${label}</label><input type="number" data-choice-field="${field}" value="${Number(value) || 0}" /></div>`;
  }

  function selectField(label, field, value, options) {
    return `<div class="field"><label>${label}</label><select data-node-field="${field}">${options}</select></div>`;
  }

  function choiceSelectField(label, field, value, options) {
    return `<div class="field"><label>${label}</label><select data-choice-field="${field}">${options}</select></div>`;
  }

  function choiceTextField(label, field, value, placeholder) {
    return `<div class="field"><label>${label}</label><input data-choice-field="${field}" value="${U.escapeHtml(value || '')}" placeholder="${U.escapeHtml(placeholder || '')}" /></div>`;
  }

  function assetOptions(kind, selected) {
    const list = (state.project.assets || []).filter((a) => a.kind === kind);
    return `<option value="">— нет —</option>${list
      .map((a) => `<option value="${U.escapeHtml(a.id)}" ${selected === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`)
      .join('')}`;
  }

  function variableOptions(selected) {
    return `<option value="">—</option>${state.project.variables
      .map((v) => `<option value="${U.escapeHtml(v.name)}" ${selected === v.name ? 'selected' : ''}>${U.escapeHtml(v.name)}</option>`)
      .join('')}`;
  }

  function targetOptions(selected, allowEnd) {
    return `<option value="">— не задано —</option>${allowEnd ? `<option value="END" ${selected === 'END' ? 'selected' : ''}>END</option>` : ''}${state.project.nodes
      .filter((n) => !n.isStart)
      .map((n) => `<option value="${U.escapeHtml(n.id)}" ${selected === n.id ? 'selected' : ''}>${U.escapeHtml(n.title)} (${U.escapeHtml(n.id)})</option>`)
      .join('')}`;
  }

  function conditionPreview(expression) {
    if (!expression || !expression.trim()) return 'Условия нет — выбор всегда доступен.';
    const result = U.evalCondition(expression, U.variablesMap(state.project));
    return result.ok
      ? `Сейчас: <b>${result.value ? 'истина' : 'ложь'}</b> · ${U.escapeHtml(expression)}`
      : `<span style="color:#ef9a91">Ошибка: ${U.escapeHtml(result.error)}</span>`;
  }

  function portOptions(targetId, selected) {
    const target = U.nodeById(state.project, targetId);
    if (!target || target.isStart) return '<option value="in">—</option>';
    return target.inputs
      .map(
        (input) =>
          `<option value="${U.escapeHtml(input.id)}" ${selected === input.id ? 'selected' : ''}>${U.escapeHtml(input.name)} (${U.escapeHtml(input.id)})</option>`
      )
      .join('');
  }

  function inputEditorHtml(current, input) {
    return `
      <div class="input-editor" data-input-id="${U.escapeHtml(input.id)}">
        <div class="input-editor-head">
          <span class="input-dot">→</span>
          <input data-input-field="name" value="${U.escapeHtml(input.name)}" aria-label="Название входа" />
          <span class="tag">${U.escapeHtml(input.id)}</span>
          ${
            current.inputs.length > 1
              ? `<button class="tiny-btn" data-input-action="delete" data-input-id="${U.escapeHtml(input.id)}" title="Удалить вход">×</button>`
              : ''
          }
        </div>
        ${conditionsEditorHtml(input, 'input', input.id)}
      </div>`;
  }

  function conditionsEditorHtml(owner, scope, ownerId) {
    const conditions = owner.conditions || [];
    return `
      <div class="conditions-editor" data-cond-scope="${scope}" data-cond-owner="${U.escapeHtml(ownerId)}">
        <div class="condition-head">
          <span>Условия · ${conditions.length}</span>
          <div class="condition-head-actions">
            <select data-cond-mode title="Как объединять условия">
              <option value="all" ${owner.conditionMode !== 'any' ? 'selected' : ''}>все</option>
              <option value="any" ${owner.conditionMode === 'any' ? 'selected' : ''}>любое</option>
            </select>
            <button class="tiny-btn" data-cond-action="add" data-cond-scope="${scope}" data-cond-owner="${U.escapeHtml(ownerId)}" title="Добавить условие">＋</button>
          </div>
        </div>
        ${
          conditions.length
            ? conditions
                .map((condition, index) =>
                  conditionRowHtml(condition, index, scope, ownerId)
                )
                .join('')
            : '<div class="hint" style="margin:6px 0">Условий нет — выбор/вход всегда доступен.</div>'
        }
      </div>`;
  }

  function conditionRowHtml(condition, index, scope, ownerId) {
    return `
      <div class="condition-row" data-cond-index="${index}" data-cond-scope="${scope}" data-cond-owner="${U.escapeHtml(ownerId)}">
        <div class="condition-row-top">
          <select data-cond-field="type">
            <option value="variable" ${condition.type === 'variable' ? 'selected' : ''}>переменная</option>
            <option value="expression" ${condition.type === 'expression' ? 'selected' : ''}>выражение</option>
            <option value="special" ${condition.type === 'special' ? 'selected' : ''}>особое</option>
          </select>
          <label class="condition-negate" title="Инвертировать">
            <input type="checkbox" data-cond-field="negate" ${condition.negate ? 'checked' : ''} /> не
          </label>
          <button class="tiny-btn" data-cond-action="delete" data-cond-scope="${scope}" data-cond-owner="${U.escapeHtml(ownerId)}" data-cond-index="${index}" title="Удалить">×</button>
        </div>
        ${
          condition.type === 'variable'
            ? `<div class="condition-fields three">
                <select data-cond-field="variable">${variableOptions(condition.variable)}</select>
                <select data-cond-field="op">
                  ${['>=', '<=', '>', '<', '==', '!=']
                    .map((op) => `<option value="${op}" ${condition.op === op ? 'selected' : ''}>${op}</option>`)
                    .join('')}
                </select>
                <input type="number" data-cond-field="value" value="${Number(condition.value) || 0}" />
              </div>`
            : condition.type === 'expression'
              ? `<input class="condition-expression" data-cond-field="expression" value="${U.escapeHtml(condition.expression)}" placeholder="prestige >= 6 and flag_east == 1" />`
              : `<div class="condition-fields three">
                  <select data-cond-field="special">
                    <option value="visited" ${condition.special === 'visited' ? 'selected' : ''}>посещена сцена</option>
                    <option value="choice_taken" ${condition.special === 'choice_taken' ? 'selected' : ''}>выбран вариант</option>
                  </select>
                  <select data-cond-field="target" style="grid-column: span 2">
                    ${specialTargetOptions(condition)}
                  </select>
                </div>`
        }
      </div>`;
  }

  function specialTargetOptions(condition) {
    if (condition.special === 'choice_taken') {
      const options = [];
      for (const node of state.project.nodes) {
        for (const choice of node.choices) {
          options.push(
            `<option value="${U.escapeHtml(choice.id)}" ${condition.target === choice.id ? 'selected' : ''}>${U.escapeHtml(node.title)} → ${U.escapeHtml(choice.label)}</option>`
          );
        }
      }
      return options.join('') || '<option value="">— нет выборов —</option>';
    }
    return (
      state.project.nodes
        .map(
          (node) =>
            `<option value="${U.escapeHtml(node.id)}" ${condition.target === node.id ? 'selected' : ''}>${U.escapeHtml(node.title)}</option>`
        )
        .join('') || '<option value="">— нет сцен —</option>'
    );
  }

  // --------------------------------------------------------- inspector events

  function bindInspector() {
    refs.inspector.addEventListener('click', (event) => {
      const selectionAction = event.target.closest('[data-selection-action]');
      if (selectionAction) {
        if (selectionAction.dataset.selectionAction === 'wrap-function') wrapSelectionInFunction();
        else if (selectionAction.dataset.selectionAction === 'clear') clearSelection();
        return;
      }
      const functionToggle = event.target.closest('[data-function-toggle]');
      if (functionToggle) {
        event.stopPropagation();
        toggleFunctionCollapsed(functionToggle.dataset.functionToggle);
        return;
      }
      const functionAction = event.target.closest('[data-function-action]');
      if (functionAction) {
        const fn = selectedFunction();
        if (!fn) return;
        if (functionAction.dataset.functionAction === 'toggle') toggleFunctionCollapsed(fn.id);
        else if (functionAction.dataset.functionAction === 'delete') deleteFunction(fn.id, true);
        else if (functionAction.dataset.functionAction === 'add-input') {
          const member = fn.members
            .map((id) => U.nodeById(state.project, id))
            .find((item) => item && item.inputs.length && !item.isStart);
          if (!member) {
            toast('В функции нет сцен с входами', 'error');
            return;
          }
          pushHistory();
          fn.inputs = fn.inputs || [];
          fn.inputs.push({
            id: U.uid('fin'),
            name: `Вход ${(fn.inputs || []).length + 1}`,
            targetNodeId: member.id,
            targetPort: member.inputs[0].id,
          });
          sanitizeFunctionPorts(fn);
          setDirty(true);
          renderAll();
          pushHistory();
        } else if (functionAction.dataset.functionAction === 'remove-input') {
          pushHistory();
          fn.inputs = (fn.inputs || []).filter(
            (input) => input.id !== functionAction.dataset.portId
          );
          setDirty(true);
          renderAll();
          pushHistory();
        } else if (functionAction.dataset.functionAction === 'add-output') {
          const member = fn.members
            .map((id) => U.nodeById(state.project, id))
            .find((item) => item && U.nodeOutLinks(item).length);
          if (!member) {
            toast('В функции нет сцен с выходами', 'error');
            return;
          }
          const link = U.nodeOutLinks(member)[0];
          pushHistory();
          fn.outputs = fn.outputs || [];
          fn.outputs.push({
            id: U.uid('fout'),
            name: link.label || 'Выход',
            sourceNodeId: member.id,
            sourceKey: link.key,
          });
          sanitizeFunctionPorts(fn);
          setDirty(true);
          renderAll();
          pushHistory();
        } else if (functionAction.dataset.functionAction === 'remove-output') {
          pushHistory();
          fn.outputs = (fn.outputs || []).filter(
            (output) => output.id !== functionAction.dataset.portId
          );
          setDirty(true);
          renderAll();
          pushHistory();
        }
        return;
      }
      const removeMember = event.target.closest('[data-function-remove-member]');
      if (removeMember) {
        const fn = selectedFunction();
        if (!fn) return;
        pushHistory();
        fn.members = fn.members.filter((id) => id !== removeMember.dataset.functionRemoveMember);
        sanitizeFunctionPorts(fn);
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      const condAction = event.target.closest('[data-cond-action]');
      if (condAction) {
        const current = node();
        if (!current) return;
        const editor = condAction.closest('.conditions-editor');
        const scope = editor?.dataset.condScope;
        const owner = conditionOwner(scope, editor, current);
        if (!owner) return;
        pushHistory();
        if (condAction.dataset.condAction === 'add') {
          owner.conditions.push(U.newCondition('variable'));
        } else {
          const row = condAction.closest('.condition-row');
          owner.conditions.splice(Number(row?.dataset.condIndex), 1);
        }
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      const inputAction = event.target.closest('[data-input-action]');
      if (inputAction) {
        const current = node();
        if (!current) return;
        pushHistory();
        if (inputAction.dataset.inputAction === 'add') {
          if (current.isStart) {
            toast('У стартовой сцены не может быть входов', 'error');
            return;
          }
          let id = 'input';
          let index = 2;
          while (current.inputs.some((input) => input.id === id)) id = `input_${index++}`;
          current.inputs.push({
            id,
            name: `Вход ${current.inputs.length + 1}`,
            conditions: [],
            conditionMode: 'all',
          });
        } else {
          const inputId = inputAction.dataset.inputId;
          current.inputs = current.inputs.filter((input) => input.id !== inputId);
          sanitizeAllFunctionPorts();
          const fallback = current.inputs[0]?.id || 'in';
          for (const other of state.project.nodes) {
            for (const link of U.nodeOutLinks(other)) {
              if (link.target !== current.id || link.targetPort !== inputId) continue;
              if (link.choiceId) {
                const choice = other.choices.find((item) => item.id === link.choiceId);
                if (choice) choice.targetPort = fallback;
              } else if (link.key === 'multi') {
                other.multiTargetPort = fallback;
              } else if (link.key === 'if:true') {
                other.ifTruePort = fallback;
              } else if (link.key === 'if:false') {
                other.ifFalsePort = fallback;
              } else if (link.key === 'next' || link.key === 'seq:after') {
                other.nextPort = fallback;
              } else if (link.key.startsWith('seq:')) {
                const output = other.outputs.find(
                  (item) => `seq:${item.id}` === link.key
                );
                if (output) output.targetPort = fallback;
              }
            }
          }
        }
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      const actionEl = event.target.closest('[data-inspector-action]');
      if (!actionEl) return;
      event.stopPropagation();
      const name = actionEl.dataset.inspectorAction;
      if (name === 'set-start') setStart(state.selectedNodeId);
      else if (name === 'duplicate-node') duplicateNode(state.selectedNodeId);
      else if (name === 'play-from') openPlaytest(state.selectedNodeId);
      else if (name === 'delete-node') deleteNode(state.selectedNodeId);
      else if (name === 'detach-panel') floatPanel('right');
      else if (name === 'add-choice') addChoice();
      else if (name === 'move-choice') {
        const current = node();
        if (!current) return;
        const index = current.choices.findIndex((c) => c.id === actionEl.dataset.choiceId);
        const next = index + Number(actionEl.dataset.direction || 0);
        if (index < 0 || next < 0 || next >= current.choices.length) return;
        pushHistory();
        [current.choices[index], current.choices[next]] = [current.choices[next], current.choices[index]];
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'duplicate-choice') {
        const current = node();
        if (!current) return;
        const index = current.choices.findIndex((c) => c.id === actionEl.dataset.choiceId);
        if (index < 0) return;
        pushHistory();
        const copy = {
          ...U.clone(current.choices[index]),
          id: U.uid('choice'),
          label: `${current.choices[index].label} — копия`,
        };
        current.choices.splice(index + 1, 0, copy);
        state.selectedChoiceId = copy.id;
        setDirty(true);
        renderAll();
        pushHistory();
      }
      else if (name === 'delete-choice') {
        const current = node();
        if (!current) return;
        const choice = current.choices.find((c) => c.id === actionEl.dataset.choiceId);
        if (!choice || !confirm(`Удалить выбор «${choice.label}»?`)) return;
        pushHistory();
        current.choices = current.choices.filter((c) => c.id !== choice.id);
        sanitizeAllFunctionPorts();
        state.selectedChoiceId = null;
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'add-effect') {
        const current = node();
        const choice = current?.choices.find((c) => c.id === state.selectedChoiceId);
        if (!choice) return;
        pushHistory();
        choice.effects.push({ variable: state.project.variables[0]?.name || '', op: '+=', value: 1 });
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'delete-effect') {
        const current = node();
        const choice = current?.choices.find((c) => c.id === state.selectedChoiceId);
        if (!choice) return;
        pushHistory();
        choice.effects.splice(Number(actionEl.dataset.effectIndex), 1);
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'add-event-effect') {
        const current = node();
        if (!current) return;
        pushHistory();
        current.event.effects.push({
          variable: state.project.variables[0]?.name || '',
          op: '+=',
          value: 1,
        });
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'delete-event-effect') {
        const current = node();
        if (!current) return;
        pushHistory();
        current.event.effects.splice(Number(actionEl.dataset.effectIndex), 1);
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'add-seq-output') {
        const current = node();
        if (!current) return;
        pushHistory();
        current.outputs.push({
          id: U.uid('out'),
          name: `Выход ${current.outputs.length + 1}`,
          target: '',
          targetPort: 'in',
          waypoints: [],
        });
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'delete-seq-output') {
        const current = node();
        if (!current) return;
        pushHistory();
        current.outputs = current.outputs.filter(
          (output) => output.id !== actionEl.dataset.outputId
        );
        sanitizeAllFunctionPorts();
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'move-seq-output') {
        const current = node();
        if (!current) return;
        const index = current.outputs.findIndex(
          (output) => output.id === actionEl.dataset.outputId
        );
        const next = index + Number(actionEl.dataset.direction || 0);
        if (index < 0 || next < 0 || next >= current.outputs.length) return;
        pushHistory();
        [current.outputs[index], current.outputs[next]] = [
          current.outputs[next],
          current.outputs[index],
        ];
        setDirty(true);
        renderAll();
        pushHistory();
      } else if (name === 'add-dialogue') {
        const current = node();
        if (!current) return;
        pushHistory();
        current.dialogues = current.dialogues || [];
        current.dialogues.push({ id: U.uid('dlg'), speaker: '', text: '' });
        setDirty(true);
        renderAll();
        pushHistory();
        requestAnimationFrame(() => {
          const rows = $$('[data-dialogue-id]', refs.inspector);
          rows[rows.length - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      } else if (name === 'delete-dialogue') {
        const current = node();
        if (!current) return;
        pushHistory();
        current.dialogues = (current.dialogues || []).filter(
          (dialogue) => dialogue.id !== actionEl.dataset.dialogueId
        );
        setDirty(true);
        renderAll();
        pushHistory();
      }
      return;
    });

    refs.inspector.addEventListener('click', (event) => {
      if (event.target.closest('[data-inspector-action]')) return;
      const toggle = event.target.closest('[data-choice-toggle]');
      if (!toggle) return;
      state.selectedChoiceId =
        state.selectedChoiceId === toggle.dataset.choiceToggle
          ? null
          : toggle.dataset.choiceToggle;
      renderInspector();
      requestAnimationFrame(() => {
        const el = $(`[data-choice-editor="${cssEscape(state.selectedChoiceId || '')}"]`, refs.inspector);
        el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    });

    refs.inspector.addEventListener('input', handleInspectorField);
    refs.inspector.addEventListener('change', handleInspectorField);
  }

  function conditionOwner(scope, editor, current) {
    if (!current) return null;
    if (scope === 'if') return current;
    if (scope === 'choice') {
      return current.choices.find((choice) => choice.id === state.selectedChoiceId) || null;
    }
    return current.inputs.find((input) => input.id === editor?.dataset.condOwner) || null;
  }

  function handleInspectorField(event) {
    const target = event.target;
    if (!target.matches('input, textarea, select')) return;
    const functionField = target.dataset.functionField;
    if (functionField) {
      const fn = selectedFunction();
      if (!fn) return;
      fn[functionField] =
        functionField === 'collapsed' ? target.checked : target.value;
      setDirty(true);
      renderCanvas();
      renderTabs();
      const heading = $('.inspector-head h2', refs.inspector);
      if (heading && functionField === 'title') heading.textContent = fn.title;
      renderLeft();
      return;
    }
    if (target.matches('[data-function-add-node]')) {
      const fn = selectedFunction();
      const nodeId = target.value;
      if (!fn || !nodeId) return;
      pushHistory();
      for (const group of state.project.functions || []) {
        group.members = group.members.filter((id) => id !== nodeId);
      }
      fn.members.push(nodeId);
      setDirty(true);
      renderAll();
      pushHistory();
      return;
    }
    const fnInputField = target.dataset.fnInputField;
    if (fnInputField) {
      const fn = selectedFunction();
      const row = target.closest('[data-fn-input-id]');
      const input = fn?.inputs.find((item) => item.id === row?.dataset.fnInputId);
      if (!fn || !input) return;
      input[fnInputField] = target.value;
      if (fnInputField === 'targetNodeId') {
        const member = U.nodeById(state.project, input.targetNodeId);
        input.targetPort = member?.inputs[0]?.id || 'in';
        setDirty(true);
        renderAll();
        return;
      }
      setDirty(true);
      renderCanvas();
      return;
    }
    const fnOutputField = target.dataset.fnOutputField;
    if (fnOutputField) {
      const fn = selectedFunction();
      const row = target.closest('[data-fn-output-id]');
      const output = fn?.outputs.find((item) => item.id === row?.dataset.fnOutputId);
      if (!fn || !output) return;
      output[fnOutputField] = target.value;
      if (fnOutputField === 'sourceNodeId') {
        const member = U.nodeById(state.project, output.sourceNodeId);
        output.sourceKey = member ? U.nodeOutLinks(member)[0]?.key || '' : '';
        setDirty(true);
        renderAll();
        return;
      }
      setDirty(true);
      renderCanvas();
      return;
    }
    const current = node();
    if (!current) return;
    const dialogueField = target.dataset.dialogueField;
    if (dialogueField) {
      const row = target.closest('[data-dialogue-id]');
      const dialogue = (current.dialogues || []).find(
        (item) => item.id === row?.dataset.dialogueId
      );
      if (!dialogue) return;
      dialogue[dialogueField] = target.value;
      if (
        dialogueField === 'speaker' &&
        event.type === 'change' &&
        String(target.value || '').trim()
      ) {
        const name = String(target.value).trim();
        if (!(state.project.characters || []).some((character) => character.name === name)) {
          state.project.characters = state.project.characters || [];
          state.project.characters.push({ id: U.uid('char'), name, avatar: '' });
          renderLeft();
        }
      }
      if (dialogueField === 'speaker') {
        const avatarEl = $('.avatar', row);
        if (avatarEl) avatarEl.outerHTML = avatarMarkup(dialogue.speaker, 'avatar-sm');
      }
      setDirty(true);
      renderCanvas();
      return;
    }
    const eventField = target.dataset.eventField;
    if (eventField) {
      current.event[eventField] =
        target.type === 'checkbox' ? target.checked : target.value;
      setDirty(true);
      renderCanvas();
      renderLeft();
      return;
    }
    const eventEffectField = target.dataset.eventEffectField;
    if (eventEffectField) {
      const row = target.closest('[data-event-effect-index]');
      const effect = current.event.effects[Number(row?.dataset.eventEffectIndex)];
      if (!effect) return;
      effect[eventEffectField] =
        eventEffectField === 'value' ? Number(target.value) || 0 : target.value;
      setDirty(true);
      renderCanvas();
      return;
    }
    const seqOutputField = target.dataset.seqOutputField;
    if (seqOutputField) {
      const row = target.closest('[data-seq-output-id]');
      const output = current.outputs.find((item) => item.id === row?.dataset.seqOutputId);
      if (!output) return;
      output[seqOutputField] = target.value;
      if (seqOutputField === 'target') {
        const targetNode = U.nodeById(state.project, output.target);
        if (targetNode && !targetNode.inputs.some((input) => input.id === output.targetPort)) {
          output.targetPort = targetNode.inputs[0]?.id || 'in';
        }
        setDirty(true);
        renderAll();
        return;
      }
      setDirty(true);
      renderCanvas();
      renderLeft();
      return;
    }
    const conditionField = target.dataset.condField;
    if (conditionField) {
      const editor = target.closest('.conditions-editor');
      const row = target.closest('.condition-row');
      if (!editor || !row) return;
      const scope = editor.dataset.condScope;
      const owner = conditionOwner(scope, editor, current);
      if (!owner) return;
      const index = Number(row.dataset.condIndex);
      const condition = owner.conditions[index];
      if (!condition) return;
      condition[conditionField] =
        target.type === 'checkbox'
          ? target.checked
          : conditionField === 'value'
            ? Number(target.value) || 0
            : target.value;
      setDirty(true);
      if (conditionField === 'type' || conditionField === 'special' || conditionField === 'target') {
        renderAll();
      } else {
        renderCanvas();
        renderEdges();
      }
      return;
    }
    const conditionMode = target.hasAttribute('data-cond-mode');
    if (conditionMode) {
      const editor = target.closest('.conditions-editor');
      if (!editor) return;
      const scope = editor.dataset.condScope;
      const owner = conditionOwner(scope, editor, current);
      if (!owner) return;
      owner.conditionMode = target.value === 'any' ? 'any' : 'all';
      setDirty(true);
      renderCanvas();
      renderEdges();
      return;
    }
    const inputField = target.dataset.inputField;
    if (inputField) {
      const row = target.closest('[data-input-id]');
      const input = current.inputs.find((i) => i.id === row?.dataset.inputId);
      if (!input) return;
      input[inputField] = target.value;
      setDirty(true);
      renderCanvas();
      renderEdges();
      return;
    }
    const nodeField = target.dataset.nodeField;
    const choiceField = target.dataset.choiceField;
    const effectField = target.dataset.effectField;
    const effectRow = target.closest('[data-effect-index]');
    if (nodeField) {
      const value = target.type === 'checkbox' ? target.checked : target.value;
      if (nodeField === 'kind') {
        applyNodeKind(current, value);
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      if (nodeField === 'functionId') {
        assignNodeToFunction(current.id, value);
        return;
      }
      if (nodeField === 'isStart') {
        if (value) setStart(current.id);
        else {
          current.isStart = false;
          setDirty(true);
          renderAll();
        }
        return;
      }
      if (nodeField === 'isEnd') {
        applyNodeKind(current, value ? 'end' : 'scene');
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      current[nodeField] = value;
      if (nodeField === 'multiSelect') {
        applyNodeKind(current, value ? 'multi' : 'scene');
        setDirty(true);
        renderAll();
        pushHistory();
        return;
      }
      if (nodeField === 'multiTarget') {
        const target = U.nodeById(state.project, current.multiTarget);
        if (target && !target.inputs.some((input) => input.id === current.multiTargetPort)) {
          current.multiTargetPort = target.inputs[0].id;
        }
        setDirty(true);
        renderAll();
        return;
      }
      if (nodeField === 'next' || nodeField === 'ifTrue' || nodeField === 'ifFalse') {
        const targetNode = U.nodeById(state.project, current[nodeField]);
        const portField =
          nodeField === 'next' ? 'nextPort' : nodeField === 'ifTrue' ? 'ifTruePort' : 'ifFalsePort';
        if (
          targetNode &&
          !targetNode.inputs.some((input) => input.id === current[portField])
        ) {
          current[portField] = targetNode.inputs[0]?.id || 'in';
        }
        setDirty(true);
        renderAll();
        return;
      }
      if (nodeField === 'color') {
        setDirty(true);
        renderCanvas();
        return;
      }
      setDirty(true);
      renderCanvas();
      renderEdges();
      if (nodeField === 'title') {
        const heading = $('.inspector-head h2', refs.inspector);
        if (heading) heading.textContent = current.title;
        renderLeft();
      }
      return;
    }
    if (choiceField) {
      const choice = current.choices.find((c) => c.id === state.selectedChoiceId);
      if (!choice) return;
      choice[choiceField] = target.type === 'checkbox' ? target.checked : target.value;
      if (choiceField === 'lock') {
        setDirty(true);
        renderAll();
        return;
      }
      if (choiceField === 'target') {
        const target = U.nodeById(state.project, choice.target);
        if (target && !target.inputs.some((input) => input.id === choice.targetPort)) {
          choice.targetPort = target.inputs[0].id;
        }
        setDirty(true);
        renderAll();
        return;
      }
      if (choiceField === 'label') {
        const head = $(`[data-choice-editor="${cssEscape(choice.id)}"] .choice-editor-head .choice-label`, refs.inspector);
        if (head) head.textContent = choice.label;
      }
      setDirty(true);
      renderCanvas();
      renderEdges();
      return;
    }
    if (effectField && effectRow) {
      const choice = current.choices.find((c) => c.id === state.selectedChoiceId);
      if (!choice) return;
      const effect = choice.effects[Number(effectRow.dataset.effectIndex)];
      if (!effect) return;
      effect[effectField] = effectField === 'value' ? Number(target.value) || 0 : target.value;
      setDirty(true);
      renderCanvas();
      renderEdges();
    }
  }

  function applyNodeKind(current, kind) {
    if (!U.NODE_KINDS.includes(kind) || !current) return;
    current.kind = kind;
    current.isEnd = kind === 'end';
    current.multiSelect = kind === 'multi';
    if (kind === 'end') current.isStart = false;
    if (kind === 'if') {
      if (!Array.isArray(current.conditions)) current.conditions = [];
      current.conditionMode = current.conditionMode || 'all';
    }
    if (kind === 'sequencer' && !current.outputs.length) {
      current.outputs.push({
        id: U.uid('out'),
        name: 'Выход 1',
        target: '',
        targetPort: 'in',
        waypoints: [],
      });
    }
    if (kind === 'event' && !current.event.name) {
      current.event.name = nextEventName();
    }
    if (kind === 'multi' && !current.multiTarget) {
      const candidate = state.project.nodes.find((item) => item.id !== current.id);
      current.multiTarget = candidate?.id || '';
      current.multiTargetPort = candidate?.inputs[0]?.id || 'in';
    }
    sanitizeAllFunctionPorts();
  }

  function assignNodeToFunction(nodeId, functionId) {
    pushHistory();
    for (const fn of state.project.functions || []) {
      fn.members = fn.members.filter((id) => id !== nodeId);
    }
    if (functionId) {
      const fn = functionById(functionId);
      if (fn && !fn.members.includes(nodeId)) fn.members.push(nodeId);
    }
    sanitizeAllFunctionPorts();
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function sanitizeFunctionPorts(fn) {
    if (!fn) return;
    const members = new Set(fn.members);
    const inputKeys = new Set();
    const outputKeys = new Set();
    fn.inputs = (fn.inputs || []).filter((input) => {
      const target = U.nodeById(state.project, input.targetNodeId);
      if (!target || !members.has(target.id)) return false;
      if (!target.inputs.some((port) => port.id === input.targetPort)) return false;
      const key = `${target.id}:${input.targetPort}`;
      if (inputKeys.has(key)) return false;
      inputKeys.add(key);
      return true;
    });
    fn.outputs = (fn.outputs || []).filter((output) => {
      const source = U.nodeById(state.project, output.sourceNodeId);
      if (!source || !members.has(source.id)) return false;
      if (!U.nodeOutLinks(source).some((link) => link.key === output.sourceKey)) return false;
      const key = `${source.id}:${output.sourceKey}`;
      if (outputKeys.has(key)) return false;
      outputKeys.add(key);
      return true;
    });
  }

  function sanitizeAllFunctionPorts() {
    for (const fn of state.project.functions || []) sanitizeFunctionPorts(fn);
  }

  // --------------------------------------------------------------- playtest

  function openPlaytest(fromNodeId) {
    const start = fromNodeId
      ? U.nodeById(state.project, fromNodeId)
      : state.project.nodes.find((n) => n.isStart);
    if (!start) {
      toast('Сначала выберите стартовую сцену', 'error');
      return;
    }
    state.play = {
      vars: U.variablesMap(state.project),
      nodeId: start.id,
      selected: new Set(),
      stack: [],
      done: false,
      visited: new Set(),
      takenChoices: new Set(),
      seqStack: [],
      firedEvents: new Set(),
      achievements: new Set(),
    };
    enterPlayNode();
    settlePlay();
    renderPlaytest();
  }

  function closeModal() {
    refs.modalRoot.innerHTML = '';
    state.play = null;
  }

  function renderPlaytest() {
    const play = state.play;
    if (!play) return;
    const earnedAchievements = (state.project.achievements || []).filter((achievement) =>
      play.achievements?.has(achievement.id)
    );
    const earnedAchievementsHtml = earnedAchievements.length
      ? earnedAchievements
          .map(
            (achievement) =>
              `<div class="achievement-chip"><span class="achievement-chip-icon">${achievementIconMarkup(achievement)}</span><span><b>${U.escapeHtml(achievement.title)}</b>${achievement.description ? `<small>${U.escapeHtml(achievement.description)}</small>` : ''}</span></div>`
          )
          .join('')
      : '<div class="hint">Пока нет полученных достижений.</div>';
    const current = U.nodeById(state.project, play.nodeId);
    if (!current || play.done || U.nodeKind(current) === 'end') {
      refs.modalRoot.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal playtest-modal" style="max-width:620px">
            <div class="modal-head"><h2>Playtest</h2><button class="btn ghost" data-modal-close>Закрыть</button></div>
            <div class="modal-body">
              <div class="playtest-result">${current ? U.escapeHtml(current.text) : 'История завершена.'}<br /><br />— Конец —</div>
              <div class="playtest-achievements"><h4>Достижения</h4>${earnedAchievementsHtml}</div>
              <div class="playtest-actions">
                <button class="btn accent" data-play-restart>Начать заново</button>
                <button class="btn ghost" data-modal-close>Вернуться в редактор</button>
              </div>
            </div>
          </div>
        </div>`;
      return;
    }
    const illustration = U.assetById(state.project, current.illustration);
    const music = U.assetById(state.project, current.music);
    const choices = current.choices || [];
    const kind = U.nodeKind(current);
    const multi = kind === 'multi';
    const multiTarget = current.multiTarget ? U.nodeById(state.project, current.multiTarget) : null;
    const multiPort =
      multiTarget?.inputs.find((input) => input.id === current.multiTargetPort) ||
      multiTarget?.inputs[0];
    const multiPortOk = !multiTarget || U.inputAvailable(multiPort, play.vars, {
      visited: play.visited,
      takenChoices: play.takenChoices,
    });
    const isFlowNode = kind === 'text' || kind === 'event' || (kind === 'scene' && !choices.length);
    const eventIntro =
      kind === 'event'
        ? `<div class="playtest-event"><span class="playtest-event-mark">⚡</span><b>${U.escapeHtml(current.event.name || 'событие')}</b>${
            current.event.payload ? `<code>${U.escapeHtml(current.event.payload)}</code>` : ''
          }${current.event.once ? '<span class="tag">once</span>' : ''}${
            play.firedEvents.has(current.id) ? '<span class="tag">уже сработало</span>' : ''
          }</div>`
        : '';
    const kindLabel = kind === 'event' ? 'Событие' : kind === 'text' ? 'Текстовый блок' : 'Сцена';
    const playDialogueHtml = (current.dialogues || [])
      .filter((dialogue) => String(dialogue.text || '').trim())
      .map(
        (dialogue) =>
          `<div class="playtest-dialogue">${avatarMarkup(dialogue.speaker, 'avatar-lg')}<div class="playtest-dialogue-body">${dialogue.speaker ? `<b>${U.escapeHtml(dialogue.speaker)}</b>` : ''}<span>${U.escapeHtml(dialogue.text)}</span></div></div>`
      )
      .join('');
    refs.modalRoot.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal playtest-modal">
          <div class="modal-head">
            <h2>Playtest · ${U.escapeHtml(state.project.title)}</h2>
            <button class="btn ghost" data-play-back ${play.stack.length ? '' : 'disabled'}>← Назад</button>
            <button class="btn ghost" data-play-restart>Заново</button>
            <button class="btn ghost" data-modal-close>Закрыть</button>
          </div>
          <div class="modal-body">
            <div class="playtest-grid">
              <div class="playtest-scene">
                ${illustration ? `<div class="playtest-image"><img src="${illustration.dataUrl}" alt="" /></div>` : ''}
                <div class="playtest-content">
                  <div class="playtest-kicker">${U.escapeHtml(current.chapter || kindLabel)}</div>
                  <div class="playtest-title">${U.escapeHtml(current.log || current.title)}</div>
                  ${eventIntro}
                  <div class="playtest-text">${U.escapeHtml(current.text || (playDialogueHtml ? '' : '...'))}</div>
                  ${playDialogueHtml ? `<div class="playtest-dialogues">${playDialogueHtml}</div>` : ''}
                  ${
                    music
                      ? `<div class="playtest-audio"><audio controls loop src="${music.dataUrl}"></audio></div>`
                      : ''
                  }
                </div>
              </div>
              <aside>
                <div class="playtest-vars">
                  <h4>Переменные</h4>
                  ${state.project.variables
                    .map(
                      (v) =>
                        `<span class="var-chip">${U.escapeHtml(v.name)} <b>${Number(play.vars[v.name]) || 0}</b></span>`
                    )
                    .join('')}
                </div>
                <div class="playtest-choices">
                  ${
                    isFlowNode
                      ? `<div class="hint" style="margin-bottom:6px">${
                          current.next
                            ? `Продолжение: ${U.escapeHtml(targetTitle(current.next))}`
                            : 'У этого узла нет продолжения — ветка завершится.'
                        }</div>
                        <button class="btn accent" data-play-next>${current.next ? 'Продолжить →' : 'Завершить ветку'}</button>`
                      : multi
                      ? `<div class="hint" style="margin-bottom:4px">${U.escapeHtml(current.multiPrompt || 'Выберите всё, что хотите сделать:')}</div>${choices
                          .map((choice, index) => multiChoiceHtml(choice, index, play))
                          .join('')}
                        ${multiPortOk ? '' : '<div class="hint" style="color:#ef9a91">Вход цели закрыт условием.</div>'}
                        <button class="btn accent" data-play-continue ${play.selected.size && multiPortOk ? '' : 'disabled'}>Продолжить →</button>`
                      : choices.length
                        ? choices.map((choice, index) => playChoiceHtml(choice, index, play)).join('')
                        : '<div class="empty-note">Нет выборов. История завершается.</div>'
                  }
                </div>
                <div class="playtest-achievements">
                  <h4>Достижения</h4>
                  ${earnedAchievementsHtml}
                </div>
                ${
                  kind === 'sequencer'
                    ? '<div class="hint">Секвенсер не показывается игроку: его выходы проигрываются автоматически по порядку.</div>'
                    : ''
                }
                ${
                  current.arcEnd
                    ? '<div class="hint" style="margin-top:10px">Это конец главы: в игре здесь появятся последствия.</div>'
                    : ''
                }
              </aside>
            </div>
          </div>
        </div>
      </div>`;
  }

  function playChoiceHtml(choice, index, play) {
    const available = playableChoice(choice, index, play);
    return `
      <button class="play-choice ${available ? '' : 'locked'}" data-play-choice="${index}" ${available ? '' : 'disabled'}>
        <span class="choice-index">${index + 1}</span>
        <span class="play-choice-main">
          <span class="play-choice-label">${U.escapeHtml(choice.label)}</span>
          ${choice.description ? `<span class="play-choice-desc">${U.escapeHtml(choice.description)}</span>` : ''}
          ${choice.lock !== 'none' || choice.conditions?.length ? `<span class="play-choice-lock">${choiceLockText(choice, play.vars)}</span>` : ''}
        </span>
      </button>`;
  }

  function multiChoiceHtml(choice, index, play) {
    const available = playableChoice(choice, index, play);
    const selected = play.selected.has(index);
    return `
      <label class="play-choice ${available ? '' : 'locked'} ${selected ? 'selected' : ''}" data-multi-choice="${index}">
        <input type="checkbox" ${available ? '' : 'disabled'} ${selected ? 'checked' : ''} />
        <span class="choice-index">${index + 1}</span>
        <span class="play-choice-main">
          <span class="play-choice-label">${U.escapeHtml(choice.label)}</span>
          ${choice.description ? `<span class="play-choice-desc">${U.escapeHtml(choice.description)}</span>` : ''}
          ${choice.lock !== 'none' || choice.conditions?.length ? `<span class="play-choice-lock">${choiceLockText(choice, play.vars)}</span>` : ''}
        </span>
      </label>`;
  }

  function choiceLockText(choice, vars) {
    const parts = [];
    const expression = U.conditionsExpression(choice.conditions, choice.conditionMode);
    if (expression) parts.push(`условие: ${expression}`);
    if (choice.lock === 'blue' || choice.lock === 'red') {
      parts.push(`${choice.lock === 'blue' ? 'синий' : 'красный'} замок · ${choice.costVar} −${choice.costAmount}`);
    }
    if (choice.lock === 'grey') parts.push(`серый замок · нужно ${choice.needVar} ≥ ${choice.needMin}`);
    return parts.join(' · ');
  }

  function playableChoice(choice, _index, play) {
    const context = {
      visited: play.visited,
      takenChoices: play.takenChoices,
    };
    if (!U.choiceAvailable(choice, play.vars, state.project, context)) return false;
    if (choice.target && choice.target !== 'END') {
      const target = U.nodeById(state.project, choice.target);
      const port = target?.inputs.find((input) => input.id === choice.targetPort) || target?.inputs[0];
      if (!U.inputAvailable(port, play.vars, context)) return false;
    }
    return true;
  }

  function playBack() {
    const play = state.play;
    if (!play || !play.stack.length) return;
    const previous = play.stack.pop();
    play.vars = previous.vars;
    play.nodeId = previous.nodeId;
    play.visited = new Set(previous.visited || []);
    play.takenChoices = new Set(previous.takenChoices || []);
    play.seqStack = U.clone(previous.seqStack || []);
    play.firedEvents = new Set(previous.firedEvents || []);
    play.achievements = new Set(previous.achievements || []);
    play.selected = new Set();
    play.done = false;
    renderPlaytest();
  }

  function playContext() {
    return {
      visited: state.play?.visited || new Set(),
      takenChoices: state.play?.takenChoices || new Set(),
    };
  }

  function enterPlayNode() {
    const play = state.play;
    if (!play) return;
    const current = U.nodeById(state.project, play.nodeId);
    if (!current) return;
    play.visited.add(current.id);
    if (U.nodeKind(current) === 'event') {
      const fired = play.firedEvents.has(current.id);
      if (!current.event.once || !fired) {
        U.applyEffects(play.vars, current.event.effects, state.project);
        if (current.event.once) play.firedEvents.add(current.id);
      }
    }
    for (const achievement of state.project.achievements || []) {
      if (achievement.targetNodeId !== current.id || play.achievements.has(achievement.id)) continue;
      play.achievements.add(achievement.id);
      toast(`🏆 Достижение: ${achievement.title}`, 'success');
    }
  }

  function playSnapshot() {
    const play = state.play;
    if (!play) return;
    play.stack.push({
      nodeId: play.nodeId,
      vars: U.clone(play.vars),
      visited: Array.from(play.visited),
      takenChoices: Array.from(play.takenChoices),
      seqStack: U.clone(play.seqStack),
      firedEvents: Array.from(play.firedEvents),
      achievements: Array.from(play.achievements || []),
    });
  }

  function continueSequencerFrame(frame) {
    const play = state.play;
    if (!play) return false;
    const sequencer = U.nodeById(state.project, frame.sequencerId);
    if (!sequencer) {
      play.seqStack.pop();
      return false;
    }
    while (frame.index < sequencer.outputs.length) {
      const output = sequencer.outputs[frame.index];
      if (output.target === 'END') {
        play.done = true;
        return true;
      }
      if (output.target && U.nodeById(state.project, output.target)) {
        play.nodeId = output.target;
        play.selected = new Set();
        enterPlayNode();
        return true;
      }
      frame.index += 1;
    }
    play.seqStack.pop();
    if (sequencer.next === 'END') {
      play.done = true;
      return true;
    }
    if (sequencer.next && U.nodeById(state.project, sequencer.next)) {
      play.nodeId = sequencer.next;
      play.selected = new Set();
      enterPlayNode();
      return true;
    }
    return false;
  }

  function settlePlay() {
    const play = state.play;
    if (!play) return;
    let guard = 0;
    while (!play.done && guard++ < 100) {
      const current = U.nodeById(state.project, play.nodeId);
      if (!current) {
        play.done = true;
        break;
      }
      const kind = U.nodeKind(current);
      if (kind === 'end') {
        play.done = true;
        break;
      }
      if (kind === 'if') {
        const pass = U.checkConditions(
          current.conditions,
          current.conditionMode,
          play.vars,
          playContext()
        );
        const target = pass ? current.ifTrue : current.ifFalse;
        if (!target || target === 'END' || !U.nodeById(state.project, target)) {
          play.done = true;
          break;
        }
        play.nodeId = target;
        play.selected = new Set();
        enterPlayNode();
        continue;
      }
      if (kind === 'sequencer') {
        const frame = { sequencerId: current.id, index: 0 };
        play.seqStack.push(frame);
        if (!continueSequencerFrame(frame)) {
          deadEndPlay();
          break;
        }
        continue;
      }
      break;
    }
    if (guard >= 100) {
      play.done = true;
      toast('Похоже, if/секвенсеры зациклились. Проверьте связи.', 'error');
    }
  }

  function deadEndPlay() {
    const play = state.play;
    if (!play) return;
    let guard = 0;
    while (play.seqStack.length && guard++ < 100) {
      const frame = play.seqStack[play.seqStack.length - 1];
      frame.index += 1;
      if (continueSequencerFrame(frame)) {
        settlePlay();
        return;
      }
    }
    play.done = true;
  }

  function playRoute(target) {
    const play = state.play;
    if (!play) return;
    if (!target || target === 'END' || !U.nodeById(state.project, target)) {
      play.done = true;
      return;
    }
    play.nodeId = target;
    play.selected = new Set();
    enterPlayNode();
    settlePlay();
  }

  function playChoice(index) {
    const play = state.play;
    const current = U.nodeById(state.project, play?.nodeId);
    const choice = current?.choices[index];
    if (!play || !choice || !playableChoice(choice, index, play)) return;
    playSnapshot();
    play.takenChoices.add(choice.id);
    U.spendCost(play.vars, choice, state.project);
    U.applyEffects(play.vars, choice.effects, state.project);
    if (!choice.target || choice.target === 'END' || !U.nodeById(state.project, choice.target)) {
      play.done = true;
    } else {
      playRoute(choice.target);
    }
    play.selected = new Set();
    renderPlaytest();
  }

  function playContinue() {
    const play = state.play;
    const current = U.nodeById(state.project, play?.nodeId);
    if (!play || !current) return;
    if (!play.selected.size) return;
    const target = current.multiTarget ? U.nodeById(state.project, current.multiTarget) : null;
    const targetPort =
      target?.inputs.find((input) => input.id === current.multiTargetPort) ||
      target?.inputs[0];
    if (!U.inputAvailable(targetPort, play.vars, {
      visited: play.visited,
      takenChoices: play.takenChoices,
    })) {
      toast('Вход цели закрыт условием', 'error');
      return;
    }
    playSnapshot();
    for (const index of play.selected) {
      const choice = current.choices[index];
      if (!choice || !playableChoice(choice, index, play)) continue;
      play.takenChoices.add(choice.id);
      U.spendCost(play.vars, choice, state.project);
      U.applyEffects(play.vars, choice.effects, state.project);
    }
    if (!current.multiTarget || current.multiTarget === 'END' || !U.nodeById(state.project, current.multiTarget)) {
      deadEndPlay();
    } else {
      playRoute(current.multiTarget);
    }
    play.selected = new Set();
    renderPlaytest();
  }

  function playNext() {
    const play = state.play;
    const current = U.nodeById(state.project, play?.nodeId);
    if (!play || !current) return;
    playSnapshot();
    if (current.next) playRoute(current.next);
    else deadEndPlay();
    renderPlaytest();
  }

  function bindPlaytest() {
    refs.modalRoot.addEventListener('click', (event) => {
      if (event.target.closest('[data-modal-close]')) {
        closeModal();
        return;
      }
      if (event.target.closest('[data-play-restart]')) {
        openPlaytest();
        return;
      }
      if (event.target.closest('[data-play-back]')) {
        playBack();
        return;
      }
      const multi = event.target.closest('[data-multi-choice]');
      if (multi && state.play) {
        event.preventDefault();
        const index = Number(multi.dataset.multiChoice);
        const current = U.nodeById(state.project, state.play.nodeId);
        const choice = current?.choices[index];
        if (!choice || !playableChoice(choice, index, state.play)) return;
        if (state.play.selected.has(index)) state.play.selected.delete(index);
        else state.play.selected.add(index);
        const checkbox = multi.querySelector('input[type="checkbox"]');
        const isSelected = state.play.selected.has(index);
        multi.classList.toggle('selected', isSelected);
        if (checkbox) checkbox.checked = isSelected;
        const continueButton = $('[data-play-continue]', refs.modalRoot);
        if (continueButton) continueButton.disabled = state.play.selected.size === 0;
        return;
      }
      if (event.target.closest('[data-play-continue]')) {
        playContinue();
        return;
      }
      if (event.target.closest('[data-play-next]')) {
        playNext();
        return;
      }
      const choiceEl = event.target.closest('[data-play-choice]');
      if (choiceEl) {
        playChoice(Number(choiceEl.dataset.playChoice));
      }
    });
  }

  // Attach the inspector/playtest listeners once.
  bindInspector();
  bindPlaytest();

  boot();
})();
