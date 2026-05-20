const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = require('./database');

const app = express();
const PORT = 3000;
const JWT_SECRET = 'smart-doorlock-secret-key-2024';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- JWT 中间件 ---
function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录' });
  }
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET);
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '权限不足，仅管理员可操作' });
  }
  next();
}

// --- 登录 ---
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: '用户名和密码不能为空' });
  }
  const user = db.findUserByUsername(username);
  if (!user) {
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  if (!bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
  res.json({ token, user: { id: user.id, username: user.username, role: user.role, remaining_opens: user.remaining_opens } });
});

// --- 获取当前用户信息 ---
app.get('/api/me', authMiddleware, (req, res) => {
  const user = db.findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  res.json(user);
});

// --- 修改用户名 ---
app.put('/api/me/username', authMiddleware, (req, res) => {
  const { newUsername } = req.body;
  if (!newUsername || newUsername.trim().length === 0) {
    return res.status(400).json({ error: '用户名不能为空' });
  }
  if (req.user.role === 'temporary') {
    return res.status(403).json({ error: '临时用户不能修改个人信息' });
  }
  const trimmed = newUsername.trim();
  if (db.isUsernameTaken(trimmed, req.user.id)) {
    return res.status(409).json({ error: '用户名已被占用' });
  }
  db.updateUser(req.user.id, { username: trimmed });
  const newToken = jwt.sign(
    { id: req.user.id, username: trimmed, role: req.user.role },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
  res.json({ token: newToken, message: '用户名修改成功' });
});

// --- 修改密码 ---
app.put('/api/me/password', authMiddleware, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) {
    return res.status(400).json({ error: '原密码和新密码不能为空' });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ error: '新密码长度不能少于4位' });
  }
  if (req.user.role === 'temporary') {
    return res.status(403).json({ error: '临时用户不能修改个人信息' });
  }
  const user = db.findUserByUsername(req.user.username);
  if (!bcrypt.compareSync(oldPassword, user.password)) {
    return res.status(400).json({ error: '原密码错误' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.updateUser(req.user.id, { password: hash });
  res.json({ message: '密码修改成功' });
});

// --- 开门 ---
app.post('/api/door/open', authMiddleware, (req, res) => {
  const { method } = req.body; // 'qrcode' | 'button'
  if (!method || !['qrcode', 'button'].includes(method)) {
    return res.status(400).json({ error: '无效的开门方式' });
  }

  const user = db.findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });

  const result = db.useOpenQuota(req.user.id);
  if (!result.success) {
    db.insertLog(req.user.id, req.user.username, method, false, result.reason);
    return res.status(403).json({ error: result.reason });
  }

  db.insertLog(req.user.id, req.user.username, method, true, null);
  const resp = { message: '开门成功', method };
  if (!result.unlimited) {
    resp.remaining_opens = result.remaining;
  }
  res.json(resp);
});

// --- 获取开门日志（管理员） ---
app.get('/api/logs', authMiddleware, adminOnly, (req, res) => {
  const filter = {};
  if (req.query.username) filter.username = req.query.username;
  if (req.query.start) filter.start = req.query.start;
  if (req.query.end) filter.end = req.query.end;
  const logs = db.getLogs(filter);
  res.json(logs);
});

// --- 电池电量（管理员） ---
app.get('/api/battery', authMiddleware, adminOnly, (req, res) => {
  res.json({ level: db.getBatteryLevel() });
});

// --- 用户管理（管理员） ---
app.get('/api/users', authMiddleware, adminOnly, (req, res) => {
  const users = db.listAllUsers();
  res.json(users);
});

app.post('/api/users', authMiddleware, adminOnly, (req, res) => {
  const { username, password, role, remaining_opens } = req.body;
  if (!username || !password || !role) {
    return res.status(400).json({ error: '用户名、密码和角色不能为空' });
  }
  if (!['user', 'temporary'].includes(role)) {
    return res.status(400).json({ error: '只能创建普通用户或临时用户' });
  }
  if (role === 'temporary') {
    const opens = parseInt(remaining_opens, 10);
    if (isNaN(opens) || opens < 1) {
      return res.status(400).json({ error: '临时用户必须设置有效的开门次数（正整数）' });
    }
  }
  if (db.isUsernameTaken(username.trim())) {
    return res.status(409).json({ error: '用户名已被占用' });
  }
  const hash = bcrypt.hashSync(password, 10);
  const finalOpens = role === 'temporary' ? parseInt(remaining_opens, 10) : null;
  const result = db.createUser(username.trim(), hash, role, finalOpens);
  res.status(201).json({ id: result.lastInsertRowid, message: '用户创建成功' });
});

app.put('/api/users/:id', authMiddleware, adminOnly, (req, res) => {
  const userId = parseInt(req.params.id, 10);
  const target = db.findUserById(userId);
  if (!target) return res.status(404).json({ error: '用户不存在' });

  const fields = {};
  if (req.body.username !== undefined) {
    if (req.body.username.trim().length === 0) {
      return res.status(400).json({ error: '用户名不能为空' });
    }
    if (db.isUsernameTaken(req.body.username.trim(), userId)) {
      return res.status(409).json({ error: '用户名已被占用' });
    }
    fields.username = req.body.username.trim();
  }
  if (req.body.password !== undefined && req.body.password.length > 0) {
    if (req.body.password.length < 4) {
      return res.status(400).json({ error: '密码长度不能少于4位' });
    }
    fields.password = bcrypt.hashSync(req.body.password, 10);
  }
  if (req.body.remaining_opens !== undefined && target.role === 'temporary') {
    const opens = parseInt(req.body.remaining_opens, 10);
    if (isNaN(opens) || opens < 0) {
      return res.status(400).json({ error: '开门次数不能为负数' });
    }
    fields.remaining_opens = opens;
  }

  if (Object.keys(fields).length === 0) {
    return res.status(400).json({ error: '没有要更新的字段' });
  }
  db.updateUser(userId, fields);
  res.json({ message: '用户更新成功' });
});

app.delete('/api/users/:id', authMiddleware, adminOnly, (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (userId === req.user.id) {
    return res.status(400).json({ error: '不能删除自己' });
  }
  const target = db.findUserById(userId);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  db.deleteUser(userId);
  res.json({ message: '用户已删除' });
});

// SPA 回退
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`智能门锁管理系统已启动: http://localhost:${PORT}`);
});
