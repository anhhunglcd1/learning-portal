(() => {
    const classPath = (item) => '/classes/' + encodeURIComponent(item.id);
    const dateLabel = new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
    const numberLabel = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

    function classFields(item, { escapeHtml }) {
        return `
            <label>Đường dẫn riêng <input name="alias" maxlength="20" pattern="[a-zA-Z0-9][a-zA-Z0-9\\-]*"
                placeholder="vi-du-lop-toan" value="${escapeHtml(item?.alias)}"></label>
            <label>Chủ đề <input name="tags" maxlength="248" placeholder="Ví dụ Toán, Đại số"
                value="${escapeHtml(item?.tags?.join(', '))}" aria-describedby="tag-help">
                <span class="meta" id="tag-help">Tối đa 8 chủ đề, phân cách bằng dấu phẩy.</span>
            </label>`;
    }

    function classData(formData) {
        return {
            alias: formData.get('alias')?.trim() || null,
            tags: String(formData.get('tags') || '').split(',').map(tag => tag.trim()).filter(Boolean)
        };
    }

    function mountAttachmentInput(form) {
        if (!form) return;
        const body = form.querySelector('[name="body"]');
        if (!body) return;
        body.required = false;
        body.closest('label').insertAdjacentHTML('afterend', `<label>Tệp đính kèm
            <input type="file" name="attachments" multiple accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg">
            <span class="meta">PDF, PNG hoặc JPEG. Tối đa 3 tệp và tổng dung lượng 4 MiB.</span>
        </label>`);
    }

    async function attachmentData(formData) {
        const files = formData.getAll('attachments').filter(file => file instanceof File && file.name);
        if (files.length > 3 || files.reduce((total, file) => total + file.size, 0) > 4 * 1024 * 1024) {
            throw new Error('Chọn tối đa 3 tệp với tổng dung lượng 4 MiB.');
        }
        return Promise.all(files.map(file => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve({ name: file.name, content: String(reader.result).split(',')[1] });
            reader.onerror = () => reject(new Error('Không đọc được tệp đính kèm.'));
            reader.readAsDataURL(file);
        })));
    }

    function renderAttachments(anchor, endpoint, files, tools, query = '') {
        if (!anchor || !files?.length) return;
        anchor.insertAdjacentHTML('afterend', `<ul class="class-file-links">${files.map(file => `
            <li><a href="/api${endpoint}/attachments/${encodeURIComponent(file.id)}${tools.escapeHtml(query)}">
                ${tools.escapeHtml(file.name)}</a></li>`).join('')}</ul>`);
    }

    async function mountCatalog(panel, tools) {
        const search = panel.querySelector('.search');
        if (!search) return;
        const filters = document.createElement('div');
        filters.className = 'actions class-filters';
        filters.innerHTML = `<label>Chủ đề <select data-class-tag aria-label="Chủ đề lớp học">
            <option value="">Tất cả chủ đề</option>
        </select></label>
        <label>Sắp xếp <select data-class-recommend aria-label="Sắp xếp lớp học">
            <option value="">Mới nhất</option><option value="1">${tools.user ? 'Đề xuất cho bạn' : 'Phổ biến'}</option>
        </select></label>`;
        panel.querySelector('.class-list').before(filters);
        try {
            const { tags } = await tools.api('/class-tags');
            const select = filters.querySelector('[data-class-tag]');
            tags.forEach(tag => select.add(new Option(tag, tag)));
        } catch {
            filters.querySelector('[data-class-tag]').disabled = true;
        }
    }

    function addButton(container, label, action) {
        const button = document.createElement('button');
        button.className = 'button secondary';
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', () => action(button));
        container.append(button);
        return button;
    }

    function actionBar() {
        const controls = document.createElement('div');
        controls.className = 'actions class-tool-actions';
        return controls;
    }

    function actionFeedback(container, tools) {
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        status.className = 'feedback';
        container.append(status);
        return (button, action) => tools.runAction(button, action, status);
    }

    function confirmAction(title, description, label, action, tools, onDone = tools.render) {
        const content = tools.openDialog(title, `
            <p>${tools.escapeHtml(description)}</p>
            <form class="stack">
                <button class="button" type="submit">${tools.escapeHtml(label)}</button>
                ${tools.feedback}
            </form>`);
        const form = content.querySelector('form');
        tools.bindForm(form, async () => {
            await action();
            if (form.isConnected) form.closest('dialog').close();
            await onDone();
        });
    }

    function reportDialog(item, tools, postId) {
        const content = tools.openDialog(postId ? 'Báo cáo bài đăng' : 'Báo cáo lớp học', `
            <form class="stack">
                <label>Lý do <input name="reason" maxlength="150" required></label>
                <label>Chi tiết <textarea name="note" maxlength="500"></textarea></label>
                <button class="button" type="submit">Gửi báo cáo</button>
                ${tools.feedback}
            </form>`);
        tools.bindForm(content.querySelector('form'), async (fields) => {
            await tools.api(classPath(item) + '/reports', 'POST', {
                reason: fields.get('reason'), note: fields.get('note'), postId
            });
            content.querySelector('form').outerHTML = tools.notice('Đã gửi báo cáo cho quản trị viên.');
        });
    }

    function editPost(post, endpoint, tools) {
        const content = tools.openDialog('Sửa bài đăng', `
            <form class="stack">
                <label>Nội dung <textarea name="body" maxlength="500" required>${tools.escapeHtml(post.body)}</textarea></label>
                <button class="button" type="submit">Lưu bài đăng</button>
                ${tools.feedback}
            </form>`);
        tools.bindForm(content.querySelector('form'), async (fields) => {
            await tools.api(endpoint, 'PATCH', { body: fields.get('body') });
            content.closest('dialog').close();
            tools.render();
        });
    }

    function mountPost(article, item, post, tools) {
        const canWrite = item.active && (item.joined || item.owns);
        const endpoint = classPath(item) + '/posts/' + encodeURIComponent(post.id);
        const controls = actionBar();
        const perform = actionFeedback(controls, tools);
        if (post.pinned) controls.insertAdjacentHTML('afterbegin', '<span class="meta">Đã ghim</span>');
        if (!post.active) {
            controls.insertAdjacentHTML('afterbegin', '<span class="meta">Bài đăng đang ẩn</span>');
            article.querySelector('[data-post]')?.remove();
        }
        const update = (suffix, method, body) => async () => {
            await tools.api(endpoint + suffix, method, body);
            tools.render();
        };
        if (post.active && canWrite) {
            const label = post.reacted ? 'Bỏ thích' : 'Thích';
            addButton(controls, `${label} (${Number(post.reactionCount)})`, (button) => {
                perform(button, update('/reaction', 'PUT', { reacted: !post.reacted }));
            }).setAttribute('aria-pressed', String(post.reacted));
            addButton(controls, 'Báo cáo', () => reportDialog(item, tools, post.id));
        } else if (post.reactionCount) {
            const count = document.createElement('span');
            count.className = 'meta';
            count.textContent = `${Number(post.reactionCount)} lượt thích`;
            controls.append(count);
        }
        if (item.active && post.canModerate && post.active) {
            addButton(controls, post.pinned ? 'Bỏ ghim' : 'Ghim', (button) => {
                perform(button, update('/pin', 'PUT', { pinned: !post.pinned }));
            });
        }
        if (item.active && post.canEdit) {
            addButton(controls, 'Sửa bài', () => editPost(post, endpoint, tools));
            addButton(controls, post.active ? 'Ẩn bài' : 'Hiện bài', (button) => {
                perform(button, update('', 'PATCH', { active: !post.active }));
            });
            addButton(controls, 'Xóa bài', () => confirmAction(
                'Xóa bài đăng', 'Bài đăng và các bình luận trong bài sẽ được xóa.', 'Xóa bài',
                () => tools.api(endpoint, 'DELETE'), tools
            ));
        }
        const body = article.querySelector('.body-text');
        body?.after(controls);
        renderAttachments(body, endpoint, post.attachments, tools);
        if (item.active && post.active) mountAttachmentInput(article.querySelector('[data-post]'));
        if (!item.active) article.querySelector('[data-post]')?.remove();
        const comments = article.querySelectorAll(':scope > .comment');
        post.comments.forEach((comment, index) => {
            if (!comments[index]) return;
            const query = '?' + new URLSearchParams({ authorId: comment.authorId, stamp: comment.stamp });
            renderAttachments(comments[index].querySelector('.body-text'), endpoint, comment.attachments, tools, query);
            if (!item.active || !comment.canDelete) return;
            addButton(comments[index], 'Xóa bình luận', () => confirmAction(
                'Xóa bình luận', 'Bình luận này sẽ được xóa khỏi bài đăng.', 'Xóa bình luận',
                () => tools.api(endpoint + '/comments', 'DELETE', {
                    authorId: comment.authorId, stamp: comment.stamp
                }), tools
            ));
        });
    }

    async function mountReviews(section, item, tools) {
        if (!item.active) return;
        const panel = document.createElement('section');
        panel.className = 'panel stack';
        panel.innerHTML = `<h2>Đánh giá lớp</h2><p class="meta">
            ${item.ratingCount ? `${numberLabel.format(item.rating)} / 5 · ${Number(item.ratingCount)} đánh giá` : 'Chưa có đánh giá.'}
            </p><div data-class-reviews></div>
            ${item.joined && tools.user?.role === 'student' ? `<form class="stack">
                <label>Số sao
                    <select name="rating"><option value="5">5 sao</option><option value="4">4 sao</option>
                        <option value="3">3 sao</option><option value="2">2 sao</option><option value="1">1 sao</option>
                    </select>
                </label>
                <label>Nhận xét <textarea name="body" maxlength="500"></textarea></label>
                <div><button class="button secondary" type="submit">Lưu đánh giá</button></div>
                ${tools.feedback}
            </form>` : ''}`;
        section.append(panel);
        const form = panel.querySelector('form');
        if (form) tools.bindForm(form, async (fields) => {
            await tools.api(classPath(item) + '/reviews', 'POST', {
                rating: Number(fields.get('rating')), body: fields.get('body')
            });
            tools.render();
        });
        const list = panel.querySelector('[data-class-reviews]');
        try {
            const { reviews } = await tools.api(classPath(item) + '/reviews');
            list.innerHTML = reviews.map(review => `<div class="comment">
                <strong>${tools.escapeHtml(review.author || 'Học sinh')}</strong>
                <span class="meta"> · ${Number(review.rating)}/5 · ${tools.formatDate(review.createdAt)}</span>
                ${review.body ? `<p class="body-text">${tools.escapeHtml(review.body)}</p>` : ''}
            </div>`).join('');
        } catch (error) {
            list.innerHTML = tools.notice(error.message, true);
        }
    }

    function showStats(item, tools) {
        const content = tools.openDialog('Thống kê lớp', tools.notice('Đang tải hoạt động…'), true);
        const loading = content.querySelector('.notice');
        tools.api(classPath(item) + '/stats').then(({ stats, activity }) => {
            const days = new Map();
            for (const row of activity) {
                if (!days.has(row.day)) days.set(row.day, {});
                days.get(row.day)[row.metric] = Number(row.total);
            }
            loading.outerHTML = `<div class="stack">
                <p>${Number(stats.members)} học viên · ${Number(stats.posts)} bài đăng · ${Number(stats.views)} lượt xem</p>
                <h3>Hoạt động 7 ngày qua</h3>
                ${days.size ? `<table class="activity-table"><thead><tr>
                    <th scope="col">Ngày</th><th scope="col">Tham gia</th><th scope="col">Bài đăng</th><th scope="col">Lượt xem</th>
                </tr></thead><tbody>${[...days].map(([day, values]) => `<tr>
                    <th scope="row">${dateLabel.format(new Date(day))}</th>
                    <td>${values.members || 0}</td><td>${values.posts || 0}</td><td>${values.views || 0}</td>
                </tr>`).join('')}</tbody></table>` : tools.notice('Chưa có hoạt động gần đây.')}
            </div>`;
        }).catch(error => {
            loading.outerHTML = tools.notice(error.message, true);
        });
    }

    function mountClass(panel, item, posts, tools) {
        const discussion = panel.querySelector('[data-class-area="discussion"]');
        const sidebar = panel.querySelector('.class-layout > section:nth-child(2)');
        const heading = panel.querySelector('.class-heading');
        const actions = heading?.querySelector('.actions');
        if (!discussion || !sidebar || !actions) return;
        if (item.active) mountAttachmentInput(discussion.querySelector('[data-new-post]'));
        else {
            actions.prepend(document.createTextNode('Lớp đang khóa. '));
            discussion.querySelector('[data-new-post]')?.remove();
        }
        if (item.tags?.length) {
            const tags = document.createElement('p');
            tags.className = 'meta';
            tags.textContent = item.tags.join(' · ');
            actions.before(tags);
        }
        if (item.alias && item.alias !== item.id) {
            const link = document.createElement('a');
            link.className = 'button text';
            link.href = '#lop/' + encodeURIComponent(item.alias);
            link.textContent = 'Đường dẫn riêng';
            actions.append(link);
        }
        if (item.owns || tools.user?.role === 'admin') {
            addButton(actions, 'Thống kê', () => showStats(item, tools));
        }
        if (item.active && tools.user && !item.owns) addButton(actions, 'Báo cáo lớp', () => reportDialog(item, tools));
        const articles = discussion.querySelectorAll(':scope > article');
        posts.forEach((post, index) => {
            if (articles[index]) mountPost(articles[index], item, post, tools);
        });
        mountReviews(sidebar, item, tools);
    }

    function playVideo(video, tools) {
        const title = tools.escapeHtml(video.title);
        tools.openDialog(video.title, `<div class="stack">
            <iframe class="lesson-video-player" title="${title}" referrerpolicy="strict-origin-when-cross-origin"
                src="https://www.youtube-nocookie.com/embed/${video.youtubeId}?autoplay=1"
                allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
            <div><a class="button secondary" href="https://www.youtube.com/watch?v=${video.youtubeId}"
                target="_blank" rel="noopener noreferrer">Mở trên YouTube</a></div>
        </div>`, true);
    }

    async function mountVideos(panel, item, tools) {
        const endpoint = classPath(item) + '/videos';
        const list = panel.querySelector('[data-video-list]');
        const canEdit = tools.user?.role === 'admin';
        let latestLoad = 0;

        async function loadVideos() {
            if (!list.isConnected) return;
            const load = ++latestLoad;
            try {
                const { videos } = await tools.api(endpoint);
                if (load !== latestLoad || !list.isConnected) return;
                const validVideos = videos.filter(video => /^[A-Za-z0-9_-]{11}$/.test(video.youtubeId));
                list.innerHTML = validVideos.length ? validVideos.map(video => `<article class="panel stack lesson-video">
                    <h3>${tools.escapeHtml(video.title)}</h3>
                    <div class="actions">
                        <button class="button secondary" type="button" data-video-play>Xem video</button>
                        ${canEdit ? '<button class="button text" type="button" data-video-remove>Xóa video</button>' : ''}
                    </div>
                </article>`).join('') : tools.notice('Lớp chưa có video bài học.');
                list.querySelectorAll('.lesson-video').forEach((card, index) => {
                    const video = validVideos[index];
                    card.querySelector('[data-video-play]').addEventListener('click', () => playVideo(video, tools));
                    card.querySelector('[data-video-remove]')?.addEventListener('click', () => confirmAction(
                        'Xóa video bài học', `Bạn muốn xóa “${video.title}” khỏi lớp này?`, 'Xóa video',
                        () => tools.api(endpoint + '/' + encodeURIComponent(video.id), 'DELETE'), tools, loadVideos
                    ));
                });
            } catch (error) {
                if (load === latestLoad && list.isConnected) list.innerHTML = tools.notice(error.message, true);
            }
        }

        panel.querySelector('[data-video-add]')?.addEventListener('click', () => {
            const content = tools.openDialog('Thêm video bài học', `<form class="stack" data-video-form>
                <label>Tiêu đề <input name="title" maxlength="120" required></label>
                <label>Liên kết YouTube <input name="url" type="url" maxlength="2048" required></label>
                <button class="button" type="submit">Lưu video</button>
                ${tools.feedback}
            </form>`);
            const form = content.querySelector('form');
            tools.bindForm(form, async fields => {
                await tools.api(endpoint, 'POST', { title: fields.get('title'), url: fields.get('url') });
                if (form.isConnected) form.closest('dialog').close();
                await loadVideos();
            });
        });
        await loadVideos();
    }

    function resolveReport(report, tools, refreshReports) {
        const content = tools.openDialog('Xử lý báo cáo', `
            <p>${tools.escapeHtml(report.reason)}</p>
            <form class="stack">
                <label>Phản hồi người báo cáo <textarea name="response" maxlength="500"></textarea></label>
                <button class="button" type="submit">Hoàn tất xử lý</button>
                ${tools.feedback}
            </form>`);
        tools.bindForm(content.querySelector('form'), async (fields) => {
            const endpoint = '/admin/class-reports/' + encodeURIComponent(report.id) + '/resolve';
            await tools.api(endpoint, 'POST', { response: fields.get('response') });
            content.closest('dialog').close();
            await refreshReports();
        });
    }

    async function mountAdmin(panel, tools) {
        if (tools.user?.role !== 'admin') return;
        const area = document.createElement('section');
        area.className = 'stack class-admin';
        area.innerHTML = `
            <h2>Quản lý lớp học</h2>
            <form class="search" data-class-admin-search>
                <input aria-label="Tên hoặc mã lớp" name="q" type="search" maxlength="100" placeholder="Tên hoặc mã lớp">
                <button class="button secondary" type="submit">Tìm lớp</button>
                ${tools.feedback}
            </form>
            <div data-admin-classes>${tools.notice('Đang tải lớp học…')}</div>
            <h2>Báo cáo lớp và bài đăng</h2>
            <div data-admin-reports>${tools.notice('Đang tải báo cáo…')}</div>`;
        panel.append(area);
        const listing = area.querySelector('[data-admin-classes]');
        const reports = area.querySelector('[data-admin-reports]');
        let classQuery = '';
        let latestClassLoad = 0;

        async function loadClasses() {
            const request = ++latestClassLoad;
            const { classes } = await tools.api('/admin/classes?q=' + encodeURIComponent(classQuery)).catch(error => {
                if (request === latestClassLoad) throw error;
            });
            if (request !== latestClassLoad) return;
            listing.innerHTML = classes.length ? `<div class="panel">${classes.map(item => `
                <div class="list-row">
                    <div><h3><a href="#lop/${encodeURIComponent(item.id)}">${tools.escapeHtml(item.title)}</a></h3>
                        <p class="meta">${tools.escapeHtml(item.teacher)} · ${item.active ? 'Đang mở' : 'Đã khóa'}</p>
                        ${tools.feedback}
                    </div>
                    <div class="actions">
                        ${item.active ? `<a class="button secondary" href="#lop/${encodeURIComponent(item.id)}/chapters">Chương học</a>` : ''}
                        ${item.active ? `<a class="button secondary" href="#lop/${encodeURIComponent(item.id)}/videos">Video bài học</a>` : ''}
                        <button class="button secondary" type="button">${item.active ? 'Khóa lớp' : 'Mở lớp'}</button>
                    </div>
                </div>`).join('')}</div>` : tools.notice('Không tìm thấy lớp học.');
            listing.querySelectorAll('.list-row').forEach((row, index) => {
                const item = classes[index];
                const button = row.querySelector('button');
                button.addEventListener('click', () => tools.runAction(button, async () => {
                    await tools.api('/admin/classes/' + encodeURIComponent(item.id), 'PATCH', { active: !item.active });
                    await loadClasses();
                }, row.querySelector('.feedback')));
            });
        }

        async function loadReports() {
            const { reports: items } = await tools.api('/admin/class-reports');
            reports.innerHTML = items.length ? `<div class="panel">${items.map(report => `
                <div class="list-row">
                    <div><h3>${tools.escapeHtml(report.reason)}</h3>
                        <p class="meta">${tools.escapeHtml(report.reporter || 'Người dùng')} · ${tools.formatDate(report.createdAt)}</p>
                        <p>${report.classId ? `<a href="#lop/${encodeURIComponent(report.classId)}">${tools.escapeHtml(report.classTitle)}</a>`
                            : tools.escapeHtml(report.classTitle)}
                            ${report.postBody ? ' · Bài đăng: ' + tools.escapeHtml(report.postBody) : ''}</p>
                        ${report.note ? `<p class="body-text">${tools.escapeHtml(report.note)}</p>` : ''}
                    </div>
                    <button class="button secondary" type="button">Xử lý</button>
                </div>`).join('')}</div>` : tools.notice('Không có báo cáo chờ xử lý.');
            reports.querySelectorAll('button').forEach((button, index) => {
                button.addEventListener('click', () => resolveReport(items[index], tools, refreshReports));
            });
        }

        tools.bindForm(area.querySelector('form'), fields => {
            classQuery = fields.get('q');
            return loadClasses();
        });
        const refreshClasses = () => loadClasses().catch(error => { listing.innerHTML = tools.notice(error.message, true); });
        const refreshReports = () => loadReports().catch(error => { reports.innerHTML = tools.notice(error.message, true); });
        await Promise.all([refreshClasses(), refreshReports()]);
        return refreshClasses;
    }

    window.classTools = { classFields, classData, attachmentData, mountCatalog, mountClass, mountVideos, mountAdmin, playVideo, confirmAction };
})();
