'use strict';

(() => {
    const labels = { student: 'Học sinh', teacher: 'Giáo viên', admin: 'Quản trị viên' };
    const genders = [[1, 'Nam'], [2, 'Nữ'], [3, 'Khác']];
    const applicationLabels = { pending: 'Chờ duyệt', rejected: 'Đã từ chối', approved: 'Đã phê duyệt' };
    const name = person => [person.lastName, person.firstName].filter(Boolean).join(' ');
    const segment = value => encodeURIComponent(value);
    const changed = () => window.dispatchEvent(new Event('community:unread-change'));

    function route(parts) {
        if (Array.isArray(parts)) return parts.filter(Boolean);
        if (typeof parts === 'string') return parts.replace(/^#?\/?/, '').split('/');
        return [parts.page, parts.id, parts.section].filter(Boolean);
    }

    function canRender(parts) {
        const [page] = route(parts);
        return ['profile', 'messages', 'notifications'].includes(page);
    }

    function schedule(panel, action) {
        const tick = async () => {
            if (!panel.isConnected) return;
            if (!document.hidden) {
                try { await action(); } catch { /* Keep the current view available until the next refresh. */ }
            }
            setTimeout(tick, 8000);
        };
        setTimeout(tick, 8000);
    }

    function putFeedback(element, message) {
        element.classList.remove('error');
        element.textContent = message;
    }

    function imageValue(file) {
        return new Promise((resolve, reject) => {
            if (!file?.size || file.size > 90 * 1024) {
                reject(new Error('Chọn ảnh PNG, JPEG hoặc WebP tối đa 90 KB.'));
                return;
            }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(file);
        });
    }

    async function profile(panel, id, tools) {
        const { api, escapeHtml: esc, feedback, bindForm, runAction, render, user } = tools;
        const { profile: person, isOwn } = await api('/profile' + (id ? '/' + segment(id) : ''));
        if (isOwn && person.role !== user.role) await tools.refreshAccount?.();
        const application = isOwn && person.role === 'student' ? (await api('/teacher-application')).application : null;
        panel.innerHTML = `<div class="stack">
            <header class="page-heading class-heading">
                ${person.cover ? `<img class="profile-cover" src="${esc(person.cover)}" alt="Ảnh bìa">` : ''}
                <div class="list-row">
                    <div><h1>${esc(name(person))}</h1>
                    <p data-profile-role>${esc(labels[person.role])}${person.alias ? ` · @${esc(person.alias)}` : ''}</p></div>
                    ${person.avatar ? `<img class="profile-avatar" src="${esc(person.avatar)}" width="88" height="88" alt="Ảnh đại diện">` : ''}
                </div>
                <p class="body-text" data-profile-bio ${person.bio ? '' : 'hidden'}>${esc(person.bio)}</p>
                <div class="actions"><span class="pill"><span data-profile-likes>${esc(person.likes)}</span> lượt thích</span>
                    <span class="pill"><span data-profile-views>${esc(person.views)}</span> lượt xem</span>
                    ${isOwn ? '' : `<a class="button" href="#messages/${segment(person.id)}">Nhắn tin</a>
                        <button class="button secondary" type="button" data-like-profile ${person.liked ? 'disabled' : ''}>
                            ${person.liked ? 'Đã thích hôm nay' : 'Thích hồ sơ'}</button>`}
                </div>${feedback}
            </header>
            ${isOwn ? `<div class="class-layout">
                <section class="panel"><h2>Thông tin cá nhân</h2><p class="meta">${esc(person.email)}</p>
                    <form class="stack" data-personal>
                        <div class="field-row">
                            <label>Họ và tên đệm <input name="lastName" autocomplete="family-name" value="${esc(person.lastName)}" maxlength="20" required></label>
                            <label>Tên <input name="firstName" autocomplete="given-name" value="${esc(person.firstName)}" maxlength="40" required></label>
                        </div>
                        <div class="field-row">
                            <label>Ngày sinh <input name="dob" type="date" value="${esc(person.dob)}"></label>
                            <label>Giới tính <select name="gender"><option value="">Không hiển thị</option>${genders.map(([value, title]) =>
                                `<option value="${value}"${value === person.gender ? ' selected' : ''}>${title}</option>`).join('')}</select></label>
                        </div>
                        <div class="field-row">
                            <label>Số điện thoại <input name="phone" type="tel" autocomplete="tel" value="${esc(person.phone)}" maxlength="11"></label>
                            <label>Bí danh <input name="alias" value="${esc(person.alias)}" maxlength="20"></label>
                        </div>
                        <label>Giới thiệu <textarea name="bio" maxlength="300">${esc(person.bio)}</textarea></label>
                        <div><button class="button" type="submit">Lưu hồ sơ</button></div>${feedback}
                    </form>
                </section>
                <div class="stack">
                    <section class="panel"><h2>Ảnh hồ sơ</h2><p class="meta">PNG, JPEG hoặc WebP, tối đa 90 KB mỗi ảnh.</p>
                        ${[['avatar', 'Ảnh đại diện'], ['cover', 'Ảnh bìa']].map(([value, title]) => `<form class="stack" data-image="${value}">
                            <label>${title}<input name="image" type="file" accept="image/png,image/jpeg,image/webp" required></label>
                            <div><button class="button secondary" type="submit">Cập nhật ${title.toLowerCase()}</button></div>${feedback}
                        </form>`).join('')}
                    </section>
                    <section class="panel"><h2>Đổi mật khẩu</h2>
                        <form class="stack" data-password>
                            <label>Mật khẩu hiện tại<input name="currentPassword" type="password" autocomplete="current-password" maxlength="128" required></label>
                            <label>Mật khẩu mới<input name="password" type="password" autocomplete="new-password" data-password-rules="profile-password-rules" minlength="8" maxlength="128" required></label>
                            <div><button class="button secondary" type="submit">Đổi mật khẩu</button></div>${feedback}
                        </form>
                    </section>
                    ${person.role === 'student' ? `<section class="panel" data-teacher-application><h2>Đăng ký làm giáo viên</h2>
                        ${application ? `<p>${esc(applicationLabels[application.status])}</p>${application.reason ? `<p class="body-text">${esc(application.reason)}</p>` : ''}` : ''}
                        <div class="actions"><button class="button secondary" type="button" data-application>
                            ${!application ? 'Gửi yêu cầu' : application.status === 'rejected' ? 'Xóa yêu cầu đã từ chối' : 'Hủy yêu cầu'}
                        </button></div>${feedback}</section>` : ''}
                </div></div>` : ''}
        </div>`;
        if (!isOwn) {
            const interactions = '/profile/' + segment(person.id) + '/interactions/';
            api(interactions + 'view', 'POST').then(result => {
                panel.querySelector('[data-profile-views]').textContent = result.count;
            }).catch(() => {});
            const button = panel.querySelector('[data-like-profile]');
            button.addEventListener('click', async () => {
                let saved = false;
                await runAction(button, async () => {
                    const { count } = await api(interactions + 'like', 'POST');
                    panel.querySelector('[data-profile-likes]').textContent = count;
                    button.textContent = 'Đã thích hôm nay';
                    saved = true;
                }, panel.querySelector('.feedback'));
                button.disabled = saved;
            });
            return;
        }
        const form = panel.querySelector('[data-personal]');
        bindForm(form, async data => {
            await api('/profile', 'PUT', Object.fromEntries(data));
            await tools.refreshAccount?.();
            panel.querySelector('h1').textContent = `${data.get('lastName').trim()} ${data.get('firstName').trim()}`;
            const alias = data.get('alias').trim();
            panel.querySelector('[data-profile-role]').textContent = labels[person.role] + (alias ? ` · @${alias}` : '');
            const bio = panel.querySelector('[data-profile-bio]');
            bio.textContent = data.get('bio').trim();
            bio.hidden = !bio.textContent;
            putFeedback(form.querySelector('.feedback'), 'Đã lưu hồ sơ.');
        });
        const password = panel.querySelector('[data-password]');
        bindForm(password, async data => {
            await api('/profile/password', 'PUT', Object.fromEntries(data));
            password.reset();
            putFeedback(password.querySelector('.feedback'), 'Đã đổi mật khẩu.');
        });
        panel.querySelectorAll('[data-image]').forEach(imageForm => {
            bindForm(imageForm, async data => {
                await api('/profile/images/' + imageForm.dataset.image, 'PUT', { data: await imageValue(data.get('image')) });
                render();
            });
        });
        const button = panel.querySelector('[data-application]');
        button?.addEventListener('click', () => runAction(button, async () => {
            await api('/teacher-application', application ? 'DELETE' : 'POST');
            render();
        }, panel.querySelector('[data-teacher-application] .feedback')));
    }

    async function messages(panel, id, tools) {
        const { api, escapeHtml: esc, bindForm, feedback, formatDate, notice, runAction, user } = tools;
        const path = id ? '/messages/' + segment(id) : null;
        const thread = path ? await api(path) : null;
        panel.innerHTML = `<div class="page-heading"><h1>Tin nhắn</h1></div>
            <div class="class-layout">
                <div class="stack">
                    ${thread ? `<section class="panel stack">
                        <h2>${thread.peer.active ? `<a href="#profile/${segment(thread.peer.id)}">${esc(name(thread.peer))}</a>` : esc(name(thread.peer))}</h2>
                        <div><button class="button secondary" type="button" data-older>Tải tin nhắn cũ</button></div>
                        <div class="stack" aria-label="Lịch sử tin nhắn" data-messages></div>
                        ${thread.peer.active ? `<form class="stack" data-send>
                            <label>Tin nhắn mới<textarea name="content" maxlength="500" required></textarea></label>
                            <div><button class="button" type="submit">Gửi tin nhắn</button></div>${feedback}
                        </form>` : notice('Tài khoản này hiện chưa hoạt động.')}
                        <div data-thread-feedback>${feedback}</div>
                    </section>` : notice('Chọn một cuộc trò chuyện hoặc tìm người cần nhắn tin.')}
                </div>
                <aside class="stack">
                    <section class="panel"><h2>Tìm người dùng</h2>
                        <form class="stack" data-search>
                            <label>Tên, bí danh hoặc mã người dùng <input name="q" type="search" maxlength="60" required></label>
                            <div><button class="button secondary" type="submit">Tìm kiếm</button></div>${feedback}
                        </form><div class="stack" data-people></div>
                    </section>
                    <section class="panel stack"><h2>Cuộc trò chuyện</h2><div data-conversations></div>
                        <div><button class="button secondary" type="button" data-read-all>Đánh dấu tin nhắn đã đọc</button></div>${feedback}
                    </section>
                </aside>
            </div>`;
        bindForm(panel.querySelector('[data-search]'), async data => {
            const { people } = await api('/people?q=' + segment(data.get('q')));
            panel.querySelector('[data-people]').innerHTML = people.length ? people.map(person => `<div class="list-row">
                <a href="#profile/${segment(person.id)}">${esc(name(person))}</a>
                <a class="button secondary" href="#messages/${segment(person.id)}">Nhắn tin</a>
            </div>`).join('') : notice('Không tìm thấy người dùng.');
        });
        let lastConversations;
        async function refreshConversations() {
            const { conversations } = await api('/messages');
            const output = panel.querySelector('[data-conversations]');
            const markup = conversations.length ? conversations.map(conversation => `<div class="list-row">
                <div><a href="#messages/${segment(conversation.id)}">${esc(name(conversation))}</a>
                <p class="meta">${esc(conversation.preview)}</p></div>
                ${Number(conversation.unread) ? `<span class="pill">${esc(conversation.unread)} chưa đọc</span>` : ''}
            </div>`).join('') : notice('Chưa có cuộc trò chuyện.');
            if (markup !== lastConversations) {
                output.innerHTML = markup;
                lastConversations = markup;
            }
        }
        const readAll = panel.querySelector('[data-read-all]');
        readAll.addEventListener('click', () => runAction(readAll, async () => {
            await api('/messages/read-all', 'POST');
            changed();
            await refreshConversations();
        }, readAll.closest('section').querySelector('.feedback')));
        if (!thread) {
            await refreshConversations();
            schedule(panel, refreshConversations);
            return;
        }
        const history = panel.querySelector('[data-messages]');
        const older = panel.querySelector('[data-older]');
        const saved = new Map();
        let cursor;
        let lastMessages;
        async function showMessages(result, updateCursor) {
            if (updateCursor) cursor = result.olderBefore;
            older.hidden = cursor == null;
            for (const message of result.messages) saved.set(message.id, message);
            const displayed = Array.from(saved.values()).sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id - b.id);
            const markup = displayed.length ? displayed.map(message => `<article class="comment">
                <p class="meta"><strong>${message.senderId === user.id ? 'Bạn' : esc(name(thread.peer))}</strong> · ${esc(formatDate(message.sentAt))}</p>
                <p class="body-text">${esc(message.content)}</p></article>`).join('') : notice('Chưa có tin nhắn.');
            if (markup !== lastMessages) {
                history.innerHTML = markup;
                lastMessages = markup;
            }
            const unread = result.messages.filter(item => item.senderId !== user.id && !item.isRead).map(item => item.id);
            if (unread.length && panel.isConnected && !document.hidden) {
                await api(path + '/read', 'POST', { ids: unread });
                changed();
            }
        }
        await showMessages(thread, true);
        await refreshConversations();
        const composer = panel.querySelector('[data-send]');
        older.addEventListener('click', async () => {
            await runAction(older, async () => {
                await showMessages(await api(path + '?before=' + segment(cursor)), true);
            }, panel.querySelector('[data-thread-feedback] .feedback'));
        });
        async function refreshThread() {
            await showMessages(await api(path), false);
            await refreshConversations();
        }
        if (composer) bindForm(composer, async data => {
            await api(path, 'POST', { content: data.get('content') });
            composer.reset();
            await refreshThread();
        });
        schedule(panel, refreshThread);
    }

    async function notifications(panel, tools) {
        const { api, escapeHtml: esc, feedback, formatDate, notice, runAction } = tools;
        panel.innerHTML = `<div class="page-heading"><h1>Thông báo</h1></div><section class="panel stack">
            <div class="actions"><button class="button secondary" type="button" data-read-all>Đánh dấu tất cả đã đọc</button></div>
            ${feedback}<div data-notifications></div><div><button class="button secondary" type="button" data-next hidden>Tải thêm</button></div>
        </section>`;
        const list = panel.querySelector('[data-notifications]');
        const status = panel.querySelector('.feedback');
        const next = panel.querySelector('[data-next]');
        let offset = 0;
        let extended = false;
        let lastList;
        async function load(append = false) {
            const result = await api('/notifications?offset=' + (append ? offset : 0));
            offset = result.nextOffset;
            next.hidden = offset == null;
            const rows = result.notifications.map(item => `<article class="list-row">
                <div><h3>${esc(item.title)}</h3><p class="meta">${esc(formatDate(item.sentAt))}</p>
                    ${item.content ? `<p class="body-text">${esc(item.content)}</p>` : ''}
                    ${typeof item.link === 'string' && item.link.startsWith('#') ? `<a href="${esc(item.link)}">Xem nội dung</a>` : ''}</div>
                ${item.isRead ? '' : `<button class="button secondary" type="button" data-notification="${esc(item.id)}">Đánh dấu đã đọc</button>`}
            </article>`).join('');
            if (append) {
                extended = true;
                list.insertAdjacentHTML('beforeend', rows);
            } else if (rows !== lastList) {
                list.innerHTML = rows || notice('Bạn chưa có thông báo.');
                lastList = rows;
            }
        }
        list.addEventListener('click', event => {
            const button = event.target.closest('[data-notification]');
            if (button) runAction(button, async () => {
                await api('/notifications/' + segment(button.dataset.notification) + '/read', 'POST');
                button.remove();
                changed();
            }, status);
        });
        next.addEventListener('click', () => runAction(next, () => load(true), status));
        const all = panel.querySelector('[data-read-all]');
        all.addEventListener('click', () => runAction(all, async () => {
            await api('/notifications/read-all', 'POST');
            list.querySelectorAll('[data-notification]').forEach(button => button.remove());
            changed();
        }, status));
        await load();
        schedule(panel, () => extended ? null : load());
    }

    function mountAdminUsers(panel, tools, onAccountsChanged) {
        const { api, escapeHtml: esc, feedback, bindForm, notice, openDialog, runAction, user } = tools;
        if (user?.role !== 'admin') {
            panel.innerHTML = notice('Trang này dành cho quản trị viên.', true);
            return;
        }
        panel.innerHTML = `<div class="panel stack admin-accounts">
            <div class="actions admin-account-groups" role="group" aria-label="Nhóm tài khoản">
                <button class="button" type="button" data-user-group="staff" aria-pressed="true" aria-controls="account-results">Giáo viên &amp; quản trị</button>
                <button class="button secondary" type="button" data-user-group="students" aria-pressed="false" aria-controls="account-results">Học sinh</button>
            </div>
            <form class="admin-account-search" data-search>
                <div class="admin-account-search-row">
                    <label class="visually-hidden" for="admin-account-query">Tên, email hoặc mã người dùng</label>
                    <input id="admin-account-query" type="search" name="q" maxlength="100" placeholder="Tên, email hoặc mã người dùng">
                    <button class="button secondary" type="submit">Tìm kiếm</button>
                </div>
                ${feedback}
            </form>
            <div class="admin-account-results">
                <div id="account-results" data-users>${notice('Đang tải tài khoản…')}</div>
                <button class="button secondary" type="button" data-next hidden>Tải thêm</button>
                ${feedback}
            </div>
        </div>`;
        const groups = panel.querySelectorAll('[data-user-group]');
        const search = panel.querySelector('[data-search]');
        const list = panel.querySelector('[data-users]');
        const next = panel.querySelector('[data-next]');
        const status = next.parentElement.querySelector('.feedback');
        let group = 'staff';
        let query = '';
        let offset = 0;
        let latestLoad = 0;
        async function load(append = false) {
            const request = ++latestLoad;
            if (!append) next.hidden = true;
            const params = new URLSearchParams({ group, q: query, offset: append ? offset : 0 });
            const result = await api('/admin/users?' + params).catch(error => {
                if (request === latestLoad && panel.isConnected) throw error;
            });
            if (request !== latestLoad || !panel.isConnected) return;
            offset = result.nextOffset;
            next.hidden = offset == null;
            const rows = result.users.map(person => `<div class="list-row" data-user="${esc(person.id)}">
                <div><h3>${esc(name(person))}</h3><p class="meta">${esc(person.email)} · ${esc(labels[person.role])}</p>
                    <p>${person.active ? 'Đang hoạt động' : 'Chưa hoạt động'}${person.applicationStatus ? ` · ${esc(applicationLabels[person.applicationStatus])}` : ''}</p>
                    ${person.reason ? `<p class="body-text">${esc(person.reason)}</p>` : ''}</div>
                <div class="actions">
                    ${person.applicationStatus === 'pending' ? `<button class="button" type="button" data-approve>Phê duyệt</button>
                        <button class="button secondary" type="button" data-reject>Từ chối</button>` : ''}
                    ${person.role === 'student' ? `<button class="button secondary" type="button" data-change-role="teacher"
                        aria-label="Chuyển thành giáo viên: ${esc(name(person))}">Chuyển thành giáo viên</button>` : ''}
                    ${person.role === 'teacher' ? `<button class="button secondary" type="button" data-change-role="student"
                        aria-label="Chuyển thành học sinh: ${esc(name(person))}">Chuyển thành học sinh</button>` : ''}
                    ${person.role !== 'admin' && (person.role !== 'teacher' || person.active || !['pending', 'rejected'].includes(person.applicationStatus)) ?
                        `<button class="button secondary" type="button" data-active="${!person.active}">${person.active ? 'Khóa' : 'Mở khóa'}</button>` : ''}
                </div>
            </div>`).join('');
            if (append) list.insertAdjacentHTML('beforeend', rows);
            else list.innerHTML = rows || notice('Không tìm thấy tài khoản trong nhóm này.');
        }

        function refreshAccounts() {
            return load().catch(error => { list.innerHTML = notice(error.message, true); });
        }

        groups.forEach(button => button.addEventListener('click', () => {
            const selected = button.dataset.userGroup;
            if (selected === group) return;
            group = selected;
            query = search.elements.q.value.trim();
            offset = 0;
            groups.forEach(choice => {
                choice.setAttribute('aria-pressed', String(choice === button));
                choice.classList.toggle('secondary', choice !== button);
            });
            list.innerHTML = notice('Đang tải tài khoản…');
            status.textContent = '';
            status.classList.remove('error');
            refreshAccounts();
        }));
        bindForm(search, async data => {
            query = data.get('q').trim();
            await load();
        });
        list.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            const row = button.closest('[data-user]');
            const endpoint = '/admin/users/' + segment(row.dataset.user);
            const role = button.dataset.changeRole;
            if (role) {
                const title = button.textContent;
                const content = openDialog(title, `<form class="stack" data-role-form>
                    <p>Chuyển tài khoản <strong>${esc(row.querySelector('h3').textContent)}</strong> sang vai trò
                        <strong>${esc(labels[role])}</strong>?</p>
                    ${role === 'student' ? '<p>Nếu tài khoản đang phụ trách lớp, các lớp đó sẽ chuyển sang cho bạn quản lý, kể cả lớp đã khóa.</p>' : ''}
                    <p>Tài khoản sẽ cần đăng nhập lại sau khi đổi vai trò.</p>
                    <div class="actions">
                        <button class="button" type="submit">${esc(title)}</button>
                        <button class="button secondary" type="button" data-role-cancel autofocus>Hủy</button>
                    </div>${feedback}</form>`);
                const form = content.querySelector('[data-role-form]');
                form.querySelector('[data-role-cancel]').addEventListener('click', () => form.closest('dialog').close());
                bindForm(form, async () => {
                    const body = role === 'student' ? { role, transferClasses: true } : { role };
                    const { transferredClasses } = await api(endpoint + '/role', 'PUT', body);
                    if (form.isConnected) form.closest('dialog').close();
                    if (!panel.isConnected) return;
                    status.classList.remove('error');
                    status.textContent = `Đã chuyển vai trò thành ${labels[role].toLowerCase()}.`
                        + (transferredClasses > 0 ? ` Đã chuyển ${transferredClasses} lớp sang cho bạn quản lý.` : '');
                    try {
                        await Promise.all([load(), onAccountsChanged?.(transferredClasses)]);
                    } catch (error) {
                        status.textContent += ' ' + error.message;
                        status.classList.add('error');
                    }
                });
                return;
            }
            if (button.hasAttribute('data-reject')) {
                const dialog = openDialog('Từ chối yêu cầu giáo viên', `<form class="stack">
                    <label>Lý do từ chối<textarea name="reason" maxlength="200" required></textarea></label>
                    <div><button class="button" type="submit">Từ chối yêu cầu</button></div>${feedback}</form>`);
                bindForm(dialog.querySelector('form'), async data => {
                    await api(endpoint + '/teacher-application', 'POST', { approve: false, reason: data.get('reason') });
                    dialog.closest('dialog').close();
                    await Promise.all([load(), onAccountsChanged?.()]);
                });
                return;
            }
            runAction(button, async () => {
                const approve = button.hasAttribute('data-approve');
                if (approve) await api(endpoint + '/teacher-application', 'POST', { approve: true });
                else await api(endpoint + '/status', 'PUT', { active: button.dataset.active === 'true' });
                await Promise.all([load(), approve && onAccountsChanged?.()]);
            }, status);
        });
        next.addEventListener('click', () => runAction(next, () => load(true), status));
        refreshAccounts();
        return refreshAccounts;
    }

    async function render(panel, parts, tools) {
        const [page, id] = route(parts);
        if (!tools.user) {
            if (tools.renderLoginPrompt) tools.renderLoginPrompt(panel, 'Đăng nhập để tiếp tục.');
            else panel.innerHTML = tools.notice('Vui lòng đăng nhập để tiếp tục.');
            return;
        }
        if (page === 'profile') await profile(panel, id, tools);
        if (page === 'messages') await messages(panel, id, tools);
        if (page === 'notifications') await notifications(panel, tools);
    }

    window.community = { canRender, render, mountAdminUsers };
})();
