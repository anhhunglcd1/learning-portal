const view = document.querySelector('#view');
const main = document.querySelector('#main');
const nav = document.querySelector('#nav');
const menuToggle = document.querySelector('#menu-toggle');
const account = document.querySelector('#account');
const dialog = document.querySelector('#dialog');
const dialogContent = document.querySelector('#dialog-content');
const roles = { student: 'Học sinh', teacher: 'Giáo viên', admin: 'Quản trị viên' };
const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
let user = null;
let hasInitialized = false;
let accountOptions = { google: false, passwordReset: false };

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

async function api(path, method = 'GET', body = {}) {
    const options = method === 'GET' ? {} : {
        method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }
    };
    const response = await fetch('/api' + path, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Không thể hoàn tất yêu cầu.');
    return data;
}

function notice(message, error = false) {
    return `<p class="notice${error ? ' error' : ''}" role="status">${escapeHtml(message)}</p>`;
}

function fullName(person) {
    return [person?.lastName, person?.firstName].filter(Boolean).join(' ');
}

function formatDate(value) {
    return value ? date.format(new Date(value)) : '';
}

function currentRoute() {
    const parts = location.hash.slice(1).split('/').map(decodeURIComponent);
    const [route, id = ''] = parts;
    const page = route === 'admin' && id === 'users' ? 'quan-tri' : route;
    return { page, id, parts };
}

function refreshUnread() {
    if (!user) return;
    api('/notifications/summary').then((summary) => {
        if (!user) return;
        for (const type of ['messages', 'notifications']) {
            const badge = nav.querySelector('[data-unread="' + type + '"]');
            if (badge) badge.textContent = summary[type] > 0 ? ` (${summary[type]})` : '';
        }
    }).catch(() => {});
}

async function refreshAccount() {
    const session = await api('/me');
    user = session.user;
    renderHeader();
}

window.addEventListener('community:unread-change', refreshUnread);

function setMenuOpen(open) {
    nav.classList.toggle('is-open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Đóng menu' : 'Mở menu');
}

menuToggle.addEventListener('click', () => setMenuOpen(menuToggle.getAttribute('aria-expanded') !== 'true'));
nav.addEventListener('click', (event) => {
    if (event.target.closest('a') && menuToggle.getAttribute('aria-expanded') === 'true') {
        setMenuOpen(false);
        menuToggle.focus();
    }
});
document.querySelector('.topbar').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
        setMenuOpen(false);
        menuToggle.focus();
    }
});

function renderHeader() {
    const { page } = currentRoute();
    const active = (name) => page === name ? ' aria-current="page"' : '';
    nav.innerHTML = `
        <a href="#kham-pha"${!page || page === 'lop' ? ' aria-current="page"' : active('kham-pha')}>Khám phá</a>
        <a href="#lop-cua-toi"${active('lop-cua-toi')}>Lớp của tôi</a>
        ${user ? `<a href="#messages"${active('messages')}>Tin nhắn<span data-unread="messages"></span></a>
            <a href="#notifications"${active('notifications')}>Thông báo<span data-unread="notifications"></span></a>
            <a class="menu-profile" href="#profile"${active('profile')}>Hồ sơ</a>` : ''}
        ${user?.role === 'admin' ? `<a href="#quan-tri"${active('quan-tri')}>Quản trị</a>` : ''}`;
    account.innerHTML = user
        ? `<a class="account-name" href="#profile"${active('profile')} title="${roles[user.role]}">${escapeHtml(fullName(user)) || 'Hồ sơ'}</a>
           <button class="button secondary" type="button">Đăng xuất</button><span class="feedback" role="status"></span>`
        : '<button class="button" type="button">Đăng nhập</button>';
    const button = account.querySelector('button');
    if (user) {
        button.addEventListener('click', () => runAction(button, async () => {
            await api('/logout', 'POST');
            user = null;
            render();
        }, account.querySelector('.feedback')));
    } else {
        button.addEventListener('click', () => showAuth());
    }
    refreshUnread();
}

async function runAction(button, action, feedback) {
    button.disabled = true;
    feedback.textContent = '';
    feedback.classList.remove('error');
    try {
        await action();
    } catch (error) {
        feedback.textContent = error.message;
        feedback.classList.add('error');
    } finally {
        button.disabled = false;
    }
}

function bindPasswordChecklist(input) {
    const labels = {
        length: 'Ít nhất 8 ký tự',
        upper: 'Có chữ hoa',
        lower: 'Có chữ thường',
        special: 'Có ký tự đặc biệt (ví dụ !, @, #)'
    };
    const list = document.createElement('ul');
    list.id = input.dataset.passwordRules;
    list.className = 'password-rules';
    list.setAttribute('aria-label', 'Điều kiện mật khẩu');
    list.setAttribute('aria-live', 'polite');
    list.innerHTML = Object.entries(labels).map(([key, label]) => `
        <li data-rule="${key}" aria-atomic="true">
            <span class="rule-mark" aria-hidden="true">○</span>
            <span>${label}<span class="visually-hidden">, chưa đạt</span></span>
        </li>`).join('');
    input.setAttribute('aria-describedby', list.id);
    input.closest('label').after(list);

    function update() {
        const checks = window.passwordPolicy.check(input.value);
        for (const row of list.children) {
            const met = checks[row.dataset.rule];
            if (met === row.classList.contains('met')) continue;
            row.classList.toggle('met', met);
            row.querySelector('.rule-mark').textContent = met ? '✓' : '○';
            row.querySelector('.visually-hidden').textContent = met ? ', đã đạt' : ', chưa đạt';
        }
        const firstMissing = Object.keys(labels).find(key => !checks[key]);
        input.setCustomValidity(input.value && firstMissing ? `Mật khẩu còn thiếu điều kiện “${labels[firstMissing]}”.` : '');
    }

    input.addEventListener('input', update);
    input.addEventListener('change', update);
    input.form.addEventListener('reset', () => queueMicrotask(update));
    update();
    return update;
}

let passwordFieldCount = 0;

function addPasswordToggle(input) {
    const label = input.closest('label');
    const names = {
        confirm: 'mật khẩu nhập lại',
        currentPassword: 'mật khẩu hiện tại',
        password: input.autocomplete === 'new-password' ? 'mật khẩu mới' : 'mật khẩu'
    };
    const field = document.createElement('div');
    field.className = 'password-field';
    label.before(field);
    field.append(label);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'password-toggle';
    input.id ||= `password-field-${++passwordFieldCount}`;
    input.spellcheck = false;
    input.autocapitalize = 'none';
    button.setAttribute('aria-controls', input.id);
    button.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/>
        <circle cx="12" cy="12" r="3"/>
        <path class="eye-slash" d="m3 3 18 18"/>
    </svg>`;
    field.append(button);

    function setVisible(visible) {
        input.type = visible ? 'text' : 'password';
        button.title = `${visible ? 'Ẩn' : 'Hiện'} ${names[input.name] || 'mật khẩu'}`;
        button.setAttribute('aria-label', button.title);
        button.querySelector('.eye-slash').toggleAttribute('hidden', !visible);
    }

    button.addEventListener('pointerdown', event => {
        if (document.activeElement === input) event.preventDefault();
    });
    button.addEventListener('click', () => setVisible(input.type === 'password'));
    input.form.addEventListener('reset', () => setVisible(false));
    setVisible(false);
}

function bindForm(form, action) {
    const newPassword = form.querySelector('[data-password-rules]');
    const updatePassword = newPassword && bindPasswordChecklist(newPassword);
    form.querySelectorAll('input[type="password"]').forEach(addPasswordToggle);
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (updatePassword) {
            updatePassword();
            if (!newPassword.reportValidity()) return;
        }
        const data = new FormData(form);
        runAction(form.querySelector('[type="submit"]'), () => action(data), form.querySelector('.feedback'));
    });
}

function openDialog(title, content, wide = false) {
    dialogContent.innerHTML = `<h2 id="dialog-title">${escapeHtml(title)}</h2>${content}`;
    dialog.classList.toggle('wide-dialog', wide);
    if (!dialog.open) dialog.showModal();
    return dialogContent;
}

dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
    if (!dialog.open) dialogContent.replaceChildren();
});
document.querySelector('.skip-link').addEventListener('click', (event) => {
    event.preventDefault();
    document.querySelector('main').focus();
});

const feedback = '<p class="feedback" role="status"></p>';

function featureTools() {
    return { api, escapeHtml, bindForm, runAction, notice, openDialog, feedback, formatDate, render, user,
        refreshAccount, renderLoginPrompt };
}

function showForgotPassword() {
    const content = openDialog('Khôi phục mật khẩu', `<form class="stack">
        <label>Email <input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <button class="button" type="submit">Gửi liên kết đặt lại</button>${feedback}</form>`);
    bindForm(content.querySelector('form'), async (data) => {
        await api('/auth/password/forgot', 'POST', { email: data.get('email') });
        openDialog('Kiểm tra hộp thư', notice('Nếu email thuộc một tài khoản đang hoạt động, liên kết đặt lại sẽ được gửi tới bạn.'));
    });
}

function renderReset(panel, token) {
    panel.innerHTML = `<div class="quiz stack"><h1>Đặt lại mật khẩu</h1><form class="panel stack">
        <label>Mật khẩu mới <input name="password" type="password" autocomplete="new-password" data-password-rules="reset-password-rules" minlength="8" maxlength="128" required></label>
        <label>Nhập lại mật khẩu <input name="confirm" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
        <button class="button" type="submit">Đổi mật khẩu</button>${feedback}</form></div>`;
    bindForm(panel.querySelector('form'), async (data) => {
        if (data.get('password') !== data.get('confirm')) throw new Error('Hai mật khẩu phải giống nhau.');
        await api('/auth/password/reset', 'POST', { token, password: data.get('password') });
        await refreshAccount();
        location.hash = 'kham-pha';
        showAuth();
    });
}

function renderGoogleStatus(panel, code) {
    const messages = {
        existing: 'Email này đã có tài khoản. Đăng nhập bằng mật khẩu rồi vào Hồ sơ để liên kết Google.',
        linked: 'Đã liên kết tài khoản Google.',
        'linked-before': 'Tài khoản đã có liên kết Google.',
        mismatch: 'Email Google phải trùng email hồ sơ.',
        locked: 'Tài khoản chưa hoạt động.',
        invalid: 'Phiên đăng nhập Google đã hết hạn hoặc bị hủy.',
        unavailable: 'Chưa hoàn tất được đăng nhập Google.'
    };
    panel.innerHTML = `<div class="stack"><a class="back-link" href="#kham-pha">← Khám phá</a>${notice(messages[code] || messages.invalid)}</div>`;
}

function addGoogleLink(panel) {
    if (!user || !accountOptions.google) return;
    panel.insertAdjacentHTML('beforeend', `<section class="panel stack account-service"><h2>Đăng nhập Google</h2>
        <div><button type="button" class="button secondary" data-google-link>Liên kết tài khoản</button></div>${feedback}</section>`);
    const button = panel.querySelector('[data-google-link]');
    button.addEventListener('click', () => runAction(button, async () => {
        const { url } = await api('/auth/google/link', 'POST');
        location.assign(url);
    }, button.closest('section').querySelector('.feedback')));
}

function completeAuth(result) {
    if (result.pending) {
        openDialog('Đã gửi đăng ký', notice('Tài khoản giáo viên đang chờ quản trị viên duyệt.'));
        return;
    }
    user = result.user;
    dialog.close();
    render();
}

function showRegistrationCode(credentials) {
    let challenge = null;
    const content = openDialog('Nhập mã OTP', `<form class="stack">
        <p>Xác nhận đăng ký cho <strong>${escapeHtml(credentials.email)}</strong>.</p>
        <label>Mã OTP 6 số <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}"
            title="Nhập đúng 6 chữ số" maxlength="6" required></label>
        ${feedback}
        <div class="actions">
            <button class="button" type="submit" disabled>Xác nhận email</button>
            <button class="button secondary" type="button" data-resend>Gửi lại mã</button>
            <button class="button text" type="button" data-register-back>Quay lại đăng ký</button>
        </div></form>`);
    const form = content.querySelector('form');
    const codeInput = form.elements.code;
    const status = form.querySelector('.feedback');
    const confirm = form.querySelector('[type="submit"]');
    const resend = form.querySelector('[data-resend]');
    const back = form.querySelector('[data-register-back]');
    const isCurrent = () => dialog.open && form.isConnected;

    async function request(message, action) {
        if (resend.disabled) return;
        confirm.disabled = true;
        resend.disabled = true;
        status.classList.remove('error');
        status.textContent = message;
        try {
            await action();
        } catch (error) {
            status.textContent = error instanceof TypeError || error instanceof SyntaxError
                ? 'Chưa kết nối được với máy chủ. Bạn hãy thử lại.' : error.message;
            status.classList.add('error');
        } finally {
            resend.disabled = false;
            confirm.disabled = !challenge;
            back.disabled = false;
        }
    }

    function sendCode() {
        const previousCode = codeInput.value;
        return request('Đang gửi mã xác nhận…', async () => {
            const next = await api('/register/code', 'POST', { email: credentials.email });
            if (!isCurrent()) return;
            if (challenge && codeInput.value === previousCode) codeInput.value = '';
            challenge = next.challenge;
            status.textContent = 'Đã gửi mã. Hãy kiểm tra hộp thư. Mã có hiệu lực trong 10 phút.';
        });
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        if (confirm.disabled || !challenge) return;
        back.disabled = true;
        request('Đang xác nhận mã…', async () => {
            const result = await api('/register', 'POST', { ...credentials, challenge, code: codeInput.value });
            if (isCurrent()) completeAuth(result);
            else if (result.user) await refreshAccount();
        });
    });
    resend.addEventListener('click', sendCode);
    back.addEventListener('click', () => showAuth('register', credentials));
    codeInput.focus();
    sendCode();
}

function showAuth(mode = 'login', draft) {
    const registering = mode === 'register';
    const content = openDialog(registering ? 'Tạo tài khoản' : 'Đăng nhập', `
        <div class="actions dialog-tabs">
            <button class="button ${registering ? 'secondary' : ''}" type="button" data-mode="login">Đăng nhập</button>
            <button class="button ${registering ? '' : 'secondary'}" type="button" data-mode="register">Đăng ký</button>
        </div>
        <form class="stack">
            ${registering ? `
                <div class="field-row">
                    <label>Họ và tên đệm <input name="lastName" autocomplete="family-name" maxlength="20" required></label>
                    <label>Tên <input name="firstName" autocomplete="given-name" maxlength="40" required></label>
                </div>
                <label>Vai trò <select name="role"><option value="student">Học sinh</option><option value="teacher">Giáo viên</option></select></label>` : ''}
            <label>Email <input name="email" type="email" autocomplete="email" maxlength="254" required></label>
            <label>Mật khẩu <input name="password" type="password" autocomplete="${registering ? 'new-password' : 'current-password'}"
                ${registering ? 'minlength="8" data-password-rules="register-password-rules"' : ''} maxlength="128" required></label>
            ${registering ? `<label>Nhập lại mật khẩu <input name="confirm" type="password" autocomplete="new-password"
                minlength="8" maxlength="128" required></label>` : ''}
            <button class="button" type="submit">${registering ? 'Gửi mã xác nhận' : 'Đăng nhập'}</button>
            ${feedback}
        </form>
        ${!registering ? `<div class="actions account-service">
            ${accountOptions.google ? '<a class="button secondary" href="/api/auth/google">Tiếp tục với Google</a>' : ''}
            ${accountOptions.passwordReset ? '<button class="button text" type="button" data-forgot>Quên mật khẩu</button>' : ''}
        </div>` : ''}`);
    content.querySelector('[data-forgot]')?.addEventListener('click', showForgotPassword);
    content.querySelectorAll('[data-mode]').forEach((button) => {
        button.addEventListener('click', () => showAuth(button.dataset.mode));
    });
    const form = content.querySelector('form');
    if (registering && draft) {
        for (const field of ['lastName', 'firstName', 'role', 'email', 'password']) {
            form.elements[field].value = draft[field];
        }
        form.elements.confirm.value = draft.password;
        form.elements.email.focus();
    }
    bindForm(form, async (data) => {
        const { confirm, ...credentials } = Object.fromEntries(data);
        if (registering) {
            if (credentials.password !== confirm) throw new Error('Hai mật khẩu phải giống nhau.');
            return showRegistrationCode(credentials);
        }
        completeAuth(await api('/login', 'POST', credentials));
    });
}

function classCard(item) {
    const title = escapeHtml(item.title);
    const tags = (item.tags || []).slice(0, 3);
    return `<article class="class-card">
        <div class="card-copy">
            <span class="card-symbol" aria-hidden="true"></span>
            <h3><a href="#lop/${encodeURIComponent(item.id)}">${title} <span class="card-arrow" aria-hidden="true">↗</span></a></h3>
            <p>${escapeHtml(item.teacher || 'Giáo viên chưa cập nhật')}</p>
            ${item.description ? `<p class="card-description">${escapeHtml(item.description)}</p>` : ''}
            ${tags.length ? `<ul class="card-tags">${tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join('')}</ul>` : ''}
            <span class="meta card-members">${escapeHtml(item.memberCount)} học viên</span>
        </div>
    </article>`;
}

function classFormFields(item, inline = false) {
    const title = `<label>Tên lớp <input name="title" maxlength="40" value="${escapeHtml(item?.title)}" required></label>`;
    const description = `<label>Mô tả <textarea name="description" maxlength="300">${escapeHtml(item?.description)}</textarea></label>`;
    const teacher = !item && user?.role === 'admin' ? `<label>Giáo viên phụ trách <select name="teacherId" disabled>
        <option value="">Quản trị viên phụ trách</option>
    </select><span class="meta" data-teacher-options-status role="status"></span></label>` : '';
    const options = window.classTools.classFields(item, featureTools());
    const submit = `<button class="button" type="submit">${inline ? 'Tạo lớp' : 'Lưu lớp học'}</button>`;
    const fields = inline ? `
        <div class="admin-class-fields">${title}${teacher}</div>
        ${description}
        <div class="admin-class-fields">${options}</div>
        <div class="actions">${submit}</div>` : `${title}${description}${teacher}${options}${submit}`;
    return fields + feedback;
}

async function loadClassTeachers(form) {
    const select = form.elements.teacherId;
    const submit = form.querySelector('[type="submit"]');
    if (!select || submit.disabled) return;
    const status = form.querySelector('[data-teacher-options-status]');
    const teacherId = select.value;
    select.disabled = true;
    submit.disabled = true;
    status.textContent = 'Đang tải danh sách giáo viên…';
    status.classList.remove('error');
    try {
        const { teachers } = await api('/admin/class-teachers');
        select.replaceChildren(new Option('Quản trị viên phụ trách', ''));
        teachers.forEach(teacher => select.add(new Option(`${teacher.name} · ${teacher.email}`, teacher.id)));
        const selectionUnavailable = teacherId && !teachers.some(teacher => teacher.id === teacherId);
        select.value = selectionUnavailable ? '' : teacherId;
        status.textContent = selectionUnavailable ? 'Giáo viên đã chọn không còn khả dụng. Hãy kiểm tra lại người phụ trách.' : '';
        if (!teacherId && !teachers.length) status.textContent = 'Chưa có giáo viên đang hoạt động để phân công.';
    } catch (error) {
        status.textContent = error.message;
        status.classList.add('error');
    } finally {
        select.disabled = false;
        submit.disabled = false;
    }
}

function bindClassForm(form, item) {
    bindForm(form, async (data) => {
        const result = await api(item ? '/classes/' + encodeURIComponent(item.id) : '/classes',
            item ? 'PATCH' : 'POST', { ...Object.fromEntries(data), ...window.classTools.classData(data) });
        form.closest('dialog')?.close();
        if (!form.isConnected) return;
        const destination = '#lop/' + encodeURIComponent(result.class.id);
        if (location.hash === destination) render();
        else location.hash = destination;
    });
}

function showClassForm(item) {
    const content = openDialog(item ? 'Chỉnh sửa lớp học' : 'Tạo lớp học',
        `<form class="stack">${classFormFields(item)}</form>`);
    const form = content.querySelector('form');
    loadClassTeachers(form);
    bindClassForm(form, item);
}

async function renderCatalog(panel, mine) {
    if (mine && !user) return renderLoginPrompt(panel, 'Đăng nhập để xem lớp của bạn.');
    if (!mine) {
        main.classList.add('is-home');
        panel.append(document.querySelector('#hero').content.cloneNode(true));
    }
    panel.insertAdjacentHTML('beforeend', `
        <section class="catalog${mine ? '' : ' container'}" aria-labelledby="catalog-title">
            <div class="section-heading">
                <div class="heading-copy">
                    <h2 id="catalog-title">${mine ? 'Lớp của tôi' : 'Tìm lớp học'}</h2>
                    ${mine ? '<p>Các lớp bạn đang dạy hoặc tham gia.</p>' : ''}
                </div>
                ${!mine ? `<form class="search">
                    <input name="q" type="search" aria-label="Tìm lớp học" placeholder="Tên lớp hoặc giáo viên" maxlength="100">
                    <button class="button secondary" type="submit">Tìm kiếm</button>
                </form>` : ''}
                ${['teacher', 'admin'].includes(user?.role) ? '<button class="button" type="button" data-create>Tạo lớp</button>' : ''}
            </div>
            <div class="class-list" aria-live="polite"></div>
        </section>`);
    const list = panel.querySelector('.class-list');
    const search = panel.querySelector('.search');
    let latestSearch = 0;
    async function loadClasses(term = '') {
        const request = ++latestSearch;
        list.innerHTML = notice('Đang tải lớp học…');
        try {
            const query = new URLSearchParams(mine ? { mine: '1' } : { q: term });
            const tag = panel.querySelector('[data-class-tag]')?.value;
            if (tag) query.set('tag', tag);
            if (panel.querySelector('[data-class-recommend]')?.value === '1') query.set('recommend', '1');
            const { classes } = await api('/classes?' + query);
            if (request !== latestSearch) return;
            list.innerHTML = classes.length
                ? `<div class="cards">${classes.map(classCard).join('')}</div>`
                : notice(mine ? 'Bạn chưa có lớp học nào.' : term ? 'Không tìm thấy lớp phù hợp.' : 'Chưa có lớp học nào được công bố.');
        } catch (error) {
            if (request === latestSearch) list.innerHTML = notice(error.message, true);
        }
    }
    search?.addEventListener('submit', (event) => {
        event.preventDefault();
        loadClasses(search.elements.q.value.trim());
    });
    panel.querySelector('[data-browse]')?.addEventListener('click', () => {
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        panel.querySelector('.catalog').scrollIntoView({ behavior });
        search.elements.q.focus({ preventScroll: true });
    });
    panel.querySelector('[data-create]')?.addEventListener('click', () => showClassForm());
    if (!mine) {
        await window.classTools.mountCatalog(panel, featureTools());
        for (const filter of panel.querySelectorAll('[data-class-tag], [data-class-recommend]')) {
            filter.addEventListener('change', () => loadClasses(search.elements.q.value.trim()));
        }
    }
    await loadClasses();
}

function renderLoginPrompt(panel, message) {
    panel.innerHTML = `<div class="panel stack"><p>${escapeHtml(message)}</p><div><button class="button" type="button">Đăng nhập</button></div></div>`;
    panel.querySelector('button').addEventListener('click', () => showAuth());
}

function feedPost(post, canWrite) {
    return `<article class="panel">
        <h3>${escapeHtml(post.author || 'Thành viên')}</h3>
        <p class="meta">${formatDate(post.createdAt)}</p>
        <p class="body-text">${escapeHtml(post.body)}</p>
        ${post.comments.map((comment) => `<div class="comment">
            <strong>${escapeHtml(comment.author || 'Thành viên')}</strong>
            <span class="meta"> · ${formatDate(comment.createdAt)}</span>
            <p class="body-text">${escapeHtml(comment.body)}</p>
        </div>`).join('')}
        ${canWrite ? `<form class="stack" data-post="${escapeHtml(post.id)}">
            <label>Bình luận <input name="body" maxlength="500" required></label>
            <div><button class="button secondary" type="submit">Gửi bình luận</button></div>
            ${feedback}
        </form>` : ''}
    </article>`;
}

async function renderClass(panel, id, section, chapterId) {
    const result = await api('/classes/' + encodeURIComponent(id));
    const item = result.class;
    const basePath = '/classes/' + encodeURIComponent(item.id);
    const canManage = item.owns || user?.role === 'admin';
    const canEditExams = canManage && item.active;
    const canRead = canManage || item.joined;
    const canWrite = item.active && (item.owns || item.joined);
    const canManageChapters = user?.role === 'admin' || (user?.role === 'teacher' && item.owns);
    const canViewChapters = item.active && (canManageChapters || (user?.role === 'student' && item.joined));
    const sections = [
        ['chapters', 'Chương học'], ['discussion', 'Thảo luận'], ['exams', 'Bài kiểm tra'], ['reviews', 'Đánh giá lớp']
    ];
    const requestedSection = section === 'videos' ? 'chapters' : section;
    const initialSection = sections.some(([name]) => name === requestedSection)
        ? requestedSection : canViewChapters ? 'chapters' : 'discussion';
    let selectedChapter = initialSection === 'exams' ? chapterId : undefined;
    panel.innerHTML = `
        <a class="back-link" href="#kham-pha">← Khám phá lớp học</a>
        <section class="page-heading class-heading">
            <h1>${escapeHtml(item.title)}</h1>
            <p>${escapeHtml(item.description || '')}</p>
            <p class="meta">${escapeHtml(item.teacher || 'Giáo viên chưa cập nhật')} · ${item.memberCount} học viên</p>
            <div class="actions">
                ${canManage ? '<button class="button secondary" type="button" data-edit>Sửa lớp</button>' : ''}
                ${user?.role === 'student' && item.joined ? '<button class="button secondary" type="button" data-join="leave">Rời lớp</button>'
                    : !canRead && (!user || user.role === 'student') ? '<button class="button" type="button" data-join="join">Tham gia lớp</button>' : ''}
                ${feedback}
            </div>
        </section>
        <div class="class-workspace">
            <div class="class-rail" role="tablist" aria-label="Trong lớp" aria-orientation="vertical">
                <p aria-hidden="true">Trong lớp</p>
                ${sections.map(([name, label]) => `<button id="class-tab-${name}" type="button" role="tab"
                    data-class-tab="${name}" aria-controls="class-area-${name}"
                    aria-selected="${name === initialSection}" tabindex="${name === initialSection ? 0 : -1}">${label}</button>`).join('')}
            </div>
            <div class="class-content">
                <section class="stack class-section" id="class-area-chapters" data-class-area="chapters" role="tabpanel"
                    aria-labelledby="class-tab-chapters" tabindex="0" ${initialSection === 'chapters' ? '' : 'hidden'}>
                    <div class="actions">
                        <h2>Chương học</h2>
                        ${canViewChapters && canManageChapters ? '<button class="button secondary" type="button" data-chapter-add>Tạo chương</button>' : ''}
                    </div>
                    <div class="stack" data-chapter-list>${notice(!item.active ? 'Lớp học đang khóa.' :
                        canViewChapters ? 'Đang tải chương học…' : 'Tham gia lớp để xem chương học.')}</div>
                </section>
                <section class="stack class-section" id="class-area-discussion" data-class-area="discussion" role="tabpanel"
                    aria-labelledby="class-tab-discussion" tabindex="0" ${initialSection === 'discussion' ? '' : 'hidden'}>
                    <h2>Thảo luận</h2>
                    ${canWrite ? `<form class="panel stack" data-new-post>
                        <label>Bài đăng mới <textarea name="body" maxlength="500" required></textarea></label>
                        <div><button class="button" type="submit">Đăng bài</button></div>
                        ${feedback}
                    </form>` : ''}
                    ${canRead ? result.posts.map((post) => feedPost(post, canWrite)).join('') || notice('Lớp chưa có bài đăng.')
                        : notice('Tham gia lớp để xem bài đăng và bình luận.')}
                </section>
                <section class="stack class-section" id="class-area-exams" data-class-area="exams" role="tabpanel"
                    aria-labelledby="class-tab-exams" tabindex="0" ${initialSection === 'exams' ? '' : 'hidden'}>
                    <div class="actions"><h2>Bài kiểm tra</h2>
                    ${canEditExams ? '<button class="button secondary" type="button" data-exam-create>Tạo bài trắc nghiệm</button>' : ''}</div>
                    <div data-exam-list>${notice(canRead ? 'Đang tải bài kiểm tra…' : 'Tham gia lớp để xem bài kiểm tra.')}</div>
                </section>
                <section class="class-section" id="class-area-reviews" data-class-area="reviews" role="tabpanel"
                    aria-labelledby="class-tab-reviews" tabindex="0" ${initialSection === 'reviews' ? '' : 'hidden'}>
                    ${!item.active ? notice('Lớp học đang khóa.') : ''}
                </section>
            </div>
        </div>`;
    panel.querySelector('[data-edit]')?.addEventListener('click', () => showClassForm(item));
    const join = panel.querySelector('[data-join]');
    join?.addEventListener('click', () => {
        if (!user) return showAuth();
        return runAction(join, async () => {
            await api(basePath + '/' + join.dataset.join, 'POST');
            render();
        }, join.parentElement.querySelector('.feedback'));
    });
    for (const form of panel.querySelectorAll('[data-post], [data-new-post]')) {
        bindForm(form, async (data) => {
            const path = basePath + '/posts' + (form.dataset.post ? '/' + encodeURIComponent(form.dataset.post) + '/comments' : '');
            await api(path, 'POST', { body: data.get('body'), attachments: await window.classTools.attachmentData(data) });
            render();
        });
    }
    const tools = featureTools();
    window.classTools.mountClass(panel, item, result.posts, tools);

    let chapterOptions;
    function getChapterOptions() {
        if (!canViewChapters) return undefined;
        chapterOptions ??= api(basePath + '/chapters').then(result => result.chapters).catch(() => {
            chapterOptions = undefined;
        });
        return chapterOptions;
    }

    const tabList = panel.querySelector('.class-rail');
    const tabs = [...tabList.querySelectorAll('[data-class-tab]')];
    const areas = Object.fromEntries([...panel.querySelectorAll('[data-class-area]')].map(area => [area.dataset.classArea, area]));
    const loaded = new Set();
    const examList = panel.querySelector('[data-exam-list]');
    let activeSection = initialSection;

    function loadSection(name) {
        if (loaded.has(name)) return;
        loaded.add(name);
        if (name === 'chapters' && canViewChapters) {
            return window.classChapters.mount(areas.chapters, item, tools, {
                onChaptersLoaded: chapters => {
                    chapterOptions = chapters;
                    loaded.delete('exams');
                    if (activeSection === 'exams') loadSection('exams');
                },
                onCreateExam: canEditExams ? chapter => showExamForm(chapter.id, true) : undefined,
                onViewExams: chapter => activate('exams', chapter.id, true)
            });
        }
        if (name === 'reviews' && item.active) return window.classTools.mountReviews(areas.reviews, item, tools);
        if (name === 'exams' && canRead) {
            const list = document.createElement('div');
            list.className = 'stack';
            list.innerHTML = notice('Đang tải bài kiểm tra…');
            examList.replaceChildren(list);
            return window.examTools.renderList(tools, list, basePath, canManage, canEditExams, getChapterOptions(), selectedChapter);
        }
    }

    async function activate(name, filter, focusTab = false) {
        if (name === 'exams' && (activeSection !== name || filter !== selectedChapter)) {
            loaded.delete('exams');
            selectedChapter = filter;
        }
        activeSection = name;
        for (const tab of tabs) {
            const selected = tab.dataset.classTab === name;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            areas[tab.dataset.classTab].hidden = !selected;
            if (selected && focusTab) tab.focus();
        }
        const hash = '#lop/' + encodeURIComponent(id) + '/' + name + (filter ? '/' + encodeURIComponent(filter) : '');
        history.replaceState(history.state, '', hash);
        await loadSection(name);
    }

    function showExamForm(chapter, fromChapter = false) {
        const examTools = fromChapter ? {
            ...tools,
            render: savedChapter => activate('exams', savedChapter || undefined, true)
        } : tools;
        return window.examTools.showForm(examTools, basePath, undefined, getChapterOptions(), chapter);
    }
    panel.querySelector('[data-exam-create]')?.addEventListener('click', () => showExamForm(selectedChapter));
    tabs.forEach(tab => tab.addEventListener('click', () => activate(tab.dataset.classTab)));
    tabList.addEventListener('keydown', event => {
        const index = tabs.indexOf(event.target);
        if (index < 0) return;
        let next;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;
        if (next === undefined) return;
        event.preventDefault();
        activate(tabs[next].dataset.classTab, undefined, true);
    });
    await loadSection(initialSection);
}

async function renderAdmin(panel) {
    if (user?.role !== 'admin') {
        panel.innerHTML = notice('Trang này dành cho quản trị viên.', true);
        return;
    }
    panel.innerHTML = `<div class="page-heading"><h1>Quản trị</h1></div>
        <div class="admin-tabs" role="tablist" aria-label="Quản trị">
            <button class="admin-tab" id="admin-users-tab" type="button" role="tab" data-admin-users
                aria-controls="admin-users-panel" aria-selected="true">Người dùng</button>
            <button class="admin-tab" id="admin-classes-tab" type="button" role="tab" data-create tabindex="-1"
                aria-controls="admin-classes-panel" aria-selected="false">Tạo lớp</button>
        </div>
        <section id="admin-users-panel" role="tabpanel" aria-labelledby="admin-users-tab">
            <div id="admin-accounts"></div>
            <section class="class-admin">
                <h2>Duyệt giáo viên</h2>
                <div data-pending-teachers>${notice('Đang tải giáo viên chờ duyệt…')}</div>
            </section>
        </section>
        <section id="admin-classes-panel" role="tabpanel" aria-labelledby="admin-classes-tab" tabindex="0" hidden>
            <section class="panel stack admin-create-class">
                <h2>Tạo lớp học</h2>
                <form class="stack admin-class-form" data-admin-class-form>${classFormFields(null, true)}</form>
            </section>
        </section>`;

    const tools = featureTools();
    const accounts = panel.querySelector('#admin-accounts');
    const pendingTeachers = panel.querySelector('[data-pending-teachers]');
    const usersPanel = panel.querySelector('#admin-users-panel');
    const classesPanel = panel.querySelector('#admin-classes-panel');
    const classForm = classesPanel.querySelector('[data-admin-class-form]');
    const classAdmin = window.classTools.mountAdmin(classesPanel, tools);
    bindClassForm(classForm);
    const refreshAccounts = window.community.mountAdminUsers(accounts, tools, (transferredClasses = 0) => Promise.all([
        loadPendingTeachers(),
        transferredClasses > 0 && classAdmin.then(refreshClasses => refreshClasses())
    ]));

    const tabList = panel.querySelector('[role="tablist"]');
    const tabs = [...tabList.querySelectorAll('[role="tab"]')];
    function selectTab(tab) {
        const showClasses = tab === tabs[1];
        const openingClasses = showClasses && classesPanel.hidden;
        usersPanel.hidden = showClasses;
        classesPanel.hidden = !showClasses;
        tabs.forEach(choice => {
            choice.setAttribute('aria-selected', String(choice === tab));
            choice.tabIndex = choice === tab ? 0 : -1;
        });
        if (openingClasses) loadClassTeachers(classForm);
    }
    tabs.forEach(tab => tab.addEventListener('click', () => selectTab(tab)));
    tabList.addEventListener('keydown', event => {
        const index = tabs.indexOf(event.target);
        if (index < 0) return;
        let next;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = tabs[1 - index];
        if (event.key === 'Home') next = tabs[0];
        if (event.key === 'End') next = tabs[1];
        if (!next) return;
        event.preventDefault();
        selectTab(next);
        next.focus();
    });

    pendingTeachers.addEventListener('click', (event) => {
        const button = event.target.closest('[data-approve]');
        if (!button) return;
        runAction(button, async () => {
            await api('/admin/users/' + encodeURIComponent(button.dataset.approve) + '/teacher-application', 'POST', { approve: true });
            await Promise.all([refreshAccounts(), loadPendingTeachers()]);
        }, button.parentElement.querySelector('.feedback'));
    });

    let latestTeacherLoad = 0;
    async function loadPendingTeachers() {
        const request = ++latestTeacherLoad;
        try {
            const { teachers } = await api('/admin/teachers');
            if (request !== latestTeacherLoad) return;
            pendingTeachers.innerHTML = teachers.length ? `<div class="panel">${teachers.map((teacher) => `<div class="list-row">
                <div><h3>${escapeHtml(fullName(teacher))}</h3><p class="meta">${escapeHtml(teacher.email)}</p>${feedback}</div>
                <button class="button" type="button" data-approve="${escapeHtml(teacher.id)}">Phê duyệt</button>
            </div>`).join('')}</div>` : notice('Không có tài khoản giáo viên chờ duyệt.');
        } catch (error) {
            if (request === latestTeacherLoad) pendingTeachers.innerHTML = notice(error.message, true);
        }
    }

    await Promise.all([loadPendingTeachers(), classAdmin]);
}

async function render() {
    const panel = document.createElement('div');
    main.classList.remove('is-home');
    view.replaceChildren(panel);
    try {
        renderHeader();
        const { page, id, parts } = currentRoute();
        if (page === 'lop' || page === 'thi' || page === 'quan-tri') {
            panel.innerHTML = notice('Đang tải…');
            if (page === 'lop') await renderClass(panel, id, parts[2], parts[3]);
            if (page === 'thi') {
                if (!user) renderLoginPrompt(panel, 'Đăng nhập để làm bài kiểm tra.');
                else await window.examTools.renderAttempt(featureTools(), panel, id);
            }
            if (page === 'quan-tri') await renderAdmin(panel);
        } else if (window.community.canRender(parts)) {
            await window.community.render(panel, parts, featureTools());
            if (page === 'profile' && (!id || id === user?.id)) addGoogleLink(panel);
        } else if (page === 'reset') {
            renderReset(panel, id);
        } else if (page === 'google') {
            renderGoogleStatus(panel, id);
        } else {
            await renderCatalog(panel, page === 'lop-cua-toi');
        }
    } catch (error) {
        panel.innerHTML = notice(error.message, true);
    }
}

document.querySelector('#sign-in').addEventListener('click', () => showAuth());
window.addEventListener('hashchange', () => {
    if (hasInitialized) {
        setMenuOpen(false);
        window.scrollTo(0, 0);
        render();
    }
});
Promise.allSettled([api('/me'), api('/auth/options')]).then(([session, options]) => {
    if (session.status === 'fulfilled') user = session.value.user;
    if (options.status === 'fulfilled') accountOptions = options.value;
    hasInitialized = true;
    render();
});
