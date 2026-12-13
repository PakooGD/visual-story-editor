(function () {
  'use strict';

  const U = {};

  U.uid = function (prefix) {
    return (
      (prefix || 'id') +
      '_' +
      Date.now().toString(36) +
      Math.random().toString(36).slice(2, 8)
    );
  };

  U.safeId = function (value, fallback) {
    const out = String(value || '')
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return out || fallback || 'item';
  };

  U.escapeHtml = function (value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  U.clamp = function (value, min, max) {
    return Math.max(min, Math.min(max, value));
  };

  U.clone = function (value) {
    return JSON.parse(JSON.stringify(value));
  };

  U.flag = function (value) {
    return value === true || value === 1 || value === '1';
  };

  U.variablesMap = function (project) {
    const map = {};
    for (const v of project.variables || []) map[v.name] = Number(v.initial) || 0;
    return map;
  };

  U.nodeById = function (project, id) {
    return (project.nodes || []).find((node) => node.id === id) || null;
  };

  U.assetById = function (project, id) {
    return (project.assets || []).find((asset) => asset.id === id) || null;
  };

  U.assetIsImage = function (asset) {
    return !!asset && asset.kind === 'image' && /^image\//.test(asset.mime || '');
  };

  U.assetIsAudio = function (asset) {
    return !!asset && asset.kind === 'audio' && /^audio\//.test(asset.mime || '');
  };

  // ----------------------------------------------------------- expressions

  function tokenize(source) {
    const tokens = [];
    let i = 0;
    const text = String(source || '');
    while (i < text.length) {
      const ch = text[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1]))) {
        let j = i;
        while (j < text.length && /[0-9.]/.test(text[j])) j++;
        tokens.push({ type: 'number', value: Number(text.slice(i, j)) });
        i = j;
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
        const word = text.slice(i, j);
        if (word === 'and') tokens.push({ type: 'op', value: '&&' });
        else if (word === 'or') tokens.push({ type: 'op', value: '||' });
        else if (word === 'not') tokens.push({ type: 'op', value: '!' });
        else if (word === 'true') tokens.push({ type: 'number', value: 1 });
        else if (word === 'false') tokens.push({ type: 'number', value: 0 });
        else tokens.push({ type: 'id', value: word });
        i = j;
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        let value = '';
        while (j < text.length && text[j] !== ch) {
          if (text[j] === '\\' && j + 1 < text.length) {
            value += text[j + 1];
            j += 2;
          } else {
            value += text[j++];
          }
        }
        tokens.push({ type: 'string', value });
        i = j + 1;
        continue;
      }
      const two = text.slice(i, i + 2);
      if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) {
        tokens.push({ type: 'op', value: two });
        i += 2;
        continue;
      }
      if ('+-*/%()!<>'.includes(ch)) {
        tokens.push({ type: 'op', value: ch });
        i++;
        continue;
      }
      throw new Error(`Неизвестный символ «${ch}»`);
    }
    return tokens;
  }

  function parseExpression(source, vars) {
    const tokens = tokenize(source);
    let index = 0;
    const peek = () => tokens[index];
    const take = () => tokens[index++];
    const isOp = (value) => peek() && peek().type === 'op' && peek().value === value;
    const expect = (value) => {
      if (!isOp(value)) throw new Error(`Ожидался «${value}»`);
      take();
    };

    function primary() {
      const token = peek();
      if (!token) throw new Error('Неожиданный конец выражения');
      if (token.type === 'number' || token.type === 'string') {
        take();
        return token.value;
      }
      if (token.type === 'id') {
        take();
        return Object.prototype.hasOwnProperty.call(vars, token.value)
          ? vars[token.value]
          : 0;
      }
      if (token.type === 'op' && token.value === '(') {
        take();
        const value = orExpr();
        expect(')');
        return value;
      }
      throw new Error(`Неожиданный токен «${token.value}»`);
    }

    function unary() {
      if (isOp('!')) {
        take();
        return truthy(unary()) ? 0 : 1;
      }
      if (isOp('-')) {
        take();
        return -num(unary());
      }
      if (isOp('+')) {
        take();
        return num(unary());
      }
      return primary();
    }

    function mul() {
      let value = unary();
      while (isOp('*') || isOp('/') || isOp('%')) {
        const op = take().value;
        const right = unary();
        if (op === '*') value = num(value) * num(right);
        else if (op === '/') value = num(right) === 0 ? 0 : num(value) / num(right);
        else value = num(right) === 0 ? 0 : num(value) % num(right);
      }
      return value;
    }

    function add() {
      let value = mul();
      while (isOp('+') || isOp('-')) {
        const op = take().value;
        const right = mul();
        value = op === '+' ? num(value) + num(right) : num(value) - num(right);
      }
      return value;
    }

    function compare() {
      let value = add();
      while (
        isOp('>') ||
        isOp('<') ||
        isOp('>=') ||
        isOp('<=') ||
        isOp('==') ||
        isOp('!=')
      ) {
        const op = take().value;
        const right = add();
        if (op === '>') value = num(value) > num(right) ? 1 : 0;
        else if (op === '<') value = num(value) < num(right) ? 1 : 0;
        else if (op === '>=') value = num(value) >= num(right) ? 1 : 0;
        else if (op === '<=') value = num(value) <= num(right) ? 1 : 0;
        else if (op === '==') value = value === right ? 1 : 0;
        else value = value !== right ? 1 : 0;
      }
      return value;
    }

    function andExpr() {
      let value = compare();
      while (isOp('&&')) {
        take();
        const right = compare();
        value = truthy(value) && truthy(right) ? 1 : 0;
      }
      return value;
    }

    function orExpr() {
      let value = andExpr();
      while (isOp('||')) {
        take();
        const right = andExpr();
        value = truthy(value) || truthy(right) ? 1 : 0;
      }
      return value;
    }

    if (!tokens.length) return true;
    const result = orExpr();
    if (index < tokens.length) throw new Error('Лишние символы после выражения');
    return result;
  }

  function num(value) {
    if (typeof value === 'string') return Number(value) || 0;
    return Number(value) || 0;
  }

  function truthy(value) {
    return value === true || num(value) !== 0;
  }

  U.evalCondition = function (expression, vars) {
    const text = String(expression || '').trim();
    if (!text) return { ok: true, value: true, error: '' };
    try {
      return { ok: true, value: !!truthy(parseExpression(text, vars || {})), error: '' };
    } catch (error) {
      return { ok: false, value: false, error: error.message || String(error) };
    }
  };

  U.conditionTrue = function (expression, vars) {
    return U.evalCondition(expression, vars).value;
  };

  U.applyEffect = function (vars, effect, project) {
    const name = U.safeId(effect.variable, '');
    if (!name) return;
    const definition = (project.variables || []).find((v) => v.name === name);
    let next =
      effect.op === '='
        ? Number(effect.value) || 0
        : (Number(vars[name]) || 0) +
          (effect.op === '-=' ? -1 : 1) * (Number(effect.value) || 0);
    if (definition) {
      const min = definition.min == null ? -999999 : Number(definition.min);
      const max = definition.max == null ? 999999 : Number(definition.max);
      next = U.clamp(next, min, max);
    }
    vars[name] = next;
  };

  U.applyEffects = function (vars, effects, project) {
    for (const effect of effects || []) U.applyEffect(vars, effect, project);
  };

  U.spendCost = function (vars, choice, project) {
    if (!choice || (choice.lock !== 'blue' && choice.lock !== 'red')) return;
    const name = U.safeId(choice.costVar, '');
    const amount = Math.max(0, Number(choice.costAmount) || 0);
    if (!name || !amount) return;
    const definition = (project.variables || []).find((v) => v.name === name);
    let next = (Number(vars[name]) || 0) - amount;
    if (definition) {
      next = U.clamp(
        next,
        definition.min == null ? -999999 : Number(definition.min),
        definition.max == null ? 999999 : Number(definition.max)
      );
    }
    vars[name] = next;
  };

  U.choiceAvailable = function (choice, vars, project, context) {
    if (!choice) return false;
    if (choice.lock === 'blue' || choice.lock === 'red') {
      const name = U.safeId(choice.costVar, '');
      if (!name) return false;
      if ((Number(vars[name]) || 0) < (Number(choice.costAmount) || 0)) return false;
    }
    if (choice.lock === 'grey') {
      const name = U.safeId(choice.needVar, '');
      if (!name) return false;
      if ((Number(vars[name]) || 0) < (Number(choice.needMin) || 0)) return false;
    }
    if (!U.checkConditions(choice.conditions, choice.conditionMode, vars, context)) return false;
    return true;
  };

  U.inputAvailable = function (input, vars, context) {
    return !input || U.checkConditions(input.conditions, input.conditionMode, vars, context);
  };

  // ------------------------------------------------------------ conditions

  U.newCondition = function (type) {
    return {
      id: U.uid('cond'),
      type: type || 'variable',
      variable: '',
      op: '>=',
      value: 0,
      expression: '',
      special: 'visited',
      target: '',
      negate: false,
    };
  };

  U.normalizeCondition = function (condition) {
    const type = ['variable', 'expression', 'special'].includes(condition?.type)
      ? condition.type
      : 'variable';
    return {
      id: condition?.id || U.uid('cond'),
      type,
      variable: String(condition?.variable || ''),
      op: ['>=', '<=', '>', '<', '==', '!='].includes(condition?.op)
        ? condition.op
        : '>=',
      value: Number(condition?.value) || 0,
      expression: String(condition?.expression || ''),
      special: ['visited', 'choice_taken'].includes(condition?.special)
        ? condition.special
        : 'visited',
      target: String(condition?.target || ''),
      negate: !!condition?.negate,
    };
  };

  U.normalizeConditions = function (owner) {
    let list = Array.isArray(owner?.conditions) ? owner.conditions : [];
    if (!list.length && String(owner?.condition || '').trim()) {
      list = [
        {
          type: 'expression',
          expression: String(owner.condition),
        },
      ];
    }
    return list.map(U.normalizeCondition);
  };

  U.conditionFlag = function (condition) {
    if (!condition || condition.type !== 'special' || !condition.target) return '';
    const prefix = condition.special === 'choice_taken' ? 'taken_' : 'visited_';
    return `${prefix}${U.safeId(condition.target, 'unknown')}`;
  };

  U.conditionExpression = function (condition) {
    let expression = '';
    if (condition.type === 'variable') {
      if (!U.safeId(condition.variable, '')) return '';
      expression = `${condition.variable} ${condition.op} ${Number(condition.value) || 0}`;
    } else if (condition.type === 'expression') {
      expression = String(condition.expression || '').trim();
    } else if (condition.type === 'special') {
      const flag = U.conditionFlag(condition);
      expression = flag ? `${flag} == 1` : '';
    }
    if (!expression) return '';
    return condition.negate ? `not (${expression})` : expression;
  };

  U.conditionsExpression = function (conditions, mode) {
    const expressions = (conditions || []).map(U.conditionExpression).filter(Boolean);
    if (!expressions.length) return '';
    const joiner = mode === 'any' ? ' or ' : ' and ';
    return expressions.map((expression) => `(${expression})`).join(joiner);
  };

  /**
   * Runtime-проверка списка условий. special-условия проверяются по
   * посещённым узлам/выбранным репликам, а не по Ink-переменным.
   */
  U.checkConditions = function (conditions, mode, vars, context) {
    const list = conditions || [];
    if (!list.length) return true;
    const special = context || {};
    const results = list.map((condition) => {
      let value = false;
      if (condition.type === 'variable') {
        value = U.conditionTrue(
          `${condition.variable} ${condition.op} ${Number(condition.value) || 0}`,
          vars
        );
      } else if (condition.type === 'expression') {
        value = U.conditionTrue(condition.expression, vars);
      } else if (condition.type === 'special') {
        if (condition.special === 'choice_taken') {
          value = !!special.takenChoices?.has(condition.target);
        } else {
          value = !!special.visited?.has(condition.target);
        }
      }
      return condition.negate ? !value : value;
    });
    return mode === 'any' ? results.some(Boolean) : results.every(Boolean);
  };

  U.collectConditionFlags = function (project) {
    const flags = new Set();
    const scan = (conditions) => {
      for (const condition of conditions || []) {
        const flag = U.conditionFlag(condition);
        if (flag) flags.add(flag);
      }
    };
    for (const node of project.nodes || []) {
      for (const input of node.inputs || []) scan(input.conditions);
      for (const choice of node.choices || []) scan(choice.conditions);
    }
    return flags;
  };

  // -------------------------------------------------------------- projects

  U.emptyProject = function () {
    const startId = 'scene_start';
    return {
      version: 1,
      title: 'Новый сюжет',
      description: 'Визуальный сюжет, собранный в Storyloom.',
      variables: [
        { name: 'prestige', initial: 4, min: 0, max: 25, description: 'Престиж. Открывает синие замки.' },
        { name: 'sanity', initial: 4, min: 0, max: 6, description: 'Рассудок. Открывает красные замки.' },
        { name: 'influence', initial: 0, min: 0, max: 20, description: 'Влияние в доме.' },
        { name: 'flag_east', initial: 0, min: 0, max: 1, description: 'Флаг посещения восточного крыла.' },
      ],
      nodes: [
        {
          id: startId,
          title: 'Начало',
          text: 'Дорога к замку заняла три дня. Теперь передо мной закрытые ворота.',
          chapter: 'Глава I. Холодный камень',
          log: 'Дорога к замку',
          illustration: '',
          music: '',
          customTags: '',
          x: 80,
          y: 240,
          isStart: true,
          isEnd: false,
          arcEnd: false,
          multiSelect: false,
          multiTarget: '',
          multiPrompt: 'Выберите, на что обратить внимание:',
          choices: [],
          color: 'gold',
        },
        {
          id: 'scene_end',
          title: 'Финал',
          text: 'Пока это только начало. Дальше — ваш ход.',
          chapter: '',
          log: 'Конец демо',
          illustration: '',
          music: '',
          customTags: '',
          x: 840,
          y: 260,
          isStart: false,
          isEnd: true,
          arcEnd: false,
          multiSelect: false,
          multiTarget: '',
          multiPrompt: '',
          choices: [],
          color: 'red',
        },
      ],
      assets: [],
      functions: [],
      characters: [],
      achievements: [],
    };
  };

  U.demoProject = function () {
    const project = U.emptyProject();
    project.title = 'Наследство фон Лейхманов';
    project.description =
      'Демо: посланник короны, три дня пути и дом, который умеет ждать.';
    project.nodes[0].choices = [
      {
        id: 'choice_nobles',
        label: 'Обратиться к дворянам дома',
        description: 'Дворяне почувствуют внимание короны, но насторожатся.',
        target: 'scene_nobles',
        condition: '',
        lock: 'none',
        costVar: 'prestige',
        costAmount: 0,
        needVar: 'influence',
        needMin: 0,
        effects: [
          { variable: 'influence', op: '+=', value: 2 },
          { variable: 'prestige', op: '+=', value: 2 },
        ],
        showStats: true,
      },
      {
        id: 'choice_archives',
        label: 'Изучить архивы замка',
        description: 'Вы узнаете то, что предпочли бы скрыть.',
        target: 'scene_archives',
        condition: '',
        lock: 'none',
        costVar: 'sanity',
        costAmount: 0,
        needVar: 'influence',
        needMin: 0,
        effects: [{ variable: 'sanity', op: '+=', value: 1 }],
        showStats: true,
      },
      {
        id: 'choice_east',
        label: 'Ночью пробраться в восточное крыло',
        description: 'Риск, который может стоить доверия дома.',
        target: 'scene_east',
        condition: '',
        lock: 'red',
        costVar: 'sanity',
        costAmount: 1,
        needVar: 'influence',
        needMin: 0,
        effects: [
          { variable: 'influence', op: '+=', value: 1 },
          { variable: 'flag_east', op: '=', value: 1 },
        ],
        showStats: true,
      },
      {
        id: 'choice_bribe',
        label: 'Купить молчание стражи',
        description: 'Влияние растёт, но престиж тает.',
        target: 'scene_bribe',
        condition: '',
        lock: 'blue',
        costVar: 'prestige',
        costAmount: 3,
        needVar: 'influence',
        needMin: 0,
        effects: [{ variable: 'influence', op: '+=', value: 1 }],
        showStats: true,
      },
    ];

    project.nodes.push(
      node('scene_nobles', 'Дворяне дома', 'За столом собрались шестеро. Барон Готфрид не притрагивается к еде.', 80, 560, 'Глава I. Холодный камень', 'Утро у Лейхманов', 'gold'),
      node('scene_archives', 'Архив', 'В подвале пахнет пылью и старым воском. Хранитель Ансельм не хочет отдавать ключ.', 460, 560, 'Глава I. Холодный камень', 'Архив', 'blue'),
      node('scene_east', 'Восточное крыло', 'Свеча горит в дальнем окне. Коридор пахнет лавандой и сыростью.', 840, 560, 'Глава I. Холодный камень', 'Свеча в окне', 'red'),
      node('scene_bribe', 'Купленная тишина', 'Стража взяла серебро молча. Один из людей Марты отвёл глаза.', 840, 820, 'Глава I. Холодный камень', 'Купленная стража', 'grey')
    );

    const nobles = project.nodes.find((n) => n.id === 'scene_nobles');
    nobles.choices = [
      {
        id: 'choice_council_open',
        label: 'Созвать совет дома',
        description: 'Выслушать несколько сторон и только потом сказать главное.',
        target: 'scene_council',
        targetPort: 'in',
        condition: 'influence >= 1',
        lock: 'none',
        costVar: 'prestige',
        costAmount: 0,
        needVar: 'influence',
        needMin: 0,
        effects: [],
        showStats: false,
      },
      endChoice('choice_nobles_end', 'Вернуться в зал', 'scene_after'),
    ];

    project.nodes.find((n) => n.id === 'scene_archives').choices = [
      endChoice('choice_archives_end', 'Вернуться в зал', 'scene_after'),
    ];
    project.nodes.find((n) => n.id === 'scene_east').choices = [
      endChoice('choice_east_end', 'Вернуться в зал', 'scene_after'),
    ];
    project.nodes.find((n) => n.id === 'scene_bribe').choices = [
      endChoice('choice_bribe_end', 'Вернуться в зал', 'scene_after'),
    ];

    project.nodes.push({
      id: 'scene_after',
      title: 'Возвращение в зал',
      text: 'Ночь ещё не закончилась. В зале ждут те, с кем нужно поговорить.',
      chapter: 'Глава I. Холодный камень',
      log: 'Возвращение в зал',
      illustration: '',
      music: '',
      customTags: '',
      x: 80,
      y: 830,
      isStart: false,
      isEnd: false,
      arcEnd: false,
      multiSelect: false,
      multiTarget: '',
      multiPrompt: '',
      choices: [
        {
          id: 'choice_after_council',
          label: 'Созвать совет дома',
          description: 'Вернуться к разговору о наследстве.',
          target: 'scene_council',
          targetPort: 'in',
          condition: 'influence >= 1',
          conditions: [{ type: 'variable', variable: 'influence', op: '>=', value: 1 }],
          lock: 'none',
          costVar: 'prestige',
          costAmount: 0,
          needVar: 'influence',
          needMin: 0,
          effects: [],
          showStats: false,
        },
        endChoice('choice_after_end', 'Завершить демо', 'scene_end'),
      ],
      color: 'blue',
    });

    project.nodes.push({
      id: 'scene_council',
      title: 'Совет дома',
      text: 'За столом спорят о наследстве. Можно поддержать несколько сторон, прежде чем сказать главное.',
      chapter: 'Глава I. Холодный камень',
      log: 'Совет дома',
      illustration: '',
      music: '',
      customTags: '',
      x: 460,
      y: 260,
      isStart: false,
      isEnd: false,
      arcEnd: false,
      multiSelect: true,
      multiTarget: 'scene_end',
      multiTargetPort: 'in',
      multiPrompt: 'Выберите всё, что успеете сказать:',
      inputs: [
        { id: 'in', name: 'Открытый вход' },
        {
          id: 'secret',
          name: 'После архива',
          conditions: [
            { type: 'special', special: 'visited', target: 'scene_archives' },
          ],
        },
      ],
      choices: [
        multiChoice('choice_council_influence', 'Поддержать Готфрида', 'influence', 1),
        multiChoice('choice_council_prestige', 'Напомнить о короне', 'prestige', 1),
        multiChoice('choice_council_sanity', 'Сохранить спокойствие', 'sanity', 1),
      ],
      color: 'green',
    });

    project.nodes.find((n) => n.id === 'scene_council').x = 460;
    project.nodes.find((n) => n.id === 'scene_council').y = 240;
    project.nodes.find((n) => n.id === 'scene_start').choices.push({
      id: 'choice_council_direct',
      label: 'Созвать совет дома',
      description: 'Проверить мультивыбор: можно выбрать несколько реплик.',
      target: 'scene_council',
      targetPort: 'secret',
      condition: 'influence >= 2',
      conditions: [
        { type: 'variable', variable: 'influence', op: '>=', value: 2 },
        { type: 'special', special: 'visited', target: 'scene_archives' },
      ],
      lock: 'grey',
      costVar: 'prestige',
      costAmount: 0,
      needVar: 'influence',
      needMin: 2,
      effects: [],
      showStats: false,
    });

    // Give the hub a little more life.
    const council = project.nodes.find((n) => n.id === 'scene_council');
    for (const choice of council.choices) {
      choice.effects = [{ variable: choice.effects[0].variable, op: '+=', value: 1 }];
      choice.showStats = true;
    }

    return project;
  };

  function node(id, title, text, x, y, chapter, log, color) {
    return {
      id,
      title,
      text,
      chapter,
      log,
      illustration: '',
      music: '',
      customTags: '',
      x,
      y,
      isStart: false,
      isEnd: false,
      arcEnd: false,
      multiSelect: false,
      multiTarget: '',
      multiPrompt: '',
      choices: [],
      color: color || 'gold',
    };
  }

  function endChoice(id, label, target) {
    return {
      id,
      label,
      description: '',
      target,
      condition: '',
      lock: 'none',
      costVar: 'prestige',
      costAmount: 0,
      needVar: 'influence',
      needMin: 0,
      effects: [],
      showStats: false,
    };
  }

  function multiChoice(id, label, variable, value) {
    return {
      id,
      label,
      description: '',
      target: '',
      condition: '',
      lock: 'none',
      costVar: 'prestige',
      costAmount: 0,
      needVar: 'influence',
      needMin: 0,
      effects: [{ variable, op: '+=', value }],
      showStats: true,
    };
  }

  U.normalizeChoice = function (choice) {
    const conditions = U.normalizeConditions(choice);
    return {
      id: choice.id || U.uid('choice'),
      label: String(choice.label || 'Новый выбор'),
      description: String(choice.description || ''),
      target: String(choice.target || ''),
      targetPort: String(choice.targetPort || 'in'),
      conditions,
      conditionMode: choice.conditionMode === 'any' ? 'any' : 'all',
      condition: String(choice.condition || ''),
      lock: ['none', 'blue', 'red', 'grey'].includes(choice.lock) ? choice.lock : 'none',
      costVar: String(choice.costVar || 'prestige'),
      costAmount: Math.max(0, Number(choice.costAmount) || 0),
      needVar: String(choice.needVar || 'influence'),
      needMin: Number(choice.needMin) || 0,
      effects: Array.isArray(choice.effects)
        ? choice.effects.map((effect) => ({
            variable: String(effect.variable || ''),
            op: ['+=', '-=', '='].includes(effect.op) ? effect.op : '+=',
            value: Number(effect.value) || 0,
          }))
        : [],
      waypoints: U.normalizeWaypoints(choice.waypoints),
      showStats: choice.showStats !== false,
    };
  };

  U.normalizeWaypoints = function (value) {
    if (!Array.isArray(value)) return [];
    return value
      .filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)))
      .map((point) => ({ x: Number(point.x) || 0, y: Number(point.y) || 0 }));
  };

  U.normalizeEffects = function (list) {
    if (!Array.isArray(list)) return [];
    return list.map((effect) => ({
      variable: String(effect?.variable || ''),
      op: ['+=', '-=', '='].includes(effect?.op) ? effect.op : '+=',
      value: Number(effect?.value) || 0,
    }));
  };

  U.normalizeDialogue = function (dialogue) {
    return {
      id: dialogue?.id || U.uid('dlg'),
      speaker: String(dialogue?.speaker || ''),
      text: String(dialogue?.text || ''),
    };
  };

  U.normalizeCharacters = function (list) {
    if (!Array.isArray(list)) return [];
    const used = new Set();
    return list
      .map((character) => ({
        id: U.safeId(character?.id, U.uid('char')),
        name: String(character?.name || '').trim(),
        avatar: /^data:image\/(png|jpeg|webp);base64,/i.test(String(character?.avatar || ''))
          ? String(character.avatar)
          : '',
      }))
      .filter((character) => {
        if (!character.name) return false;
        const key = character.name.toLowerCase();
        if (used.has(key)) return false;
        used.add(key);
        return true;
      });
  };

  U.NODE_KINDS = ['scene', 'text', 'multi', 'end', 'event', 'if', 'sequencer'];

  U.nodeKind = function (node) {
    const kind = String(node?.kind || '');
    if (U.NODE_KINDS.includes(kind)) return kind;
    if (node?.isEnd) return 'end';
    if (node?.multiSelect) return 'multi';
    return 'scene';
  };

  U.normalizeInput = function (input, index) {
    return {
      id: U.safeId(input?.id, index === 0 ? 'in' : `in_${index + 1}`),
      name: String(input?.name || (index === 0 ? 'Вход' : `Вход ${index + 1}`)),
      conditions: U.normalizeConditions(input),
      conditionMode: input?.conditionMode === 'any' ? 'any' : 'all',
    };
  };

  U.normalizeInputs = function (node) {
    const raw = Array.isArray(node?.inputs) && node.inputs.length
      ? node.inputs
      : [{ id: 'in', name: 'Вход' }];
    const result = [];
    const used = new Set();
    raw.forEach((input, index) => {
      const normalized = U.normalizeInput(input, index);
      let id = normalized.id;
      let suffix = 2;
      while (used.has(id)) id = `${normalized.id}_${suffix++}`;
      normalized.id = id;
      used.add(id);
      result.push(normalized);
    });
    return result;
  };

  U.normalizeNode = function (node) {
    const inputs = U.normalizeInputs(node);
    const kind = U.NODE_KINDS.includes(String(node?.kind || ''))
      ? String(node.kind)
      : node?.isEnd
        ? 'end'
        : node?.multiSelect
          ? 'multi'
          : 'scene';
    const rawOutputs = Array.isArray(node?.outputs) ? node.outputs : [];
    const usedOutputs = new Set();
    const outputs = rawOutputs.map((output, index) => {
      let id = U.safeId(output?.id, `out_${index + 1}`);
      let suffix = 2;
      while (usedOutputs.has(id)) id = `${U.safeId(output?.id, `out_${index + 1}`)}_${suffix++}`;
      usedOutputs.add(id);
      return {
        id,
        name: String(output?.name || `Выход ${index + 1}`),
        target: String(output?.target || ''),
        targetPort: String(output?.targetPort || 'in'),
        waypoints: U.normalizeWaypoints(output?.waypoints),
      };
    });
    const eventRaw = node?.event || {};
    return {
      id: U.safeId(node.id, U.uid('scene')),
      kind,
      title: String(node.title || 'Сцена'),
      text: String(node.text || ''),
      chapter: String(node.chapter || ''),
      log: String(node.log || node.title || ''),
      illustration: String(node.illustration || ''),
      music: String(node.music || ''),
      customTags: String(node.customTags || ''),
      x: Number(node.x) || 0,
      y: Number(node.y) || 0,
      isStart: !!node.isStart && kind !== 'end',
      isEnd: kind === 'end',
      arcEnd: !!node.arcEnd,
      multiSelect: kind === 'multi',
      multiTarget: String(node.multiTarget || ''),
      multiTargetPort: String(node.multiTargetPort || 'in'),
      multiWaypoints: U.normalizeWaypoints(node.multiWaypoints),
      multiPrompt: String(node.multiPrompt || 'Выберите всё, что хотите сделать:'),
      dialogues: (Array.isArray(node.dialogues) ? node.dialogues : []).map(U.normalizeDialogue),
      next: String(node.next || node.nextTarget || ''),
      nextPort: String(node.nextPort || 'in'),
      nextWaypoints: U.normalizeWaypoints(node.nextWaypoints),
      ifTrue: String(node.ifTrue || node.trueTarget || ''),
      ifTruePort: String(node.ifTruePort || 'in'),
      ifTrueWaypoints: U.normalizeWaypoints(node.ifTrueWaypoints),
      ifFalse: String(node.ifFalse || node.falseTarget || ''),
      ifFalsePort: String(node.ifFalsePort || 'in'),
      ifFalseWaypoints: U.normalizeWaypoints(node.ifFalseWaypoints),
      outputs,
      conditions: U.normalizeConditions(node),
      conditionMode: node?.conditionMode === 'any' ? 'any' : 'all',
      event: {
        name: U.safeId(eventRaw.name || node.eventName || '', ''),
        payload: String(eventRaw.payload ?? node.eventPayload ?? ''),
        once: !!(eventRaw.once ?? node.eventOnce),
        effects: U.normalizeEffects(eventRaw.effects || node.eventEffects),
      },
      inputs,
      choices: (Array.isArray(node.choices) ? node.choices : []).map(U.normalizeChoice),
      color: String(node.color || 'gold'),
    };
  };

  U.normalizeFunctions = function (rawFunctions, nodes) {
    const list = Array.isArray(rawFunctions) ? rawFunctions : [];
    const nodeIds = new Set((nodes || []).map((node) => node.id));
    const nodeMap = new Map((nodes || []).map((node) => [node.id, node]));
    const usedIds = new Set();
    const usedMembers = new Set();
    const colors = ['gold', 'blue', 'green', 'violet', 'red', 'grey'];
    return list.map((fn, index) => {
      let id = U.safeId(fn?.id, `func_${index + 1}`);
      let suffix = 2;
      while (usedIds.has(id)) id = `${U.safeId(fn?.id, `func_${index + 1}`)}_${suffix++}`;
      usedIds.add(id);
      const members = [];
      for (const rawId of Array.isArray(fn?.members) ? fn.members : []) {
        const memberId = U.safeId(rawId, '');
        if (!memberId || !nodeIds.has(memberId) || usedMembers.has(memberId)) continue;
        usedMembers.add(memberId);
        members.push(memberId);
      }
      const memberSet = new Set(members);
      const usedInputIds = new Set();
      const seenInputTargets = new Set();
      const inputs = (Array.isArray(fn?.inputs) ? fn.inputs : [])
        .map((input, inputIndex) => {
          const target = nodeMap.get(U.safeId(input?.targetNodeId, ''));
          if (!target || !memberSet.has(target.id)) return null;
          let port = String(input?.targetPort || '');
          if (!target.inputs.some((item) => item.id === port)) {
            port = target.inputs[0]?.id || 'in';
          }
          const targetKey = `${target.id}:${port}`;
          if (seenInputTargets.has(targetKey)) return null;
          seenInputTargets.add(targetKey);
          let id = U.safeId(input?.id, `in_${inputIndex + 1}`);
          let suffix = 2;
          while (usedInputIds.has(id)) id = `${U.safeId(input?.id, `in_${inputIndex + 1}`)}_${suffix++}`;
          usedInputIds.add(id);
          return {
            id,
            name: String(input?.name || `Вход ${inputIndex + 1}`),
            targetNodeId: target.id,
            targetPort: port,
          };
        })
        .filter(Boolean);
      const usedOutputIds = new Set();
      const seenOutputSources = new Set();
      const outputs = (Array.isArray(fn?.outputs) ? fn.outputs : [])
        .map((output, outputIndex) => {
          const source = nodeMap.get(U.safeId(output?.sourceNodeId, ''));
          if (!source || !memberSet.has(source.id)) return null;
          const sourceKey = String(output?.sourceKey || '');
          if (!U.nodeOutLinks(source).some((link) => link.key === sourceKey)) return null;
          const sourceTargetKey = `${source.id}:${sourceKey}`;
          if (seenOutputSources.has(sourceTargetKey)) return null;
          seenOutputSources.add(sourceTargetKey);
          let id = U.safeId(output?.id, `out_${outputIndex + 1}`);
          let suffix = 2;
          while (usedOutputIds.has(id)) id = `${U.safeId(output?.id, `out_${outputIndex + 1}`)}_${suffix++}`;
          usedOutputIds.add(id);
          return {
            id,
            name: String(output?.name || `Выход ${outputIndex + 1}`),
            sourceNodeId: source.id,
            sourceKey,
          };
        })
        .filter(Boolean);
      return {
        id,
        title: String(fn?.title || `Функция ${index + 1}`),
        description: String(fn?.description || ''),
        color: colors.includes(fn?.color) ? fn.color : 'green',
        collapsed: fn?.collapsed !== false,
        members,
        inputs,
        outputs,
        x: Number(fn?.x) || 0,
        y: Number(fn?.y) || 0,
      };
    });
  };

  U.normalizeAchievements = function (rawAchievements, nodes) {
    const list = Array.isArray(rawAchievements) ? rawAchievements : [];
    const nodeIds = new Set((nodes || []).map((node) => node.id));
    const usedIds = new Set();
    return list.map((achievement, index) => {
      let id = U.safeId(achievement?.id, `ach_${index + 1}`);
      let suffix = 2;
      while (usedIds.has(id)) id = `${U.safeId(achievement?.id, `ach_${index + 1}`)}_${suffix++}`;
      usedIds.add(id);
      const target = String(achievement?.targetNodeId || '');
      return {
        id,
        title: String(achievement?.title || `Достижение ${index + 1}`),
        description: String(achievement?.description || ''),
        icon: /^data:image\/(png|jpeg|webp);base64,/i.test(String(achievement?.icon || ''))
          ? String(achievement.icon)
          : '',
        type: achievement?.type === 'ending' ? 'ending' : 'node',
        targetNodeId: nodeIds.has(target) ? target : '',
        steamApi: String(achievement?.steamApi || '').trim(),
      };
    });
  };

  U.nodeHasPage = function (node) {
    const kind = U.nodeKind(node);
    return kind !== 'if' && kind !== 'sequencer';
  };

  U.functionForNode = function (project, nodeId) {
    return (project.functions || []).find((fn) => fn.members.includes(nodeId)) || null;
  };

  U.normalizeProject = function (raw) {
    const project = raw && typeof raw === 'object' ? raw : U.emptyProject();
    const variables = Array.isArray(project.variables)
      ? project.variables
          .map((v) => ({
            name: U.safeId(v.name, U.uid('var')),
            initial: Number(v.initial) || 0,
            min: v.min == null ? 0 : Number(v.min),
            max: v.max == null ? 999 : Number(v.max),
            description: String(v.description || ''),
          }))
          .filter((v, index, list) => list.findIndex((x) => x.name === v.name) === index)
      : U.emptyProject().variables;
    const nodes = Array.isArray(project.nodes) ? project.nodes.map(U.normalizeNode) : [];
    const ids = new Set();
    for (const node of nodes) {
      let id = node.id;
      let suffix = 2;
      while (ids.has(id)) id = `${node.id}_${suffix++}`;
      node.id = id;
      ids.add(id);
    }
    const assets = Array.isArray(project.assets)
      ? project.assets
          .filter((a) => a && a.id && a.dataUrl)
          .map((a) => ({
            id: U.safeId(a.id, U.uid('asset')),
            name: String(a.name || a.id),
            kind: a.kind === 'audio' ? 'audio' : 'image',
            mime: String(a.mime || (a.kind === 'audio' ? 'audio/mpeg' : 'image/png')),
            dataUrl: String(a.dataUrl),
            size: Number(a.size) || 0,
          }))
      : [];
    const functions = U.normalizeFunctions(project.functions, nodes);
    return {
      version: 1,
      title: String(project.title || 'Новый сюжет'),
      description: String(project.description || ''),
      variables,
      nodes,
      functions,
      characters: U.normalizeCharacters(project.characters),
      achievements: U.normalizeAchievements(project.achievements, nodes),
      assets,
    };
  };

  /**
   * Все выходные связи узла (включая ещё не соединённые пины).
   * Ссылка — это не сама линия, а описание выхода: выбор, общий выход
   * мультивыбора, продолжение текстового блока, ветка if, выход секвенсера.
   */
  U.nodeOutLinks = function (node) {
    const links = [];
    if (!node) return links;
    const kind = U.nodeKind(node);
    const firstPort = node.inputs?.[0]?.id || 'in';
    const push = (data) => {
      links.push({
        nodeId: node.id,
        target: '',
        targetPort: firstPort,
        waypoints: [],
        ...data,
      });
    };
    if (kind === 'end') return links;
    if (kind === 'multi') {
      push({
        key: 'multi',
        type: 'multi',
        id: `multi:${node.id}`,
        target: node.multiTarget || '',
        targetPort: node.multiTargetPort || firstPort,
        label: 'мультивыбор',
        waypoints: node.multiWaypoints || [],
      });
      return links;
    }
    if (kind === 'if') {
      push({
        key: 'if:true',
        type: 'if',
        branch: 'true',
        id: `if:${node.id}:true`,
        target: node.ifTrue || '',
        targetPort: node.ifTruePort || firstPort,
        label: 'true',
        waypoints: node.ifTrueWaypoints || [],
      });
      push({
        key: 'if:false',
        type: 'if',
        branch: 'false',
        id: `if:${node.id}:false`,
        target: node.ifFalse || '',
        targetPort: node.ifFalsePort || firstPort,
        label: 'false',
        waypoints: node.ifFalseWaypoints || [],
      });
      return links;
    }
    if (kind === 'sequencer') {
      (node.outputs || []).forEach((output, index) => {
        push({
          key: `seq:${output.id}`,
          type: 'sequencer',
          outputId: output.id,
          index,
          id: `seq:${node.id}:${output.id}`,
          target: output.target || '',
          targetPort: output.targetPort || '',
          label: output.name || `Выход ${index + 1}`,
          waypoints: output.waypoints || [],
        });
      });
      push({
        key: 'seq:after',
        type: 'sequencer',
        outputId: '',
        index: (node.outputs || []).length,
        id: `seqafter:${node.id}`,
        target: node.next || '',
        targetPort: node.nextPort || firstPort,
        label: 'После всех',
        waypoints: node.nextWaypoints || [],
      });
      return links;
    }
    if (kind === 'event' || kind === 'text' || (kind === 'scene' && !(node.choices || []).length)) {
      push({
        key: 'next',
        type: 'next',
        id: `next:${node.id}`,
        target: node.next || '',
        targetPort: node.nextPort || firstPort,
        label: 'продолжение',
        waypoints: node.nextWaypoints || [],
      });
      return links;
    }
    for (const choice of node.choices || []) {
      push({
        key: `choice:${choice.id}`,
        type: 'choice',
        choiceId: choice.id,
        id: `choice:${node.id}:${choice.id}`,
        target: choice.target || '',
        targetPort: choice.targetPort || firstPort,
        label: choice.label,
        lock: choice.lock,
        waypoints: choice.waypoints || [],
      });
    }
    return links;
  };

  U.countLinks = function (project) {
    return project.nodes.reduce(
      (sum, node) => sum + U.nodeOutLinks(node).filter((link) => !!link.target).length,
      0
    );
  };

  U.variableNames = function (project) {
    return (project.variables || []).map((v) => v.name);
  };

  U.variableLabel = function (project, name) {
    const variable = (project.variables || []).find((v) => v.name === name);
    return variable ? variable.description || variable.name : name || '—';
  };

  // -------------------------------------------------------------- validate

  function validateCondition(condition, project) {
    if (condition.type === 'variable') {
      if (!U.safeId(condition.variable, '')) return 'не задана переменная.';
      if (!project.variables.some((v) => v.name === condition.variable)) {
        return `переменная «${condition.variable}» не объявлена.`;
      }
    }
    if (condition.type === 'expression') {
      const result = U.evalCondition(condition.expression, U.variablesMap(project));
      if (!result.ok) return `ошибка выражения: ${result.error}.`;
    }
    if (condition.type === 'special') {
      if (!condition.target) return 'не выбрана цель особого условия.';
      if (condition.special === 'visited') {
        if (!U.nodeById(project, condition.target)) return 'посещённая сцена не найдена.';
      } else if (
        !project.nodes.some((node) =>
          node.choices.some((choice) => choice.id === condition.target)
        )
      ) {
        return 'выбор для условия не найден.';
      }
    }
    return '';
  }

  U.validateProject = function (project) {
    project = U.normalizeProject(project);
    const errors = [];
    const warnings = [];
    const nodes = project.nodes || [];
    const ids = new Set();
    const starts = nodes.filter((n) => n.isStart);
    const eventNames = new Set();
    const kindTitle = {
      scene: 'Сцена',
      text: 'Текстовый блок',
      multi: 'Мультивыбор',
      end: 'Финал',
      event: 'Событие',
      if: 'Ветвление if',
      sequencer: 'Секвенсер',
    };
    if (!nodes.length) errors.push({ text: 'В проекте нет ни одной сцены.' });
    if (starts.length !== 1) {
      errors.push({
        text: starts.length ? 'Стартовых сцен больше одной.' : 'Не выбрана стартовая сцена.',
      });
    }
    for (const node of nodes) {
      if (ids.has(node.id)) errors.push({ text: `Дублируется id сцены «${node.id}».`, nodeId: node.id });
      ids.add(node.id);
      const kind = U.nodeKind(node);
      const label = kindTitle[kind] || 'Сцена';
      const supportsText = kind === 'scene' || kind === 'text' || kind === 'multi';
      const hasDialogue = (node.dialogues || []).some((dialogue) =>
        String(dialogue.text || '').trim()
      );
      if (!String(node.text || '').trim() && supportsText && !hasDialogue) {
        warnings.push({ text: `Пустой текст сцены «${node.title}».`, nodeId: node.id });
      }
      for (const dialogue of node.dialogues || []) {
        if (!String(dialogue.text || '').trim()) {
          warnings.push({ text: `Пустая реплика в сцене «${node.title}».`, nodeId: node.id });
        }
      }
      if (!String(node.log || '').trim() && supportsText) {
        warnings.push({ text: `У сцены «${node.title}» нет названия для летописи.`, nodeId: node.id });
      }
      if (node.illustration && !U.assetById(project, node.illustration)) {
        warnings.push({ text: `У сцены «${node.title}» указано отсутствующее изображение.`, nodeId: node.id });
      }
      if (node.music && !U.assetById(project, node.music)) {
        warnings.push({ text: `У сцены «${node.title}» указана отсутствующая музыка.`, nodeId: node.id });
      }
      if (kind === 'multi') {
        if (!node.multiTarget || (node.multiTarget !== 'END' && !U.nodeById(project, node.multiTarget))) {
          errors.push({ text: `У мультивыбора «${node.title}» нет общего перехода.`, nodeId: node.id });
        }
        if (!node.choices.length) warnings.push({ text: `У мультивыбора «${node.title}» нет вариантов.`, nodeId: node.id });
      }
      if (kind === 'end' && node.choices.length) {
        warnings.push({
          text: `У финальной сцены «${node.title}» есть выборы — при экспорте они будут проигнорированы.`,
          nodeId: node.id,
        });
      }
      if (kind === 'event') {
        if (!node.event.name) {
          errors.push({ text: `У события «${node.title}» не задано имя события.`, nodeId: node.id });
        } else if (eventNames.has(node.event.name)) {
          errors.push({
            text: `Имя события «${node.event.name}» уже используется другим узлом.`,
            nodeId: node.id,
          });
        } else {
          eventNames.add(node.event.name);
        }
        for (const effect of node.event.effects) {
          if (!U.safeId(effect.variable, '')) {
            errors.push({ text: `У события «${node.title}» есть эффект без переменной.`, nodeId: node.id });
          } else if (!project.variables.some((v) => v.name === effect.variable)) {
            warnings.push({
              text: `Событие «${node.title}» меняет неизвестную переменную «${effect.variable}».`,
              nodeId: node.id,
            });
          }
        }
      }
      if (kind === 'if') {
        if (!node.ifTrue) {
          errors.push({ text: `У ветвления «${node.title}» не задан выход true.`, nodeId: node.id });
        }
        if (!node.ifFalse) {
          errors.push({ text: `У ветвления «${node.title}» не задан выход false.`, nodeId: node.id });
        }
        for (const condition of node.conditions || []) {
          const error = validateCondition(condition, project);
          if (error) {
            errors.push({ text: `Условие ветвления «${node.title}»: ${error}`, nodeId: node.id });
          }
        }
      }
      if (kind === 'sequencer') {
        if (!node.outputs.length) {
          warnings.push({ text: `У секвенсера «${node.title}» нет выходов.`, nodeId: node.id });
        }
        node.outputs.forEach((output, index) => {
          if (!output.target) {
            warnings.push({
              text: `Выход ${index + 1} секвенсера «${node.title}» не связан.`,
              nodeId: node.id,
            });
          }
        });
      }
      for (const input of node.inputs) {
        for (const condition of input.conditions) {
          const error = validateCondition(condition, project);
          if (error) {
            errors.push({
              text: `Вход «${input.name}» сцены «${node.title}»: ${error}`,
              nodeId: node.id,
            });
          }
        }
      }
      for (const choice of node.choices || []) {
        if (kind !== 'scene' && kind !== 'multi') continue;
        if (!String(choice.label || '').trim()) {
          errors.push({ text: `Пустой текст выбора в сцене «${node.title}».`, nodeId: node.id, choiceId: choice.id });
        }
        if (kind === 'scene' && !choice.target) {
          errors.push({ text: `У выбора «${choice.label}» нет цели.`, nodeId: node.id, choiceId: choice.id });
        }
        for (const condition of choice.conditions) {
          const error = validateCondition(condition, project);
          if (error) {
            errors.push({
              text: `Условие выбора «${choice.label}»: ${error}`,
              nodeId: node.id,
              choiceId: choice.id,
            });
          }
        }
        if ((choice.lock === 'blue' || choice.lock === 'red') && !U.safeId(choice.costVar, '')) {
          errors.push({ text: `У замка выбора «${choice.label}» нет ресурса стоимости.`, nodeId: node.id, choiceId: choice.id });
        }
        if (choice.lock === 'grey' && !U.safeId(choice.needVar, '')) {
          errors.push({ text: `У серого замка «${choice.label}» нет переменной условия.`, nodeId: node.id, choiceId: choice.id });
        }
        for (const effect of choice.effects || []) {
          if (!U.safeId(effect.variable, '')) {
            errors.push({ text: `У выбора «${choice.label}» есть эффект без переменной.`, nodeId: node.id, choiceId: choice.id });
          } else if (!project.variables.some((v) => v.name === effect.variable)) {
            warnings.push({ text: `Эффект выбора «${choice.label}» меняет неизвестную переменную «${effect.variable}».`, nodeId: node.id, choiceId: choice.id });
          }
        }
      }

      const links = U.nodeOutLinks(node);
      let targeted = 0;
      for (const link of links) {
        if (!link.target) continue;
        targeted += 1;
        if (link.target === 'END') continue;
        const targetNode = U.nodeById(project, link.target);
        if (!targetNode) {
          errors.push({
            text: `${label} «${node.title}»: выход «${link.label}» ведёт в несуществующий узел.`,
            nodeId: node.id,
            choiceId: link.choiceId || null,
          });
          continue;
        }
        if (targetNode.isStart) {
          errors.push({
            text: `${label} «${node.title}»: выход «${link.label}» не может вести в стартовую сцену.`,
            nodeId: node.id,
            choiceId: link.choiceId || null,
          });
        }
        if (!targetNode.inputs.some((input) => input.id === link.targetPort)) {
          errors.push({
            text: `${label} «${node.title}»: выход «${link.label}» указывает на несуществующий вход цели.`,
            nodeId: node.id,
            choiceId: link.choiceId || null,
          });
        }
      }
      if (kind !== 'end' && !targeted) {
        warnings.push({
          text: `Узел «${node.title}» не ведёт дальше — ветка завершится через END.`,
          nodeId: node.id,
        });
      }
    }
    for (const v of project.variables || []) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)) {
        errors.push({ text: `Недопустимое имя переменной «${v.name}».` });
      }
      if (Number(v.min) > Number(v.max)) errors.push({ text: `У переменной «${v.name}» минимум больше максимума.` });
    }
    for (const fn of project.functions || []) {
      if (!fn.members.length) {
        warnings.push({ text: `Функция «${fn.title}» пока пуста — добавьте в неё сцены.` });
      }
    }
    for (const achievement of project.achievements || []) {
      if (!String(achievement.title || '').trim()) {
        warnings.push({ text: `У достижения «${achievement.id}» нет названия.` });
      }
      if (!achievement.targetNodeId) {
        errors.push({ text: `У достижения «${achievement.title}» не выбрана сцена-условие.` });
        continue;
      }
      const targetNode = U.nodeById(project, achievement.targetNodeId);
      if (!targetNode) {
        errors.push({ text: `Достижение «${achievement.title}» ссылается на несуществующую сцену.` });
        continue;
      }
      if (!U.nodeHasPage(targetNode)) {
        warnings.push({
          text: `Достижение «${achievement.title}» привязано к служебному узлу «${targetNode.title}» — тег не попадёт на страницу.`,
          nodeId: targetNode.id,
        });
      }
      if (achievement.type === 'ending' && U.nodeKind(targetNode) !== 'end') {
        warnings.push({
          text: `Достижение «${achievement.title}» отмечено как финальное, но ведёт не в финал.`,
          nodeId: targetNode.id,
        });
      }
    }
    const reachable = new Set();
    const start = starts[0];
    function walk(id) {
      if (!id || id === 'END' || reachable.has(id)) return;
      reachable.add(id);
      const node = U.nodeById(project, id);
      if (!node) return;
      for (const link of U.nodeOutLinks(node)) walk(link.target);
    }
    if (start) walk(start.id);
    for (const node of nodes) {
      if (start && !reachable.has(node.id)) {
        warnings.push({ text: `Сцена «${node.title}» недостижима из старта.`, nodeId: node.id });
      }
    }
    return { errors, warnings };
  };

  // ---------------------------------------------------------------- export

  U.buildInk = function (project) {
    project = U.normalizeProject(project);
    const validation = U.validateProject(project);
    const errors = validation.errors.slice();
    const warnings = validation.warnings.slice();
    const start = project.nodes.find((n) => n.isStart) || project.nodes[0];
    if (!start) return { ink: '', errors: errors.concat({ text: 'Нет стартовой сцены.' }), warnings };

    const idMap = new Map();
    const used = new Set();
    for (const node of project.nodes) {
      let inkId = U.safeId(node.id, 'scene');
      let suffix = 2;
      while (used.has(inkId)) inkId = `${U.safeId(node.id, 'scene')}_${suffix++}`;
      used.add(inkId);
      idMap.set(node.id, inkId);
    }

    // У событий свой Ink-узел: === event_<name> === с собственной схемой тегов.
    const eventKnots = new Map();
    for (const node of project.nodes) {
      if (U.nodeKind(node) !== 'event') continue;
      const base = `event_${U.safeId(node.event.name || node.id, 'event')}`;
      let knot = base;
      let suffix = 2;
      while (used.has(knot)) knot = `${base}_${suffix++}`;
      used.add(knot);
      eventKnots.set(node.id, knot);
    }
    const labelFor = (targetId) => {
      if (!targetId) return '';
      if (targetId === 'END') return 'END';
      const targetNode = U.nodeById(project, targetId);
      if (!targetNode) return '';
      return eventKnots.get(targetId) || idMap.get(targetId) || '';
    };

    const variables = new Map();
    for (const v of project.variables) {
      if (variables.has(v.name)) warnings.push({ text: `Переменная «${v.name}» объявлена дважды.` });
      variables.set(v.name, Number(v.initial) || 0);
    }
    for (const node of project.nodes) {
      variables.set(`visited_${U.safeId(node.id, 'scene')}`, 0);
      if (U.nodeKind(node) === 'event' && node.event.once) {
        variables.set(`event_fired_${U.safeId(node.event.name || node.id, 'event')}`, 0);
      }
      for (const choice of node.choices) {
        variables.set(`taken_${U.safeId(choice.id, 'choice')}`, 0);
      }
    }

    const multiFlags = new Map();
    for (const item of project.nodes) {
      if (!item.multiSelect) continue;
      item.choices.forEach((_choice, index) => {
        let name = `ms_${idMap.get(item.id)}_${index + 1}`;
        let suffix = 2;
        while (variables.has(name)) {
          name = `ms_${idMap.get(item.id)}_${index + 1}_${suffix++}`;
        }
        variables.set(name, 0);
        multiFlags.set(`${item.id}:${index}`, name);
      });
    }

    const out = [];
    out.push('// Экспорт Storyloom. Не редактируйте вручную: правьте проект в редакторе.');
    out.push('// Поток использует туннели: тупики возвращают управление вызывающему.');
    out.push('// Старт вызывается как туннель до -> END, поэтому тупик в обычной ветке = конец истории,');
    out.push('// а в ветке секвенсера — переход к следующему выходу.');
    out.push('');
    for (const [name, initial] of variables) out.push(`VAR ${name} = ${initial}`);
    out.push('');
    const eventNodes = project.nodes.filter((node) => U.nodeKind(node) === 'event');
    if (eventNodes.length) {
      out.push('// ===== event schema =====');
      for (const node of eventNodes) {
        const name = U.safeId(node.event.name || node.id, 'event');
        const payload = tagValue(node.event.payload) || '{}';
        out.push(`// event ${name} | once=${node.event.once ? 'true' : 'false'} | payload=${payload}`);
      }
      out.push('');
    }
    const achievementsByTarget = new Map();
    for (const achievement of project.achievements || []) {
      if (!achievement.targetNodeId) continue;
      const list = achievementsByTarget.get(achievement.targetNodeId) || [];
      list.push(U.safeId(achievement.id, 'achievement'));
      achievementsByTarget.set(achievement.targetNodeId, list);
    }
    if (project.achievements?.length) {
      out.push('// ===== achievements =====');
      for (const achievement of project.achievements) {
        out.push(
          `// achievement ${U.safeId(achievement.id, 'achievement')} | ${tagValue(achievement.title)} | node=${achievement.targetNodeId || '—'} | type=${achievement.type} | steam=${tagValue(achievement.steamApi || achievement.id)}`
        );
      }
      out.push('');
    }
    out.push(`-> ${labelFor(start.id)} ->`);
    out.push('-> END');
    out.push('');

    const indent = (lines, pad = '    ') =>
      lines.flatMap((line) =>
        String(line)
          .split(/\r?\n/)
          .map((part) => (part ? pad + part : part))
      );

    // HOVLH читает одну строку Ink как одну страницу книги, а теги берёт
    // только с этой же строки. Поэтому каждый абзац/реплика выводится
    // отдельной строкой с тегами прямо в ней — без «висячих» строк тегов,
    // которые превращались бы в пустые страницы.
    const characterByName = new Map();
    for (const character of project.characters || []) {
      const key = String(character.name || '').trim().toLowerCase();
      if (key) characterByName.set(key, character);
    }

    const sharedTags = (node) => {
      const list = [];
      if (node.chapter) list.push(`# chapter: ${tagValue(node.chapter)}`);
      if (node.log) list.push(`# log: ${tagValue(node.log)}`);
      if (node.illustration) list.push(`# illus: ${tagValue(node.illustration)}`);
      if (node.music) list.push(`# music: ${tagValue(node.music)}`);
      return list;
    };

    const customTagList = (node) => {
      const list = [];
      for (const raw of String(node.customTags || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        list.push(line.startsWith('#') ? line : `# ${line}`);
      }
      return list;
    };

    const nodePages = (node) => {
      const pages = [];
      for (const raw of String(node.text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (line) pages.push({ text: line, tags: [] });
      }
      for (const dialogue of node.dialogues || []) {
        const text = String(dialogue.text || '')
          // В Ink нет переноса строки внутри одной строки, а игра читает
          // строку Ink как страницу: склеиваем абзацы реплики пробелом.
          .replace(/\r?\n+/g, ' ')
          .trim();
        if (!text) continue;
        const speaker = String(dialogue.speaker || '').trim();
        const tags = [];
        if (speaker) {
          tags.push(`# speaker: ${tagValue(speaker)}`);
          const character = characterByName.get(speaker.toLowerCase());
          if (character) tags.push(`# avatar: ${character.id}`);
        }
        pages.push({
          text: speaker ? `${speaker}: ${text}` : text,
          tags,
        });
      }
      if (!pages.length) pages.push({ text: '...', tags: [] });
      return pages;
    };

    const pageLines = (pages, options) => {
      const opts = options || {};
      const shared = opts.shared || [];
      const first = opts.first || [];
      const last = opts.last || [];
      const custom = opts.custom || [];
      const lines = [];
      pages.forEach((page, index) => {
        const tags = [...shared];
        for (const tag of custom) {
          // # stat копится до # arc_end, поэтому повторять его на каждой
          // странице узла нельзя — иначе награда задвоится.
          if (index > 0 && /^#\s*stat\s*:/i.test(tag)) continue;
          tags.push(tag);
        }
        if (index === 0) tags.push(...first);
        if (index === pages.length - 1) tags.push(...last);
        tags.push(...page.tags);
        lines.push(`${page.text}${tags.length ? ' ' + tags.join(' ') : ''}`);
      });
      return lines;
    };

    for (const node of project.nodes) {
      const inkId = idMap.get(node.id);
      const kind = U.nodeKind(node);
      const shared = sharedTags(node);
      const custom = customTagList(node);
      const achievementTags = (achievementsByTarget.get(node.id) || []).map(
        (achievementId) => `# achievement: ${achievementId}`
      );
      const arcEndTags = node.arcEnd ? ['# arc_end'] : [];
      const pages = nodePages(node);

      if (kind === 'event') {
        const knot = eventKnots.get(node.id);
        const name = U.safeId(node.event.name || node.id, 'event');
        const eventTags = [
          `# event: ${name}`,
          `# event_schema: name=${name} once=${node.event.once ? 'true' : 'false'}`,
        ];
        if (node.event.payload) eventTags.push(`# event_payload: ${tagValue(node.event.payload)}`);
        const effectList = effectLines(node.event.effects);
        const lines = pageLines(pages, {
          shared,
          custom,
          first: [...eventTags, ...achievementTags],
          last: arcEndTags,
        });
        out.push(`=== ${knot} ===`);
        if (node.event.once) {
          out.push(`{ event_fired_${name} == 0:`);
          out.push(...indent([...lines, `~ event_fired_${name} = 1`, ...effectList]));
          out.push('}');
        } else {
          out.push(...lines);
          out.push(...effectList);
        }
        out.push(`~ visited_${U.safeId(node.id, 'scene')} = 1`);
        const nextLabel = labelFor(node.next);
        out.push(nextLabel ? `-> ${nextLabel}` : '->->');
        out.push('');
        continue;
      }

      out.push(`=== ${inkId} ===`);
      if (kind !== 'if' && kind !== 'sequencer') {
        out.push(
          ...pageLines(pages, {
            shared,
            custom,
            first: achievementTags,
            last: arcEndTags,
          })
        );
      }
      out.push(`~ visited_${U.safeId(node.id, 'scene')} = 1`);

      if (kind === 'if') {
        const expression = U.conditionsExpression(node.conditions, node.conditionMode).trim() || '1';
        const trueLabel = labelFor(node.ifTrue);
        const falseLabel = labelFor(node.ifFalse);
        out.push(`{ ${expression}:`);
        out.push(`    ${trueLabel ? `-> ${trueLabel}` : '-> END'}`);
        out.push('- else:');
        out.push(`    ${falseLabel ? `-> ${falseLabel}` : '-> END'}`);
        out.push('}');
        out.push('');
        continue;
      }

      if (kind === 'sequencer') {
        for (const output of node.outputs) {
          const label = labelFor(output.target);
          if (!label) continue;
          if (label === 'END') {
            out.push('-> END');
          } else {
            out.push(`-> ${label} ->`);
          }
        }
        const afterLabel = labelFor(node.next);
        out.push(afterLabel ? `-> ${afterLabel}` : '->->');
        out.push('');
        continue;
      }

      if (kind === 'multi') {
        const target = labelFor(node.multiTarget) || 'END';
        if (!node.multiTarget && node.multiTarget !== 'END') {
          errors.push({ text: `Мультивыбор «${node.title}» не имеет цели.`, nodeId: node.id });
        }
        out.push(`-> ${inkId}__hub`);
        out.push('');
        out.push(`=== ${inkId}__hub ===`);
        const hubTags = [];
        if (node.chapter) hubTags.push(`# chapter: ${tagValue(node.chapter)}`);
        hubTags.push(`# log: ${tagValue(node.log || node.title)}: выбор`);
        if (node.illustration) hubTags.push(`# illus: ${tagValue(node.illustration)}`);
        if (node.music) hubTags.push(`# music: ${tagValue(node.music)}`);
        out.push(
          `${String(node.multiPrompt || 'Выберите всё, что хотите сделать:').trim() || '...'}${
            hubTags.length ? ' ' + hubTags.join(' ') : ''
          }`
        );
        out.push('');
        if (!node.choices.length) {
          out.push(`-> ${target}`);
        } else {
          node.choices.forEach((choice, index) => {
            const flag = multiFlags.get(`${node.id}:${index}`);
            const conditions = [`${flag} == 0`];
            const choiceExpression = combinedChoiceCondition(choice, node, project);
            if (choiceExpression) conditions.push(`(${choiceExpression})`);
            const choiceTags = choiceTagText(choice, warnings);
            out.push(`+ {${conditions.join(' and ')}} [${cleanLabel(choice.label)}${choiceTags}]`);
            out.push(`  ~ ${flag} = 1`);
            out.push(`  ~ taken_${U.safeId(choice.id, 'choice')} = 1`);
            for (const line of effectLines(choice.effects)) out.push(`  ${line}`);
            out.push(`  -> ${inkId}__hub`);
            out.push('');
          });
          const portCondition = inputConditionExpression(node.multiTargetPort, node.multiTarget, project);
          out.push(`* ${portCondition ? `{${portCondition}} ` : ''}[Продолжить]`);
          out.push(`  -> ${target}`);
        }
        out.push('');
        continue;
      }

      if (kind === 'end') {
        out.push('-> END');
        out.push('');
        continue;
      }

      if (kind === 'text' || !node.choices.length) {
        const nextLabel = labelFor(node.next);
        if (!nextLabel) {
          warnings.push({ text: `Сцена «${node.title}» без выбора завершена через END.`, nodeId: node.id });
        }
        out.push(nextLabel ? `-> ${nextLabel}` : '->->');
        out.push('');
        continue;
      }

      for (const choice of node.choices) {
        const target = labelFor(choice.target) || 'END';
        if (choice.target !== 'END' && !labelFor(choice.target)) {
          errors.push({ text: `Выбор «${choice.label}» ведёт в неизвестную сцену.`, nodeId: node.id, choiceId: choice.id });
        }
        const condition = combinedChoiceCondition(choice, node, project);
        const tagsText = choiceTagText(choice, warnings);
        out.push(`* ${condition ? `{${condition}} ` : ''}[${cleanLabel(choice.label)}${tagsText}]`);
        out.push(`  ~ taken_${U.safeId(choice.id, 'choice')} = 1`);
        for (const line of effectLines(choice.effects)) out.push(`  ${line}`);
        out.push(`  -> ${target}`);
        out.push('');
      }
    }

    return { ink: out.join('\n').trim() + '\n', errors, warnings };
  };

  /**
   * Машиночитаемый манифест достижений для игры и Steam. Ink-файл содержит
   * только теги `# achievement: <id>` на страницах, поэтому названия,
   * описания и Steam API-имена передаются отдельным achievements.json.
   */
  U.buildAchievementsManifest = function (project) {
    project = U.normalizeProject(project);
    return {
      version: 1,
      title: String(project.title || ''),
      achievements: (project.achievements || []).map((achievement) => {
        const id = U.safeId(achievement.id, 'achievement');
        return {
          id,
          name: tagValue(achievement.title) || id,
          description: String(achievement.description || '').trim(),
          howTo: String(achievement.description || '').trim(),
          icon: id,
          type: achievement.type === 'ending' ? 'ending' : 'node',
          target: achievement.targetNodeId || '',
          steam: String(achievement.steamApi || '').trim() || id,
        };
      }),
    };
  };

  function combinedChoiceCondition(choice, _node, project) {
    const parts = [];
    const own = U.conditionsExpression(choice.conditions, choice.conditionMode);
    if (own) parts.push(`(${own})`);
    if (choice.target && choice.target !== 'END') {
      const targetNode = U.nodeById(project, choice.target);
      if (targetNode) {
        const port = targetNode.inputs.find((input) => input.id === choice.targetPort) || targetNode.inputs[0];
        const portExpression = port
          ? U.conditionsExpression(port.conditions, port.conditionMode)
          : '';
        if (portExpression) parts.push(`(${portExpression})`);
      }
    }
    return parts.join(' and ');
  }

  function inputConditionExpression(portId, nodeId, project) {
    if (!nodeId || nodeId === 'END') return '';
    const targetNode = U.nodeById(project, nodeId);
    if (!targetNode) return '';
    const port = targetNode.inputs.find((input) => input.id === portId) || targetNode.inputs[0];
    return port ? U.conditionsExpression(port.conditions, port.conditionMode) : '';
  }

  function cleanLabel(value) {
    return String(value || 'Выбор')
      .replace(/[\r\n]+/g, ' ')
      .replace(/#/g, ' ')
      .replace(/\[/g, '(')
      .replace(/\]/g, ')')
      .trim() || 'Выбор';
  }

  function tagValue(value) {
    return String(value || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/#/g, ' ')
      .trim();
  }

  function choiceTagText(choice, warnings) {
    const tags = [];
    if (choice.description) {
      tags.push(
        `# desc: ${String(choice.description)
          .replace(/[\r\n]+/g, ' ')
          .replace(/#/g, ' ')}`
      );
    }
    for (const effect of choice.effects || []) {
      if (!choice.showStats || effect.op === '=') continue;
      const sign = effect.op === '-=' ? '-' : '+';
      tags.push(`# stat: ${effect.variable} ${sign}${Math.abs(Number(effect.value) || 0)}`);
    }
    if (choice.lock && choice.lock !== 'none') {
      tags.push(`# lock: ${choice.lock}`);
      if (choice.lock === 'grey') {
        if (!choice.needVar) warnings.push({ text: `Серый замок «${choice.label}» без переменной условия.` });
        else tags.push(`# need: ${choice.needVar} ${Number(choice.needMin) || 0}`);
      } else {
        if (!choice.costVar) warnings.push({ text: `Замок «${choice.label}» без ресурса стоимости.` });
        else tags.push(`# cost: ${choice.costVar} ${Math.max(0, Number(choice.costAmount) || 0)}`);
      }
    }
    return tags.length ? ' ' + tags.join(' ') : '';
  }

  function effectLines(effects) {
    const lines = [];
    for (const effect of effects || []) {
      const variable = U.safeId(effect.variable, '');
      if (!variable) continue;
      if (effect.op === '=') lines.push(`~ ${variable} = ${Number(effect.value) || 0}`);
      else lines.push(`~ ${variable} ${effect.op === '-=' ? '-=' : '+='} ${Math.abs(Number(effect.value) || 0)}`);
    }
    return lines;
  }

  window.StudioUtils = U;
})();
