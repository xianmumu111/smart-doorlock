const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'data.json');

// 简单的内存数据库 + JSON 持久化
let data = { users: [], logs: [] };
let writeLock = false;
let writeQueue = [];

function load() {
  try {
    if (fs.existsSync(DB_PATH)) {
      data = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
    }
  } catch { /* 文件损坏则重置 */ }
}

function saveSync() {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function saveAsync() {
  if (writeLock) {
    return new Promise((resolve) => {
      writeQueue.push(resolve);
    });
  }
  writeLock = true;
  return new Promise((resolve) => {
    setImmediate(() => {
      saveSync();
      writeLock = false;
      resolve();
      while (writeQueue.length) {
        const next = writeQueue.shift();
        setImmediate(next);
      }
    });
  });
}

load();

// 初始化默认用户
if (!data.users.find((u) => u.username === 'admin')) {
  data.users.push({
    id: 1,
    username: 'admin',
    password: bcrypt.hashSync('admin123', 10),
    role: 'admin',
    remaining_opens: null,
    created_at: new Date().toISOString(),
  });
}
if (!data.users.find((u) => u.username === 'test')) {
  const maxId = data.users.reduce((max, u) => Math.max(max, u.id), 0);
  data.users.push({
    id: maxId + 1,
    username: 'test',
    password: bcrypt.hashSync('test123', 10),
    role: 'user',
    remaining_opens: null,
    created_at: new Date().toISOString(),
  });
}
saveSync();

let nextUserId = data.users.reduce((max, u) => Math.max(max, u.id), 0) + 1;
let nextLogId = data.logs.reduce((max, l) => Math.max(max, l.id), 0) + 1;

// --- 用户查询 ---
function findUserByUsername(username) {
  return data.users.find((u) => u.username === username) || null;
}

function findUserById(id) {
  const u = data.users.find((u) => u.id === id);
  if (!u) return null;
  return { id: u.id, username: u.username, role: u.role, remaining_opens: u.remaining_opens, created_at: u.created_at };
}

function listAllUsers() {
  return data.users
    .map((u) => ({ id: u.id, username: u.username, role: u.role, remaining_opens: u.remaining_opens, created_at: u.created_at }))
    .sort((a, b) => a.id - b.id);
}

function createUser(username, passwordHash, role, remainingOpens) {
  const user = { id: nextUserId++, username, password: passwordHash, role, remaining_opens: remainingOpens, created_at: new Date().toISOString() };
  data.users.push(user);
  saveAsync();
  return { lastInsertRowid: user.id };
}

function updateUser(id, fields) {
  const user = data.users.find((u) => u.id === id);
  if (!user) return { changes: 0 };
  Object.assign(user, fields);
  saveAsync();
  return { changes: 1 };
}

function deleteUser(id) {
  const idx = data.users.findIndex((u) => u.id === id);
  if (idx === -1) return { changes: 0 };
  data.users.splice(idx, 1);
  saveAsync();
  return { changes: 1 };
}

function isUsernameTaken(username, excludeId) {
  return data.users.some((u) => u.username === username && u.id !== excludeId);
}

// --- 开门相关 ---
function useOpenQuota(userId) {
  const user = data.users.find((u) => u.id === userId);
  if (!user || user.remaining_opens === null) return { success: true, unlimited: true };
  if (user.remaining_opens <= 0) return { success: false, reason: '剩余开门次数不足' };
  user.remaining_opens -= 1;
  saveAsync();
  return { success: true, unlimited: false, remaining: user.remaining_opens };
}

function insertLog(userId, username, method, success, reason) {
  const log = {
    id: nextLogId++,
    user_id: userId,
    username,
    method,
    success: success ? 1 : 0,
    reason: reason || null,
    created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
  };
  data.logs.push(log);
  saveAsync();
}

function getLogs(filter) {
  let logs = [...data.logs].reverse();
  if (filter.username) {
    const kw = filter.username.toLowerCase();
    logs = logs.filter((l) => l.username.toLowerCase().includes(kw));
  }
  if (filter.start) {
    logs = logs.filter((l) => l.created_at >= filter.start);
  }
  if (filter.end) {
    logs = logs.filter((l) => l.created_at <= filter.end);
  }
  return logs;
}

function getBatteryLevel() {
  return Math.floor(Math.random() * 31) + 65;
}

module.exports = {
  findUserByUsername,
  findUserById,
  listAllUsers,
  createUser,
  updateUser,
  deleteUser,
  isUsernameTaken,
  useOpenQuota,
  insertLog,
  getLogs,
  getBatteryLevel,
};
