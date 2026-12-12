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
      showStats: choice.showStats !== false,
    };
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
    return {
      id: U.safeId(node.id, U.uid('scene')),
      title: String(node.title || 'Сцена'),
      text: String(node.text || ''),
      chapter: String(node.chapter || ''),
      log: String(node.log || node.title || ''),
      illustration: String(node.illustration || ''),
      music: String(node.music || ''),
      customTags: String(node.customTags || ''),
      x: Number(node.x) || 0,
      y: Number(node.y) || 0,
      isStart: !!node.isStart,
      isEnd: !!node.isEnd,
      arcEnd: !!node.arcEnd,
      multiSelect: !!node.multiSelect,
      multiTarget: String(node.multiTarget || ''),
      multiTargetPort: String(node.multiTargetPort || inputs[0].id),
      multiPrompt: String(node.multiPrompt || 'Выберите всё, что хотите сделать:'),
      inputs,
      choices: (Array.isArray(node.choices) ? node.choices : []).map((choice) => {
        const normalized = U.normalizeChoice(choice);
        if (!inputs.some((input) => input.id === normalized.targetPort)) {
          normalized.targetPort = inputs[0].id;
        }
        return normalized;
      }),
      color: String(node.color || 'gold'),
    };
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
    return {
      version: 1,
      title: String(project.title || 'Новый сюжет'),
      description: String(project.description || ''),
      variables,
      nodes,
      assets,
    };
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
    if (!nodes.length) errors.push({ text: 'В проекте нет ни одной сцены.' });
    if (starts.length !== 1) {
      errors.push({
        text: starts.length ? 'Стартовых сцен больше одной.' : 'Не выбрана стартовая сцена.',
      });
    }
    for (const node of nodes) {
      if (ids.has(node.id)) errors.push({ text: `Дублируется id сцены «${node.id}».`, nodeId: node.id });
      ids.add(node.id);
      if (!String(node.text || '').trim() && !node.isEnd) {
        warnings.push({ text: `Пустой текст сцены «${node.title}».`, nodeId: node.id });
      }
      if (!String(node.log || '').trim()) {
        warnings.push({ text: `У сцены «${node.title}» нет названия для летописи.`, nodeId: node.id });
      }
      if (node.illustration && !U.assetById(project, node.illustration)) {
        warnings.push({ text: `У сцены «${node.title}» указано отсутствующее изображение.`, nodeId: node.id });
      }
      if (node.music && !U.assetById(project, node.music)) {
        warnings.push({ text: `У сцены «${node.title}» указана отсутствующая музыка.`, nodeId: node.id });
      }
      if (node.multiSelect) {
        if (!node.multiTarget || (node.multiTarget !== 'END' && !U.nodeById(project, node.multiTarget))) {
          errors.push({ text: `У мультивыбора «${node.title}» нет общего перехода.`, nodeId: node.id });
        }
        if (node.multiTarget && node.multiTarget !== 'END') {
          const targetNode = U.nodeById(project, node.multiTarget);
          if (targetNode?.isStart) {
            errors.push({ text: `Мультивыбор «${node.title}» не может вести в стартовую сцену.`, nodeId: node.id });
          }
          if (targetNode && !targetNode.inputs.some((input) => input.id === node.multiTargetPort)) {
            errors.push({
              text: `У мультивыбора «${node.title}» указан несуществующий вход цели.`,
              nodeId: node.id,
            });
          }
        }
        if (!node.choices.length) warnings.push({ text: `У мультивыбора «${node.title}» нет вариантов.`, nodeId: node.id });
      } else if (!node.isEnd && !node.choices.length) {
        errors.push({ text: `Тупик без выбора и без финала: «${node.title}».`, nodeId: node.id });
      }
      if (node.isEnd && node.choices.length) {
        warnings.push({
          text: `У финальной сцены «${node.title}» есть выборы — при экспорте они будут проигнорированы.`,
          nodeId: node.id,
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
        if (!String(choice.label || '').trim()) {
          errors.push({ text: `Пустой текст выбора в сцене «${node.title}».`, nodeId: node.id, choiceId: choice.id });
        }
        if (!node.multiSelect) {
          if (!choice.target) {
            errors.push({ text: `У выбора «${choice.label}» нет цели.`, nodeId: node.id, choiceId: choice.id });
          } else if (choice.target !== 'END' && !U.nodeById(project, choice.target)) {
            errors.push({ text: `Выбор «${choice.label}» ведёт в несуществующую сцену.`, nodeId: node.id, choiceId: choice.id });
          } else if (choice.target !== 'END') {
            const targetNode = U.nodeById(project, choice.target);
            if (targetNode?.isStart) {
              errors.push({ text: `Выбор «${choice.label}» не может вести в стартовую сцену.`, nodeId: node.id, choiceId: choice.id });
            }
            if (targetNode && !targetNode.inputs.some((input) => input.id === choice.targetPort)) {
              errors.push({
                text: `У выбора «${choice.label}» указан несуществующий вход цели.`,
                nodeId: node.id,
                choiceId: choice.id,
              });
            }
          }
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
    }
    for (const v of project.variables || []) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)) {
        errors.push({ text: `Недопустимое имя переменной «${v.name}».` });
      }
      if (Number(v.min) > Number(v.max)) errors.push({ text: `У переменной «${v.name}» минимум больше максимума.` });
    }
    const reachable = new Set();
    const start = starts[0];
    function walk(id) {
      if (!id || id === 'END' || reachable.has(id)) return;
      reachable.add(id);
      const node = U.nodeById(project, id);
      if (!node) return;
      if (node.multiSelect) walk(node.multiTarget);
      else for (const choice of node.choices) walk(choice.target);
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

    const variables = new Map();
    for (const v of project.variables) {
      if (variables.has(v.name)) warnings.push({ text: `Переменная «${v.name}» объявлена дважды.` });
      variables.set(v.name, Number(v.initial) || 0);
    }
    for (const node of project.nodes) {
      variables.set(`visited_${U.safeId(node.id, 'scene')}`, 0);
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
    out.push('');
    for (const [name, initial] of variables) out.push(`VAR ${name} = ${initial}`);
    out.push('');
    out.push(`-> ${idMap.get(start.id)}`);
    out.push('');

    for (const node of project.nodes) {
      const inkId = idMap.get(node.id);
      const body = String(node.text || '').trim() || '...';
      const tags = [];
      if (node.chapter) tags.push(`# chapter: ${tagValue(node.chapter)}`);
      if (node.log) tags.push(`# log: ${tagValue(node.log)}`);
      if (node.illustration) tags.push(`# illus: ${node.illustration}`);
      if (node.music) tags.push(`# music: ${node.music}`);
      if (node.arcEnd) tags.push('# arc_end');
      for (const raw of String(node.customTags || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        tags.push(line.startsWith('#') ? line : `# ${line}`);
      }
      out.push(`=== ${inkId} ===`);
      out.push(body);
      for (const tag of tags) out.push(tag);
      out.push(`~ visited_${U.safeId(node.id, 'scene')} = 1`);

      if (node.multiSelect) {
        const target = node.multiTarget === 'END' ? 'END' : idMap.get(node.multiTarget) || 'END';
        if (!target || target === 'END' && node.multiTarget !== 'END') {
          errors.push({ text: `Мультивыбор «${node.title}» не имеет цели.`, nodeId: node.id });
        }
        out.push(`-> ${inkId}__hub`);
        out.push('');
        out.push(`=== ${inkId}__hub ===`);
        out.push(String(node.multiPrompt || 'Выберите всё, что хотите сделать:').trim() || '...');
        out.push(`# log: ${tagValue(node.log || node.title)}: выбор`);
        if (node.illustration) out.push(`# illus: ${node.illustration}`);
        if (node.music) out.push(`# music: ${node.music}`);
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

      if (node.isEnd || !node.choices.length) {
        if (!node.isEnd && !node.choices.length) {
          warnings.push({ text: `Сцена «${node.title}» без выбора завершена через END.`, nodeId: node.id });
        }
        out.push('-> END');
        out.push('');
        continue;
      }

      for (const choice of node.choices) {
        const target = choice.target === 'END' ? 'END' : idMap.get(choice.target) || 'END';
        if (choice.target !== 'END' && !idMap.has(choice.target)) {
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
