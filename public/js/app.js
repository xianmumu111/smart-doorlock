// ===== 全局状态 =====
const state = {
  token: localStorage.getItem('token'),
  user: null,
  doorCooldown: false,
  currentView: 'door',
};

// ===== DOM 引用 =====
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ===== API 封装 =====
async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const res = await fetch(url, { ...options, headers: { ...headers, ...options.headers } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

// ===== Toast =====
function toast(msg, type = 'info') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  el.style.display = 'block';
  clearTimeout(el._timeout);
  el._timeout = setTimeout(() => { el.style.display = 'none'; }, 2500);
}

// ===== 登录 =====
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn');
  btn.disabled = true;
  btn.textContent = '登录中...';
  $('#loginError').style.display = 'none';
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('#loginUsername').value.trim(),
        password: $('#loginPassword').value,
      }),
    });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem('token', data.token);
    showMainPage();
  } catch (err) {
    $('#loginError').textContent = err.message;
    $('#loginError').style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = '登 录';
  }
});

// ===== 退出 =====
$('#logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('token');
  state.token = null;
  state.user = null;
  $('#mainPage').classList.remove('active');
  $('#loginPage').classList.add('active');
  $('#loginForm').reset();
});

// ===== 主页面初始化 =====
async function showMainPage() {
  try {
    const user = await api('/api/me');
    state.user = user;
    $('#loginPage').classList.remove('active');
    $('#mainPage').classList.add('active');
    $('#topUser').textContent = `${user.username}（${roleLabel(user.role)}）`;
    buildNav();
    renderDoorPanel();
    switchView('door');
  } catch (err) {
    localStorage.removeItem('token');
    state.token = null;
    toast('登录已过期，请重新登录', 'error');
  }
}

function roleLabel(role) {
  const map = { admin: '管理员', user: '普通用户', temporary: '临时用户' };
  return map[role] || role;
}

// ===== 导航构建 =====
function buildNav() {
  const nav = $('#topNav');
  const role = state.user.role;
  let html = `<a data-view="door" class="active">🏠 开门</a>`;
  html += `<a data-view="profile">👤 个人信息</a>`;
  if (role === 'admin') {
    html += `<a data-view="users">👥 用户管理</a>`;
    html += `<a data-view="logs">📋 开门日志</a>`;
    html += `<a data-view="battery">🔋 电池电量</a>`;
  }
  nav.innerHTML = html;

  nav.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => {
      nav.querySelectorAll('a').forEach((x) => x.classList.remove('active'));
      a.classList.add('active');
      switchView(a.dataset.view);
    });
  });
}

function switchView(name) {
  state.currentView = name;
  $$('.view').forEach((v) => { v.style.display = 'none'; });
  const target = $(`#view${name[0].toUpperCase() + name.slice(1)}`);
  if (target) target.style.display = '';

  if (name === 'users') renderUserList();
  if (name === 'logs') renderLogs();
  if (name === 'profile') renderProfile();
  if (name === 'battery') fetchBattery();
  if (name === 'door') renderDoorPanel();
}

// ===== 开门面板 =====
function renderDoorPanel() {
  const canvas = $('#qrcodeCanvas');
  const tokenData = state.token;
  // 用 token 的 hash 作为二维码内容
  const qrContent = `DOORLOCK:${state.user.id}:${state.user.username}`;
  if (window.QRCode) {
    canvas.innerHTML = '';
    new QRCode(canvas, { text: qrContent, width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M });
  }

  const remainingInfo = $('#remainingInfo');
  const remainingCount = $('#remainingCount');
  const quotaExhausted = $('#quotaExhausted');
  const btnQr = $('#btnQrOpen');
  const btnKey = $('#btnKeyOpen');

  if (state.user.role === 'temporary') {
    remainingInfo.style.display = '';
    remainingCount.textContent = state.user.remaining_opens;
    if (state.user.remaining_opens <= 0) {
      quotaExhausted.style.display = '';
      btnQr.disabled = true;
      btnKey.disabled = true;
    } else {
      quotaExhausted.style.display = 'none';
      btnQr.disabled = false;
      btnKey.disabled = false;
    }
  } else {
    remainingInfo.style.display = 'none';
    quotaExhausted.style.display = 'none';
    btnQr.disabled = false;
    btnKey.disabled = false;
  }
}

$('#btnQrOpen').addEventListener('click', () => doOpenDoor('qrcode'));
$('#btnKeyOpen').addEventListener('click', () => doOpenDoor('button'));

async function doOpenDoor(method) {
  if (state.doorCooldown) {
    toast('请稍后再试，操作太频繁了', 'info');
    return;
  }
  state.doorCooldown = true;
  $('#btnQrOpen').disabled = true;
  $('#btnKeyOpen').disabled = true;

  const msgEl = $('#doorMsg');
  try {
    const data = await api('/api/door/open', {
      method: 'POST',
      body: JSON.stringify({ method }),
    });
    msgEl.textContent = data.message;
    msgEl.className = 'door-msg success';
    msgEl.style.display = '';
    if (data.remaining_opens !== undefined) {
      state.user.remaining_opens = data.remaining_opens;
      renderDoorPanel();
    }
    toast(data.message, 'success');
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.className = 'door-msg error';
    msgEl.style.display = '';
    toast(err.message, 'error');
    if (state.user.role === 'temporary') {
      const me = await api('/api/me');
      state.user = me;
      renderDoorPanel();
    }
  } finally {
    setTimeout(() => {
      state.doorCooldown = false;
      if (state.user.role === 'temporary' && state.user.remaining_opens <= 0) {
        // 次数耗尽，保持禁用
      } else {
        $('#btnQrOpen').disabled = false;
        $('#btnKeyOpen').disabled = false;
      }
    }, 2000);
  }
}

// ===== 个人信息 =====
function renderProfile() {
  const role = state.user.role;
  $('#profileInfo').innerHTML = `
    <p><strong>用户名：</strong>${escapeHtml(state.user.username)}</p>
    <p><strong>角色：</strong>${roleLabel(role)}</p>
    ${role === 'temporary' ? `<p><strong>剩余次数：</strong>${state.user.remaining_opens}</p>` : ''}
  `;

  const editCard = $('#profileEditCard');
  if (role === 'temporary') {
    editCard.style.display = 'none';
  } else {
    editCard.style.display = '';
  }
}

$('#usernameForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msgEl = $('#usernameMsg');
  try {
    const data = await api('/api/me/username', {
      method: 'PUT',
      body: JSON.stringify({ newUsername: $('#newUsername').value.trim() }),
    });
    msgEl.textContent = data.message;
    msgEl.className = 'form-msg success';
    msgEl.style.display = '';
    state.token = data.token;
    localStorage.setItem('token', data.token);
    state.user.username = $('#newUsername').value.trim();
    $('#topUser').textContent = `${state.user.username}（${roleLabel(state.user.role)}）`;
    renderProfile();
    $('#newUsername').value = '';
    toast(data.message, 'success');
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.className = 'form-msg error';
    msgEl.style.display = '';
  }
});

$('#passwordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msgEl = $('#passwordMsg');
  const oldPw = $('#oldPassword').value;
  const newPw = $('#newPassword').value;
  if (newPw.length < 4) {
    msgEl.textContent = '新密码长度不能少于4位';
    msgEl.className = 'form-msg error';
    msgEl.style.display = '';
    return;
  }
  try {
    const data = await api('/api/me/password', {
      method: 'PUT',
      body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw }),
    });
    msgEl.textContent = data.message;
    msgEl.className = 'form-msg success';
    msgEl.style.display = '';
    $('#oldPassword').value = '';
    $('#newPassword').value = '';
    toast(data.message, 'success');
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.className = 'form-msg error';
    msgEl.style.display = '';
  }
});

// ===== 用户管理 =====
async function renderUserList() {
  try {
    const users = await api('/api/users');
    const tbody = $('#usersTable tbody');
    tbody.innerHTML = users.map((u) => `
      <tr>
        <td>${u.id}</td>
        <td>${escapeHtml(u.username)}</td>
        <td>${roleLabel(u.role)}</td>
        <td>${u.remaining_opens !== null ? u.remaining_opens : '不限'}</td>
        <td>${u.created_at || '-'}</td>
        <td>
          <button class="btn btn-sm btn-primary" data-action="edit" data-id="${u.id}">编辑</button>
          ${u.id !== state.user.id ? `<button class="btn btn-sm btn-outline" data-action="delete" data-id="${u.id}" style="color:#e74c3c;margin-left:4px;">删除</button>` : ''}
        </td>
      </tr>
    `).join('');

    // 绑定事件
    tbody.querySelectorAll('[data-action="edit"]').forEach((btn) => {
      btn.addEventListener('click', () => openUserModal(users.find((u) => u.id === parseInt(btn.dataset.id))));
    });
    tbody.querySelectorAll('[data-action="delete"]').forEach((btn) => {
      btn.addEventListener('click', () => deleteUser(parseInt(btn.dataset.id)));
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#btnAddUser').addEventListener('click', () => openUserModal(null));

function openUserModal(user) {
  const modal = $('#userModal');
  const isEdit = !!user;
  $('#userModalTitle').textContent = isEdit ? '编辑用户' : '新增用户';
  $('#editUserId').value = isEdit ? user.id : '';
  $('#userFormUsername').value = isEdit ? user.username : '';
  $('#userFormPassword').value = '';
  $('#passwordHint').textContent = isEdit ? '留空则不修改密码' : '';
  $('#userFormRole').value = isEdit ? user.role : 'user';
  $('#userFormRole').disabled = isEdit;
  if (!isEdit) $('#userFormRole').disabled = false;
  const opensGroup = $('#opensGroup');
  $('#userFormOpens').value = isEdit && user.remaining_opens !== null ? user.remaining_opens : 10;
  if ((isEdit && user.role === 'temporary') || (!isEdit && $('#userFormRole').value === 'temporary')) {
    opensGroup.style.display = '';
  } else {
    opensGroup.style.display = 'none';
  }
  $('#userFormMsg').style.display = 'none';
  modal.style.display = '';
}

$('#userFormRole').addEventListener('change', function () {
  $('#opensGroup').style.display = this.value === 'temporary' ? '' : 'none';
});

$('#closeUserModal').addEventListener('click', () => { $('#userModal').style.display = 'none'; });
$('#userModal').addEventListener('click', function (e) { if (e.target === this) this.style.display = 'none'; });

$('#userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msgEl = $('#userFormMsg');
  const id = $('#editUserId').value;
  const isEdit = !!id;
  const username = $('#userFormUsername').value.trim();
  const password = $('#userFormPassword').value;
  const role = $('#userFormRole').value;
  const opens = parseInt($('#userFormOpens').value, 10);

  if (!isEdit) {
    if (!username || !password) {
      msgEl.textContent = '用户名和密码不能为空';
      msgEl.className = 'form-msg error';
      msgEl.style.display = '';
      return;
    }
    if (role === 'temporary' && (isNaN(opens) || opens < 1)) {
      msgEl.textContent = '临时用户必须设置有效的开门次数';
      msgEl.className = 'form-msg error';
      msgEl.style.display = '';
      return;
    }
  }

  try {
    if (isEdit) {
      const body = {};
      if (username && username !== state.user?.username) body.username = username;
      if (password) body.password = password;
      if (role === 'temporary' && !isNaN(opens)) body.remaining_opens = opens;
      await api(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      toast('用户更新成功', 'success');
    } else {
      await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({ username, password, role, remaining_opens: opens }),
      });
      toast('用户创建成功', 'success');
    }
    $('#userModal').style.display = 'none';
    renderUserList();
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.className = 'form-msg error';
    msgEl.style.display = '';
  }
});

async function deleteUser(id) {
  if (!confirm('确定要删除该用户吗？此操作不可撤销。')) return;
  try {
    await api(`/api/users/${id}`, { method: 'DELETE' });
    toast('用户已删除', 'success');
    renderUserList();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ===== 开门日志 =====
async function renderLogs() {
  try {
    const params = new URLSearchParams();
    const fu = $('#filterUser').value.trim();
    const fs = $('#filterStart').value;
    const fe = $('#filterEnd').value;
    if (fu) params.set('username', fu);
    if (fs) params.set('start', fs);
    if (fe) params.set('end', fe + ' 23:59:59');

    const logs = await api(`/api/logs?${params.toString()}`);
    const tbody = $('#logsTable tbody');
    if (logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#999;">暂无记录</td></tr>';
    } else {
      tbody.innerHTML = logs.map((l) => `
        <tr>
          <td>${l.id}</td>
          <td>${escapeHtml(l.username)}</td>
          <td>${l.method === 'qrcode' ? '📱 二维码' : '🔘 模拟按键'}</td>
          <td style="color:${l.success ? '#27ae60' : '#e74c3c'}">${l.success ? '成功' : '失败'}</td>
          <td>${l.reason || '-'}</td>
          <td>${l.created_at}</td>
        </tr>
      `).join('');
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#btnFilterLogs').addEventListener('click', renderLogs);
$('#btnClearFilter').addEventListener('click', () => {
  $('#filterUser').value = '';
  $('#filterStart').value = '';
  $('#filterEnd').value = '';
  renderLogs();
});

// ===== 电池电量 =====
async function fetchBattery() {
  try {
    const data = await api('/api/battery');
    const level = data.level;
    $('#batteryPercent').textContent = level + '%';
    $('#batteryFill').style.height = level + '%';
    if (level > 50) {
      $('#batteryFill').style.background = '#27ae60';
      $('#batteryStatus').textContent = '电量充足';
    } else if (level > 20) {
      $('#batteryFill').style.background = '#f39c12';
      $('#batteryStatus').textContent = '电量中等';
    } else {
      $('#batteryFill').style.background = '#e74c3c';
      $('#batteryStatus').textContent = '电量不足，请及时更换';
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#btnRefreshBattery').addEventListener('click', () => {
  fetchBattery();
  toast('电量已刷新', 'info');
});

// ===== 工具函数 =====
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ===== 初始化 =====
if (state.token) {
  showMainPage();
}
