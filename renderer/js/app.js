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
    projectFile: $('#project-file'),
    workspace: $('.workspace'),
    leftPanel: $('.left-panel'),
    floatingLayer: $('#floating-layer'),
    resizeLeft: $('#resize-left'),
    resizeRight: $('#resize-right'),
    leftDetach: $('#left-detach'),
  };

  const state = {
    project: U.demoProject(),
    selectedNodeId: 'scene_start',
    selectedChoiceId: null,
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
    history: [],
    historyIndex: -1,
    restoring: false,
    drag: null,
    panning: null,
    play: null,
    toastTimer: null,
    autosaveTimer: null,
    edgeRaf: 0,
    minimapRaf: 0,
    minimapMap: null,
    suppressHistory: false,
    viewMode: 'graph',
    treePositions: new Map(),
    treeOffsets: new Map(),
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
        haystack: [item.title, item.id, item.text, item.chapter, item.log].join(' ').toLowerCase(),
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
    renderTitle();
    renderCanvas();
    renderLeft();
    renderInspector();
    renderStatus();
    applyTransform();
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
    const edgeTotal = state.project.nodes.reduce(
      (sum, n) => sum + (n.multiSelect ? (n.multiTarget ? 1 : 0) : n.choices.filter((c) => c.target).length),
      0
    );
    refs.nodeCount.textContent = `${nodeTotal} ${plural(nodeTotal, 'сцена', 'сцены', 'сцен')}`;
    refs.edgeCount.textContent = `${edgeTotal} ${plural(edgeTotal, 'связь', 'связи', 'связей')}`;
    refs.selectionLabel.textContent = current
      ? `${current.title}${state.selectedChoiceId ? ' · выбор' : ''}`
      : 'Ничего не выбрано';
    const validation = U.validateProject(state.project);
    const count = validation.errors.length + validation.warnings.length;
    refs.issueCount.textContent = String(count);
    refs.issueCount.classList.toggle('bad', validation.errors.length > 0);
  }

  function renderCanvas() {
    refs.canvasEmpty.hidden = state.project.nodes.length > 0;
    if (state.viewMode === 'tree') computeTreeLayout();
    refs.nodesLayer.innerHTML = state.project.nodes.map(nodeCardHtml).join('');
    applyTransform();
    scheduleEdges();
  }

  function nodeCardHtml(item) {
    if (state.viewMode === 'tree') return treeNodeCardHtml(item);
    const choiceRows = item.multiSelect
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
                <span class="port out choice-port" data-node-id="${U.escapeHtml(item.id)}" data-choice-id="${U.escapeHtml(choice.id)}" title="Потяните к входу другой сцены"></span>
              </div>`;
          })
          .join('');

    const tags = [];
    if (item.chapter) tags.push(`<span class="tag">${U.escapeHtml(item.chapter)}</span>`);
    if (item.illustration) tags.push(`<span class="tag">🖼 ${U.escapeHtml(assetName(item.illustration))}</span>`);
    if (item.music) tags.push(`<span class="tag">♪ ${U.escapeHtml(assetName(item.music))}</span>`);
    if (item.arcEnd) tags.push('<span class="tag">arc_end</span>');
    if (item.customTags) tags.push('<span class="tag">custom tags</span>');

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

    const position = nodePosition(item);
    return `
      <article class="node ${state.selectedNodeId === item.id ? 'selected' : ''} ${item.isStart ? 'start' : ''} ${item.multiSelect ? 'multi' : ''} ${item.isEnd ? 'end' : ''}" data-node-id="${U.escapeHtml(item.id)}" style="left:${position.x}px;top:${position.y}px">
        ${inputPorts}
        ${item.multiSelect ? `<span class="port out multi-port" data-port="out" data-node-id="${U.escapeHtml(item.id)}" title="Общий выход мультивыбора">•</span>` : ''}
        <div class="node-head" data-drag="${U.escapeHtml(item.id)}">
          <span class="node-index">${item.isStart ? '▶' : item.multiSelect ? '✓' : '•'}</span>
          <div class="node-title-wrap">
            <div class="node-title">${U.escapeHtml(item.title)}</div>
            <div class="node-id">${U.escapeHtml(item.id)}</div>
          </div>
          <div class="node-badges">
            ${item.isStart ? '<span class="badge gold">start</span>' : ''}
            ${item.multiSelect ? '<span class="badge violet">multi</span>' : ''}
            ${item.isEnd ? '<span class="badge red">end</span>' : ''}
          </div>
        </div>
        <div class="node-body">
          <div class="node-text">${U.escapeHtml(item.text || 'Пустая сцена…')}</div>
          ${tags.length ? `<div class="node-tags">${tags.join('')}</div>` : ''}
        </div>
        <div class="node-choices">
          ${choiceRows || `<div class="node-empty-choices">${item.isEnd ? 'Финальная сцена' : 'Нет выборов — добавьте в инспекторе'}</div>`}
        </div>
      </article>`;
  }

  function treeNodeCardHtml(item) {
    const position = nodePosition(item);
    const inputPorts = item.isStart
      ? ''
      : (item.inputs || [])
      .map(
        (input) =>
          `<span class="tree-port in ${input.conditions?.length ? 'conditional' : ''}" data-port="in" data-node-id="${U.escapeHtml(item.id)}" data-port-id="${U.escapeHtml(input.id)}" title="${U.escapeHtml(input.name)}${input.conditions?.length ? ': ' + U.escapeHtml(conditionSummary(input)) : ''}">${input.conditions?.length ? '?' : ''}</span>`
      )
      .join('');
    const choices = item.choices || [];
    const outputPorts = item.multiSelect
      ? `<span class="tree-port out multi-port" data-port="out" data-node-id="${U.escapeHtml(item.id)}" title="Общий выход мультивыбора"></span>`
      : choices
          .map(
            (choice, index) =>
              `<span class="tree-port out ${choice.lock !== 'none' ? choice.lock : ''}" data-node-id="${U.escapeHtml(item.id)}" data-choice-id="${U.escapeHtml(choice.id)}" title="${index + 1}. ${U.escapeHtml(choice.label)}"></span>`
          )
          .join('');
    return `
      <article class="node tree-node ${state.selectedNodeId === item.id ? 'selected' : ''} ${item.isStart ? 'start' : ''} ${item.multiSelect ? 'multi' : ''} ${item.isEnd ? 'end' : ''}" data-node-id="${U.escapeHtml(item.id)}" style="left:${position.x}px;top:${position.y}px">
        ${item.isStart ? '' : `<div class="tree-input-row">${inputPorts}</div>`}
        <div class="tree-node-head">
          <span class="tree-node-marker">${item.isStart ? '▶' : item.multiSelect ? '✓' : item.isEnd ? '■' : '•'}</span>
          <b>${U.escapeHtml(item.title)}</b>
          <span class="tree-node-badges">${item.isStart ? 'start' : ''}${item.multiSelect ? 'multi' : ''}${item.isEnd ? 'end' : ''}</span>
        </div>
        <div class="tree-node-meta">${U.escapeHtml(item.chapter || 'без главы')} · ${item.choices.length} ${plural(item.choices.length, 'выход', 'выхода', 'выходов')}</div>
        <div class="tree-node-choices">
          ${
            choices.length
              ? choices
                  .map(
                    (choice, index) =>
                      `<div class="tree-choice-line"><span>${index + 1}</span>${U.escapeHtml(choice.label)}</div>`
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
    const paths = [];
    const labels = [];
    const showLabels = state.zoom >= 0.82;
    const tree = state.viewMode === 'tree';
    const elements = new Map();
    $$('.node', refs.nodesLayer).forEach((el) => {
      elements.set(el.dataset.nodeId, el);
    });
    for (const item of state.project.nodes) {
      const sourceEl = elements.get(item.id);
      if (!sourceEl) continue;
      if (item.multiSelect) {
        if (!item.multiTarget) continue;
        const targetEl = elements.get(item.multiTarget);
        if (!targetEl) continue;
        if (U.nodeById(state.project, item.multiTarget)?.isStart) continue;
        const source = tree
          ? portPoint($('.tree-port.out.multi-port', sourceEl)) || nodeBottom(sourceEl)
          : portPoint($('.multi-port', sourceEl)) || nodeRight(sourceEl);
        const target = tree
          ? portPoint($(`.tree-port.in[data-port-id="${cssEscape(item.multiTargetPort || 'in')}"]`, targetEl)) || nodeTop(targetEl)
          : portPoint($(`.port.in[data-port-id="${cssEscape(item.multiTargetPort || 'in')}"]`, targetEl)) || nodeLeft(targetEl);
        const path = tree ? treeCurve(source, target) : curve(source, target);
        const color = 'rgba(180, 147, 216, .65)';
        paths.push(
          `<path class="edge-glow" d="${path}" style="opacity:.35" />` +
            `<path class="edge-line" d="${path}" style="stroke:${color}" />` +
            `<path class="edge-hit" d="${path}" data-node-id="${U.escapeHtml(item.id)}" data-multi="1" />`
        );
        if (showLabels) labels.push(labelAt(mid(source, target), 'мультивыбор'));
        continue;
      }
      item.choices.forEach((choice, index) => {
        if (!choice.target) return;
        const targetEl = elements.get(choice.target);
        if (!targetEl) return;
        const targetNode = U.nodeById(state.project, choice.target);
        if (targetNode?.isStart) return;
        const portIndex = Math.max(
          0,
          targetNode?.inputs?.findIndex((input) => input.id === choice.targetPort) || 0
        );
        const source = tree
          ? portPoint($(`.tree-port.out[data-choice-id="${cssEscape(choice.id)}"]`, sourceEl)) || treeBottomOffset(sourceEl, index, item.choices.length)
          : portPoint($(`.choice-port[data-choice-id="${cssEscape(choice.id)}"]`, sourceEl)) || nodeRight(sourceEl);
        const target = tree
          ? portPoint($(`.tree-port.in[data-port-id="${cssEscape(choice.targetPort || 'in')}"]`, targetEl)) || treeTopOffset(targetEl, portIndex, targetNode?.inputs?.length || 1)
          : portPoint($(`.port.in[data-port-id="${cssEscape(choice.targetPort || 'in')}"]`, targetEl)) || nodeLeft(targetEl);
        const s = source;
        const path = tree ? treeCurve(s, target) : curve(s, target);
        const color =
          choice.lock === 'blue'
            ? 'rgba(118, 166, 220, .8)'
            : choice.lock === 'red'
              ? 'rgba(215, 122, 112, .8)'
              : choice.lock === 'grey'
                ? 'rgba(155, 165, 178, .7)'
                : 'rgba(92, 116, 138, .8)';
        paths.push(
          `<path class="edge-line" d="${path}" style="stroke:${color}" />` +
            `<path class="edge-hit" d="${path}" data-node-id="${U.escapeHtml(item.id)}" data-choice-id="${U.escapeHtml(choice.id)}" />`
        );
        if (showLabels) labels.push(labelAt(mid(s, target), choice.label));
      });
    }
    refs.edges.innerHTML =
      `<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" class="edge-arrow" /></marker></defs>` +
      paths.join('') +
      labels.join('');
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

  function edgeGeometry(item, choice) {
    const tree = state.viewMode === 'tree';
    const sourceEl = $(`.node[data-node-id="${cssEscape(item.id)}"]`, refs.nodesLayer);
    const targetEl = choice
      ? $(`.node[data-node-id="${cssEscape(choice.target)}"]`, refs.nodesLayer)
      : $(`.node[data-node-id="${cssEscape(item.multiTarget)}"]`, refs.nodesLayer);
    if (!sourceEl || !targetEl) return null;
    if (choice && U.nodeById(state.project, choice.target)?.isStart) return null;
    if (!choice && U.nodeById(state.project, item.multiTarget)?.isStart) return null;
    if (choice) {
      const source = tree
        ? portPoint($(`.tree-port.out[data-choice-id="${cssEscape(choice.id)}"]`, sourceEl))
        : portPoint($(`.choice-port[data-choice-id="${cssEscape(choice.id)}"]`, sourceEl));
      const target = tree
        ? portPoint($(`.tree-port.in[data-port-id="${cssEscape(choice.targetPort || 'in')}"]`, targetEl)) || nodeTop(targetEl)
        : portPoint($(`.port.in[data-port-id="${cssEscape(choice.targetPort || 'in')}"]`, targetEl)) || nodeLeft(targetEl);
      if (!source || !target) return null;
      const color =
        choice.lock === 'blue'
          ? '#76a6dc'
          : choice.lock === 'red'
            ? '#d77a70'
            : choice.lock === 'grey'
              ? '#9ba5b2'
              : '#d8ac63';
      return {
        type: 'choice',
        sourceId: item.id,
        choiceId: choice.id,
        targetId: choice.target,
        targetPort: choice.targetPort || 'in',
        source,
        target,
        color,
        path: tree ? treeCurve(source, target) : curve(source, target),
        label: choice.label,
        choice,
        item,
      };
    }
    const source = tree
      ? portPoint($('.tree-port.out.multi-port', sourceEl))
      : portPoint($('.multi-port', sourceEl));
    const target = tree
      ? portPoint($(`.tree-port.in[data-port-id="${cssEscape(item.multiTargetPort || 'in')}"]`, targetEl)) || nodeTop(targetEl)
      : portPoint($(`.port.in[data-port-id="${cssEscape(item.multiTargetPort || 'in')}"]`, targetEl)) || nodeLeft(targetEl);
    if (!source || !target) return null;
    return {
      type: 'multi',
      sourceId: item.id,
      choiceId: null,
      targetId: item.multiTarget,
      targetPort: item.multiTargetPort || 'in',
      source,
      target,
      color: '#b493d8',
      path: tree ? treeCurve(source, target) : curve(source, target),
      label: 'мультивыбор',
      choice: null,
      item,
    };
  }

  function renderHoverEdges(filter) {
    const parts = [];
    const labels = [];
    for (const item of state.project.nodes) {
      if (item.multiSelect && item.multiTarget) {
        const info = edgeGeometry(item, null);
        if (info && (!filter || filter(info))) {
          parts.push(
            `<path class="edge-glow" d="${info.path}" style="stroke:${info.color};opacity:.45" />` +
              `<path class="edge-line" d="${info.path}" style="stroke:${info.color}" marker-end="url(#arrow-hover)" />`
          );
          labels.push(labelAt(mid(info.source, info.target), info.label));
        }
      }
      for (const choice of item.choices || []) {
        if (!choice.target) continue;
        const info = edgeGeometry(item, choice);
        if (info && (!filter || filter(info))) {
          parts.push(
            `<path class="edge-glow" d="${info.path}" style="stroke:${info.color};opacity:.45" />` +
              `<path class="edge-line" d="${info.path}" style="stroke:${info.color}" marker-end="url(#arrow-hover)" />`
          );
          labels.push(labelAt(mid(info.source, info.target), info.label));
        }
      }
    }
    refs.edgesOverlay.innerHTML =
      `<defs><marker id="arrow-hover" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#e8c98f" /></marker></defs>` +
      parts.join('') +
      labels.join('');
  }

  function clearHoverEdges() {
    refs.edgesOverlay.innerHTML = '';
    refs.pinTooltip.hidden = true;
    $$('.pin-active', refs.nodesLayer).forEach((el) => el.classList.remove('pin-active'));
    state.hoverNodeId = null;
    state.hoverPort = null;
  }

  function showNodeHover(nodeId) {
    state.hoverNodeId = nodeId;
    state.hoverPort = null;
    refs.pinTooltip.hidden = true;
    renderHoverEdges((info) => info.sourceId === nodeId || info.targetId === nodeId);
  }

  function showPinHover(portEl, event) {
    if (!portEl) return;
    const nodeId = portEl.dataset.nodeId;
    const choiceId = portEl.dataset.choiceId || null;
    const portId = portEl.dataset.portId || null;
    const isOut = portEl.classList.contains('out');
    state.hoverPort = { nodeId, choiceId, portId, isOut };
    $$('.pin-active', refs.nodesLayer).forEach((el) => el.classList.remove('pin-active'));
    portEl.classList.add('pin-active');
    let filter;
    if (isOut) {
      filter = (info) =>
        choiceId ? info.sourceId === nodeId && info.choiceId === choiceId : info.sourceId === nodeId && info.type === 'multi';
    } else {
      filter = (info) => info.targetId === nodeId && info.targetPort === portId;
    }
    renderHoverEdges(filter);
    const current = U.nodeById(state.project, nodeId);
    const lines = [];
    if (isOut && choiceId) {
      const choice = current?.choices.find((c) => c.id === choiceId);
      const targetNode = choice ? U.nodeById(state.project, choice.target) : null;
      lines.push(`<b>Выход:</b> ${U.escapeHtml(choice?.label || '—')}`);
      lines.push(
        targetNode
          ? `<span class="pin-tooltip-dim">→</span> ${U.escapeHtml(targetNode.title)} <span class="pin-tooltip-dim">/ вход ${U.escapeHtml(choice.targetPort || 'in')}</span>`
          : '<span class="pin-tooltip-dim">связь не задана</span>'
      );
    } else if (isOut) {
      const targetNode = current ? U.nodeById(state.project, current.multiTarget) : null;
      lines.push('<b>Выход:</b> мультивыбор');
      lines.push(
        targetNode
          ? `<span class="pin-tooltip-dim">→</span> ${U.escapeHtml(targetNode.title)} <span class="pin-tooltip-dim">/ вход ${U.escapeHtml(current.multiTargetPort || 'in')}</span>`
          : '<span class="pin-tooltip-dim">переход не задан</span>'
      );
    } else {
      const input = current?.inputs.find((i) => i.id === portId);
      const incoming = [];
      for (const item of state.project.nodes) {
        for (const choice of item.choices || []) {
          if (choice.target === nodeId && (choice.targetPort || 'in') === portId) {
            incoming.push(`${item.title}: ${choice.label}`);
          }
        }
        if (item.multiSelect && item.multiTarget === nodeId && (item.multiTargetPort || 'in') === portId) {
          incoming.push(`${item.title}: мультивыбор`);
        }
      }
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

  function renderMinimap() {
    const canvas = refs.minimapCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(12, 20, 28, .85)';
    ctx.fillRect(0, 0, width, height);
    const nodes = state.project.nodes;
    if (!nodes.length) {
      state.minimapMap = null;
      return;
    }
    const boxes = nodes.map((item) => {
      const el = $(`.node[data-node-id="${cssEscape(item.id)}"]`, refs.nodesLayer);
      const pos = nodePosition(item);
      return {
        item,
        x: pos.x,
        y: pos.y,
        w: el?.offsetWidth || 304,
        h: el?.offsetHeight || 220,
      };
    });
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
      const source = boxes.find((b) => b.item.id === item.id);
      if (!source) continue;
      if (item.multiSelect && item.multiTarget) {
        const target = boxes.find((b) => b.item.id === item.multiTarget);
        if (target) {
          const [x1, y1] = point(source.x + source.w / 2, source.y + source.h / 2);
          const [x2, y2] = point(target.x + target.w / 2, target.y + target.h / 2);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      }
      for (const choice of item.choices || []) {
        const target = boxes.find((b) => b.item.id === choice.target);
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
      ctx.fillStyle = box.item.isStart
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
    refs.world.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    refs.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
    refs.world.dataset.lod = state.zoom < 0.55 ? 'far' : state.zoom < 0.85 ? 'mid' : 'near';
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
        const children = item.multiSelect
          ? [item.multiTarget]
          : item.choices.map((choice) => choice.target);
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
    const nodes = state.project.nodes;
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
    state.selectedNodeId = id;
    if (!options || !options.keepChoice) state.selectedChoiceId = null;
    renderAll();
    refs.inspector.scrollTop = 0;
    if (options && options.center) centerNode(id);
  }

  function selectChoice(nodeId, choiceId) {
    state.selectedNodeId = nodeId;
    state.selectedChoiceId = choiceId;
    renderAll();
    requestAnimationFrame(() => {
      const el = $(`[data-choice-editor="${cssEscape(choiceId)}"]`, refs.inspector);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  // ------------------------------------------------------------ interactions

  function bindCanvas() {
    refs.nodesLayer.addEventListener('click', (event) => {
      const choiceEl = event.target.closest('.node-choice');
      if (choiceEl) {
        event.stopPropagation();
        selectChoice(choiceEl.dataset.nodeId, choiceEl.dataset.choiceId);
        return;
      }
      const nodeEl = event.target.closest('.node');
      if (nodeEl) selectNode(nodeEl.dataset.nodeId);
    });

    refs.nodesLayer.addEventListener('mouseover', (event) => {
      const portEl = event.target.closest('.port, .tree-port');
      if (portEl) {
        showPinHover(portEl, event);
        return;
      }
      const nodeEl = event.target.closest('.node');
      if (nodeEl && nodeEl.dataset.nodeId !== state.hoverNodeId) {
        showNodeHover(nodeEl.dataset.nodeId);
      }
    });

    refs.nodesLayer.addEventListener('mouseleave', () => {
      clearHoverEdges();
    });

    refs.nodesLayer.addEventListener('mouseout', (event) => {
      if (!event.relatedTarget || !refs.nodesLayer.contains(event.relatedTarget)) {
        clearHoverEdges();
      }
    });

    refs.nodesLayer.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const outPort = event.target.closest('.port.out, .tree-port.out');
      if (outPort) {
        event.stopPropagation();
        event.preventDefault();
        beginLinkDrag(outPort, event);
        return;
      }
      const head = event.target.closest('.node-head, .tree-node-head');
      if (!head || event.target.closest('.port')) return;
      const nodeEl = head.closest('.node');
      const item = U.nodeById(state.project, nodeEl.dataset.nodeId);
      if (!item) return;
      pushHistory();
      const position = nodePosition(item);
      const offset = state.treeOffsets.get(item.id) || { x: 0, y: 0 };
      state.drag = {
        id: item.id,
        startX: event.clientX,
        startY: event.clientY,
        x: position.x,
        y: position.y,
        tree: state.viewMode === 'tree',
        offsetX: offset.x,
        offsetY: offset.y,
        moved: false,
      };
      head.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    window.addEventListener('pointermove', (event) => {
      if (state.linkDrag) {
        updateLinkDrag(event);
        return;
      }
      if (state.drag) {
        const item = U.nodeById(state.project, state.drag.id);
        if (!item) return;
        const dx = (event.clientX - state.drag.startX) / state.zoom;
        const dy = (event.clientY - state.drag.startY) / state.zoom;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) state.drag.moved = true;
        if (state.drag.tree) {
          state.treeOffsets.set(item.id, {
            x: Math.round(state.drag.offsetX + dx),
            y: Math.round(state.drag.offsetY + dy),
          });
        } else {
          item.x = Math.round(state.drag.x + dx);
          item.y = Math.round(state.drag.y + dy);
        }
        const position = nodePosition(item);
        const el = $(`.node[data-node-id="${cssEscape(item.id)}"]`, refs.nodesLayer);
        if (el) {
          el.style.left = position.x + 'px';
          el.style.top = position.y + 'px';
        }
        scheduleEdges();
        return;
      }
      if (state.panning) {
        state.panX = state.panning.panX + (event.clientX - state.panning.x);
        state.panY = state.panning.panY + (event.clientY - state.panning.y);
        applyTransform();
      }
    });

    window.addEventListener('pointerup', (event) => {
      if (state.linkDrag) {
        finishLinkDrag(event);
        return;
      }
      if (state.drag) {
        if (state.drag.moved) {
          setDirty(true);
          pushHistory();
        }
        state.drag = null;
        scheduleEdges();
      }
      if (state.panning) {
        state.panning = null;
        refs.canvas.classList.remove('dragging');
      }
    });

    refs.canvas.addEventListener('pointerdown', (event) => {
      if (event.target.closest('.node')) return;
      if (event.button !== 0 && event.button !== 1) return;
      state.panning = {
        x: event.clientX,
        y: event.clientY,
        panX: state.panX,
        panY: state.panY,
      };
      refs.canvas.classList.add('dragging');
      event.preventDefault();
    });

    refs.canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const nodeEl = event.target.closest('.node');
      if (nodeEl) {
        const item = U.nodeById(state.project, nodeEl.dataset.nodeId);
        if (!item) return;
        selectNode(item.id);
        showContextMenu(event.clientX, event.clientY, item.title, [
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
        ]);
        return;
      }
      showContextMenu(event.clientX, event.clientY, 'Добавить в проект', [
        {
          label: 'Обычную сцену',
          hint: 'Текст и выборы',
          action: () => addNode('scene', event),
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
      ]);
    });

    refs.minimap?.addEventListener('pointerdown', (event) => {
      const map = state.minimapMap;
      if (!map) return;
      event.preventDefault();
      const rect = refs.minimapCanvas.getBoundingClientRect();
      const scaleX = refs.minimapCanvas.width / rect.width;
      const scaleY = refs.minimapCanvas.height / rect.height;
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
      const hit = event.target.closest('.edge-hit');
      if (!hit) return;
      if (hit.dataset.multi) {
        selectNode(hit.dataset.nodeId);
      } else {
        selectChoice(hit.dataset.nodeId, hit.dataset.choiceId);
      }
    });
  }

  function startLink(id) {
    state.pendingLink = id;
    renderCanvas();
    toast('Выберите вход другой сцены или нажмите Esc', '');
  }

  function beginLinkDrag(portEl, event) {
    const sourceId = portEl.dataset.nodeId;
    const source = U.nodeById(state.project, sourceId);
    if (!source) return;
    const choiceId = portEl.dataset.choiceId || '';
    const from = portPoint(portEl);
    if (!from) return;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'edge-line edge-temp');
    path.setAttribute('stroke', 'rgba(216, 172, 99, .85)');
    path.setAttribute('stroke-dasharray', '7 5');
    refs.edges.appendChild(path);
    state.linkDrag = {
      sourceId,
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
    $$('.port.pending, .tree-port.pending', refs.nodesLayer).forEach((el) => el.classList.remove('pending'));
    refs.canvas.classList.remove('linking');
    state.linkDrag = null;

    const hit = document.elementFromPoint(event.clientX, event.clientY);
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
    if (drag.source.multiSelect && !drag.choiceId) {
      drag.source.multiTarget = targetId;
      drag.source.multiTargetPort = targetPort;
      state.selectedNodeId = drag.sourceId;
      state.selectedChoiceId = null;
      setDirty(true);
      renderAll();
      pushHistory();
      return;
    }
    if (drag.choiceId) {
      const choice = drag.source.choices.find((c) => c.id === drag.choiceId);
      if (!choice) return;
      choice.target = targetId;
      choice.targetPort = targetPort;
      state.selectedNodeId = drag.sourceId;
      state.selectedChoiceId = drag.choiceId;
    } else {
      const choice = U.normalizeChoice({
        label: 'Новый выбор',
        target: targetId,
        targetPort,
      });
      drag.source.choices.push(choice);
      state.selectedNodeId = drag.sourceId;
      state.selectedChoiceId = choice.id;
    }
    setDirty(true);
    renderAll();
    pushHistory();
    requestAnimationFrame(() => {
      const el = $(`[data-choice-editor="${cssEscape(state.selectedChoiceId || '')}"]`, refs.inspector);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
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
      <button data-link-create="multi"><b>Мультивыбор</b><span>Сцена с несколькими вариантами</span></button>
      <button data-link-create="end"><b>Финал</b><span>Завершение ветки</span></button>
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
    const item = U.normalizeNode({
      title: kind === 'multi' ? 'Новый мультивыбор' : kind === 'end' ? 'Новый финал' : 'Новая сцена',
      text: kind === 'multi'
        ? 'Новый мультивыбор. Добавьте текст и варианты.'
        : kind === 'end'
          ? 'Здесь история заканчивается.'
          : 'Новая сцена. Добавьте текст и выборы.',
      x: Math.round(point.x - 152),
      y: Math.round(point.y - 80),
      isEnd: kind === 'end',
      multiSelect: kind === 'multi',
      multiPrompt: 'Выберите всё, что хотите сделать:',
      color: kind === 'multi' ? 'violet' : kind === 'end' ? 'red' : 'gold',
    });
    state.project.nodes.push(item);
    if (drag.source.multiSelect && !drag.choiceId) {
      drag.source.multiTarget = item.id;
      drag.source.multiTargetPort = item.inputs[0].id;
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
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
    centerNode(item.id);
    toast('Сцена создана из пина', 'success');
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
    else renderIssuesPanel();
  }

  function renderNodesPanel() {
    refs.leftContent.innerHTML = `
      <div class="section-title">Сцены <span>${state.project.nodes.length}</span></div>
      <div class="import-row">
        <button class="btn small" data-action="add-scene">＋ Сцена</button>
        <button class="btn small" data-action="add-multi">＋ Мультивыбор</button>
        <button class="btn small" data-action="add-end">＋ Финал</button>
      </div>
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
            </div>
            <div class="side-node-id">${U.escapeHtml(item.id)}</div>
            <div class="side-node-meta">${item.choices.length} ${plural(item.choices.length, 'выбор', 'выбора', 'выборов')} · ${item.chapter || 'без главы'}</div>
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
    const item = U.normalizeNode({
      title: kind === 'multi' ? 'Новый мультивыбор' : kind === 'end' ? 'Новый финал' : 'Новая сцена',
      text: kind === 'end' ? 'Здесь история заканчивается.' : 'Новая сцена. Добавьте текст и выборы.',
      x,
      y,
      isStart: state.project.nodes.length === 0,
      isEnd: kind === 'end',
      multiSelect: kind === 'multi',
      multiPrompt: 'Выберите всё, что хотите сделать:',
      color: kind === 'multi' ? 'violet' : kind === 'end' ? 'red' : 'gold',
    });
    state.project.nodes.push(item);
    state.selectedNodeId = item.id;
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
    }
    if (state.project.nodes.length && !state.project.nodes.some((n) => n.isStart)) {
      state.project.nodes[0].isStart = true;
    }
    state.selectedNodeId = state.project.nodes[0]?.id || null;
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
  }

  function setStart(id) {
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
    });
    state.project.nodes.push(copy);
    state.selectedNodeId = copy.id;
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
    });
    state.project.nodes.push(copy);
    state.selectedNodeId = copy.id;
    state.selectedChoiceId = null;
    setDirty(true);
    renderAll();
    pushHistory();
    toast('Сцена вставлена');
  }

  function action(name) {
    if (name === 'search') openSearch();
    else if (name === 'add-scene') addNode('scene');
    else if (name === 'add-multi') addNode('multi');
    else if (name === 'add-end') addNode('end');
    else if (name === 'new') newProject();
    else if (name === 'open') openProject();
    else if (name === 'save') saveProject(false);
    else if (name === 'save-as') saveProject(true);
    else if (name === 'export') exportProject();
    else if (name === 'playtest') openPlaytest();
    else if (name === 'import-image') importAsset('image');
    else if (name === 'import-audio') importAsset('audio');
    else if (name === 'add-variable') addVariable();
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
        for (const condition of input.conditions) {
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
      for (const choice of current.choices) {
        if (choice.costVar === name) choice.costVar = '';
        if (choice.needVar === name) choice.needVar = '';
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

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // ------------------------------------------------------------------ boot

  function boot() {
    bindGlobal();
    bindCanvas();
    loadUi();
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
      const actionEl = event.target.closest('[data-action]');
      if (actionEl) {
        if (actionEl.closest('.canvas-empty') || actionEl.closest('.topbar') || actionEl.closest('.canvas-toolbar') || actionEl.closest('.left-content')) {
          if (actionEl.dataset.action === 'delete-variable') {
            deleteVariable(actionEl.dataset.variable);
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
        selectNode(sideNode.dataset.nodeId, { center: true });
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

    window.addEventListener('beforeunload', (event) => {
      if (!state.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    });

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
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

    refs.assetFile.addEventListener('change', () => {
      handleAssetFile(refs.assetFile.files[0]);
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
    const current = node();
    if (!current) {
      refs.inspector.innerHTML = `
        <div class="inspector-empty">
          <div class="empty-mark">✎</div>
          <h3>Выберите сцену</h3>
        <p>Кликните по карточке на холсте или в списке слева. Здесь появятся текст, медиа, условия и выборы.</p>
        </div>`;
      refs.inspector.scrollTop = previousScroll;
      return;
    }
    refs.inspector.innerHTML = `
      <div class="inspector-head">
        <div class="inspector-kicker">${current.multiSelect ? 'Мультивыбор' : current.isEnd ? 'Финал' : 'Сцена'}</div>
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
        ${choicesFormHtml(current)}
      </div>`;
    refs.inspector.scrollTop = previousScroll;
  }

  function nodeFormHtml(current) {
    return `
      <section class="form-section">
        <div class="section-title">Текст сцены</div>
        ${textField('Заголовок на холсте', 'title', current.title, 'Короткое имя сцены')}
        <div class="field-row">
          ${textField('Глава', 'chapter', current.chapter, 'Глава I. ...')}
          ${textField('Летопись', 'log', current.log, 'Короткое название')}
        </div>
        <div class="field">
          <label>Текст страницы</label>
          <textarea data-node-field="text" placeholder="Что видит и слышит игрок…">${U.escapeHtml(current.text)}</textarea>
          <span class="hint">Этот текст уйдёт в Ink как абзац. Для реплики начните с «Имя:».</span>
        </div>
      </section>

      <section class="form-section">
        <div class="section-title">Медиа</div>
        ${selectField('Иллюстрация', 'illustration', current.illustration, assetOptions('image', current.illustration))}
        ${selectField('Музыка', 'music', current.music, assetOptions('audio', current.music))}
        <div class="hint">Иллюстрация — правая страница; музыка — трек блока. Файлы хранятся внутри проекта.</div>
      </section>

      <section class="form-section">
        <div class="section-title">Структура</div>
        <label class="check-row">
          <input type="checkbox" data-node-field="isStart" ${current.isStart ? 'checked' : ''} />
          <span>Стартовая сцена<small>С неё начинается playtest и Ink.</small></span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-node-field="isEnd" ${current.isEnd ? 'checked' : ''} />
          <span>Финальная сцена<small>В Ink уходит в END и не требует выборов.</small></span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-node-field="arcEnd" ${current.arcEnd ? 'checked' : ''} />
          <span>Конец главы (# arc_end)<small>Опубликовать статы и запустить переход главы.</small></span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-node-field="multiSelect" ${current.multiSelect ? 'checked' : ''} />
          <span>Мультивыбор<small>Игрок выбирает несколько вариантов, затем нажимает «Продолжить».</small></span>
        </label>
        ${
          current.multiSelect
            ? `
          ${selectField('Общий переход после выбора', 'multiTarget', current.multiTarget, targetOptions(current.multiTarget, true))}
          ${selectField('Вход цели мультивыбора', 'multiTargetPort', current.multiTargetPort, portOptions(current.multiTarget, current.multiTargetPort))}
          <div class="field">
            <label>Подсказка мультивыбора</label>
            <input data-node-field="multiPrompt" value="${U.escapeHtml(current.multiPrompt)}" />
          </div>`
            : ''
        }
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
        <div class="section-title">Оформление и дополнительные теги</div>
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
        <div class="field">
          <label>Дополнительные Ink-теги</label>
          <textarea class="code" data-node-field="customTags" placeholder="# weather: rain&#10;# sfx: bell">${U.escapeHtml(current.customTags)}</textarea>
          <span class="hint">По одному тегу на строку. Они добавляются к странице без изменений.</span>
        </div>
      </section>`;
  }

  function choicesFormHtml(current) {
    return `
      <section class="form-section">
        <div class="section-title">
          <span>${current.multiSelect ? 'Варианты мультивыбора' : 'Выборы'} · ${current.choices.length}</span>
          <button class="btn small" data-inspector-action="add-choice">＋ Выбор</button>
        </div>
        ${
          current.multiSelect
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
      const condAction = event.target.closest('[data-cond-action]');
      if (condAction) {
        const current = node();
        if (!current) return;
        const editor = condAction.closest('.conditions-editor');
        const scope = editor?.dataset.condScope;
        const owner =
          scope === 'choice'
            ? current.choices.find((c) => c.id === state.selectedChoiceId)
            : current.inputs.find((i) => i.id === editor?.dataset.condOwner);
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
          for (const choice of current.choices) {
            if (choice.targetPort === inputId) choice.targetPort = current.inputs[0]?.id || 'in';
          }
          if (current.multiTargetPort === inputId) current.multiTargetPort = current.inputs[0]?.id || 'in';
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

  function handleInspectorField(event) {
    const target = event.target;
    if (!target.matches('input, textarea, select')) return;
    const current = node();
    if (!current) return;
    const conditionField = target.dataset.condField;
    if (conditionField) {
      const editor = target.closest('.conditions-editor');
      const row = target.closest('.condition-row');
      if (!editor || !row) return;
      const scope = editor.dataset.condScope;
      const owner =
        scope === 'choice'
          ? current.choices.find((c) => c.id === state.selectedChoiceId)
          : current.inputs.find((i) => i.id === editor.dataset.condOwner);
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
      const owner =
        scope === 'choice'
          ? current.choices.find((c) => c.id === state.selectedChoiceId)
          : current.inputs.find((i) => i.id === editor.dataset.condOwner);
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
      if (nodeField === 'isStart') {
        if (value) setStart(current.id);
        else {
          current.isStart = false;
          setDirty(true);
          renderAll();
        }
        return;
      }
      current[nodeField] = value;
      if (nodeField === 'multiSelect') {
        if (value && !current.multiTarget) {
          current.multiTarget = state.project.nodes.find((n) => n.id !== current.id)?.id || '';
        }
        setDirty(true);
        renderAll();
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
      if (nodeField === 'multiTarget') renderEdges();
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
      visited: new Set([start.id]),
      takenChoices: new Set(),
    };
    renderPlaytest();
  }

  function closeModal() {
    refs.modalRoot.innerHTML = '';
    state.play = null;
  }

  function renderPlaytest() {
    const play = state.play;
    if (!play) return;
    const current = U.nodeById(state.project, play.nodeId);
    if (!current || play.done || current.isEnd) {
      refs.modalRoot.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal playtest-modal" style="max-width:620px">
            <div class="modal-head"><h2>Playtest</h2><button class="btn ghost" data-modal-close>Закрыть</button></div>
            <div class="modal-body">
              <div class="playtest-result">${current ? U.escapeHtml(current.text) : 'История завершена.'}<br /><br />— Конец —</div>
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
    const multi = !!current.multiSelect;
    const multiTarget = current.multiTarget ? U.nodeById(state.project, current.multiTarget) : null;
    const multiPort =
      multiTarget?.inputs.find((input) => input.id === current.multiTargetPort) ||
      multiTarget?.inputs[0];
    const multiPortOk = !multiTarget || U.inputAvailable(multiPort, play.vars, {
      visited: play.visited,
      takenChoices: play.takenChoices,
    });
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
                  <div class="playtest-kicker">${U.escapeHtml(current.chapter || 'Сцена')}</div>
                  <div class="playtest-title">${U.escapeHtml(current.log || current.title)}</div>
                  <div class="playtest-text">${U.escapeHtml(current.text || '...')}</div>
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
                    multi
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
    play.selected = new Set();
    play.done = false;
    renderPlaytest();
  }

  function playChoice(index) {
    const play = state.play;
    const current = U.nodeById(state.project, play?.nodeId);
    const choice = current?.choices[index];
    if (!play || !choice || !playableChoice(choice, index, play)) return;
    play.stack.push({
      nodeId: play.nodeId,
      vars: U.clone(play.vars),
      visited: Array.from(play.visited),
      takenChoices: Array.from(play.takenChoices),
    });
    play.takenChoices.add(choice.id);
    U.spendCost(play.vars, choice, state.project);
    U.applyEffects(play.vars, choice.effects, state.project);
    if (!choice.target || choice.target === 'END' || !U.nodeById(state.project, choice.target)) {
      play.done = true;
    } else {
      play.nodeId = choice.target;
      play.visited.add(choice.target);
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
    play.stack.push({
      nodeId: play.nodeId,
      vars: U.clone(play.vars),
      visited: Array.from(play.visited),
      takenChoices: Array.from(play.takenChoices),
    });
    for (const index of play.selected) {
      const choice = current.choices[index];
      if (!choice || !playableChoice(choice, index, play)) continue;
      play.takenChoices.add(choice.id);
      U.spendCost(play.vars, choice, state.project);
      U.applyEffects(play.vars, choice.effects, state.project);
    }
    if (!current.multiTarget || current.multiTarget === 'END' || !U.nodeById(state.project, current.multiTarget)) {
      play.done = true;
    } else {
      play.nodeId = current.multiTarget;
      play.visited.add(current.multiTarget);
    }
    play.selected = new Set();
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
