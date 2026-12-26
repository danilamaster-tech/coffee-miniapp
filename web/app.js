(() => {
  'use strict';

  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
  }

  const byId = (id) => document.getElementById(id);
  const els = {
    userChip: byId('user-chip'),
    banner: byId('banner'),
    bannerText: byId('banner-text'),
    retry: byId('retry'),
    tabs: byId('tabs'),
    tabAdmin: byId('tab-admin'),
    viewCoffee: byId('view-coffee'),
    viewSchedule: byId('view-schedule'),
    viewAdmin: byId('view-admin'),
    menu: byId('menu'),
    syrupToggle: byId('syrup-toggle'),
    syrupLabel: byId('syrup-label'),
    status: byId('status'),
    periodLabel: byId('period-label'),
    periodRange: byId('period-range'),
    allTotal: byId('all-total'),
    totals: byId('totals'),
    mySummary: byId('my-summary'),
    users: byId('users'),
    archives: byId('archives'),
    archiveCount: byId('archive-count'),
    archiveDetail: byId('archive-detail'),
    scheduleRefresh: byId('schedule-refresh'),
    scheduleStatus: byId('schedule-status'),
    scheduleContent: byId('schedule-content'),
    scheduleToday: byId('schedule-today'),
    scheduleUpcoming: byId('schedule-upcoming'),
    scheduleQueue: byId('schedule-queue'),
    costsForm: byId('costs-form'),
    costsPrices: byId('costs-prices'),
    costsRecipes: byId('costs-recipes'),
    syrupGrams: byId('syrup-grams'),
    costsStatus: byId('costs-status'),
    saveCosts: byId('save-costs'),
    adminPeriodInfo: byId('admin-period-info'),
    resetPeriod: byId('reset-period'),
    adminQueue: byId('admin-queue'),
    adminCandidates: byId('admin-candidates'),
    queueStatus: byId('queue-status'),
    saveQueue: byId('save-queue'),
    purchaseModal: byId('purchase-modal'),
    purchaseTitle: byId('purchase-title'),
    purchaseUnitPrice: byId('purchase-unit-price'),
    purchaseTotal: byId('purchase-total'),
    purchaseQuantity: byId('purchase-quantity'),
    purchaseMinus: byId('purchase-minus'),
    purchasePlus: byId('purchase-plus'),
    purchaseCancel: byId('purchase-cancel'),
    purchaseConfirm: byId('purchase-confirm'),
    modal: byId('modal'),
    modalCancel: byId('modal-cancel'),
    modalConfirm: byId('modal-confirm'),
  };

  const state = {
    stats: null,
    schedule: null,
    admin: null,
    loading: true,
    loadError: null,
    busy: false,
    requestId: 0,
    tab: 'coffee',
    notice: null,
    scheduleLoading: false,
    scheduleError: null,
    adminLoading: false,
    adminError: null,
    adminNotice: null,
    queueDraft: [],
    queueSaving: false,
    resetting: false,
    archiveDetail: null,
    archiveLoadingId: null,
    archiveError: null,
    modalOpen: false,
    pendingPurchase: null,
    drag: null,
  };

  function pluralCups(count) {
    const absolute = Math.abs(count);
    const mod10 = absolute % 10;
    const mod100 = absolute % 100;
    if (mod10 === 1 && mod100 !== 11) return `${count} чашка`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} чашки`;
    return `${count} чашек`;
  }

  function formatMoney(value) {
    const n = Number(value) || 0;
    return `${n.toLocaleString('ru-RU', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} ₽`;
  }

  function formatDateRu(dateStr) {
    if (!dateStr) return '';
    const [year, month, day] = String(dateStr).split('-');
    return day && month && year ? `${day}.${month}.${year}` : String(dateStr);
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

    if (!webApp) {
      throw new Error('Не загрузился скрипт Telegram. Обновите страницу.');
    }
    const initData = webApp.initData;
    if (!initData) {
      throw new Error(
        'Telegram не передал данные входа. Откройте приложение кнопкой «Открыть кофе» в чате с ботом.'
      );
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

  function renderUserChip() {
    const me = state.stats?.me;
    if (!me) {
      els.userChip.hidden = true;
      els.userChip.replaceChildren();
      return;
    }
    const initial = Array.from(me.name.trim())[0]?.toUpperCase() || 'К';
    els.userChip.replaceChildren(
      make('span', 'avatar', initial),
      make('span', 'user-chip-name', me.name)
    );
    els.userChip.hidden = false;
  }

  function renderBanner() {
    const show = Boolean(state.loadError) && !state.stats;
    els.banner.hidden = !show;
    els.retry.hidden = !show;
    els.bannerText.textContent = show ? state.loadError : '';
  }

  function renderTabs() {
    const hasStats = Boolean(state.stats);
    els.tabs.hidden = !hasStats;
    els.tabAdmin.hidden = !state.stats?.me?.isAdmin;
    for (const button of els.tabs.querySelectorAll('.tab-btn')) {
      const active = button.dataset.tab === state.tab;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    els.viewCoffee.hidden = state.tab !== 'coffee';
    els.viewSchedule.hidden = state.tab !== 'schedule';
    els.viewAdmin.hidden = state.tab !== 'admin';
  }

  function addDrinkButtons() {
    els.menu.setAttribute('aria-busy', String(state.loading));
    if (!state.stats) {
      const text = state.loading
        ? 'Загружаем меню…'
        : 'Меню появится после подключения к Telegram и проверки доступа.';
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
        `${drink.title}: добавить чашку. Стоимость ${formatMoney(drink.cost)}. У вас ${pluralCups(count)}`
      );

      const mark = make('span', 'drink-mark', Array.from(drink.title)[0] || 'К');
      mark.setAttribute('aria-hidden', 'true');
      const plus = make('span', 'drink-plus', '+1');
      plus.setAttribute('aria-hidden', 'true');
      const name = make('span', 'drink-name', drink.title);
      const cost = make('span', 'drink-cost', formatMoney(drink.cost));
      const counter = make('span', 'drink-count', `У вас: ${count}`);

      button.append(mark, plus, name, cost, counter);
      button.addEventListener('click', () => openPurchaseModal(drink));
      return button;
    });
    els.menu.replaceChildren(...buttons);
  }

  function renderCoffeeControls() {
    const stats = state.stats;
    if (!stats) {
      els.syrupLabel.textContent = '';
      els.syrupToggle.disabled = true;
      return;
    }
    els.syrupLabel.textContent = `+${stats.syrup.grams} г (${formatMoney(stats.syrup.cost)})`;
    els.syrupToggle.disabled = state.busy;
  }

  function renderMySummary() {
    const me = state.stats?.me;
    if (!me) {
      els.mySummary.replaceChildren();
      return;
    }
    const card = make('div', 'my-summary-card');
    card.append(
      make('span', 'my-summary-label', 'Ваш итог за период:'),
      make(
        'strong',
        'my-summary-value',
        `${pluralCups(me.total)} · ${formatMoney(me.cost)}`
      )
    );
    els.mySummary.replaceChildren(card);
  }

  function buildUserCards(users, drinks) {
    return users.map((user) => {
      const card = make('article', `user-card${user.isMe ? ' is-me' : ''}`);
      const head = make('div', 'user-head');
      const who = make('div', 'user-who');
      const nameLine = make('div', 'user-name-line');
      nameLine.append(make('span', 'user-name', user.name));
      if (user.isMe) nameLine.append(make('span', 'me-badge', 'вы'));
      if (user.isAdmin) nameLine.append(make('span', 'admin-badge', 'админ'));
      who.append(nameLine);
      if (user.username && user.name !== `@${user.username}`) {
        who.append(make('span', 'user-username', `@${user.username}`));
      }
      head.append(
        who,
        make('span', 'user-total', `${pluralCups(user.total)} · ${formatMoney(user.cost)}`)
      );

      const grid = make('dl', 'user-drinks');
      for (const drink of drinks) {
        const count = user.byDrink[drink.id] ?? 0;
        const item = make('div', `user-drink${count === 0 ? ' is-zero' : ''}`);
        item.append(
          make('dt', '', drink.title),
          make('dd', '', String(count))
        );
        grid.append(item);
      }
      card.append(head, grid);
      return card;
    });
  }

  function renderCoffeeStats() {
    const stats = state.stats;
    if (!stats) {
      els.periodLabel.textContent = '';
      els.periodRange.textContent = '';
      els.allTotal.textContent = '0 чашек';
      els.totals.replaceChildren();
      els.mySummary.replaceChildren();
      els.users.replaceChildren(
        make(
          'p',
          'placeholder',
          state.loading ? 'Загружаем статистику…' : 'Пока нет данных.'
        )
      );
      return;
    }

    const period = stats.period;
    els.periodLabel.textContent = `Период с ${formatDateRu(period.startedDate)}`;
    els.periodRange.textContent = `Отчётный период: с ${formatDateRu(period.startedDate)}`;
    els.allTotal.textContent = `${pluralCups(stats.totalCups)} · ${formatMoney(stats.totalCost)}`;

    const chips = stats.drinks.map((drink) => {
      const chip = make('div', 'total-chip');
      chip.append(
        make('span', 'total-chip-title', drink.title),
        make('span', 'total-chip-count', String(stats.totalsByDrink[drink.id] ?? 0)),
        make(
          'span',
          'total-chip-sub',
          formatMoney(stats.costByDrink[drink.id] ?? 0)
        )
      );
      return chip;
    });
    els.totals.replaceChildren(...chips);

    if (!stats.users.length) {
      els.users.replaceChildren(make('p', 'placeholder', 'Пока нет сотрудников.'));
      return;
    }
    els.users.replaceChildren(...buildUserCards(stats.users, stats.drinks));
  }

  function renderArchiveDetail() {
    const detail = state.archiveDetail;
    if (!detail) {
      els.archiveDetail.hidden = true;
      els.archiveDetail.replaceChildren();
      return;
    }
    els.archiveDetail.hidden = false;
    const header = make('div', 'section-head');
    header.append(
      make(
        'h3',
        '',
        `Архив: ${formatDateRu(detail.period.startedDate)} — ${formatDateRu(detail.period.endedDate)}`
      ),
      make(
        'span',
        'pill',
        `${pluralCups(detail.totalCups)} · ${formatMoney(detail.totalCost)}`
      )
    );
    const users = detail.users.length
      ? buildUserCards(detail.users, detail.drinks)
      : [make('p', 'placeholder', 'В архиве нет данных.')];
    els.archiveDetail.replaceChildren(header, ...users);
  }

  function renderArchives() {
    const stats = state.stats;
    if (!stats) {
      els.archiveCount.textContent = '';
      els.archives.replaceChildren();
      renderArchiveDetail();
      return;
    }
    const archives = stats.archives || [];
    els.archiveCount.textContent = archives.length ? `${archives.length} шт.` : '';
    if (!archives.length) {
      els.archives.replaceChildren(make('p', 'placeholder', 'Архив пока пуст.'));
    } else {
      const buttons = archives.map((archive) => {
        const button = make('button', 'archive-item');
        button.type = 'button';
        button.disabled = state.archiveLoadingId === archive.id;
        button.append(
          make(
            'span',
            'archive-dates',
            `${formatDateRu(archive.startedDate)} — ${formatDateRu(archive.endedDate)}`
          ),
          make(
            'span',
            'archive-meta',
            `${pluralCups(archive.totalCups)} · ${formatMoney(archive.totalCost)}`
          )
        );
        button.addEventListener('click', () => loadArchive(archive.id));
        return button;
      });
      els.archives.replaceChildren(...buttons);
    }
    if (state.archiveError) {
      els.archives.append(make('p', 'status', state.archiveError));
    }
    renderArchiveDetail();
  }

  function renderSchedule() {
    if (state.scheduleLoading && !state.schedule) {
      els.scheduleStatus.textContent = 'Загружаем расписание…';
      els.scheduleContent.hidden = true;
      return;
    }
    if (state.scheduleError) {
      els.scheduleStatus.textContent = state.scheduleError;
      els.scheduleStatus.dataset.kind = 'error';
      els.scheduleContent.hidden = true;
      return;
    }
    delete els.scheduleStatus.dataset.kind;
    els.scheduleStatus.textContent = '';
    if (!state.schedule) {
      els.scheduleContent.hidden = true;
      return;
    }

    const data = state.schedule;
    els.scheduleContent.hidden = false;

    const todayCard = make('div', 'duty-card');
    const todayDate = make('p', 'muted', `${formatDateRu(data.today.date)}`);
    todayCard.append(todayDate);
    if (!data.today.isWorkday) {
      todayCard.append(
        make(
          'p',
          'duty-name',
          data.today.dayOffReason === 'weekend'
            ? 'Сегодня выходной — дежурного нет.'
            : 'Сегодня нерабочий праздничный день — дежурного нет.'
        )
      );
    } else if (data.todayDuty) {
      todayCard.append(make('p', 'muted', 'Сегодня дежурный:'));
      const name = make('p', 'duty-name', data.todayDuty.name);
      if (data.todayDuty.username) {
        name.textContent += ` (@${data.todayDuty.username})`;
      }
      todayCard.append(name);
      if (data.performedBy) {
        const replaced = data.performedBy.tgId !== data.todayDuty.tgId;
        todayCard.append(make('p', 'duty-result',
          (replaced ? 'Подмена • ' : 'Подтверждено • ') + data.performedBy.name));
      } else if (data.viewerId) {
        const own = data.viewerId === data.todayDuty.tgId;
        const action = make('button', 'duty-action',
          own ? 'Подтвердить дежурство' : 'Я подменил дежурного');
        action.type = 'button';
        action.disabled = state.scheduleLoading;
        action.addEventListener('click', async () => {
          if (!own && !action.dataset.ready) {
            action.dataset.ready = 'true';
            action.textContent = 'Подтвердить подмену';
            return;
          }
          if (state.scheduleLoading) return;
          state.scheduleLoading = true;
          action.disabled = true;
          els.scheduleRefresh.disabled = true;
          try {
            state.schedule = await callApi('confirmDuty', { date: data.today.date });
          } catch (error) {
            state.scheduleError = errorMessage(error);
          } finally {
            state.scheduleLoading = false;
            els.scheduleRefresh.disabled = false;
            renderSchedule();
          }
        });
        todayCard.append(action);
      }
    } else {
      todayCard.append(
        make('p', 'duty-name', 'Дежурный не назначен: очередь пуста или ещё не сохранена.')
      );
    }
    els.scheduleToday.replaceChildren(todayCard);

    if (data.upcoming.length) {
      const rows = data.upcoming.map((item) => {
        const row = make('div', 'schedule-row');
        row.append(
          make('span', 'schedule-date', formatDateRu(item.date)),
          make('span', 'schedule-person', item.name),
          make('span', 'muted', item.username ? `@${item.username}` : '')
        );
        return row;
      });
      els.scheduleUpcoming.replaceChildren(...rows);
    } else {
      els.scheduleUpcoming.replaceChildren(
        make('p', 'placeholder', 'Очередь пуста — админ может добавить сотрудников.')
      );
    }

    if (data.queue.length) {
      const rows = data.queue.map((user) => {
        const li = make('li', 'plain-queue-item');
        li.append(
          make('span', 'schedule-person', user.name),
          make('span', 'muted', user.username ? `@${user.username}` : '')
        );
        return li;
      });
      els.scheduleQueue.replaceChildren(...rows);
    } else {
      els.scheduleQueue.replaceChildren(
        make('li', 'placeholder', 'Очередь пока не заполнена.')
      );
    }
  }

  function renderCostsForm() {
    const admin = state.admin;
    if (!admin) {
      els.costsPrices.replaceChildren();
      els.costsRecipes.replaceChildren();
      els.costsForm.hidden = true;
      return;
    }
    els.costsForm.hidden = false;
    const costs = admin.costs;

    const priceFields = costs.ingredients.map((item) => {
      const label = make('label', 'field');
      label.append(make('span', '', `${item.name}, ₽/${item.unit}`));
      const input = make('input');
      input.type = 'number';
      input.min = '0';
      input.step = '0.01';
      input.inputMode = 'decimal';
      input.dataset.price = item.code;
      input.value = String(item.pricePerUnit);
      input.disabled = state.busy;
      label.append(input);
      return label;
    });
    els.costsPrices.replaceChildren(...priceFields);
    els.syrupGrams.value = String(costs.syrupGrams);
    els.syrupGrams.disabled = state.busy;

    const drinkTitle = Object.fromEntries(
      (state.stats?.drinks || []).map((drink) => [drink.id, drink.title])
    );
    const recipeBlocks = Object.entries(costs.recipes).map(([drink, recipe]) => {
      const block = make('div', 'recipe-block');
      block.append(make('h4', '', drinkTitle[drink] || drink));
      const baseCost = costs.costByDrink?.[drink];
      block.append(
        make(
          'p',
          'muted recipe-cost',
          baseCost !== undefined
            ? `Сейчас: ${formatMoney(baseCost)} (с сиропом ${formatMoney(baseCost + costs.syrupCost)})`
            : ''
        )
      );
      for (const ingredient of costs.ingredients) {
        if (ingredient.code === 'syrup') continue;
        const label = make('label', 'field');
        const unitLabel =
          ingredient.unit === 'кг' ? 'г' : ingredient.unit === 'л' ? 'мл' : ingredient.unit;
        label.append(make('span', '', `${ingredient.name}, ${unitLabel}`));
        const input = make('input');
        input.type = 'number';
        input.min = '0';
        input.step = '1';
        input.inputMode = 'decimal';
        input.dataset.recipeDrink = drink;
        input.dataset.recipeIngredient = ingredient.code;
        input.value = String(recipe[ingredient.code] ?? 0);
        input.disabled = state.busy;
        label.append(input);
        block.append(label);
      }
      return block;
    });
    els.costsRecipes.replaceChildren(...recipeBlocks);
  }

  function queueUserName(id) {
    const user = state.admin?.users?.find((item) => item.tgId === id);
    if (user) return user;
    return { tgId: id, name: `ID ${id}`, username: null };
  }

  function makeQueueItem(id, index) {
    const user = queueUserName(id);
    const item = make('div', 'drag-item');
    item.draggable = true;
    item.dataset.tgId = String(id);
    item.dataset.index = String(index);
    const handle = make('span', 'drag-handle', '⠿');
    handle.setAttribute('aria-hidden', 'true');
    const who = make('div', 'drag-who');
    who.append(
      make('span', 'drag-name', user.name),
      make('span', 'muted drag-username', user.username ? `@${user.username}` : '')
    );
    const actions = make('div', 'drag-actions');
    const up = make('button', 'icon-btn', '↑');
    up.type = 'button';
    up.title = 'Выше';
    up.disabled = index === 0;
    up.addEventListener('click', () => moveQueue(index, index - 1));
    const down = make('button', 'icon-btn', '↓');
    down.type = 'button';
    down.title = 'Ниже';
    down.disabled = index === state.queueDraft.length - 1;
    down.addEventListener('click', () => moveQueue(index, index + 1));
    const remove = make('button', 'icon-btn danger', '×');
    remove.type = 'button';
    remove.title = 'Убрать из очереди';
    remove.addEventListener('click', () => {
      state.queueDraft = state.queueDraft.filter((itemId) => itemId !== id);
      renderQueueEditor();
    });
    actions.append(up, down, remove);
    item.append(handle, who, actions);

    item.addEventListener('dragstart', (event) => {
      state.drag = { id, source: 'queue' };
      item.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(id));
      }
    });
    item.addEventListener('dragend', () => {
      state.drag = null;
      item.classList.remove('dragging');
    });
    item.addEventListener('dragover', (event) => {
      event.preventDefault();
      item.classList.add('drag-over');
    });
    item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
    item.addEventListener('drop', (event) => {
      event.preventDefault();
      event.stopPropagation();
      item.classList.remove('drag-over');
      const drag = state.drag;
      if (!drag) return;
      state.queueDraft = state.queueDraft.filter((itemId) => itemId !== drag.id);
      const targetIndex = state.queueDraft.indexOf(id);
      state.queueDraft.splice(targetIndex < 0 ? state.queueDraft.length : targetIndex, 0, drag.id);
      renderQueueEditor();
    });
    return item;
  }

  function makeCandidateItem(user) {
    const item = make('div', 'drag-item candidate');
    item.draggable = true;
    item.dataset.tgId = String(user.tgId);
    item.dataset.source = 'candidates';
    const handle = make('span', 'drag-handle', '⠿');
    handle.setAttribute('aria-hidden', 'true');
    const who = make('div', 'drag-who');
    who.append(
      make('span', 'drag-name', user.name),
      make('span', 'muted drag-username', user.username ? `@${user.username}` : '')
    );
    const add = make('button', 'icon-btn', '+');
    add.type = 'button';
    add.title = 'Добавить в очередь';
    add.addEventListener('click', () => {
      if (!state.queueDraft.includes(user.tgId)) state.queueDraft.push(user.tgId);
      renderQueueEditor();
    });
    item.append(handle, who, add);
    item.addEventListener('dragstart', (event) => {
      state.drag = { id: user.tgId, source: 'candidates' };
      item.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(user.tgId));
      }
    });
    item.addEventListener('dragend', () => {
      state.drag = null;
      item.classList.remove('dragging');
    });
    return item;
  }

  function moveQueue(from, to) {
    if (to < 0 || to >= state.queueDraft.length) return;
    const [item] = state.queueDraft.splice(from, 1);
    state.queueDraft.splice(to, 0, item);
    renderQueueEditor();
  }

  function renderQueueEditor() {
    const admin = state.admin;
    if (!admin) {
      els.adminQueue.replaceChildren();
      els.adminCandidates.replaceChildren();
      return;
    }
    if (!state.queueDraft.length) {
      els.adminQueue.replaceChildren(
        make('p', 'placeholder', 'Очередь пуста. Добавьте сотрудников из списка справа.')
      );
    } else {
      els.adminQueue.replaceChildren(
        ...state.queueDraft.map((id, index) => makeQueueItem(id, index))
      );
    }
    const draftSet = new Set(state.queueDraft);
    const candidates = (admin.users || []).filter((user) => !draftSet.has(user.tgId));
    if (!candidates.length) {
      els.adminCandidates.replaceChildren(
        make('p', 'placeholder', 'Все сотрудники уже в очереди или ещё не открывали Mini App.')
      );
    } else {
      els.adminCandidates.replaceChildren(...candidates.map((user) => makeCandidateItem(user)));
    }

    els.saveQueue.disabled = state.queueSaving;
  }

  function renderAdmin() {
    if (state.adminLoading && !state.admin) {
      els.costsForm.hidden = true;
      els.adminPeriodInfo.textContent = 'Загружаем настройки…';
      els.adminQueue.replaceChildren();
      els.adminCandidates.replaceChildren();
      return;
    }
    if (state.adminError) {
      els.costsForm.hidden = true;
      els.adminPeriodInfo.textContent = state.adminError;
      els.costsStatus.textContent = state.adminError;
      els.costsStatus.dataset.kind = 'error';
      return;
    }
    if (!state.admin) {
      els.costsForm.hidden = true;
      return;
    }
    renderCostsForm();
    els.adminPeriodInfo.textContent = `Текущий период начался ${formatDateRu(
      state.admin.costs.period.startedDate
    )}.`;
    renderQueueEditor();
  }

  function renderMainStatus() {
    let text = '';
    let kind = '';
    if (state.loading && !state.stats) text = 'Загружаем данные…';
    else if (state.busy) text = 'Сохраняем…';
    else if (state.notice) {
      text = state.notice.text;
      kind = state.notice.kind;
    }
    els.status.textContent = text;
    if (kind) els.status.dataset.kind = kind;
    else delete els.status.dataset.kind;
  }

  function renderModal() {
    els.modal.hidden = !state.modalOpen;
    els.modalConfirm.disabled = state.resetting;
    els.modalCancel.disabled = state.resetting;
  }

  function render() {
    renderUserChip();
    renderBanner();
    renderTabs();
    addDrinkButtons();
    renderCoffeeControls();
    renderCoffeeStats();
    renderMySummary();
    renderArchives();
    renderMainStatus();
    renderSchedule();
    renderAdmin();
    renderModal();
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
      if (!state.stats.me?.isAdmin && state.tab === 'admin') state.tab = 'coffee';
      if (state.admin) await refreshAdminSilently();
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

  function renderPurchase() {
    const purchase = state.pendingPurchase;
    if (!purchase) return;
    const unitCost = Number(purchase.drink.cost) + (els.syrupToggle.checked ? Number(state.stats.syrup.cost) : 0);
    const total = formatMoney(unitCost * purchase.quantity);
    els.purchaseTitle.textContent = purchase.drink.title;
    els.purchaseUnitPrice.textContent = formatMoney(unitCost);
    els.purchaseQuantity.textContent = String(purchase.quantity);
    els.purchaseMinus.disabled = purchase.quantity <= 1;
    els.purchasePlus.disabled = purchase.quantity >= 100;
    els.purchaseTotal.textContent = total;
    els.purchaseConfirm.textContent = `Купить за ${total}`;
  }

  function openPurchaseModal(drink) {
    if (state.busy || state.pendingPurchase) return;
    els.syrupToggle.checked = false;
    state.pendingPurchase = { drink, quantity: 1 };
    renderPurchase();
    els.purchaseModal.hidden = false;
    els.purchaseCancel.focus();
  }

  function closePurchaseModal() {
    state.pendingPurchase = null;
    els.purchaseModal.hidden = true;
  }

  function confirmPurchase() {
    if (!state.pendingPurchase || state.busy) return;
    const { drink, quantity } = state.pendingPurchase;
    const withSyrup = els.syrupToggle.checked;
    closePurchaseModal();
    addCup(drink.id, withSyrup, quantity);
  }

  async function addCup(drinkId, withSyrup, quantity) {
    if (state.busy || !state.stats) return;
    state.busy = true;
    state.notice = null;
    render();
    const id = ++state.requestId;
    try {
      const stats = await callApi('addCup', { drink: drinkId, withSyrup, quantity });
      if (id !== state.requestId) return;
      state.stats = stats;
      const drink = stats.drinks.find((item) => item.id === drinkId);
      state.notice = {
        kind: 'ok',
        text: `Записано: ${drink ? drink.title : 'напиток'}${withSyrup ? ' с сиропом' : ''}${quantity > 1 ? ` · ${pluralCups(quantity)}` : ''}`,
      };
      els.syrupToggle.checked = false;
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

  async function loadArchive(periodId) {
    if (state.archiveLoadingId) return;
    state.archiveLoadingId = periodId;
    state.archiveError = null;
    renderArchives();
    try {
      state.archiveDetail = await callApi('getArchive', { periodId });
    } catch (error) {
      state.archiveError = errorMessage(error);
    } finally {
      state.archiveLoadingId = null;
      renderArchives();
    }
  }

  async function loadSchedule() {
    state.scheduleLoading = true;
    state.scheduleError = null;
    render();
    try {
      state.schedule = await callApi('getSchedule', {});
    } catch (error) {
      state.scheduleError = errorMessage(error);
    } finally {
      state.scheduleLoading = false;
      render();
    }
  }

  async function refreshAdminSilently() {
    try {
      const admin = await callApi('adminGetSettings', {});
      state.admin = admin;
      state.queueDraft = (admin.schedule?.queue || []).map((user) => user.tgId);
    } catch {
      // если права пропали, следующий явный запрос покажет ошибку
    }
  }

  async function loadAdmin() {
    if (!state.stats?.me?.isAdmin) return;
    state.adminLoading = true;
    state.adminError = null;
    render();
    try {
      const admin = await callApi('adminGetSettings', {});
      state.admin = admin;
      state.schedule = admin.schedule;
      state.queueDraft = (admin.schedule?.queue || []).map((user) => user.tgId);
    } catch (error) {
      state.adminError = errorMessage(error);
    } finally {
      state.adminLoading = false;
      render();
    }
  }

  async function saveCosts(event) {
    event.preventDefault();
    if (state.busy || !state.admin) return;
    const prices = {};
    for (const input of els.costsPrices.querySelectorAll('[data-price]')) {
      prices[input.dataset.price] = Number(input.value);
    }
    const recipes = {};
    for (const drink of Object.keys(state.admin.costs.recipes)) {
      recipes[drink] = {};
    }
    for (const input of els.costsRecipes.querySelectorAll('[data-recipe-drink]')) {
      const drink = input.dataset.recipeDrink;
      if (!recipes[drink]) recipes[drink] = {};
      recipes[drink][input.dataset.recipeIngredient] = Number(input.value);
    }
    const syrupGrams = Number(els.syrupGrams.value);

    state.busy = true;
    els.costsStatus.textContent = 'Сохраняем…';
    delete els.costsStatus.dataset.kind;
    renderCostsForm();
    try {
      const costs = await callApi('adminUpdateCosts', { prices, recipes, syrupGrams });
      state.admin.costs = costs;
      state.stats = await callApi('getStats', {});
      state.notice = { kind: 'ok', text: 'Цены и рецепты сохранены' };
      els.costsStatus.textContent = 'Сохранено';
      els.costsStatus.dataset.kind = 'ok';
    } catch (error) {
      els.costsStatus.textContent = errorMessage(error);
      els.costsStatus.dataset.kind = 'error';
    } finally {
      state.busy = false;
      render();
    }
  }

  function openResetModal() {
    state.modalOpen = true;
    renderModal();
  }

  function closeResetModal() {
    if (state.resetting) return;
    state.modalOpen = false;
    renderModal();
  }

  async function confirmReset() {
    if (state.resetting) return;
    state.resetting = true;
    renderModal();
    try {
      const result = await callApi('adminResetPeriod', { confirm: true });
      state.stats = result.stats;
      state.archiveDetail = null;
      state.archiveError = null;
      state.notice = { kind: 'ok', text: 'Период сброшен и перенесён в архив' };
      state.modalOpen = false;
      await refreshAdminSilently();
    } catch (error) {
      state.notice = { kind: 'error', text: errorMessage(error) };
      state.modalOpen = false;
    } finally {
      state.resetting = false;
      render();
    }
  }

  async function saveQueue() {
    if (state.queueSaving || !state.admin) return;
    state.queueSaving = true;
    els.queueStatus.textContent = 'Сохраняем очередь…';
    delete els.queueStatus.dataset.kind;
    renderQueueEditor();
    try {
      const schedule = await callApi('adminUpdateQueue', {
        orderedUserIds: state.queueDraft,
      });
      state.schedule = schedule;
      state.admin.schedule = schedule;
      state.queueDraft = schedule.queue.map((user) => user.tgId);
      els.queueStatus.textContent = 'Очередь сохранена';
      els.queueStatus.dataset.kind = 'ok';
    } catch (error) {
      els.queueStatus.textContent = errorMessage(error);
      els.queueStatus.dataset.kind = 'error';
    } finally {
      state.queueSaving = false;
      renderQueueEditor();
    }
  }

  // Drag-and-drop на уровень списков: перетаскивание в очередь/из очереди.
  function setupDropZones() {
    for (const list of [els.adminQueue, els.adminCandidates]) {
      list.addEventListener('dragover', (event) => {
        event.preventDefault();
        list.classList.add('drag-over');
      });
      list.addEventListener('dragleave', () => list.classList.remove('drag-over'));
      list.addEventListener('drop', (event) => {
        event.preventDefault();
        list.classList.remove('drag-over');
        const drag = state.drag;
        if (!drag) return;
        if (list === els.adminQueue) {
          if (!state.queueDraft.includes(drag.id)) state.queueDraft.push(drag.id);
        } else {
          state.queueDraft = state.queueDraft.filter((id) => id !== drag.id);
        }
        state.drag = null;
        renderQueueEditor();
      });
    }
  }

  els.retry.addEventListener('click', () => loadStats());
  els.tabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (!button) return;
    const tab = button.dataset.tab;
    if (tab === 'admin' && !state.stats?.me?.isAdmin) return;
    state.tab = tab;
    renderTabs();
    if (tab === 'schedule') {
      state.scheduleLoading = true;
      state.scheduleError = null;
      render();
      callApi('getSchedule', {})
        .then((schedule) => {
          state.schedule = schedule;
        })
        .catch((error) => {
          state.scheduleError = errorMessage(error);
        })
        .finally(() => {
          state.scheduleLoading = false;
          render();
        });
    } else if (tab === 'admin') {
      loadAdmin();
    } else {
      render();
    }
  });

  els.scheduleRefresh.addEventListener('click', () => loadSchedule());
  els.costsForm.addEventListener('submit', saveCosts);
  els.resetPeriod.addEventListener('click', openResetModal);
  els.syrupToggle.addEventListener('change', renderPurchase);
  els.purchaseMinus.addEventListener('click', () => { if (state.pendingPurchase && state.pendingPurchase.quantity > 1) { state.pendingPurchase.quantity--; renderPurchase(); } });
  els.purchasePlus.addEventListener('click', () => { if (state.pendingPurchase && state.pendingPurchase.quantity < 100) { state.pendingPurchase.quantity++; renderPurchase(); } });
  els.purchaseCancel.addEventListener('click', closePurchaseModal);
  els.purchaseConfirm.addEventListener('click', confirmPurchase);
  els.purchaseModal.addEventListener('click', (event) => {
    if (event.target === els.purchaseModal) closePurchaseModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.pendingPurchase) closePurchaseModal();
  });
  els.modalCancel.addEventListener('click', closeResetModal);
  els.modalConfirm.addEventListener('click', confirmReset);
  els.modal.addEventListener('click', (event) => {
    if (event.target === els.modal) closeResetModal();
  });
  els.saveQueue.addEventListener('click', saveQueue);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.stats && !state.busy) {
      loadStats({ silent: true });
    }
  });

  setupDropZones();
  render();
  loadStats();
})();
