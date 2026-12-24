"use strict";

const STORAGE_KEY = "dong-tien-app-v1";
const ACCOUNTS = [
  { id: "cash", name: "Tiền mặt" },
  { id: "xanhsm", name: "Ví Xanh SM" },
  { id: "momo", name: "MoMo" },
  { id: "vietinbank", name: "VietinBank" }
];
const CATEGORIES = {
  income: ["Chạy Xanh SM", "Tiền nợ", "Tiền may mắn", "Tip", "Lương", "Thưởng", "Kinh doanh", "Khác"],
  expense: ["Ăn uống", "Sinh hoạt", "Di chuyển", "Nhà ở", "Sức khỏe", "Mua sắm", "Mua đồ", "Độ xe", "Trả nợ", "Khác"]
};
const CATEGORY_ICONS = {
  "Chạy Xanh SM": "🚗", "Tiền nợ": "↙", "Tiền may mắn": "✧", "Tip": "✦", "Lương": "▤", "Thưởng": "✧", "Kinh doanh": "◈",
  "Ăn uống": "☕", "Sinh hoạt": "⌂", "Di chuyển": "↗", "Nhà ở": "⌂",
  "Sức khỏe": "✚", "Mua sắm": "◉", "Mua đồ": "◉", "Độ xe": "⚙", "Trả nợ": "↘", "Khác": "•"
};
const RECURRENCE_LABELS = { daily: "hằng ngày", weekly: "hằng tuần", monthly: "hằng tháng", yearly: "hằng năm" };
const numberFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
const today = localDateString(new Date());
let needsMigration = false;
let state = loadState();
let activeFilter = "all";
let activeDayOffset = 1;
let activeForecastDueDate = "";
let activeForecastMonth = "";
let activeBalanceHistoryMonth = "";
let activeCategoryPeriod = "month";
let toastTimer;

function localDateString(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDate(value) {
  const parts = value.split("-").map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function isValidDateString(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && localDateString(parseDate(value)) === value;
}

function shiftDate(value, days) {
  const date = parseDate(value);
  date.setDate(date.getDate() + days);
  return localDateString(date);
}

function daysBetween(start, end) {
  const [sy, sm, sd] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);
}

function monthKey(dateString) {
  return dateString.slice(0, 7);
}

function monthStart(key) {
  return `${key}-01`;
}

function monthEnd(key) {
  const [year, month] = key.split("-").map(Number);
  return localDateString(new Date(year, month, 0));
}

function previousMonthKey(key) {
  const [year, month] = key.split("-").map(Number);
  return localDateString(new Date(year, month - 2, 1)).slice(0, 7);
}

function money(amount) {
  return `${numberFormat.format(Math.round(Number(amount) || 0))}k`;
}

function createId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function emptyState() {
  return {
    schemaVersion: 3,
    initialized: false,
    dailyBalanceGoal: 0,
    restDays: [],
    balanceSnapshots: [],
    transactions: [],
    receivables: [],
    payables: [],
    forecastSnapshots: [],
    recurrenceSeries: []
  };
}

function validTransaction(item) {
  if (!item || typeof item.id !== "string" || !isValidDateString(item.date)) return false;
  if (!["income", "expense", "transfer", "adjustment"].includes(item.type)) return false;
  if (!Number.isSafeInteger(Number(item.amount)) || Number(item.amount) === 0) return false;
  if (item.type !== "adjustment" && Number(item.amount) < 0) return false;
  if (item.type === "transfer") {
    return ACCOUNTS.some(account => account.id === item.fromAccountId)
      && ACCOUNTS.some(account => account.id === item.toAccountId)
      && item.fromAccountId !== item.toAccountId;
  }
  return ACCOUNTS.some(account => account.id === item.accountId)
    && (item.note === undefined || typeof item.note === "string");
}

function validObligation(item, kind) {
  const allowedStatus = kind === "receivable" ? ["pending", "collected", "cancelled"] : ["pending", "paid", "cancelled"];
  return item && typeof item.id === "string" && typeof item.title === "string"
    && Number.isSafeInteger(Number(item.amount)) && Number(item.amount) > 0
    && isValidDateString(item.date) && allowedStatus.includes(item.status)
    && (item.seriesId === undefined || typeof item.seriesId === "string")
    && (item.occurrenceDate === undefined || isValidDateString(item.occurrenceDate));
}

function validRecurrenceSeries(item) {
  return item && typeof item.id === "string" && ["payable", "receivable"].includes(item.kind)
    && typeof item.title === "string" && Number.isSafeInteger(Number(item.amount)) && Number(item.amount) > 0
    && isValidDateString(item.startDate) && ["daily", "weekly", "monthly", "yearly"].includes(item.frequency)
    && (item.endDate === null || (isValidDateString(item.endDate) && item.endDate >= item.startDate));
}

function validRecurringLinks(series, payables, receivables) {
  const byId = new Map(series.map(item => [item.id, item]));
  if (byId.size !== series.length) return false;
  return [
    ...payables.map(item => ({ item, kind: "payable" })),
    ...receivables.map(item => ({ item, kind: "receivable" }))
  ].every(({ item, kind }) => {
    if (item.seriesId === undefined) return item.occurrenceDate === undefined;
    const parent = byId.get(item.seriesId);
    return parent && parent.kind === kind && isValidDateString(item.occurrenceDate);
  });
}

function recurrenceDateAt(series, index) {
  const start = parseDate(series.startDate);
  if (series.frequency === "daily") return shiftDate(series.startDate, index);
  if (series.frequency === "weekly") return shiftDate(series.startDate, index * 7);
  const targetYear = series.frequency === "monthly"
    ? start.getFullYear() + Math.floor((start.getMonth() + index) / 12)
    : start.getFullYear() + index;
  const targetMonth = series.frequency === "monthly" ? (start.getMonth() + index) % 12 : start.getMonth();
  const anchorDay = start.getDate();
  const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return localDateString(new Date(targetYear, targetMonth, Math.min(anchorDay, lastDay)));
}

function firstRecurrenceIndex(series) {
  const start = parseDate(series.startDate);
  const current = parseDate(today);
  let index = 0;
  if (series.frequency === "daily") index = Math.max(0, daysBetween(series.startDate, today));
  if (series.frequency === "weekly") index = Math.max(0, Math.ceil(daysBetween(series.startDate, today) / 7));
  if (series.frequency === "monthly") {
    index = Math.max(0, (current.getFullYear() - start.getFullYear()) * 12 + current.getMonth() - start.getMonth());
  }
  if (series.frequency === "yearly") index = Math.max(0, current.getFullYear() - start.getFullYear());
  while (recurrenceDateAt(series, index) < today) index++;
  return index;
}

function shiftMonths(value, months) {
  const date = parseDate(value);
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return localDateString(new Date(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), lastDay)));
}

function generateRecurringOccurrences(series, existingItems) {
  const occurrenceLimit = series.endDate || shiftMonths(today, 12);
  const existingDates = new Set(existingItems
    .filter(item => item.seriesId === series.id)
    .map(item => item.occurrenceDate));
  const occurrences = [];
  for (let index = firstRecurrenceIndex(series); ; index++) {
    const occurrenceDate = recurrenceDateAt(series, index);
    if (occurrenceDate > occurrenceLimit) break;
    if (!existingDates.has(occurrenceDate)) {
      occurrences.push({
        id: createId(),
        title: series.title,
        amount: Number(series.amount),
        date: occurrenceDate,
        status: "pending",
        seriesId: series.id,
        occurrenceDate
      });
      existingDates.add(occurrenceDate);
      if (occurrences.length > 5000) throw new Error("Lịch lặp vượt quá 5.000 kỳ. Hãy rút ngắn ngày kết thúc.");
    }
  }
  return occurrences;
}

function ensureRecurringOccurrences() {
  let payables = state.payables;
  let receivables = state.receivables;
  try {
    for (const series of state.recurrenceSeries) {
      const collection = series.kind === "receivable" ? "receivables" : "payables";
      const current = collection === "receivables" ? receivables : payables;
      const additions = generateRecurringOccurrences(series, current);
      if (additions.length === 0) continue;
      if (collection === "receivables") receivables = [...receivables, ...additions];
      else payables = [...payables, ...additions];
    }
  } catch (error) {
    console.error("Không thể tạo các kỳ lặp:", error);
    alert(`Không thể tạo các kỳ lặp: ${error.message}`);
    return false;
  }
  if (payables === state.payables && receivables === state.receivables) return true;
  const previous = { payables: state.payables, receivables: state.receivables };
  state.payables = payables;
  state.receivables = receivables;
  if (!saveState()) {
    state.payables = previous.payables;
    state.receivables = previous.receivables;
    return false;
  }
  return true;
}

function validForecastSnapshot(item) {
  const nonNegative = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0;
  return item && typeof item.id === "string" && isValidDateString(item.date)
    && typeof item.savedAt === "string" && !Number.isNaN(Date.parse(item.savedAt))
    && Number.isSafeInteger(Number(item.currentTotal))
    && Array.isArray(item.entries) && item.entries.length > 0
    && item.entries.every(entry => entry && isValidDateString(entry.dueDate)
      && nonNegative(entry.payableTotal) && Number(entry.payableTotal) > 0
      && Number.isSafeInteger(Number(entry.payableCount)) && Number(entry.payableCount) > 0
      && nonNegative(entry.expectedReceivables)
      && nonNegative(entry.currentShortfall) && nonNegative(entry.expectedShortfall)
      && nonNegative(entry.currentDaily) && nonNegative(entry.expectedDaily)
      && Number.isSafeInteger(Number(entry.daysUntilDue)) && Number(entry.daysUntilDue) >= 0
      && (entry.workdaysUntilDue === undefined
        || (Number.isSafeInteger(Number(entry.workdaysUntilDue)) && Number(entry.workdaysUntilDue) >= 0)));
}

function validReconciliation(item) {
  return item && typeof item.id === "string" && isValidDateString(item.date)
    && typeof item.savedAt === "string" && !Number.isNaN(Date.parse(item.savedAt))
    && item.balances && ACCOUNTS.every(account =>
      Number.isSafeInteger(Number(item.balances[account.id])) && Number(item.balances[account.id]) >= 0)
    && Number.isSafeInteger(Number(item.total))
    && Number(item.total) === ACCOUNTS.reduce((sum, account) => sum + Number(item.balances[account.id]), 0)
    && typeof item.note === "string";
}

function validBalanceSnapshot(item) {
  return item && typeof item.id === "string" && isValidDateString(item.date)
    && typeof item.savedAt === "string" && !Number.isNaN(Date.parse(item.savedAt))
    && item.balances && ACCOUNTS.every(account =>
      Number.isSafeInteger(Number(item.balances[account.id])))
    && Number.isSafeInteger(Number(item.total))
    && Number(item.total) === ACCOUNTS.reduce((sum, account) => sum + Number(item.balances[account.id]), 0)
    && Number.isSafeInteger(Number(item.dailyGoal)) && Number(item.dailyGoal) >= 0
    && typeof item.note === "string";
}

function mapLegacyCategory(item) {
  return item.category === "Xanh SM" ? { ...item, category: "Chạy Xanh SM" } : item;
}

function legacyBalances(openingBalances, openingDate, transactions) {
  const balances = Object.fromEntries(ACCOUNTS.map(account => [account.id, Number(openingBalances[account.id])]));
  transactions.forEach(item => {
    if (item.date < openingDate || item.date > today) return;
    if (item.type === "income") balances[item.accountId] += Number(item.amount);
    if (item.type === "expense") balances[item.accountId] -= Number(item.amount);
    if (item.type === "adjustment") balances[item.accountId] += Number(item.amount);
    if (item.type === "transfer") {
      balances[item.fromAccountId] -= Number(item.amount);
      balances[item.toAccountId] += Number(item.amount);
    }
  });
  return balances;
}

function makeBalanceSnapshot(date, balances, note, dailyGoal = 0, savedAt = new Date().toISOString()) {
  return {
    id: createId(),
    date,
    savedAt,
    balances,
    total: ACCOUNTS.reduce((sum, account) => sum + Number(balances[account.id]), 0),
    dailyGoal,
    note
  };
}

function migrateLegacyState(parsed) {
  const migrated = emptyState();
  migrated.initialized = true;
  const openingDate = isValidDateString(parsed.openingDate) ? parsed.openingDate : today;
  const openingBalances = { cash: Number.isSafeInteger(Number(parsed.openingBalance)) ? Number(parsed.openingBalance) : 0, xanhsm: 0, momo: 0, vietinbank: 0 };
  migrated.transactions = (Array.isArray(parsed.transactions) ? parsed.transactions : [])
    .filter(item => item && typeof item.id === "string" && ["income", "expense"].includes(item.type)
      && Number.isSafeInteger(Number(item.amount)) && Number(item.amount) > 0 && isValidDateString(item.date))
    .map(item => mapLegacyCategory({ ...item, accountId: "cash" }));
  (Array.isArray(parsed.plans) ? parsed.plans : []).forEach(item => {
    if (!item || typeof item.id !== "string" || !["income", "expense"].includes(item.type)
      || !Number.isSafeInteger(Number(item.amount)) || Number(item.amount) <= 0 || !isValidDateString(item.date)) return;
    if (item.type === "income") {
      migrated.receivables.push({
        id: item.id, title: item.title || item.category || "Khoản sẽ thu",
        amount: Number(item.amount), date: item.date, status: item.status === "done" ? "collected" : "pending"
      });
    } else {
      migrated.payables.push({
        id: item.id, title: item.title || item.category || "Khoản phải trả",
        amount: Number(item.amount), date: item.date, status: item.status === "done" ? "paid" : "pending"
      });
    }
  });
  const currentBalances = legacyBalances(openingBalances, openingDate, migrated.transactions);
  migrated.balanceSnapshots = [makeBalanceSnapshot(today, currentBalances, "Số dư khi chuyển phiên bản")];
  return migrated;
}

function migrateV2State(parsed) {
  if (!isValidDateString(parsed.openingDate) || !parsed.openingBalances
    || !Array.isArray(parsed.transactions) || !Array.isArray(parsed.receivables) || !Array.isArray(parsed.payables)
    || (parsed.forecastSnapshots !== undefined && !Array.isArray(parsed.forecastSnapshots))
    || (parsed.reconciliationHistory !== undefined && !Array.isArray(parsed.reconciliationHistory))
    || (parsed.recurrenceSeries !== undefined && !Array.isArray(parsed.recurrenceSeries))) {
    throw new Error("Dữ liệu phiên bản cũ không đầy đủ.");
  }
  const forecastSnapshots = parsed.forecastSnapshots || [];
  const reconciliationHistory = parsed.reconciliationHistory || [];
  const recurrenceSeries = parsed.recurrenceSeries || [];
  const openingBalances = {};
  ACCOUNTS.forEach(account => {
    const amount = Number(parsed.openingBalances[account.id]);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`Số dư ${account.name} không hợp lệ.`);
    openingBalances[account.id] = amount;
  });
  if (!parsed.transactions.every(validTransaction)
    || !parsed.receivables.every(item => validObligation(item, "receivable"))
    || !parsed.payables.every(item => validObligation(item, "payable"))
    || !forecastSnapshots.every(validForecastSnapshot)
    || !reconciliationHistory.every(validReconciliation)
    || !recurrenceSeries.every(validRecurrenceSeries)
    || !validRecurringLinks(recurrenceSeries, parsed.payables, parsed.receivables)) {
    throw new Error("Một hoặc nhiều mục trong dữ liệu cũ không hợp lệ.");
  }

  const migrated = emptyState();
  const snapshotsByDate = new Map();
  reconciliationHistory.forEach(item => {
    const snapshot = {
      ...item,
      balances: { ...item.balances },
      dailyGoal: 0
    };
    const existing = snapshotsByDate.get(item.date);
    if (!existing || item.savedAt > existing.savedAt) snapshotsByDate.set(item.date, snapshot);
  });
  const currentBalances = legacyBalances(openingBalances, parsed.openingDate, parsed.transactions);
  const todaySnapshot = snapshotsByDate.get(today);
  snapshotsByDate.set(today, makeBalanceSnapshot(
    today,
    currentBalances,
    todaySnapshot ? todaySnapshot.note : "Số dư khi chuyển phiên bản",
    0,
    todaySnapshot ? todaySnapshot.savedAt : new Date().toISOString()
  ));
  migrated.initialized = parsed.initialized !== false || snapshotsByDate.size > 0;
  migrated.dailyBalanceGoal = 0;
  migrated.balanceSnapshots = [...snapshotsByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  migrated.transactions = parsed.transactions.map(mapLegacyCategory);
  migrated.receivables = parsed.receivables;
  migrated.payables = parsed.payables;
  migrated.forecastSnapshots = forecastSnapshots;
  migrated.recurrenceSeries = recurrenceSeries;
  return migrated;
}

function normalizeV3State(data) {
  const restDays = data.restDays === undefined ? [] : data.restDays;
  if (!Array.isArray(data.balanceSnapshots) || !Array.isArray(data.transactions)
    || !Array.isArray(data.receivables) || !Array.isArray(data.payables)
    || !Array.isArray(data.forecastSnapshots) || !Array.isArray(data.recurrenceSeries)
    || !Array.isArray(restDays) || !restDays.every(isValidDateString) || new Set(restDays).size !== restDays.length
    || !Number.isSafeInteger(Number(data.dailyBalanceGoal)) || Number(data.dailyBalanceGoal) < 0) {
    throw new Error("Dữ liệu đã lưu không đầy đủ.");
  }
  const snapshotDates = data.balanceSnapshots.map(item => item.date);
  if (!data.balanceSnapshots.every(validBalanceSnapshot)
    || new Set(snapshotDates).size !== snapshotDates.length
    || !data.transactions.every(validTransaction)
    || !data.receivables.every(item => validObligation(item, "receivable"))
    || !data.payables.every(item => validObligation(item, "payable"))
    || !data.forecastSnapshots.every(validForecastSnapshot)
    || !data.recurrenceSeries.every(validRecurrenceSeries)
    || !validRecurringLinks(data.recurrenceSeries, data.payables, data.receivables)) {
    throw new Error("Một hoặc nhiều mục đã lưu không hợp lệ.");
  }
  return {
    schemaVersion: 3,
    initialized: data.initialized !== false,
    dailyBalanceGoal: Number(data.dailyBalanceGoal),
    restDays,
    balanceSnapshots: data.balanceSnapshots,
    transactions: data.transactions,
    receivables: data.receivables,
    payables: data.payables,
    forecastSnapshots: data.forecastSnapshots,
    recurrenceSeries: data.recurrenceSeries
  };
}

function loadState() {
  const empty = emptyState();
  let stored;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return empty;
    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object") throw new Error("Dữ liệu không đúng định dạng.");
    if (parsed.schemaVersion === 3) return normalizeV3State(parsed);
    const migrated = parsed.schemaVersion === 2 ? migrateV2State(parsed) : migrateLegacyState(parsed);
    needsMigration = true;
    return migrated;
  } catch (error) {
    console.error("Không thể đọc dữ liệu đã lưu:", error);
    setTimeout(() => alert("Không thể đọc dữ liệu đã lưu. Hãy sao lưu hoặc khôi phục từ tệp JSON trước khi tiếp tục."), 0);
    return empty;
  }
}

function saveState() {
  try {
    const next = { ...state, schemaVersion: 3, initialized: true };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    state = next;
    needsMigration = false;
    return true;
  } catch (error) {
    console.error("Không thể lưu dữ liệu:", error);
    alert("Không thể lưu dữ liệu trên thiết bị này. Hãy kiểm tra dung lượng trình duyệt và sao lưu dữ liệu.");
    return false;
  }
}

function accountName(id) {
  return ACCOUNTS.find(account => account.id === id)?.name || "Ví";
}

function getLatestBalanceSnapshot(beforeDate = null) {
  return [...state.balanceSnapshots]
    .filter(item => !beforeDate || item.date < beforeDate)
    .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}

function getAccountBalances() {
  const latest = getLatestBalanceSnapshot();
  return latest
    ? { ...latest.balances }
    : Object.fromEntries(ACCOUNTS.map(account => [account.id, 0]));
}

function getCurrentTotal() {
  return Object.values(getAccountBalances()).reduce((sum, amount) => sum + amount, 0);
}

function getPendingReceivables(date = null) {
  return state.receivables.filter(item => item.status === "pending" && item.date >= today && (!date || item.date <= date));
}

function getProjectedTotal() {
  return getCurrentTotal() + getPendingReceivables().reduce((sum, item) => sum + Number(item.amount), 0);
}

function sumTransactions(transactions, type, start, end, category) {
  return transactions.reduce((sum, item) => {
    if (item.type !== type || item.date < start || item.date > end) return sum;
    if (category && item.category !== category) return sum;
    return sum + Number(item.amount);
  }, 0);
}

function getPayableAnalysis(item) {
  const currentTotal = getCurrentTotal();
  const effectiveDue = item.date < today ? today : item.date;
  const payablesThroughDue = state.payables.filter(payable =>
    payable.status === "pending" && payable.date <= effectiveDue
  );
  const cumulativePayableTotal = payablesThroughDue.reduce((sum, payable) => sum + Number(payable.amount), 0);
  const incoming = getPendingReceivables().filter(receivable => receivable.date < effectiveDue);
  const expectedTotal = currentTotal + incoming.reduce((sum, receivable) => sum + Number(receivable.amount), 0);
  const currentShortfall = Math.max(0, cumulativePayableTotal - currentTotal);
  const expectedShortfall = Math.max(0, cumulativePayableTotal - expectedTotal);
  const daysUntilDue = item.date < today ? 0 : daysBetween(today, effectiveDue) + 1;
  const workdaysUntilDue = Math.max(0, daysUntilDue - state.restDays.filter(date => date >= today && date <= effectiveDue).length);
  return {
    currentTotal,
    expectedTotal,
    incomingReceivables: incoming,
    cumulativePayableTotal,
    cumulativePayableCount: payablesThroughDue.length,
    effectiveDue,
    currentShortfall,
    expectedShortfall,
    daysUntilDue,
    workdaysUntilDue,
    currentDaily: workdaysUntilDue > 0 ? Math.ceil(currentShortfall / workdaysUntilDue) : currentShortfall,
    expectedDaily: workdaysUntilDue > 0 ? Math.ceil(expectedShortfall / workdaysUntilDue) : expectedShortfall,
    overdue: item.date < today,
    dueToday: item.date === today
  };
}

function dateLabel(value) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function savedWorkdaysLabel(entry) {
  return entry.workdaysUntilDue === undefined
    ? `${entry.daysUntilDue} ngày`
    : `${entry.daysUntilDue} ngày lịch · ${entry.workdaysUntilDue} ngày chạy`;
}

function monthLabel(value) {
  const [year, month] = value.split("-");
  return `tháng ${Number(month)}/${year}`;
}

function dayLabel(value) {
  if (value === today) return "Hôm nay";
  return dateLabel(value);
}

function emptyMessage(message) {
  return `<div class="list-empty">${escapeHtml(message)}</div>`;
}

function transactionDetails(item) {
  if (item.type === "transfer") return `Chuyển ${escapeHtml(accountName(item.fromAccountId))} → ${escapeHtml(accountName(item.toAccountId))}`;
  const wallet = escapeHtml(accountName(item.accountId));
  return item.type === "adjustment" ? `Điều chỉnh · ${wallet}` : `${wallet} · ${escapeHtml(item.category || "")}`;
}

function transactionRow(item, actions = "") {
  const isTransfer = item.type === "transfer";
  const isAdjustment = item.type === "adjustment";
  const positive = item.type === "income" || (isAdjustment && Number(item.amount) > 0);
  const title = item.note || item.category || (isTransfer ? "Chuyển giữa các ví" : isAdjustment ? "Điều chỉnh số dư" : positive ? "Khoản thu" : "Khoản chi");
  const amountText = isTransfer
    ? money(item.amount)
    : `${positive ? "+" : "−"}${money(Math.abs(Number(item.amount)))}`;
  const icon = isTransfer ? "↔" : isAdjustment ? "±" : CATEGORY_ICONS[item.category] || (positive ? "↓" : "↑");
  return `<div class="transaction-row">
    <span class="item-icon ${item.type}" aria-hidden="true">${icon}</span>
    <div class="item-main"><p class="item-title">${escapeHtml(title)}</p><p class="item-meta">${transactionDetails(item)} · ${dateLabel(item.date)}</p></div>
    <strong class="item-amount ${positive ? "income" : item.type === "transfer" ? "transfer" : "expense"}">${amountText}</strong>
    ${actions ? `<div class="transaction-actions">${actions}</div>` : ""}
  </div>`;
}

function obligationRow(item, kind, completed = false, includePayableForecast = true) {
  const isReceivable = kind === "receivable";
  const collection = isReceivable ? "receivables" : "payables";
  const isDue = item.date <= today;
  const id = escapeHtml(item.id);
  let status = completed ? (isReceivable ? "Đã thu" : "Đã trả") : "";
  if (!completed && item.date < today) status = "Quá hạn";
  else if (!completed && item.date === today) status = "Đến hạn hôm nay";
  const actions = completed
    ? `<span class="status-tag">${status}</span><button class="row-action danger" data-delete-obligation="${id}" data-collection="${collection}">Xóa</button>`
    : `<button class="row-action" data-edit-obligation="${id}" data-collection="${collection}">Sửa</button>
       ${isDue ? "" : `<button class="row-action" data-mark-complete="${id}" data-collection="${collection}">${isReceivable ? "Đã thu" : "Đã trả"}</button>`}
       <button class="row-action danger" data-delete-obligation="${id}" data-collection="${collection}">Xóa</button>`;
  const row = transactionRow({
    type: isReceivable ? "income" : "expense",
    amount: item.amount,
    date: item.date,
    category: status,
    note: item.title
  }, actions);
  const series = item.seriesId ? state.recurrenceSeries.find(entry => entry.id === item.seriesId) : null;
  const repeatLabel = series ? ` · Lặp ${RECURRENCE_LABELS[series.frequency]}` : "";
  const decorated = row.replace(/<p class="item-meta">([^<]*)<\/p>/, `<p class="item-meta">${escapeHtml(isReceivable ? "Dự kiến thu" : "Cần trả")} · ${dateLabel(item.date)}${status ? ` · ${escapeHtml(status)}` : ""}${repeatLabel}</p>`);
  const duePrompt = !completed && isDue
    ? `<div class="due-prompt"><span>${item.lastAskedDate === today
      ? `Đã ghi nhận chưa ${isReceivable ? "thu" : "trả"}; khoản này vẫn đang được theo dõi.`
      : `${item.date < today ? "Đã quá hạn" : "Đến hạn hôm nay"} — bạn đã ${isReceivable ? "nhận tiền" : "trả khoản này"} chưa?`}
      </span><div class="due-prompt-actions">
        <button class="row-action" data-mark-complete="${id}" data-collection="${collection}">${isReceivable ? "Đã nhận" : "Đã trả"}</button>
        ${item.lastAskedDate === today ? "" : `<button class="row-action" data-mark-unpaid="${id}" data-collection="${collection}">${isReceivable ? "Chưa nhận" : "Chưa trả"}</button>`}
      </div></div>`
    : "";
  if (completed) return decorated;
  if (isReceivable || !includePayableForecast) return `<div class="obligation-entry">${decorated}${duePrompt}</div>`;
  const analysis = getPayableAnalysis(item);
  return `<div class="obligation-entry ${analysis.currentShortfall > 0 ? "debt-warning" : "debt-safe"}">${decorated}${payableScenarios(analysis)}${duePrompt}</div>`;
}

function payableScenarios(analysis) {
  const cumulativeLabel = analysis.cumulativePayableCount > 1
    ? analysis.overdue
      ? `Cộng dồn ${analysis.cumulativePayableCount} khoản đã đến hạn`
      : `Cộng dồn ${analysis.cumulativePayableCount} khoản đến ${dateLabel(analysis.effectiveDue)}`
    : analysis.overdue
      ? "Khoản này đã quá hạn"
      : `Khoản này đến ${dateLabel(analysis.effectiveDue)}`;
  const currentResult = analysis.currentShortfall > 0
    ? `<strong class="debt-shortfall">Thiếu ${money(analysis.currentShortfall)}</strong>
       <span class="debt-daily-target">${dailyTargetText(analysis.currentDaily, analysis)}</span>`
    : `<strong class="debt-covered">Đủ tiền</strong><span class="debt-remaining">Còn dư ${money(analysis.currentTotal - analysis.cumulativePayableTotal)} sau khi trả</span>`;
  const expectedResult = analysis.expectedShortfall > 0
    ? `<strong class="debt-shortfall">Thiếu ${money(analysis.expectedShortfall)}</strong>
       <span class="debt-daily-target">${dailyTargetText(analysis.expectedDaily, analysis)}</span>`
    : `<strong class="debt-covered">Đủ tiền</strong><span class="debt-remaining">Còn dư ${money(analysis.expectedTotal - analysis.cumulativePayableTotal)} nếu thu được khoản đã hẹn</span>`;
  const incomingDetails = analysis.incomingReceivables.length
    ? `<div class="debt-incoming-list">
        ${analysis.incomingReceivables.map(receivable => `<div class="debt-incoming-item">
          <span class="debt-incoming-person"><strong>${escapeHtml(receivable.title)}</strong><small>Ngày thu dự kiến ${dateLabel(receivable.date)}</small></span>
          <strong class="debt-incoming-amount">+${money(receivable.amount)}</strong>
        </div>`).join("")}
      </div>
      <div class="debt-result">${expectedResult}</div>`
    : `<p class="debt-no-incoming">Không có khoản sẽ thu trước hạn này; số thiếu không giảm so với kịch bản chỉ dùng tiền hiện có.</p>`;
  return `<div class="debt-scenarios">
    <div class="debt-scenario current-scenario">
      <span class="debt-scenario-title">${escapeHtml(cumulativeLabel)} · chưa tính khoản sẽ thu</span>
      <div class="debt-result">${currentResult}</div>
    </div>
    <div class="debt-scenario expected-scenario">
      <span class="debt-scenario-title">${escapeHtml(cumulativeLabel)} · khoản thu có thể nhận trước hạn</span>
      ${incomingDetails}
    </div>
  </div>`;
}

function dailyTargetText(amount, analysis) {
  if (analysis.workdaysUntilDue > 0) {
    return `Cần để dành ${money(amount)}/ngày chạy · ${analysis.daysUntilDue} ngày lịch (${analysis.workdaysUntilDue} ngày chạy còn lại)`;
  }
  return analysis.daysUntilDue > 0
    ? `Còn ${analysis.daysUntilDue} ngày lịch nhưng không còn ngày chạy trước hạn; cần bổ sung ngay`
    : "Cần bổ sung ngay";
}

function renderPayableDateGroup(items) {
  const ordered = [...items].sort((a, b) => a.title.localeCompare(b.title));
  const analysis = getPayableAnalysis(ordered[0]);
  const dueTotal = ordered.reduce((sum, item) => sum + Number(item.amount), 0);
  const riskClass = analysis.currentShortfall > 0 ? "debt-warning" : "debt-safe";
  return `<section class="payable-date-group ${riskClass}">
    <div class="payable-date-heading">
      <strong>Hạn ${dateLabel(ordered[0].date)}</strong>
      <span>${ordered.length} khoản · ${money(dueTotal)}</span>
    </div>
    <div class="payable-date-items">${ordered.map(item => obligationRow(item, "payable", false, false)).join("")}</div>
    ${payableScenarios(analysis)}
  </section>`;
}

function renderPayableGroups(items, groupByMonth = true) {
  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date));
  const months = new Map();
  sorted.forEach(item => {
    const key = monthKey(item.date);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(item);
  });
  return [...months.entries()].map(([key, monthItems]) => {
    const dates = new Map();
    monthItems.forEach(item => {
      if (!dates.has(item.date)) dates.set(item.date, []);
      dates.get(item.date).push(item);
    });
    const monthTotal = monthItems.reduce((sum, item) => sum + Number(item.amount), 0);
    const monthContent = [...dates.values()].map(renderPayableDateGroup).join("");
    return `${groupByMonth ? `<section class="payable-month-group">
      <div class="payable-month-heading"><strong>Tháng ${key.slice(5, 7)}/${key.slice(0, 4)}</strong><span>${monthItems.length} khoản · ${money(monthTotal)}</span></div>
      ${monthContent}
    </section>` : monthContent}`;
  }).join("");
}

function renderOverview() {
  const balances = getAccountBalances();
  const current = Object.values(balances).reduce((sum, amount) => sum + amount, 0);
  const projected = getProjectedTotal();
  const monthStartDate = monthStart(monthKey(today));
  const income = sumTransactions(state.transactions, "income", monthStartDate, today);
  const expense = sumTransactions(state.transactions, "expense", monthStartDate, today);
  const tipsMonth = sumTransactions(state.transactions, "income", monthStartDate, today, "Tip");
  const tipsToday = sumTransactions(state.transactions, "income", today, today, "Tip");
  const receivablesTotal = getPendingReceivables().reduce((sum, item) => sum + Number(item.amount), 0);
  const latestBalanceSnapshot = getLatestBalanceSnapshot();

  document.querySelector("#current-balance").textContent = money(current);
  document.querySelector("#current-balance-caption").textContent = latestBalanceSnapshot
    ? `4 ví · cập nhật ${latestBalanceSnapshot.date === today ? "hôm nay" : dateLabel(latestBalanceSnapshot.date)}`
    : "Chưa cập nhật số dư thực tế";
  document.querySelector("#projected-balance").textContent = money(projected);
  document.querySelector("#projected-caption").textContent = receivablesTotal > 0
    ? `Gồm ${money(receivablesTotal)} dự kiến thu; chưa tính vào hiện có`
    : "Chưa có khoản người khác hẹn trả";
  document.querySelector("#tip-month").textContent = money(tipsMonth);
  document.querySelector("#tip-today").textContent = `Hôm nay: ${money(tipsToday)}`;
  document.querySelector("#month-income").textContent = money(income);
  document.querySelector("#month-expense").textContent = money(expense);
  document.querySelector("#wallet-balances").innerHTML = ACCOUNTS.map(account =>
    `<div class="wallet-balance"><span>${escapeHtml(account.name)}</span><strong>${money(balances[account.id])}</strong></div>`
  ).join("");
  renderDailyBalanceGoal();

  const pendingPayables = state.payables.filter(item => item.status === "pending").sort((a, b) => a.date.localeCompare(b.date));
  document.querySelector("#forecast-status").textContent = pendingPayables.length
    ? `${pendingPayables.length} khoản chưa xác nhận đã trả. Màu xanh nghĩa là Tổng hiện có đủ cho các khoản đến hạn cộng dồn.`
    : "Chưa có khoản phải trả.";
  document.querySelector("#upcoming-preview").innerHTML = pendingPayables.length
    ? renderPayableGroups(pendingPayables.slice(0, 3), false)
    : emptyMessage("Chưa có khoản nào cần trả.");

  const pendingReceivables = state.receivables.filter(item => item.status === "pending").sort((a, b) => a.date.localeCompare(b.date));
  const receivableAllLink = document.querySelector("#receivable-all-link");
  receivableAllLink.hidden = pendingReceivables.length === 0;
  receivableAllLink.textContent = `Xem tất cả (${pendingReceivables.length}) →`;
  document.querySelector("#receivable-preview").innerHTML = pendingReceivables.length
    ? pendingReceivables.slice(0, 2).map(item => obligationRow(item, "receivable")).join("")
    : emptyMessage("Chưa có khoản người khác hẹn trả.");

  const recent = [...state.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).slice(0, 5);
  document.querySelector("#recent-transactions").innerHTML = recent.length
    ? recent.map(item => transactionRow(item)).join("")
    : emptyMessage("Chưa có giao dịch nào. Bắt đầu bằng cách ghi lại khoản thu hoặc chi đầu tiên.");
  renderWeeklyChart();
}

function getSnapshotPerformance(snapshot, previous) {
  if (!previous) return null;
  const days = Math.max(1, daysBetween(previous.date, snapshot.date));
  const change = snapshot.total - previous.total;
  const target = Number(snapshot.dailyGoal) * days;
  return { days, change, target, difference: change - target };
}

function renderDailyBalanceGoal() {
  const form = document.querySelector("#daily-goal-form");
  form.elements.dailyGoal.value = state.dailyBalanceGoal;
  const latest = getLatestBalanceSnapshot();
  const status = document.querySelector("#daily-goal-status");
  if (!latest) {
    status.innerHTML = `<strong>Chưa có số dư được lưu</strong><span>Hãy cập nhật số dư cuối ngày để bắt đầu theo dõi tiến độ.</span>`;
    return;
  }
  if (latest.date !== today) {
    status.innerHTML = `<strong>Chưa cập nhật số dư hôm nay</strong><span>Lần lưu gần nhất ${dateLabel(latest.date)} · tổng ${money(latest.total)}.</span>`;
    return;
  }
  const previous = getLatestBalanceSnapshot(today);
  const performance = getSnapshotPerformance(latest, previous);
  if (!performance) {
    status.innerHTML = `<strong>Đã lưu ${money(latest.total)} hôm nay</strong><span>Cần số dư của một ngày trước đó để so sánh tiến độ.</span>`;
    return;
  }
  const changeLabel = `${performance.change >= 0 ? "+" : "−"}${money(Math.abs(performance.change))}`;
  if (performance.target === 0) {
    status.innerHTML = `<strong>Biến động số dư: ${changeLabel}</strong><span>So với ${dateLabel(previous.date)} · chưa đặt mục tiêu/ngày.</span>`;
    return;
  }
  const achieved = performance.difference >= 0;
  const differenceLabel = `${performance.difference >= 0 ? "+" : "−"}${money(Math.abs(performance.difference))}`;
  status.innerHTML = `<strong class="${achieved ? "goal-achieved" : "goal-missed"}">${achieved ? "Đạt mục tiêu" : "Chưa đạt mục tiêu"} · ${achieved ? "dư" : "thiếu"} ${differenceLabel}</strong>
    <span>Biến động ${changeLabel} trong ${performance.days} ngày · mục tiêu ${money(performance.target)}/${performance.days} ngày, so với ${dateLabel(previous.date)}.</span>`;
}

function renderWeeklyBalanceSummary() {
  const start = shiftDate(today, -6);
  const current = state.balanceSnapshots
    .filter(item => item.date >= start && item.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-1)[0];
  if (!current) {
    return `<div class="weekly-balance-summary"><strong>Biến động số dư 7 ngày</strong><span>Chưa có lần cập nhật số dư trong 7 ngày gần nhất.</span></div>`;
  }
  const previous = getLatestBalanceSnapshot(start);
  if (!previous) {
    return `<div class="weekly-balance-summary"><strong>Biến động số dư 7 ngày</strong><span>Đã lưu ${money(current.total)} ngày ${dateLabel(current.date)}; chưa có số dư trước khoảng này để so sánh.</span></div>`;
  }
  const difference = current.total - previous.total;
  return `<div class="weekly-balance-summary ${difference < 0 ? "negative" : ""}">
    <strong>Biến động số dư 7 ngày</strong>
    <span>${difference >= 0 ? "+" : "−"}${money(Math.abs(difference))} · từ ${money(previous.total)} (${dateLabel(previous.date)}) đến ${money(current.total)} (${dateLabel(current.date)}).</span>
  </div>`;
}

function openProjectedBreakdown() {
  const balances = getAccountBalances();
  const currentTotal = Object.values(balances).reduce((sum, amount) => sum + amount, 0);
  const receivables = getPendingReceivables().sort((a, b) => a.date.localeCompare(b.date));
  const receivablesTotal = receivables.reduce((sum, item) => sum + Number(item.amount), 0);
  const receivableRows = receivables.length
    ? receivables.map(item => `<div class="breakdown-row">
        <span class="breakdown-label"><strong>${escapeHtml(item.title)}</strong><small>Dự kiến ${dateLabel(item.date)}</small></span>
        <strong class="item-amount income">+${money(item.amount)}</strong>
      </div>`).join("")
    : emptyMessage("Chưa có khoản sẽ thu nào được tính vào tổng này.");

  document.querySelector("#projected-breakdown-content").innerHTML = `
    <section class="breakdown-section">
      <h3>Tiền hiện có trong ví</h3>
      ${ACCOUNTS.map(account => `<div class="breakdown-row"><span>${escapeHtml(account.name)}</span><strong>${money(balances[account.id])}</strong></div>`).join("")}
      <div class="breakdown-row breakdown-total"><span>Tổng hiện có</span><strong>${money(currentTotal)}</strong></div>
    </section>
    <section class="breakdown-section">
      <h3>Khoản sẽ thu</h3>
      <p class="muted">Chỉ tính khoản chưa nhận, dự kiến từ hôm nay trở đi.</p>
      ${receivableRows}
      <div class="breakdown-row breakdown-total"><span>Tổng dự kiến thu</span><strong>${money(receivablesTotal)}</strong></div>
    </section>
    <div class="breakdown-grand-total"><span>Tổng sẽ có</span><strong>${money(currentTotal + receivablesTotal)}</strong></div>`;
  document.querySelector("#projected-dialog").showModal();
}

function renderWeeklyChart() {
  const amounts = [];
  for (let offset = 6; offset >= 0; offset--) {
    const date = shiftDate(today, -offset);
    amounts.push({
      date,
      income: sumTransactions(state.transactions, "income", date, date),
      expense: sumTransactions(state.transactions, "expense", date, date)
    });
  }
  const max = Math.max(1, ...amounts.flatMap(item => [item.income, item.expense]));
  document.querySelector("#weekly-chart").innerHTML = amounts.map(item => {
    const incomeHeight = item.income ? Math.max(3, item.income / max * 100) : 2;
    const expenseHeight = item.expense ? Math.max(3, item.expense / max * 100) : 2;
    const label = item.date === today ? "Hôm nay" : new Intl.DateTimeFormat("vi-VN", { weekday: "short" }).format(parseDate(item.date)).replace(".", "");
    return `<div class="chart-day" title="${escapeHtml(dateLabel(item.date))}: thu ${money(item.income)}, chi ${money(item.expense)}">
      <div class="bars"><span class="bar income-bar" style="height:${incomeHeight}%"></span><span class="bar expense-bar" style="height:${expenseHeight}%"></span></div>
      <span class="chart-label ${item.date === today ? "today" : ""}">${escapeHtml(label)}</span>
    </div>`;
  }).join("");

  const weeklyIncome = amounts.reduce((sum, item) => sum + item.income, 0);
  const weeklyExpense = amounts.reduce((sum, item) => sum + item.expense, 0);
  const averageDailyNet = Math.round((weeklyIncome - weeklyExpense) / amounts.length);
  document.querySelector("#weekly-summary").innerHTML = `
    <div class="weekly-summary-heading">
      <strong>Tổng kết 7 ngày</strong>
      <span>Thu ròng giao dịch TB: <strong>${money(averageDailyNet)}/ngày</strong></span>
    </div>
    <div class="weekly-summary-metrics">
      <div><span>Thu</span><strong>${money(weeklyIncome)}</strong></div>
      <div><span>Chi</span><strong>${money(weeklyExpense)}</strong></div>
      <div><span>Thu ròng</span><strong>${money(weeklyIncome - weeklyExpense)}</strong></div>
    </div>
    <p class="weekly-flow-note">Thu/chi là số liệu báo cáo riêng, không làm thay đổi số dư ví.</p>
    ${renderWeeklyBalanceSummary()}`;
  renderForecastHistory();
}

function renderForecastHistory() {
  const container = document.querySelector("#forecast-history");
  const snapshots = [...state.forecastSnapshots].sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  renderForecastHistoryPreview(snapshots);
  if (snapshots.length === 0) {
    container.innerHTML = `<div class="forecast-history-empty">
      <strong>Chưa có lần lưu dự đoán nào</strong>
      <span>Thêm khoản phải trả, cập nhật số dư rồi bấm “Lưu dự đoán hôm nay” để lưu mốc so sánh.</span>
    </div>`;
    return;
  }

  const availableMonths = [...new Set(snapshots.map(snapshot => monthKey(snapshot.date)))].sort();
  if (!activeForecastMonth) {
    activeForecastMonth = availableMonths.includes(monthKey(today)) ? monthKey(today) : availableMonths[availableMonths.length - 1];
  }
  const monthSnapshots = snapshots.filter(snapshot => monthKey(snapshot.date) === activeForecastMonth);
  const monthPicker = `<label class="forecast-history-select"><span class="sr-only">Chọn tháng xem dự đoán</span><input id="forecast-history-month" type="month" value="${activeForecastMonth}"></label>`;
  if (monthSnapshots.length === 0) {
    container.innerHTML = `
      <div class="forecast-history-heading">
        <div><strong>Tiến độ dự đoán</strong><span>Đang xem ${monthLabel(activeForecastMonth)}</span></div>
        <div class="forecast-history-actions">${monthPicker}</div>
      </div>
      <div class="forecast-history-empty">
        <strong>Chưa có lần lưu trong ${monthLabel(activeForecastMonth)}</strong>
        <span>Lưu dự đoán sau khi cập nhật số dư để bắt đầu theo dõi tháng này.</span>
      </div>`;
    return;
  }

  const pending = state.payables.filter(item => item.status === "pending").sort((a, b) => a.date.localeCompare(b.date));
  const allSavedDueDates = [...new Set(monthSnapshots.flatMap(snapshot => snapshot.entries.map(entry => entry.dueDate)))].sort();
  const deficitDueDates = [...new Set(monthSnapshots.flatMap(snapshot => snapshot.entries
    .filter(entry => entry.currentShortfall > 0 || entry.expectedShortfall > 0)
    .map(entry => entry.dueDate)))].sort();
  const savedDueDates = deficitDueDates.length ? deficitDueDates : allSavedDueDates;
  const nearestSavedDate = pending.find(item => savedDueDates.includes(item.date))?.date;
  const focusDueDate = savedDueDates.includes(activeForecastDueDate)
    ? activeForecastDueDate
    : nearestSavedDate || savedDueDates[0];
  activeForecastDueDate = focusDueDate;
  const series = monthSnapshots
    .map(snapshot => ({ snapshot, entry: snapshot.entries.find(item => item.dueDate === focusDueDate) }))
    .filter(item => item.entry)
    .reverse();
  if (series.length === 0) {
    container.innerHTML = `<div class="forecast-history-empty">
      <strong>Chưa có lần lưu cho hạn ${dateLabel(focusDueDate)}</strong>
      <span>Chưa có dữ liệu lưu cho mốc này trong tháng đã chọn.</span>
    </div>`;
    return;
  }

  const latest = series[0];
  const previous = series.slice(1).find(item => item.entry.dueDate === latest.entry.dueDate);
  let trend = "Đây là lần lưu đầu tiên cho mốc này.";
  if (previous) {
    const currentChange = latest.entry.currentDaily - previous.entry.currentDaily;
    const expectedChange = latest.entry.expectedDaily - previous.entry.expectedDaily;
    const describeChange = change => change === 0
      ? "không đổi"
      : `${change < 0 ? "giảm" : "tăng"} ${money(Math.abs(change))}/ngày`;
    trend = `So với lần lưu trước: với tiền đang có ${describeChange(currentChange)}; nếu thu khoản đã hẹn ${describeChange(expectedChange)}.`;
  }
  container.innerHTML = `
    <div class="forecast-history-heading">
      <div><strong>Tiến độ dự đoán</strong><span>${monthLabel(activeForecastMonth)} · hạn ${dateLabel(focusDueDate)}</span></div>
      <div class="forecast-history-actions">
        ${monthPicker}
        <label class="forecast-history-select"><span class="sr-only">Chọn mốc thiếu tiền xem lịch sử</span><select id="forecast-history-due-date">${savedDueDates.map(dueDate =>
          `<option value="${dueDate}" ${dueDate === focusDueDate ? "selected" : ""}>${dateLabel(dueDate)}</option>`
        ).join("")}</select></label>
      </div>
    </div>
    <p class="forecast-history-explanation">Mỗi lần lưu giữ cả mục tiêu với tiền đang có và mục tiêu nếu thu được các khoản đã hẹn. Danh sách ưu tiên các mốc từng bị thiếu tiền.</p>
    <p class="forecast-history-trend">${escapeHtml(trend)}</p>
    <div class="forecast-history-list">${series.map(({ snapshot, entry }, index) => {
      const savedTime = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" }).format(new Date(snapshot.savedAt));
      const currentDailyChange = index < series.length - 1
        ? entry.currentDaily - series[index + 1].entry.currentDaily
        : null;
      const expectedDailyChange = index < series.length - 1
        ? entry.expectedDaily - series[index + 1].entry.expectedDaily
        : null;
      const changeLabel = change => change === null
        ? "Lần đầu"
        : change === 0 ? "Không đổi" : `${change < 0 ? "↓" : "↑"} ${money(Math.abs(change))}/ngày`;
      const changeClass = change => change < 0 ? "improved" : change > 0 ? "worsened" : "";
      return `<div class="forecast-history-row">
        <div class="forecast-history-row-heading">
          <div class="forecast-history-date"><strong>${dateLabel(snapshot.date)}</strong><span>${savedTime} · còn ${savedWorkdaysLabel(entry)}</span></div>
          <span class="forecast-history-balance">Có ${money(snapshot.currentTotal)}</span>
        </div>
        <div class="forecast-history-scenarios">
          <div class="forecast-history-scenario">
            <div><span>Với tiền đang có</span><span class="forecast-history-change ${changeClass(currentDailyChange)}">${changeLabel(currentDailyChange)}</span></div>
            <strong>${money(entry.currentDaily)}/ngày</strong>
            <small>Còn thiếu ${money(entry.currentShortfall)}</small>
          </div>
          <div class="forecast-history-scenario expected-scenario">
            <div><span>Nếu thu khoản đã hẹn</span><span class="forecast-history-change ${changeClass(expectedDailyChange)}">${changeLabel(expectedDailyChange)}</span></div>
            <strong>${money(entry.expectedDaily)}/ngày</strong>
            <small>Còn thiếu ${money(entry.expectedShortfall)}</small>
          </div>
        </div>
      </div>`;
    }).join("")}</div>`;
}

function renderForecastHistoryPreview(snapshots) {
  const container = document.querySelector("#forecast-history-preview");
  if (snapshots.length === 0) {
    container.innerHTML = `<div class="forecast-preview-card">
      <strong>Theo dõi mục tiêu trả nợ</strong>
      <span>Lưu dự đoán mỗi ngày trong mục Kế hoạch để nhớ số cần dành ra.</span>
      <button class="small-link" data-show-forecast-history>Mở lịch sử dự đoán →</button>
    </div>`;
    return;
  }
  const latest = snapshots[snapshots.length - 1];
  const entry = latest.entries.find(item => item.currentShortfall > 0 || item.expectedShortfall > 0) || latest.entries[0];
  container.innerHTML = `<div class="forecast-preview-card">
    <div><strong>Dự đoán đã lưu gần nhất</strong><span>${dateLabel(latest.date)} · hạn ${dateLabel(entry.dueDate)}</span></div>
    <div class="forecast-preview-values">
      <span>Với tiền đang có <strong>${money(entry.currentDaily)}/ngày</strong></span>
      <span>Nếu thu khoản đã hẹn <strong>${money(entry.expectedDaily)}/ngày</strong></span>
    </div>
    <button class="small-link" data-show-forecast-history>Xem lịch sử theo tháng →</button>
  </div>`;
}

function saveForecastSnapshot() {
  const pendingPayables = state.payables.filter(item => item.status === "pending").sort((a, b) => a.date.localeCompare(b.date));
  if (pendingPayables.length === 0) {
    showToast("Chưa có khoản phải trả nào để lưu dự đoán.");
    return;
  }
  const currentTotal = getCurrentTotal();
  const dueDates = [...new Set(pendingPayables.map(item => item.date))];
  const entries = dueDates.map(dueDate => {
    const analysis = getPayableAnalysis(pendingPayables.find(item => item.date === dueDate));
    return {
      dueDate,
      payableTotal: analysis.cumulativePayableTotal,
      payableCount: analysis.cumulativePayableCount,
      expectedReceivables: analysis.expectedTotal - analysis.currentTotal,
      currentShortfall: analysis.currentShortfall,
      expectedShortfall: analysis.expectedShortfall,
      currentDaily: analysis.currentDaily,
      expectedDaily: analysis.expectedDaily,
      daysUntilDue: analysis.daysUntilDue,
      workdaysUntilDue: analysis.workdaysUntilDue
    };
  });
  const nearestShortfall = entries.find(entry => entry.currentShortfall > 0 || entry.expectedShortfall > 0);
  activeForecastDueDate = (nearestShortfall || entries[0]).dueDate;
  activeForecastMonth = monthKey(today);
  const snapshot = { id: createId(), date: today, savedAt: new Date().toISOString(), currentTotal, entries };
  const previous = state.forecastSnapshots;
  state.forecastSnapshots = [...previous, snapshot];
  if (!saveState()) {
    state.forecastSnapshots = previous;
    return;
  }
  renderAll();
  showToast(`Đã lưu dự đoán · hiện có ${money(currentTotal)}.`);
}

function saveRestDay(form) {
  const date = form.elements.date.value;
  const error = document.querySelector("#rest-day-error");
  if (!isValidDateString(date) || date < today) {
    error.textContent = "Hãy chọn hôm nay hoặc một ngày nghỉ trong tương lai.";
    return;
  }
  if (state.restDays.includes(date)) {
    error.textContent = "Ngày này đã có trong danh sách nghỉ.";
    return;
  }
  const previous = state.restDays;
  state.restDays = [...previous, date].sort();
  if (!saveState()) {
    state.restDays = previous;
    return;
  }
  error.textContent = "";
  form.reset();
  renderAll();
  showToast(`Đã thêm ngày nghỉ ${dateLabel(date)}; dự đoán khoản phải trả đã cập nhật.`);
}

function removeRestDay(date) {
  const previous = state.restDays;
  state.restDays = previous.filter(restDay => restDay !== date);
  if (state.restDays.length === previous.length) return;
  if (!saveState()) {
    state.restDays = previous;
    return;
  }
  renderAll();
  showToast(`Đã xóa ngày nghỉ ${dateLabel(date)}.`);
}

function renderActivity() {
  const selectedMonth = document.querySelector("#activity-month").value || monthKey(today);
  const matching = state.transactions.filter(item => {
    const matchesType = activeFilter === "all" || (activeFilter === "other"
      ? ["transfer", "adjustment"].includes(item.type)
      : item.type === activeFilter);
    return monthKey(item.date) === selectedMonth && matchesType;
  }).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  if (!matching.length) {
    document.querySelector("#all-transactions").innerHTML = emptyMessage("Không có giao dịch nào trong khoảng thời gian này.");
    return;
  }
  let lastDate = "";
  document.querySelector("#all-transactions").innerHTML = matching.map(item => {
    const group = item.date !== lastDate ? `<div class="transaction-date-group">${escapeHtml(dayLabel(item.date))}</div>` : "";
    lastDate = item.date;
    const actions = `<button class="row-action" data-edit-transaction="${escapeHtml(item.id)}">Sửa</button><button class="row-action danger" data-delete-transaction="${escapeHtml(item.id)}">Xóa</button>`;
    return `${group}${transactionRow(item, actions)}`;
  }).join("");
}

function renderBalanceHistory() {
  const allHistory = [...state.balanceSnapshots].sort((a, b) => a.date.localeCompare(b.date));
  if (!activeBalanceHistoryMonth) {
    const availableMonths = [...new Set(allHistory.map(item => monthKey(item.date)))].sort();
    activeBalanceHistoryMonth = availableMonths.includes(monthKey(today))
      ? monthKey(today)
      : availableMonths[availableMonths.length - 1] || monthKey(today);
  }
  document.querySelector("#balance-history-month").value = activeBalanceHistoryMonth;
  const history = allHistory
    .filter(item => monthKey(item.date) === activeBalanceHistoryMonth)
    .sort((a, b) => b.date.localeCompare(a.date));
  const prior = allHistory.filter(item => item.date < monthStart(activeBalanceHistoryMonth)).slice(-1)[0];
  const latest = history[0];
  const monthChange = latest && prior ? latest.total - prior.total : null;
  const summary = latest
    ? `<div class="balance-month-summary"><span>${monthLabel(activeBalanceHistoryMonth)} · số dư cuối kỳ <strong>${money(latest.total)}</strong></span>
       <strong class="${monthChange !== null && monthChange < 0 ? "goal-missed" : "goal-achieved"}">${monthChange === null ? "Chưa đủ dữ liệu so sánh" : `Biến động ${monthChange >= 0 ? "+" : "−"}${money(Math.abs(monthChange))} so với ${dateLabel(prior.date)}`}</strong></div>`
    : "";
  document.querySelector("#balance-history").innerHTML = history.length
    ? `${summary}${history.map(item => {
      const savedTime = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" }).format(new Date(item.savedAt));
      const previous = getLatestBalanceSnapshot(item.date);
      const performance = getSnapshotPerformance(item, previous);
      const walletBalances = ACCOUNTS.map(account =>
        `<span>${escapeHtml(account.name)} <strong>${money(item.balances[account.id])}</strong></span>`
      ).join("");
      const goalLabel = !performance || performance.target === 0
        ? performance ? `Biến động ${performance.change >= 0 ? "+" : "−"}${money(Math.abs(performance.change))} · chưa đặt mục tiêu` : "Lần lưu đầu tiên"
        : `${performance.difference >= 0 ? "Đạt" : "Chưa đạt"} · ${performance.difference >= 0 ? "dư" : "thiếu"} ${money(Math.abs(performance.difference))} so với mục tiêu`;
      return `<div class="balance-history-row">
        <div class="balance-history-meta"><strong>${dateLabel(item.date)} · ${savedTime}</strong><span>${escapeHtml(item.note || "")}</span></div>
        <strong class="balance-history-total">${money(item.total)}</strong>
        <div class="balance-history-performance">${escapeHtml(goalLabel)}</div>
        <div class="balance-history-wallet-balances">${walletBalances}</div>
      </div>`;
    }).join("")}`
    : emptyMessage(`Chưa có số dư nào được lưu trong ${monthLabel(activeBalanceHistoryMonth)}.`);
}

function monthTotals(key, dayLimit) {
  const start = monthStart(key);
  const end = dayLimit
    ? localDateString(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Math.min(dayLimit, Number(monthEnd(key).slice(8, 10)))))
    : key === monthKey(today) ? today : monthEnd(key);
  const income = sumTransactions(state.transactions, "income", start, end);
  const expense = sumTransactions(state.transactions, "expense", start, end);
  return { income, expense, net: income - expense };
}

function renderReports() {
  const selected = document.querySelector("#report-month").value || monthKey(today);
  const isCurrentMonth = selected === monthKey(today);
  const dayLimit = isCurrentMonth ? Number(today.slice(8, 10)) : undefined;
  const current = monthTotals(selected, dayLimit);
  const previous = monthTotals(previousMonthKey(selected), dayLimit);
  document.querySelector("#report-income").textContent = money(current.income);
  document.querySelector("#report-expense").textContent = money(current.expense);
  document.querySelector("#report-net").textContent = money(current.net);
  document.querySelector("#report-period-label").textContent = isCurrentMonth
    ? `Tính đến ngày ${dateLabel(today)}: so với cùng kỳ tháng trước`
    : `Tháng ${selected.slice(5, 7)}/${selected.slice(0, 4)} so với tháng trước`;
  document.querySelector("#report-income-change").textContent = comparisonText(current.income, previous.income);
  document.querySelector("#report-expense-change").textContent = comparisonText(current.expense, previous.expense);
  document.querySelector("#report-net-change").textContent = comparisonText(current.net, previous.net);
  const compare = [
    ["Khoản thu", current.income, previous.income],
    ["Khoản chi", current.expense, previous.expense],
    ["Thu ròng", current.net, previous.net]
  ];
  document.querySelector("#month-comparison").innerHTML = compare.map(([label, amount, old]) =>
    `<div class="comparison-item"><span>${label}</span><strong>${money(amount)}</strong><small>${comparisonText(amount, old)} (${money(old)} tháng trước)</small></div>`
  ).join("");
  renderDailyComparison();
  renderCategoryReports();
}

function renderCategoryReports() {
  const selected = document.querySelector("#category-report-date").value || today;
  let start = selected;
  let end = selected;
  let periodLabel = dateLabel(selected);
  if (activeCategoryPeriod === "week") {
    const weekday = parseDate(selected).getDay();
    start = shiftDate(selected, -((weekday + 6) % 7));
    end = shiftDate(start, 6);
    periodLabel = `${dateLabel(start)} – ${dateLabel(end)}`;
  } else if (activeCategoryPeriod === "month") {
    const key = monthKey(selected);
    start = monthStart(key);
    end = key === monthKey(today) ? today : monthEnd(key);
    periodLabel = monthLabel(key);
  }
  document.querySelector("#category-report-period").textContent = periodLabel;
  const render = (type, containerId, emptyLabel, categoryFillClass = "") => {
    const totals = new Map();
    state.transactions.forEach(item => {
      if (item.type !== type || item.date < start || item.date > end) return;
      totals.set(item.category || "Khác", (totals.get(item.category || "Khác") || 0) + Number(item.amount));
    });
    const entries = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, [, amount]) => sum + amount, 0);
    document.querySelector(containerId).innerHTML = entries.length
      ? entries.map(([name, amount]) => `<div class="category-line"><span class="category-name">${escapeHtml(name)}</span><span class="category-track"><span class="category-fill ${categoryFillClass}" style="display:block;width:${Math.max(1, amount / total * 100)}%"></span></span><strong class="category-value">${money(amount)}</strong></div>`).join("")
      : emptyMessage(emptyLabel);
  };
  render("expense", "#category-report", "Chưa có khoản chi nào trong khoảng này.");
  render("income", "#income-category-report", "Chưa có khoản thu nào trong khoảng này.", "income-category-fill");
}

function getComparedDate(value) {
  if (activeDayOffset !== "month") return shiftDate(value, -Number(activeDayOffset));
  const date = parseDate(value);
  const previous = new Date(date.getFullYear(), date.getMonth() - 1, 1);
  const lastDay = new Date(previous.getFullYear(), previous.getMonth() + 1, 0).getDate();
  previous.setDate(Math.min(date.getDate(), lastDay));
  return localDateString(previous);
}

function renderDailyComparison() {
  const selected = document.querySelector("#comparison-date").value || today;
  const compared = getComparedDate(selected);
  const totals = value => ({
    income: sumTransactions(state.transactions, "income", value, value),
    expense: sumTransactions(state.transactions, "expense", value, value)
  });
  const current = totals(selected);
  const previous = totals(compared);
  const currentNet = current.income - current.expense;
  const previousNet = previous.income - previous.expense;
  const difference = currentNet - previousNet;
  const differenceText = difference === 0
    ? `Thu ròng không đổi so với ${dateLabel(compared)}.`
    : `Thu ròng ${difference > 0 ? "tăng" : "giảm"} ${money(Math.abs(difference))} so với ${dateLabel(compared)}.`;
  const card = (date, amount) => `<div class="daily-card">
    <p class="daily-card-title">${escapeHtml(dayLabel(date))}</p>
    <div class="daily-metric"><span>Thu</span><strong>${money(amount.income)}</strong></div>
    <div class="daily-metric"><span>Chi</span><strong>${money(amount.expense)}</strong></div>
    <div class="daily-metric"><span>Thu ròng</span><strong>${money(amount.income - amount.expense)}</strong></div>
  </div>`;
  document.querySelector("#daily-comparison").innerHTML =
    `${card(selected, current)}${card(compared, previous)}<div class="daily-difference ${difference < 0 ? "negative" : ""}">${escapeHtml(differenceText)}</div>`;
}

function comparisonText(current, previous) {
  const difference = current - previous;
  if (difference === 0) return "Không đổi so với tháng trước";
  return `${difference > 0 ? "Tăng" : "Giảm"} ${money(Math.abs(difference))} so với tháng trước`;
}

function renderPlans() {
  renderRestDays();
  const pendingPayables = state.payables.filter(item => item.status === "pending");
  const pendingReceivables = state.receivables.filter(item => item.status === "pending");
  const payableTotal = pendingPayables.reduce((sum, item) => sum + Number(item.amount), 0);
  const receivableTotal = getPendingReceivables().reduce((sum, item) => sum + Number(item.amount), 0);
  document.querySelector("#payable-total").textContent = money(payableTotal);
  document.querySelector("#receivable-total").textContent = money(receivableTotal);
  document.querySelector("#planned-total").textContent = money(getCurrentTotal() + receivableTotal);
  document.querySelector("#all-payables").innerHTML = pendingPayables.length
    ? renderPayableGroups(pendingPayables)
    : emptyMessage("Chưa có khoản phải trả nào.");
  document.querySelector("#all-receivables").innerHTML = pendingReceivables.length
    ? pendingReceivables.sort((a, b) => a.date.localeCompare(b.date)).map(item => obligationRow(item, "receivable")).join("")
    : emptyMessage("Chưa có khoản người khác còn nợ.");
  const completed = [
    ...state.payables.filter(item => item.status === "paid").map(item => ({ ...item, kind: "payable" })),
    ...state.receivables.filter(item => item.status === "collected").map(item => ({ ...item, kind: "receivable" }))
  ].sort((a, b) => (b.completedAt || b.date).localeCompare(a.completedAt || a.date));
  document.querySelector("#completed-items").innerHTML = completed.length
    ? completed.map(item => obligationRow(item, item.kind, true)).join("")
    : emptyMessage("Các khoản đã trả hoặc đã thu sẽ xuất hiện ở đây.");
}

function renderRestDays() {
  const container = document.querySelector("#rest-day-list");
  const restDays = [...state.restDays].sort();
  container.innerHTML = restDays.length
    ? restDays.map(date => `<div class="rest-day-row">
        <span>${dateLabel(date)}${date < today ? " · Đã qua" : ""}</span>
        <button class="row-action danger" data-remove-rest-day="${date}" aria-label="Xóa ngày nghỉ ${dateLabel(date)}">Xóa</button>
      </div>`).join("")
    : emptyMessage("Chưa đánh dấu ngày nghỉ; dự đoán tạm tính tất cả ngày còn lại là ngày có thể chạy.");
}

function renderAll() {
  renderOverview();
  renderActivity();
  renderBalanceHistory();
  renderPlans();
  renderReports();
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2600);
}

function showView(name) {
  document.querySelectorAll(".page-view").forEach(view => view.classList.toggle("active", view.id === `view-${name}`));
  document.querySelectorAll("[data-nav]").forEach(button => button.classList.toggle("active", button.dataset.nav === name));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function fillAccountSelect(select, selected) {
  select.innerHTML = ACCOUNTS.map(account => `<option value="${account.id}">${escapeHtml(account.name)}</option>`).join("");
  if (selected && ACCOUNTS.some(account => account.id === selected)) select.value = selected;
}

function fillCategories(select, type, current) {
  const categories = CATEGORIES[type] || [];
  select.innerHTML = categories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  if (current && categories.includes(current)) select.value = current;
}

function setTransactionType(form, type) {
  form.elements.type.value = type;
  form.querySelectorAll(".type-button").forEach(button => button.classList.toggle("active", button.dataset.type === type));
  const transfer = type === "transfer";
  document.querySelector("#transaction-account-fields").hidden = transfer;
  document.querySelector("#transfer-account-fields").hidden = !transfer;
  document.querySelector("#transaction-category-label").hidden = type === "adjustment";
  const amountInput = form.elements.amount;
  if (type === "adjustment") {
    amountInput.removeAttribute("min");
    amountInput.placeholder = "Số âm để trừ, dương để cộng";
  } else {
    amountInput.min = "1";
    amountInput.placeholder = "0";
  }
  if (type === "income" || type === "expense") fillCategories(form.elements.category, type);
}

function setPlanKind(form, kind) {
  form.elements.kind.value = kind;
  form.querySelectorAll(".type-button").forEach(button => button.classList.toggle("active", button.dataset.kind === kind));
  document.querySelector("#plan-dialog-title").textContent = kind === "receivable" ? "Thêm khoản sẽ thu" : "Thêm khoản phải trả";
}

function openTransaction(item = null) {
  const form = document.querySelector("#transaction-form");
  form.reset();
  form.dataset.editId = item ? item.id : "";
  document.querySelector("#transaction-dialog-title").textContent = item ? "Sửa giao dịch" : "Thêm giao dịch";
  form.elements.date.value = item ? item.date : today;
  form.elements.amount.value = item ? item.amount : "";
  form.elements.note.value = item ? item.note || "" : "";
  fillAccountSelect(form.elements.accountId, item?.accountId || "cash");
  fillAccountSelect(form.elements.fromAccountId, item?.fromAccountId || "cash");
  fillAccountSelect(form.elements.toAccountId, item?.toAccountId || "momo");
  setTransactionType(form, item ? item.type : "expense");
  if (item && (item.type === "income" || item.type === "expense")) fillCategories(form.elements.category, item.type, item.category);
  document.querySelector("#transaction-error").textContent = "";
  document.querySelector("#transaction-dialog").showModal();
}

function openObligation(kind = "payable", item = null) {
  const form = document.querySelector("#plan-form");
  form.reset();
  form.dataset.editId = item ? item.id : "";
  form.elements.title.value = item ? item.title : "";
  form.elements.amount.value = item ? item.amount : "";
  form.elements.date.value = item ? item.date : today;
  const recurringInstance = Boolean(item?.seriesId);
  form.elements.recurrence.value = "none";
  form.elements.repeatUntil.value = "";
  document.querySelector("#recurrence-fields").hidden = recurringInstance;
  document.querySelector("#recurrence-end-wrap").hidden = true;
  document.querySelector("#recurring-edit-note").hidden = !recurringInstance;
  form.querySelectorAll(".type-button").forEach(button => { button.disabled = recurringInstance; });
  setPlanKind(form, item ? (state.receivables.includes(item) ? "receivable" : "payable") : kind);
  document.querySelector("#plan-error").textContent = "";
  document.querySelector("#plan-dialog").showModal();
}

function openBalance() {
  const form = document.querySelector("#balance-form");
  const balances = getAccountBalances();
  ACCOUNTS.forEach(account => {
    form.elements[account.id].value = balances[account.id];
  });
  form.elements.note.value = "";
  document.querySelector("#balance-error").textContent = "";
  document.querySelector("#balance-dialog").showModal();
}

function setCollectionValue(target, collection, value) {
  const previous = state[collection];
  state[collection] = value;
  if (!saveState()) {
    state[collection] = previous;
    return false;
  }
  return true;
}

function saveTransaction(form) {
  const type = form.elements.type.value;
  const amount = Number(form.elements.amount.value);
  const date = form.elements.date.value;
  const note = form.elements.note.value.trim();
  if (!Number.isSafeInteger(amount) || (type === "adjustment" ? amount === 0 : amount <= 0)) {
    document.querySelector("#transaction-error").textContent = type === "adjustment"
      ? "Nhập số điều chỉnh nguyên khác 0; số âm để trừ, số dương để cộng."
      : "Vui lòng nhập số tiền nguyên lớn hơn 0.";
    return;
  }
  if (!isValidDateString(date) || date > today) {
    document.querySelector("#transaction-error").textContent = "Ngày giao dịch phải hợp lệ và không ở tương lai.";
    return;
  }
  if (type === "adjustment" && !note) {
    document.querySelector("#transaction-error").textContent = "Vui lòng ghi lý do điều chỉnh để dễ tra cứu.";
    return;
  }
  const item = {
    id: form.dataset.editId || createId(),
    type,
    amount,
    date,
    note
  };
  if (type === "transfer") {
    item.fromAccountId = form.elements.fromAccountId.value;
    item.toAccountId = form.elements.toAccountId.value;
    if (item.fromAccountId === item.toAccountId) {
      document.querySelector("#transaction-error").textContent = "Chọn hai ví khác nhau để chuyển tiền.";
      return;
    }
  } else {
    item.accountId = form.elements.accountId.value;
    if (type === "income" || type === "expense") item.category = form.elements.category.value;
    if (type === "adjustment") item.category = "Điều chỉnh";
  }
  const previous = state.transactions;
  state.transactions = form.dataset.editId
    ? state.transactions.map(old => old.id === item.id ? item : old)
    : [...state.transactions, item];
  if (!saveState()) {
    state.transactions = previous;
    return;
  }
  document.querySelector("#transaction-dialog").close();
  renderAll();
  showToast(form.dataset.editId ? "Đã cập nhật giao dịch." : "Đã lưu giao dịch.");
}

function saveObligation(form) {
  const kind = form.elements.kind.value;
  const collection = kind === "receivable" ? "receivables" : "payables";
  const editId = form.dataset.editId;
  const original = editId ? state[collection].find(item => item.id === editId) : null;
  const amount = Number(form.elements.amount.value);
  const date = form.elements.date.value;
  const title = form.elements.title.value.trim();
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    document.querySelector("#plan-error").textContent = "Vui lòng nhập số tiền nguyên lớn hơn 0.";
    return;
  }
  if (!isValidDateString(date) || !title) {
    document.querySelector("#plan-error").textContent = "Vui lòng nhập tên khoản và ngày hợp lệ.";
    return;
  }
  if (original?.seriesId) {
    const previous = state[collection];
    state[collection] = state[collection].map(item => item.id === editId
      ? { ...item, title, amount, date, status: "pending", lastAskedDate: undefined }
      : item);
    if (!saveState()) {
      state[collection] = previous;
      return;
    }
    document.querySelector("#plan-dialog").close();
    renderAll();
    showToast("Đã sửa riêng kỳ lặp này.");
    return;
  }

  const frequency = form.elements.recurrence.value;
  if (frequency !== "none") {
    const endDate = form.elements.repeatUntil.value || null;
    if (!["daily", "weekly", "monthly", "yearly"].includes(frequency)) {
      document.querySelector("#plan-error").textContent = "Vui lòng chọn chu kỳ lặp hợp lệ.";
      return;
    }
    if (date < today) {
      document.querySelector("#plan-error").textContent = "Ngày bắt đầu lặp phải từ hôm nay trở đi.";
      return;
    }
    if (endDate && (!isValidDateString(endDate) || endDate < date)) {
      document.querySelector("#plan-error").textContent = "Ngày kết thúc lặp phải bằng hoặc sau ngày bắt đầu.";
      return;
    }
    const series = { id: createId(), kind, title, amount, startDate: date, frequency, endDate };
    const previousItems = state[collection];
    const previousSeries = state.recurrenceSeries;
    const retainedItems = previousItems.filter(item => item.id !== editId);
    let occurrences;
    try {
      occurrences = generateRecurringOccurrences(series, retainedItems);
    } catch (error) {
      document.querySelector("#plan-error").textContent = error.message;
      return;
    }
    const firstOccurrence = occurrences.find(item => item.occurrenceDate === date);
    if (!firstOccurrence) {
      document.querySelector("#plan-error").textContent = "Ngày đầu tiên nằm ngoài khoảng dự báo hiện tại. Hãy đặt ngày kết thúc hoặc chọn ngày bắt đầu trong 12 tháng tới.";
      return;
    }
    if (original) firstOccurrence.id = original.id;
    state[collection] = [...retainedItems, ...occurrences];
    state.recurrenceSeries = [...previousSeries, series];
    if (!saveState()) {
      state[collection] = previousItems;
      state.recurrenceSeries = previousSeries;
      return;
    }
    document.querySelector("#plan-dialog").close();
    renderAll();
    showToast(`Đã tạo lịch lặp với ${occurrences.length} kỳ.`);
    return;
  }

  const item = { id: editId || createId(), title, amount, date, status: "pending" };
  const previous = state[collection];
  state[collection] = editId
    ? state[collection].map(old => old.id === item.id ? item : old)
    : [...state[collection], item];
  if (!saveState()) {
    state[collection] = previous;
    return;
  }
  document.querySelector("#plan-dialog").close();
  renderAll();
  showToast(editId
    ? "Đã cập nhật khoản."
    : kind === "receivable" ? "Đã thêm khoản sẽ thu." : "Đã thêm khoản phải trả.");
}

function markObligationComplete(collection, id) {
  const isReceivable = collection === "receivables";
  const previous = state[collection];
  state[collection] = state[collection].map(item => item.id === id
    ? { ...item, status: isReceivable ? "collected" : "paid", completedAt: today }
    : item);
  if (!saveState()) {
    state[collection] = previous;
    return;
  }
  renderAll();
  showToast(isReceivable
    ? "Đã đánh dấu đã thu. Ghi giao dịch để thống kê và cập nhật số dư riêng."
    : "Đã xác nhận đã trả. Ghi giao dịch để thống kê và cập nhật số dư riêng.");
}

function markObligationUnpaid(collection, id) {
  const previous = state[collection];
  state[collection] = state[collection].map(item => item.id === id ? { ...item, lastAskedDate: today } : item);
  if (!saveState()) {
    state[collection] = previous;
    return;
  }
  renderAll();
  showToast("Đã ghi nhận; khoản này vẫn nằm trong danh sách theo dõi.");
}

function deleteById(collection, id, label) {
  const item = state[collection].find(entry => entry.id === id);
  if (!item || !confirm(`Bạn có chắc muốn xóa ${label} này?`)) return;
  const previous = state[collection];
  state[collection] = item.seriesId
    ? state[collection].map(entry => entry.id === id ? { ...entry, status: "cancelled" } : entry)
    : state[collection].filter(entry => entry.id !== id);
  if (!saveState()) {
    state[collection] = previous;
    return;
  }
  renderAll();
  showToast(item.seriesId ? "Đã bỏ kỳ này khỏi lịch lặp." : `Đã xóa ${label}.`);
}

function saveCurrentBalances(form) {
  const balances = {};
  for (const account of ACCOUNTS) {
    const amount = Number(form.elements[account.id].value);
    if (!Number.isSafeInteger(amount) || amount < 0) {
      document.querySelector("#balance-error").textContent = `Số dư ${account.name} phải là số nguyên từ 0 trở lên.`;
      return;
    }
    balances[account.id] = amount;
  }
  const total = ACCOUNTS.reduce((sum, account) => sum + balances[account.id], 0);
  if (!Number.isSafeInteger(total)) {
    document.querySelector("#balance-error").textContent = "Tổng số dư vượt giới hạn số tiền có thể lưu.";
    return;
  }
  const previous = state.balanceSnapshots;
  const existing = previous.find(item => item.date === today);
  const record = makeBalanceSnapshot(
    today,
    balances,
    form.elements.note.value.trim(),
    state.dailyBalanceGoal
  );
  if (existing) record.id = existing.id;
  state.balanceSnapshots = [
    ...previous.filter(item => item.date !== today),
    record
  ].sort((a, b) => a.date.localeCompare(b.date));
  if (!saveState()) {
    state.balanceSnapshots = previous;
    return;
  }
  activeBalanceHistoryMonth = monthKey(today);
  document.querySelector("#balance-dialog").close();
  renderAll();
  showToast(existing
    ? `Đã cập nhật số dư hôm nay · ${money(record.total)}. Bản ghi hôm nay được thay thế.`
    : `Đã lưu số dư cuối ngày · ${money(record.total)}.`);
}

function saveDailyBalanceGoal(form) {
  const amount = Number(form.elements.dailyGoal.value);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    document.querySelector("#daily-goal-error").textContent = "Mục tiêu phải là số nguyên từ 0 trở lên.";
    return;
  }
  const previous = state.dailyBalanceGoal;
  state.dailyBalanceGoal = amount;
  if (!saveState()) {
    state.dailyBalanceGoal = previous;
    return;
  }
  document.querySelector("#daily-goal-error").textContent = "";
  renderAll();
  showToast(amount ? `Đã lưu mục tiêu tăng số dư ${money(amount)}/ngày.` : "Đã tắt mục tiêu tăng số dư.");
}

function backupData() {
  const blob = new Blob([JSON.stringify({ version: 3, exportedAt: new Date().toISOString(), data: state }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `dong-tien-sao-luu-${today}.json`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("Đã tải tệp sao lưu dữ liệu.");
}

function normalizeBackup(backup) {
  if (!backup || typeof backup !== "object" || !backup.data) throw new Error("Tệp sao lưu không đúng định dạng.");
  if (backup.version === 1) return migrateLegacyState(backup.data);
  if (backup.version === 2) return migrateV2State(backup.data);
  if (backup.version !== 3) throw new Error("Tệp sao lưu không đúng định dạng.");
  return { ...normalizeV3State(backup.data), initialized: true };
}

async function restoreData(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const imported = normalizeBackup(JSON.parse(await file.text()));
    if (!confirm("Khôi phục sẽ thay thế toàn bộ dữ liệu trên thiết bị này. Bạn muốn tiếp tục chứ?")) return;
    const previous = state;
    state = imported;
    if (!ensureRecurringOccurrences()) {
      state = previous;
      return;
    }
    if (!saveState()) {
      state = previous;
      return;
    }
    renderAll();
    showToast("Đã khôi phục dữ liệu.");
  } catch (error) {
    console.error("Không thể khôi phục dữ liệu:", error);
    alert(`Không thể khôi phục dữ liệu: ${error.message}`);
  } finally {
    input.value = "";
  }
}

function bindEvents() {
  document.querySelectorAll("[data-nav]").forEach(button => button.addEventListener("click", event => {
    event.preventDefault();
    showView(button.dataset.nav);
  }));
  document.querySelectorAll("[data-open-transaction]").forEach(button => button.addEventListener("click", () => openTransaction()));
  document.querySelectorAll("[data-open-plan]").forEach(button => button.addEventListener("click", () => openObligation(button.dataset.planKind || "payable")));
  document.querySelectorAll("[data-close-dialog]").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
  document.querySelectorAll("#transaction-form .type-button").forEach(button => button.addEventListener("click", () => setTransactionType(button.closest("form"), button.dataset.type)));
  document.querySelectorAll("#plan-form .type-button").forEach(button => button.addEventListener("click", () => setPlanKind(button.closest("form"), button.dataset.kind)));
  document.querySelector("#plan-form").elements.recurrence.addEventListener("change", event => {
    const form = event.currentTarget.form;
    const endWrap = document.querySelector("#recurrence-end-wrap");
    endWrap.hidden = event.currentTarget.value === "none";
    if (endWrap.hidden) form.elements.repeatUntil.value = "";
  });
  document.querySelector("#transaction-form").addEventListener("submit", event => {
    event.preventDefault();
    saveTransaction(event.currentTarget);
  });
  document.querySelector("#plan-form").addEventListener("submit", event => {
    event.preventDefault();
    saveObligation(event.currentTarget);
  });
  document.querySelector("#balance-form").addEventListener("submit", event => {
    event.preventDefault();
    saveCurrentBalances(event.currentTarget);
  });
  document.querySelector("#daily-goal-form").addEventListener("submit", event => {
    event.preventDefault();
    saveDailyBalanceGoal(event.currentTarget);
  });
  document.querySelector("#save-forecast-button").addEventListener("click", saveForecastSnapshot);
  document.querySelector("#rest-day-form").addEventListener("submit", event => {
    event.preventDefault();
    saveRestDay(event.currentTarget);
  });
  document.querySelector("#current-balance-open").addEventListener("click", openBalance);
  document.querySelector("#set-balance-link").addEventListener("click", openBalance);
  document.querySelector("#overview-current-balance").addEventListener("click", openBalance);
  document.querySelector("#projected-breakdown-open").addEventListener("click", openProjectedBreakdown);
  document.querySelector("#backup-button").addEventListener("click", backupData);
  document.querySelector("#restore-button").addEventListener("click", () => document.querySelector("#restore-input").click());
  document.querySelector("#restore-input").addEventListener("change", event => restoreData(event.currentTarget));
  document.querySelector("#activity-month").addEventListener("change", renderActivity);
  document.querySelector("#report-month").addEventListener("change", renderReports);
  document.querySelector("#category-report-date").addEventListener("change", renderCategoryReports);
  document.querySelector("#comparison-date").addEventListener("change", renderDailyComparison);
  document.querySelectorAll("[data-filter]").forEach(button => button.addEventListener("click", () => {
    activeFilter = button.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach(filter => filter.classList.toggle("active", filter === button));
    renderActivity();
  }));
  document.querySelectorAll("[data-day-offset]").forEach(button => button.addEventListener("click", () => {
    activeDayOffset = button.dataset.dayOffset;
    document.querySelectorAll("[data-day-offset]").forEach(option => option.classList.toggle("active", option === button));
    renderDailyComparison();
  }));
  document.querySelectorAll("[data-category-period]").forEach(button => button.addEventListener("click", () => {
    activeCategoryPeriod = button.dataset.categoryPeriod;
    document.querySelectorAll("[data-category-period]").forEach(option => option.classList.toggle("active", option === button));
    renderCategoryReports();
  }));
  document.body.addEventListener("click", event => {
    const showForecastHistory = event.target.closest("[data-show-forecast-history]");
    const editTransaction = event.target.closest("[data-edit-transaction]");
    const deleteTransaction = event.target.closest("[data-delete-transaction]");
    const editObligation = event.target.closest("[data-edit-obligation]");
    const completeObligation = event.target.closest("[data-mark-complete]");
    const unpaidObligation = event.target.closest("[data-mark-unpaid]");
    const deleteObligation = event.target.closest("[data-delete-obligation]");
    const removeRestDayButton = event.target.closest("[data-remove-rest-day]");
    if (showForecastHistory) showView("plans");
    if (editTransaction) openTransaction(state.transactions.find(item => item.id === editTransaction.dataset.editTransaction));
    if (deleteTransaction) deleteById("transactions", deleteTransaction.dataset.deleteTransaction, "giao dịch");
    if (editObligation) {
      const collection = editObligation.dataset.collection;
      openObligation(collection === "receivables" ? "receivable" : "payable", state[collection].find(item => item.id === editObligation.dataset.editObligation));
    }
    if (completeObligation) markObligationComplete(completeObligation.dataset.collection, completeObligation.dataset.markComplete);
    if (unpaidObligation) markObligationUnpaid(unpaidObligation.dataset.collection, unpaidObligation.dataset.markUnpaid);
    if (deleteObligation) deleteById(deleteObligation.dataset.collection, deleteObligation.dataset.deleteObligation, "khoản");
    if (removeRestDayButton) removeRestDay(removeRestDayButton.dataset.removeRestDay);
  });
  document.body.addEventListener("change", event => {
    const forecastDueDate = event.target.closest("#forecast-history-due-date");
    if (forecastDueDate) {
      activeForecastDueDate = forecastDueDate.value;
      renderForecastHistory();
    }
    const forecastMonth = event.target.closest("#forecast-history-month");
    if (forecastMonth) {
      activeForecastMonth = forecastMonth.value || monthKey(today);
      renderForecastHistory();
    }
    const balanceHistoryMonth = event.target.closest("#balance-history-month");
    if (balanceHistoryMonth) {
      activeBalanceHistoryMonth = balanceHistoryMonth.value || monthKey(today);
      renderBalanceHistory();
    }
  });
}

function initialize() {
  const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "long" }).format(parseDate(today)).toLocaleUpperCase("vi-VN");
  document.querySelector("#today-label").textContent = `${weekday}, ${dateLabel(today)}`;
  document.querySelector("#activity-month").value = monthKey(today);
  document.querySelector("#report-month").value = monthKey(today);
  document.querySelector("#comparison-date").value = today;
  document.querySelector("#category-report-date").value = today;
  document.querySelector("#rest-day-date").min = today;
  fillAccountSelect(document.querySelector("#transaction-account"), "cash");
  fillAccountSelect(document.querySelector("#transfer-from"), "cash");
  fillAccountSelect(document.querySelector("#transfer-to"), "momo");
  fillCategories(document.querySelector("#transaction-category"), "expense");
  bindEvents();
  if (needsMigration) saveState();
  ensureRecurringOccurrences();
  renderAll();
  if (!state.initialized) setTimeout(openBalance, 250);
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.error("Không thể bật chế độ ngoại tuyến:", error));
  }
}

initialize();
