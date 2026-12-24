(() => {
  'use strict';

  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
  }

  const els = {
    userChip: document.getElementById('user-chip'),
    banner: document.getElementById('banner'),
    bannerText: document.getElementById('banner-text'),
    retry: document.getElementById('retry'),
    myTotal: document.getElementById('my-total'),
    menu: document.getElementById('menu'),
    status: document.getElementById('status'),
    allTotal: document.getElementById('all-total'),
    totals: document.getElementById('totals'),
    users: document.getElementById('users'),
  };

  const state = {
    stats: null,
    loading: true,
    busy: false,
    requestId: 0,
    loadError: null,
    notice: null,
  };

  function pluralCups(count) {
    const absolute = Math.abs(count);
    const mod10 = absolute % 10;
    const mod100 = absolute % 100;
    if (mod10 === 1 && mod100 !== 11) return `${count} чашка`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} чашки`;
    return `${count} чашек`;
  }

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function errorMessage(error) {
    if (error && typeof error.message === 'string' && error.message.trim()) {
      return error.message;
    }
    return 'Не удалось выполнить запрос';
  }

  // Два транспорта: официальный мост Telegram Serverless, если он доступен,
  // либо обычный POST /api/<name> с подписанными init data (Yandex Cloud/VM).
  async function callApi(name, input) {
    const webApp = window.Telegram?.WebApp;

    if (webApp?.Serverless && typeof webApp.Serverless.call === 'function') {
      return new Promise((resolve, reject) => {
        webApp.Serverless.call(name, input ?? {}, (err, result) => {
          if (err) {
            reject(new Error(errorMessage(err)));
            return;
          }
          resolve(result);
        });
      });
    }

    const initData = webApp?.initData;
    if (!initData) {
      throw new Error('Откройте приложение внутри Telegram.');
    }

    let response;
    try {
      response = await fetch(`/api/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify(input ?? {}),
      });
    } catch {
      throw new Error('Нет связи с сервером. Проверьте интернет и повторите.');
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) {
      const error = new Error(payload.description || 'Ошибка запроса');
      error.type = payload.error_type;
      error.parameters = payload.parameters;
      throw error;
    }
    return payload.result;
  }

  async function loadStats({ silent = false } = {}) {
    if (state.busy) return;
    if (!state.stats) {
      state.loading = true;
      state.loadError = null;
      render();
    }

    const id = ++state.requestId;
    try {
      const stats = await callApi('getStats', {});
      if (id !== state.requestId) return;
      state.stats = stats;
      state.loadError = null;
    } catch (error) {
      if (id !== state.requestId) return;
      if (state.stats) {
        if (!silent) state.notice = { kind: 'error', text: errorMessage(error) };
      } else {
        state.loadError = errorMessage(error);
      }
    } finally {
      if (id === state.requestId) {
        state.loading = false;
        render();
      }
    }
  }

  async function addCup(drinkId) {
    if (state.busy || !state.stats) return;

    state.busy = true;
    state.notice = null;
    render();

    const id = ++state.requestId;
    try {
      const stats = await callApi('addCup', { drink: drinkId });
      if (id !== state.requestId) return;

      state.stats = stats;
      const drink = stats.drinks.find((item) => item.id === drinkId);
      state.notice = { kind: 'ok', text: `Записано: ${drink ? drink.title : 'напиток'}` };
    } catch (error) {
      if (id === state.requestId) {
        state.notice = { kind: 'error', text: errorMessage(error) };
      }
    } finally {
      if (id === state.requestId) {
        state.busy = false;
        render();
      }
    }
  }

  function renderUser() {
    const me = state.stats?.me;
    if (!me) {
      els.userChip.hidden = true;
      els.userChip.replaceChildren();
      return;
    }

    const initial = Array.from(me.name.trim())[0]?.toUpperCase() || 'К';
    els.userChip.replaceChildren(make('span', 'avatar', initial), make('span', 'user-chip-name', me.name));
    els.userChip.hidden = false;
  }

  function renderBanner() {
    const show = Boolean(state.loadError) && !state.stats;
    els.banner.hidden = !show;
    els.retry.hidden = !show;
    els.bannerText.textContent = show ? state.loadError : '';
  }

  function renderMenu() {
    els.menu.setAttribute('aria-busy', String(state.loading));

    if (!state.stats) {
      const text = state.loading
        ? 'Загружаем меню…'
        : 'Меню появится после подключения к Telegram.';
      els.menu.replaceChildren(make('p', 'placeholder', text));
      return;
    }

    const buttons = state.stats.drinks.map((drink) => {
      const count = state.stats.me.byDrink[drink.id] ?? 0;
      const button = make('button', `drink drink-${drink.id}`);
      button.type = 'button';
      button.dataset.drink = drink.id;
      button.disabled = state.busy;
      button.setAttribute(
        'aria-label',
        `${drink.title}: добавить чашку. У вас ${pluralCups(count)}`
      );

      const mark = make('span', 'drink-mark', Array.from(drink.title)[0] || 'К');
      mark.setAttribute('aria-hidden', 'true');
      const plus = make('span', 'drink-plus', '+1');
      plus.setAttribute('aria-hidden', 'true');
      const name = make('span', 'drink-name', drink.title);
      const counter = make('span', 'drink-count', `У вас: ${count}`);

      button.append(mark, plus, name, counter);
      button.addEventListener('click', () => addCup(drink.id));
      return button;
    });

    els.menu.replaceChildren(...buttons);
  }

  function renderSummary() {
    const stats = state.stats;
    els.myTotal.textContent = stats ? pluralCups(stats.me.total) : '0 чашек';
    els.allTotal.textContent = stats
      ? `Всего: ${pluralCups(stats.totalCups)}`
      : 'Всего: 0 чашек';

    if (!stats) {
      els.totals.replaceChildren();
      return;
    }

    const chips = stats.drinks.map((drink) => {
      const chip = make('div', 'total-chip');
      chip.append(
        make('span', 'total-chip-title', drink.title),
        make('span', 'total-chip-count', String(stats.totalsByDrink[drink.id] ?? 0))
      );
      return chip;
    });
    els.totals.replaceChildren(...chips);
  }

  function renderUsers() {
    const stats = state.stats;
    if (!stats) {
      const text = state.loading ? 'Загружаем статистику…' : 'Пока нет данных.';
      els.users.replaceChildren(make('p', 'placeholder', text));
      return;
    }

    const cards = stats.users.map((user) => {
      const card = make('article', `user-card${user.isMe ? ' is-me' : ''}`);

      const head = make('div', 'user-head');
      const who = make('div', 'user-who');
      const nameLine = make('div', 'user-name-line');
      nameLine.append(make('span', 'user-name', user.name));
      if (user.isMe) nameLine.append(make('span', 'me-badge', 'вы'));
      who.append(nameLine);

      if (user.username && user.name !== `@${user.username}`) {
        who.append(make('span', 'user-username', `@${user.username}`));
      }
      head.append(who, make('span', 'user-total', pluralCups(user.total)));

      const grid = make('dl', 'user-drinks');
      for (const drink of stats.drinks) {
        const count = user.byDrink[drink.id] ?? 0;
        const item = make('div', `user-drink${count === 0 ? ' is-zero' : ''}`);
        item.append(make('dt', '', drink.title), make('dd', '', String(count)));
        grid.append(item);
      }

      card.append(head, grid);
      return card;
    });

    if (!cards.length) {
      els.users.replaceChildren(make('p', 'placeholder', 'Пока нет данных.'));
      return;
    }
    els.users.replaceChildren(...cards);
  }

  function renderStatus() {
    let text = '';
    let kind = '';

    if (state.loading && !state.stats) {
      text = 'Загружаем данные…';
    } else if (state.busy) {
      text = 'Сохраняем…';
    } else if (state.notice) {
      text = state.notice.text;
      kind = state.notice.kind;
    }

    els.status.textContent = text;
    if (kind) els.status.dataset.kind = kind;
    else delete els.status.dataset.kind;
  }

  function render() {
    renderUser();
    renderBanner();
    renderMenu();
    renderSummary();
    renderUsers();
    renderStatus();
  }

  els.retry.addEventListener('click', () => loadStats());

  // При возврате в приложение подтягиваем свежую общую статистику.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.stats && !state.busy) {
      loadStats({ silent: true });
    }
  });

  render();
  loadStats();
})();
