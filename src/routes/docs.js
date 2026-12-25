const { Router } = require("express");

// Документация API для экрана «Документация» → «Разработчику».
// test/docs.test.js сверяет её с кодом: каждый маршрут описан, лишних нет, права совпадают.
// access: "public" — без входа; "auth" — любой вошедший; "owner" — только владелец; массив — хватит любого из прав (владельцу — всегда).

const PERMISSIONS = [
  { key: "orders", label: "Заказы", gives: "Список, просмотр и архив заказов, конструктор памятника." },
  { key: "can_write_orders", label: "Может вносить заказы", gives: "Создание и правка заказов, оплаты, статусы, ссылка для клиента, перевод просчёта в заказ." },
  { key: "can_delete_orders", label: "Архивация и отмена заказов", gives: "Перенос в архив, восстановление и отмена заказа (вместе с правом записи заказов)." },
  { key: "calculation", label: "Просчет", gives: "Просчёты: создание, правка, отказ, «Перезвонить»." },
  { key: "warehouse", label: "Склад", gives: "Правка склада. Читают склад и те, у кого есть заказы или просчёт." },
  { key: "arrival", label: "Приход", gives: "Приход и перенос его на склад." },
  { key: "defective", label: "Брак", gives: "Брак: количество и списание." },
  { key: "materials", label: "Расходники", gives: "Заказ материалов и перенос в приход." },
  { key: "docs_dev", label: "Документация разработчика", gives: "Раздел «Разработчику» на экране «Документация» и GET /docs/api." },
];

const SCHEMA = [
  {
    title: "Роли и права",
    text: [
      "Таблицы: Users ↔ UserRoles ↔ Roles ↔ RolePermissions ↔ Permissions. Права пользователя — объединение прав всех его ролей.",
      "Users.isOwner = true — владелец: проходит любую проверку прав и один видит разделы «Владелец», «Аналитика», «Настройки».",
      "Роли собирает владелец на экране «Владелец» → «Роли и разрешения». Ключи прав заданы миграциями и сидом, новые добавляются только миграцией.",
      "Права читаются из БД на каждый запрос (middleware/auth.js → can), поэтому смена роли действует сразу, без перелогина.",
    ],
  },
  {
    title: "Проверка прав в коде",
    text: [
      "Бэк: src/index.js вешает на каждый раздел authenticate + can(...ключи) или perm(чтение, запись): GET проверяет первый список, остальные методы — второй.",
      "ownerOnly = can() без ключей — пускает только владельца. Внутри роутов отдельные действия проверяют hasPermission (например, отмена и архив — can_delete_orders).",
      "Фронт: router/index.ts (meta.requiresPermission, meta.ownerOnly) и меню AppSidebar.vue по usePermissionStore.hasPermission. Это только скрывает экраны — защищает бэк.",
    ],
  },
  {
    title: "Магазин пользователя",
    text: [
      "Users.address — магазин сотрудника. Пусто или «Все магазины» — видит все магазины; владелец — всегда все (storeOf в middleware/auth.js).",
      "С магазином сотрудник видит и меняет только заказы и просчёты своего магазина; чужой заказ отвечает 404, как несуществующий. Новый заказ получает его магазин автоматически.",
    ],
  },
  {
    title: "Вход и запросы",
    text: [
      "POST /auth/login отдаёт accessToken (1 час), refreshToken (7 дней) и ключи прав. Каждый запрос — заголовок Authorization: Bearer <accessToken>.",
      "401 — токен истёк, сеанс завершён или пользователь удалён: фронт обновляет токен через /auth/refresh или разлогинивает. 403 — не хватает прав.",
      "Ошибки приходят как { message } или { error }. Неверные данные модели — 400 с текстом, всё непредвиденное — 500 «Ошибка сервера» (детали только в логе pm2).",
      "Деньги — DECIMAL(12,2). Orders.prepayment — сумма оплат, pay — остаток. Даты в фильтрах — дни по Киеву (ГГГГ-ММ-ДД).",
    ],
  },
];

const ORDER_BODY = "orderData — поля заказа (first_name, second_name, phone, name, address, comment, totalPrice, sale, source, storeAddress, siteUrl, readyDate, installDate — ГГГГ-ММ-ДД или пусто, installTime — ЧЧ:ММ, обязательно вместе с installDate, burialCemetery, burialSection, burialRow, burialPlot — место захоронения, необязательно); orderDeads — усопшие (deadName, deadSecondName, deadSurName, deadDateDeath, epitaph — необязательно); orderMaterials — камень (warehouseId, name, размеры, price, quantity); orderWorks, orderServices — работы и услуги; rowsPhotos — { carvings, artistic, mockups, installed (фото с установки) } с fileKey/url загруженных фото.";
const ORDERS_READ = ["orders", "can_write_orders"];
const ORDERS_WRITE = ["can_write_orders"];
const CALC_READ = ["calculation", "can_write_orders"];
const STOCK_READ = ["warehouse", "orders", "can_write_orders", "calculation"];
const DRAFTS = ["orders", "can_write_orders", "calculation"];
const DRAFTS_WRITE = ["can_write_orders", "calculation"]; // «Заказы» макеты только читает

const ENDPOINTS = [
  // Сервис
  { group: "Сервис", method: "GET", path: "/", access: "public", about: "Проверка, что сервер отвечает.", returns: "Текст «Привет, мир!»." },
  { group: "Сервис", method: "GET", path: "/health", access: "public", about: "Проверка после выкладки.", returns: "{ status: \"ok\" }" },

  // Вход
  { group: "Вход", method: "POST", path: "/auth/login", access: "public", body: "{ name, password }", about: "Вход. 10 неудачных попыток — блок на 15 минут (429). Вход сотрудника завершает его сеансы на других устройствах; у владельца их может быть несколько.", returns: "{ accessToken, refreshToken, permissions: ключи прав, user }" },
  { group: "Вход", method: "POST", path: "/auth/logout", access: "public", body: "{ refreshToken }", about: "Выход: удаляет refresh-токен, accessToken этого сеанса сразу перестаёт работать.", returns: "{ message }" },
  { group: "Вход", method: "POST", path: "/auth/refresh", access: "public", body: "{ refreshToken }", about: "Новый accessToken по refresh-токену; просрочен — 401.", returns: "{ accessToken }" },
  { group: "Вход", method: "GET", path: "/auth/me", access: "auth", about: "Текущий пользователь (без пароля).", returns: "Пользователь" },

  // Клиент и колокольчик
  { group: "Страница клиента", method: "GET", path: "/public/orders/:token", access: "public", params: "token — из ссылки для клиента", about: "Данные страницы статуса заказа. Отмечает, что клиент открыл ссылку (уведомление менеджеру).", returns: "{ orderNumber, name, createdAt, status, statusLabel, stages, mockups, installed, storeAddress, productUrl, phone, site, telegramBot }" },
  { group: "Страница клиента", method: "GET", path: "/public/offers/:token", access: "public", params: "token — из ссылки на предложение", about: "Предложение по просчёту. Первое открытие — уведомление менеджеру.", returns: "{ number, name, product, accessories, variants: [{ variant, name, mockups, photos, materials, works, services, total }], publishedAt, storeAddress, phone, site } и поля первого варианта" },
  { group: "Страница клиента", method: "GET", path: "/public/offers/:token/preview", access: "public", params: "token — из ссылки на предложение", about: "Карточка ссылки для Telegram и других мессенджеров: название и картинка (ИИ-фото, иначе макет, иначе памятник с сайта). Открытием не считается.", returns: "HTML" },
  { group: "Главная", method: "GET", path: "/home", access: ["orders", "can_write_orders", "calculation", "materials", "warehouse", "arrival", "defective"], about: "Сводка на главной. В ответе только блоки, на которые есть права; заказы и просчёты — магазина сотрудника. debt — остаток по заказам в работе и завершённым.", returns: "{ stuckDays, callbacks? (calculation); stuck?, overdue?, installations?, debt?: { orders, sum } (orders); shortage? (materials); lowStock? (warehouse); arrival? (arrival); defective? (defective) }" },
  { group: "Колокольчик", method: "GET", path: "/notifications", access: "auth", about: "Последние 30 уведомлений текущего пользователя.", returns: "{ items, unread }" },
  { group: "Колокольчик", method: "PUT", path: "/notifications/read", access: "auth", body: "{ ids? } — без ids прочитать все", about: "Отметить прочитанными.", returns: "{ message }" },
  { group: "Колокольчик", method: "DELETE", path: "/notifications", access: "auth", body: "{ ids? } — без ids удалить все", about: "Удалить уведомления текущего пользователя.", returns: "{ message }" },

  // Заказы
  { group: "Заказы", method: "GET", path: "/orders", access: ORDERS_READ, query: "page, per_page, status, source, search (номер, телефон, имя), startDate + endDate, storeAddress, archived=true", about: "Список заказов с позициями и фото. Сотрудник с магазином видит только свой.", returns: "{ orders, totalOrders, currentPage, perPage, totalPages }" },
  { group: "Заказы", method: "GET", path: "/orders/calc-orders", access: ORDERS_READ, query: "те же фильтры, что у списка", about: "Итоги по фильтру.", returns: "{ totalOrders, totalSum }" },
  { group: "Заказы", method: "GET", path: "/orders/company", access: ORDERS_READ, about: "Реквизиты компании из «Настроек» для счёта и акта; незаполненное — пустая строка.", returns: "{ name, code, iban, bank, tax }" },
  { group: "Заказы", method: "GET", path: "/orders/installations", access: ORDERS_READ, query: "from, to — ГГГГ-ММ-ДД", about: "Календарь установок: заказы с датой установки за период, без отменённых. Сотрудник с магазином видит только свой.", returns: "[{ id, order_number, name, first_name, second_name, phone, address, storeAddress, status, installDate, installTime }]" },
  { group: "Заказы", method: "GET", path: "/orders/installations/candidates", access: ORDERS_READ, query: "search (номер, телефон, имя)", about: "Активные заказы для выбора в календаре: сначала без даты установки, до 50. Сотрудник с магазином видит только свои.", returns: "те же поля, что у /orders/installations" },
  { group: "Заказы", method: "PUT", path: "/orders/:id/install-date", access: ORDERS_WRITE, params: "id заказа", body: "{ installDate: ГГГГ-ММ-ДД или null — убрать с календаря, installTime: ЧЧ:ММ, обязательно с днём }", about: "Назначить день и время установки. Завершённый, отменённый или архивный заказ — 409.", returns: "{ installDate, installTime }" },
  { group: "Заказы", method: "GET", path: "/orders/:id", access: ORDERS_READ, params: "id заказа", about: "Заказ целиком.", returns: "{ order }" },
  { group: "Заказы", method: "POST", path: "/orders/create", access: ORDERS_WRITE, body: `${ORDER_BODY} preOrderId — перевод просчёта в заказ (повтор вернёт тот же заказ); variants в данных заказа — номера вариантов просчёта, вошедших в заказ.`, about: "Создать заказ. Менеджер — автор, магазин — магазин сотрудника; из просчёта — менеджер и магазин просчёта. Списывает камень со склада, недостачу пишет в «Расходники». Уведомляет магазин о новом заказе.", returns: "{ order }" },
  { group: "Заказы", method: "PUT", path: "/orders/update/:id", access: ORDERS_WRITE, params: "id заказа", body: ORDER_BODY, about: "Сохранить заказ: пересчитывает склад по разнице материалов, пишет изменения в историю. Магазин заказа не меняется.", returns: "{ order }" },
  { group: "Заказы", method: "PUT", path: "/orders/change-status-order", access: ORDERS_WRITE, body: "{ orderId, statuses: массив ключей статусов, name }", about: "Сменить статус; главный — последний в массиве. «cancelled» требует can_delete_orders и возвращает камень на склад. Архивный и отменённый менять нельзя (409).", returns: "{ newStatus }" },
  { group: "Заказы", method: "POST", path: "/orders/:id/payments", access: ORDERS_WRITE, params: "id заказа", body: "{ amount, method?: cash | card | invoice, paidAt? }", about: "Добавить оплату. Больше остатка или отменённый заказ — 409.", returns: "{ prepayment, pay, paidAt, OrderPayments }" },
  { group: "Заказы", method: "DELETE", path: "/orders/:id/payments/:paymentId", access: ORDERS_WRITE, params: "id заказа, paymentId", about: "Удалить оплату.", returns: "{ prepayment, pay, paidAt, OrderPayments }" },
  { group: "Заказы", method: "GET", path: "/orders/:id/log", access: ORDERS_READ, params: "id заказа", about: "История заказа, до 200 записей, новые сверху.", returns: "{ items: [{ id, text, createdAt, user }] }" },
  { group: "Заказы", method: "POST", path: "/orders/:id/public-link", access: ORDERS_WRITE, params: "id заказа", about: "Ссылка для клиента: создаёт токен один раз, дальше отдаёт тот же.", returns: "{ token }" },
  { group: "Заказы", method: "DELETE", path: "/orders/delete-from-s3", access: ORDERS_WRITE, query: "fileKey — uploads/…", about: "Удалить фото, загруженное, но не сохранённое в заказе. Сохранённые — 400.", returns: "{ message }" },
  { group: "Заказы", method: "PUT", path: "/orders/archive/:orderId", access: ORDERS_WRITE, params: "orderId", about: "В архив. Нужно ещё can_delete_orders.", returns: "{ success, message }" },
  { group: "Заказы", method: "PUT", path: "/orders/restore/:orderId", access: ORDERS_WRITE, params: "orderId", about: "Из архива. Нужно ещё can_delete_orders. Нет позиции склада — 409.", returns: "{ success, message }" },
  { group: "Заказы", method: "DELETE", path: "/orders/remove-order/:orderId", access: ORDERS_WRITE, params: "orderId", about: "Старый адрес архивации — делает то же, что /orders/archive.", returns: "{ success, message }" },
  { group: "Заказы", method: "POST", path: "/api/s3-presigned-url", access: ORDERS_WRITE, body: "{ fileName }", about: "Ссылка для загрузки фото заказа прямо в S3 (5 минут).", returns: "{ presignedUrl, fileUrl, fileKey }" },

  // Миниатюра товара
  { group: "Заявки с сайта", method: "GET", path: "/site-products/thumb", access: ["orders", "can_write_orders", "calculation"], query: "url — ссылка на товар art-monolit.com.ua/catalog/…", about: "Название и главное фото товара сайта по ссылке. Кэш на час. Чужая ссылка или нет товара — 404, сайт недоступен — 502.", returns: "{ title, imageUrl }" },
  // Заявки с сайта
  { group: "Заявки с сайта", method: "GET", path: "/site-leads", access: ["calculation"], query: "status (NEW | IN_PROGRESS | CALCULATION | OFFER | ORDERED | REJECTED), search, page", about: "Заявки с сайта из его API. Сотрудник магазина с привязкой к городу видит только свой город. preOrderId — уже созданный просчёт.", returns: "{ items: [{ id, number, createdAt, name, phone, message, source, status, rejectReason, adminComment, city, utmSource, utmCampaign, productTitle, productImageUrl, preOrderId }], total, page, totalPages }" },
  { group: "Заявки с сайта", method: "PUT", path: "/site-leads/:id", access: ["calculation"], params: "id — UUID заявки сайта", body: "{ status?, rejectReason?, adminComment? }", about: "Сменить статус, причину отказа или комментарий заявки на сайте. Создание просчёта из заявки NEW или IN_PROGRESS само ставит CALCULATION.", returns: "{ status, rejectReason, adminComment }" },
  // Просчёты
  { group: "Просчёты", method: "GET", path: "/pre-orders", access: CALC_READ, query: "page, per_page, status (isDraft | isPublic), search, startDate + endDate, storeAddress", about: "Список просчётов. Сотрудник с магазином видит только свой. search из одних цифр ищет и по номеру просчёта (number).", returns: "{ orders, totalOrders, currentPage, perPage, totalPages }" },
  { group: "Просчёты", method: "GET", path: "/pre-orders/reject-reasons", access: CALC_READ, about: "Причины отказа из «Настроек».", returns: "{ reasons }" },
  { group: "Просчёты", method: "GET", path: "/pre-orders/site-lead/:id", access: ["calculation"], params: "id — UUID заявки сайта", about: "Загрузить заявку сайта для импорта; если она уже привязана в доступном магазине, вернуть id просчёта. Чужая привязка скрыта как 404.", returns: "{ preOrderId, lead: { firstName, lastName, phone, comment, productTitle, productUrl, city, utmSource, utmMedium, utmCampaign, utmContent, entryPath } | null }" },
  { group: "Просчёты", method: "GET", path: "/pre-orders/:id/offer", access: CALC_READ, params: "id просчёта", about: "Предложение клиенту: добавленные ИИ-фото, суммы сейчас и в отправленной версии, ссылка.", returns: "{ token, photos: [{ key, url, variant }], accessories, product, variants: [{ variant, name, total }], publishedVariants, total, publishedTotal, published: { product, mockups, photos, accessories, hidden } | null, publishedAt, openedAt }" },
  { group: "Просчёты", method: "PUT", path: "/pre-orders/:id/offer", access: ["calculation"], params: "id просчёта", body: "{ product: показать памятник с сайта, mockups: ключи картинок макета, mockupVariants: { ключ: номер варианта }, photos: ключи ИИ-фото, accessories: [{ name, url }] с сайта, hidden: id картинок со снятой галочкой }", about: "Отправить или обновить предложение: снимок сохранённого просчёта. Ссылка не меняется; без повторной отправки клиент видит прежнюю версию.", returns: "как у GET" },
  { group: "Просчёты", method: "POST", path: "/pre-orders/:id/offer/photos", access: ["calculation"], params: "id просчёта", body: "{ key, accessories?, variant? } — ключ из /mockup-drafts/upload-url; аксессуары с ИИ-фото добавятся к выбранным", about: "Добавить ИИ-фото в предложение. Больше 30 — 409.", returns: "как у GET" },
  { group: "Просчёты", method: "DELETE", path: "/pre-orders/:id/offer/photos", access: ["calculation"], params: "id просчёта", query: "key", about: "Убрать ИИ-фото. Из отправленной версии оно исчезнет после обновления.", returns: "как у GET" },
  { group: "Просчёты", method: "GET", path: "/pre-orders/:id", access: CALC_READ, params: "id просчёта", about: "Просчёт с позициями.", returns: "{ order }" },
  { group: "Просчёты", method: "POST", path: "/pre-orders/create-preorder", access: ["calculation"], body: "preOrderData — поля просчёта (first_name, second_name, phone, name, address, comment, storeAddress, totalPrice, source, isDraft, siteLeadId?, variants? — номера вариантов по порядку, variantNames? — их названия { номер: текст до 60 символов }, product? — памятник { id, name, imageUrl } с сайта или загруженный, null — убрать); preOrderMaterials, preOrderServices, preOrderWorks — у строки variant, по умолчанию 1", about: "Создать просчёт. siteLeadId — UUID заявки сайта, проверяется сервером и привязывается один раз; повторный импорт возвращает тот же просчёт. Атрибуция сохраняется из ответа сайта.", returns: "{ preOrder }" },
  { group: "Просчёты", method: "PUT", path: "/pre-orders/update-preorder/:id", access: ["calculation"], params: "id просчёта", body: "как при создании", about: "Сохранить просчёт; позиции заменяются целиком; ИИ-фото убранных вариантов удаляются, их макеты остаются черновиками конструктора. Магазин просчёта не меняется.", returns: "{ preOrder }" },
  { group: "Просчёты", method: "PUT", path: "/pre-orders/reject/:id", access: ["calculation"], params: "id просчёта", body: "{ reason, comment? } — пустая причина снимает отказ", about: "Отказ клиента. Уже ставший заказом — 409.", returns: "{ rejectedAt, rejectReason, rejectComment }" },
  { group: "Просчёты", method: "PUT", path: "/pre-orders/callback/:id", access: ["calculation"], params: "id просчёта", body: "{ at: дата-время | null }", about: "«Перезвонить»: в это время уведомление получит тот, кто поставил. null — снять.", returns: "{ callbackAt }" },
  { group: "Просчёты", method: "DELETE", path: "/pre-orders/remove-order/:orderId", access: ["calculation"], params: "orderId — id просчёта", about: "Удалить просчёт с позициями.", returns: "{ message }" },

  // Конструктор
  { group: "Конструктор", method: "GET", path: "/mockup-variants/site", access: DRAFTS_WRITE, query: "category (single | double | complex | military | cross | accessories | landscaping), sub (подкатегория «Благоустрою» для landscaping), search, page", about: "Каталог памятников, аксессуаров и благоустройства с сайта, по 24. Сайт недоступен — 502.", returns: "{ products, hasMore }" },
  { group: "Конструктор", method: "GET", path: "/mockup-variants/site/landscaping", access: DRAFTS_WRITE, about: "Подкатегории «Благоустрою» с сайта (плиты, ограды, майданчики) для ИИ-фото. Сайт недоступен — 502.", returns: "{ categories: [{ slug, name }] }" },
  { group: "Конструктор", method: "GET", path: "/mockup-drafts", access: DRAFTS, query: "preOrderId? — макеты просчёта (с данными), иначе свои черновики", about: "Черновики макетов, до 200.", returns: "{ drafts: [{ id, name, previewUrl, author, updatedAt, mine, data?, variant? }] }" },
  { group: "Конструктор", method: "GET", path: "/mockup-drafts/:id", access: DRAFTS, params: "id черновика", about: "Свой черновик (владельцу — любой).", returns: "{ draft }" },
  { group: "Конструктор", method: "POST", path: "/mockup-drafts", access: DRAFTS_WRITE, body: "{ draft: { name, data, preOrderId?, variant? } }", about: "Сохранить новый черновик.", returns: "{ draft: { id, updatedAt } }" },
  { group: "Конструктор", method: "PUT", path: "/mockup-drafts/:id", access: DRAFTS_WRITE, params: "id черновика", body: "{ draft: { name?, data? } }", about: "Обновить свой черновик.", returns: "{ draft: { id, updatedAt } }" },
  { group: "Конструктор", method: "DELETE", path: "/mockup-drafts/:id", access: DRAFTS_WRITE, params: "id черновика", about: "Удалить свой черновик и его фото.", returns: "{ message }" },
  { group: "Конструктор", method: "POST", path: "/mockup-drafts/upload-url", access: DRAFTS_WRITE, body: "{ fileName, resource?, journal? } — картинка; resource: true — для ресурсов, journal: true — для журнала ИИ-фото", about: "Ссылка для загрузки фото макета или участка в S3 (mockups/…).", returns: "{ presignedUrl, fileUrl, fileKey }" },
  { group: "Конструктор", method: "DELETE", path: "/mockup-drafts/photo", access: DRAFTS_WRITE, query: "key — mockups/…", about: "Удалить загруженное фото конструктора.", returns: "{ message }" },
  { group: "Конструктор", method: "POST", path: "/mockup-drafts/visualize", access: DRAFTS_WRITE, body: "{ mockupKey, plotKey?, accessories?: до 8 [{ name, url, group? }] с сайта, prompt?, count?: 1 | 2 | 4 вариантов }", about: "Запустить ИИ-фото на кладбище (OpenAI). Нет ключа — 503.", returns: "{ id } — опрашивать /mockup-drafts/visualize/:id" },
  { group: "Конструктор", method: "GET", path: "/mockup-drafts/visualize/:id", access: DRAFTS, params: "id генерации", about: "Состояние ИИ-фото; результат хранится 10 минут, потом 404.", returns: "{ status: pending } | { status: done, images, image } (image — первый вариант) | { status: error, message }" },
  { group: "Конструктор", method: "GET", path: "/mockup-drafts/prompts", access: DRAFTS, about: "Быстрые фразы для ИИ-фото, общие для всех.", returns: "{ prompts: [{ id, title, text, mine }] }" },
  { group: "Конструктор", method: "POST", path: "/mockup-drafts/prompts", access: DRAFTS_WRITE, body: "{ text, title? }", about: "Сохранить фразу.", returns: "{ prompt }" },
  { group: "Конструктор", method: "DELETE", path: "/mockup-drafts/prompts/:id", access: DRAFTS_WRITE, params: "id фразы", about: "Удалить свою фразу (владельцу — любую).", returns: "{ message }" },
  { group: "Конструктор", method: "GET", path: "/mockup-drafts/resources", access: DRAFTS, query: "kind (part — ресурсы: стекло, плиты | monument — свои памятники | ai — картинки для ИИ-фото)", about: "Картинки, загруженные в CRM, общие для всех.", returns: "{ resources: [{ id, name, url, mine }] }" },
  { group: "Конструктор", method: "POST", path: "/mockup-drafts/resources", access: DRAFTS_WRITE, body: "{ kind, fileKey, name } — ключ из /mockup-drafts/upload-url с resource: true", about: "Добавить ресурс или свой памятник.", returns: "{ resource }" },
  { group: "Конструктор", method: "DELETE", path: "/mockup-drafts/resources/:id", access: DRAFTS_WRITE, params: "id ресурса", about: "Убрать свой ресурс из списка (владельцу — любой). Файл остаётся: он может стоять в макетах и просчётах.", returns: "{ message }" },
  { group: "Конструктор", method: "GET", path: "/mockup-drafts/journal", access: DRAFTS, query: "before (createdAt последней записи — следующие 30)", about: "Журнал ИИ-фото: сохранённые менеджерами фото с промтом, общий для всех. Записи старше 90 дней удаляются.", returns: "{ items: [{ id, prompt, accessories, url, author, createdAt, mine }], more }" },
  { group: "Конструктор", method: "POST", path: "/mockup-drafts/journal", access: DRAFTS_WRITE, body: "{ fileKey, prompt, accessories } — ключ из /mockup-drafts/upload-url с journal: true", about: "Сохранить ИИ-фото в журнал.", returns: "{ item }" },
  { group: "Конструктор", method: "DELETE", path: "/mockup-drafts/journal/:id", access: DRAFTS_WRITE, params: "id записи", about: "Удалить свою запись журнала (владельцу — любую) вместе с картинкой.", returns: "{ message }" },

  // Склад
  { group: "Склад", method: "GET", path: "/warehouse", access: STOCK_READ, query: "search — слова по названию и размерам", about: "Остатки склада.", returns: "{ warehouse }" },
  { group: "Склад", method: "POST", path: "/warehouse/create", access: ["warehouse"], body: "{ item: { name, length, width, thickness, weight, price, earnings, quantity } }", about: "Добавить позицию.", returns: "{ item }" },
  { group: "Склад", method: "PUT", path: "/warehouse/update/:id", access: ["warehouse"], params: "id позиции", body: "{ item } — поля позиции; defective меняет запись брака", about: "Изменить позицию.", returns: "{ item }" },
  { group: "Склад", method: "DELETE", path: "/warehouse/delete/:id", access: ["warehouse"], params: "id позиции", about: "Удалить позицию. 409, если у камня есть несписанный брак.", returns: "{ message }" },
  { group: "Приход", method: "GET", path: "/arrival", access: ["arrival"], query: "search", about: "Приход.", returns: "{ arrival }" },
  { group: "Приход", method: "POST", path: "/arrival/create", access: ["arrival"], body: "{ arrivalData }", about: "Добавить строку прихода.", returns: "{ materials }" },
  { group: "Приход", method: "PUT", path: "/arrival/update/:id", access: ["arrival"], params: "id", body: "{ arrivalData }", about: "Изменить строку.", returns: "{ arrival }" },
  { group: "Приход", method: "DELETE", path: "/arrival/delete/:id", access: ["arrival"], params: "id", about: "Удалить строку.", returns: "{ message }" },
  { group: "Приход", method: "POST", path: "/arrival/transfer-to-warehouse", access: ["arrival"], about: "Весь приход — на склад (к той же позиции или новой), приход очищается. Материал под заказ остаётся за заказом, на склад идёт только лишнее.", returns: "{ message }" },
  { group: "Приход", method: "DELETE", path: "/arrival/clear", access: ["arrival"], about: "Очистить приход.", returns: "{ message }" },
  { group: "Брак", method: "GET", path: "/defective", access: ["defective"], query: "search", about: "Брак.", returns: "{ defective }" },
  { group: "Брак", method: "PUT", path: "/defective/update-quantity/:id", access: ["defective"], params: "id записи брака", body: "{ quantity }", about: "Количество брака; склад пересчитывается.", returns: "{ warehouseItem }" },
  { group: "Брак", method: "DELETE", path: "/defective/delete/:id", access: ["defective"], params: "id записи брака", about: "Списать брак: остаток склада не меняется, брак на складе обнуляется.", returns: "{ message }" },
  { group: "Расходники", method: "GET", path: "/materials", access: ["materials"], query: "search", about: "Что заказать (в том числе недостача из заказов).", returns: "{ materials }" },
  { group: "Расходники", method: "POST", path: "/materials/create", access: ["materials"], body: "{ materialsData }", about: "Добавить строку.", returns: "{ materials }" },
  { group: "Расходники", method: "PUT", path: "/materials/update/:id", access: ["materials"], params: "id", body: "{ materialsData }", about: "Изменить строку.", returns: "{ material }" },
  { group: "Расходники", method: "DELETE", path: "/materials/delete/:id", access: ["materials"], params: "id", about: "Удалить строку.", returns: "{ message }" },
  { group: "Расходники", method: "POST", path: "/materials/transfer-to-arrival", access: ["materials"], about: "Перенести всё в приход; строки, которые уже в приходе, не меняются.", returns: "{ message }" },
  { group: "Расходники", method: "DELETE", path: "/materials/clear", access: ["materials"], about: "Очистить список.", returns: "{ message }" },

  // Владелец
  { group: "Владелец", method: "GET", path: "/owner/login-logs", access: "owner", about: "Журнал входов за 30 дней: кто, когда, IP, гео. Последние 500.", returns: "[{ id, userId, name, success, ip, geo, userAgent, createdAt }]" },
  { group: "Владелец", method: "GET", path: "/owner/login-stats", access: "owner", about: "Попытки входа по часам (UTC) за 30 дней: успешные и неудачные. Часы без попыток не приходят.", returns: "[{ hour, ok, failed }]" },
  { group: "Владелец", method: "GET", path: "/owner/ip-bans", access: "owner", about: "Заблокированные сейчас IP. kind: login — перебор паролей, notFound — сканирование адресов, manual — вручную. bannedUntil 9999 года — навсегда.", returns: "[{ ip, kind, geo, bannedUntil, createdAt }]" },
  { group: "Владелец", method: "POST", path: "/owner/ip-bans", access: "owner", body: "{ ip, hours: 1 | 24 | 720 | null } — null навсегда", about: "Заблокировать IP вручную. Свой и локальный IP нельзя.", returns: "{ message }" },
  { group: "Владелец", method: "DELETE", path: "/owner/ip-bans/:ip", access: "owner", params: "ip", about: "Снять бан с IP.", returns: "{ message }" },
  { group: "Владелец", method: "GET", path: "/owner/stock-logs", access: "owner", about: "Журнал склада: кто, когда и почему изменил остаток. Последние 500, хранится без срока.", returns: "[{ id, warehouseId, userId, item, before, after, reason, createdAt }]" },
  { group: "Владелец", method: "GET", path: "/owner/error-logs", access: "owner", about: "Журнал ошибок сервера за 30 дней. Последние 500.", returns: "[{ id, userId, method, path, message, stack, createdAt }]" },
  { group: "Владелец", method: "GET", path: "/owner/users", access: "owner", about: "Сотрудники с ролями и правами.", returns: "[{ id, name, address, createdAt, roles }]" },
  { group: "Владелец", method: "POST", path: "/owner/create-user", access: "owner", body: "{ name, password, roleId?, address? }", about: "Добавить сотрудника; имя занято — 409.", returns: "{ user }" },
  { group: "Владелец", method: "PUT", path: "/owner/update-user/:id", access: "owner", params: "id", body: "{ name?, password?, roleId?, address? }", about: "Изменить сотрудника; имя занято — 409.", returns: "{ user }" },
  { group: "Владелец", method: "DELETE", path: "/owner/delete-user/:id", access: "owner", params: "id", about: "Удалить сотрудника.", returns: "{ message }" },
  { group: "Владелец", method: "DELETE", path: "/owner/user-sessions/:id", access: "owner", params: "id — сотрудник", about: "Разлогинить сотрудника на всех устройствах. Свой текущий сеанс остаётся.", returns: "{ message }" },
  { group: "Владелец", method: "GET", path: "/owner/roles", access: "owner", about: "Роли с правами.", returns: "[{ id, name, createdAt, permissions }]" },
  { group: "Владелец", method: "POST", path: "/owner/create-role-with-permissions", access: "owner", body: "{ name, permissionIds: ключи прав }", about: "Создать роль.", returns: "{ role }" },
  { group: "Владелец", method: "PUT", path: "/owner/update-role-permissions", access: "owner", body: "{ roleId, permissionIds: ключи прав }", about: "Заменить права роли целиком.", returns: "{ role }" },
  { group: "Владелец", method: "DELETE", path: "/owner/delete-role/:id", access: "owner", params: "id", about: "Удалить роль.", returns: "{ message }" },
  { group: "Владелец", method: "GET", path: "/owner/stores", access: "auth", about: "Магазины — нужны всем страницам заказов и просчётов.", returns: "{ stores: [{ id, name, phone }] }" },
  { group: "Владелец", method: "POST", path: "/owner/create-store", access: "owner", body: "{ name, phone? }", about: "Добавить магазин; название занято — 409.", returns: "{ stores }" },
  { group: "Владелец", method: "PUT", path: "/owner/update-store/:id", access: "owner", params: "id", body: "{ name?, phone? }", about: "Изменить магазин; phone — телефон для страницы клиента. Новое название получают его сотрудники, заказы, просчёты и план продаж; занятое — 409.", returns: "{ store }" },
  { group: "Владелец", method: "DELETE", path: "/owner/delete-store/:id", access: "owner", params: "id", about: "Удалить магазин.", returns: "{ message }" },
  { group: "Владелец", method: "GET", path: "/owner/settings", access: "owner", about: "Настройки (токены ботов — маской).", returns: "{ tokens, allowedChatIds, masterPrompt, defaultMasterPrompt, stuckDays, rejectReasons, clientPhone, clientSite, company }" },
  { group: "Владелец", method: "PUT", path: "/owner/settings", access: "owner", body: "только меняемые: { tokens?, allowedChatIds?, masterPrompt?, stuckDays?, rejectReasons?, clientPhone?, clientSite?, company?: { name?, code?, iban?, bank?, tax? } — реквизиты для счёта и акта }", about: "Сохранить настройки. Новый токен бота проверяется в Telegram.", returns: "{ message }" },
  { group: "Владелец", method: "GET", path: "/owner/analytics", access: "owner", query: "from, to — ГГГГ-ММ-ДД", about: "Аналитика за период.", returns: "{ totals, byMonth, byStore, bySource, byStatus, calculations, managers, stuck, stuckDays }" },
  { group: "Владелец", method: "GET", path: "/owner/analytics/plan", access: "owner", query: "month — ГГГГ-ММ", about: "План продаж и факт по менеджерам и магазинам.", returns: "{ month, managers, stores }" },
  { group: "Владелец", method: "PUT", path: "/owner/analytics/plan", access: "owner", body: "{ month, kind: manager | store, key, amount } — 0 или пусто убирает план", about: "Сохранить план.", returns: "{ message }" },
  { group: "Владелец", method: "GET", path: "/owner/analytics/export", access: "owner", query: "from, to, type: orders | payments", about: "Выгрузка CSV для Excel.", returns: "Файл CSV" },

  { group: "Документация", method: "GET", path: "/docs/api", access: ["docs_dev"], about: "Эта документация.", returns: "{ schema, permissions, endpoints }" },
];

const router = Router();
router.get("/api", (req, res) => res.json({ schema: SCHEMA, permissions: PERMISSIONS, endpoints: ENDPOINTS }));

module.exports = router;
