(() => {
    'use strict';

    const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;

    function materialRow(material, basePath, canManage, escapeHtml) {
        const title = escapeHtml(material.title);
        const isPdf = material.type === 'pdf';
        const primary = isPdf
            ? `<a href="/api${basePath}/${encodeURIComponent(material.id)}/file" class="button secondary"
                aria-label="Tải PDF: ${title}">Tải PDF</a>`
            : `<button class="button secondary" type="button" data-material-play
                aria-label="Xem video: ${title}">Xem video</button>`;
        return `<li class="chapter-material">
            <div><h4>${title}</h4>${isPdf && material.fileName ? `<p class="meta">${escapeHtml(material.fileName)}</p>` : ''}</div>
            <div class="actions">
                ${primary}
                ${canManage ? `<button class="button text" type="button" data-material-remove aria-label="Xóa tài liệu: ${title}">Xóa</button>` : ''}
            </div>
        </li>`;
    }

    async function mount(panel, item, tools, { onCreateExam, onViewExams, onChaptersLoaded } = {}) {
        const list = panel.querySelector('[data-chapter-list]');
        if (!list) return;
        const { api, escapeHtml, feedback, bindForm, notice, openDialog } = tools;
        const { attachmentData, confirmAction, playVideo } = window.classTools;
        const canManage = item.active && (tools.user?.role === 'admin' || (tools.user?.role === 'teacher' && item.owns));
        const endpoint = '/classes/' + encodeURIComponent(item.id) + '/chapters';
        let latestLoad = 0;

        function chapterForm(chapter) {
            const content = openDialog(chapter ? 'Sửa chương' : 'Tạo chương', `<form class="stack" data-chapter-form>
                <label>Tên chương <input name="title" maxlength="120" value="${escapeHtml(chapter?.title)}" required></label>
                <button class="button" type="submit">Lưu chương</button>${feedback}
            </form>`);
            const form = content.querySelector('form');
            bindForm(form, async fields => {
                const path = chapter ? endpoint + '/' + encodeURIComponent(chapter.id) : endpoint;
                await api(path, chapter ? 'PATCH' : 'POST', { title: fields.get('title') });
                if (form.isConnected) form.closest('dialog').close();
                await loadChapters();
            });
        }

        function materialForm(path) {
            const content = openDialog('Thêm tài liệu vào chương', `<form class="stack" data-material-form>
                <label>Tiêu đề <input name="title" maxlength="120" required></label>
                <label>Loại tài liệu <select name="type">
                    <option value="pdf">Tệp PDF</option>
                    <option value="video">Video YouTube</option>
                </select></label>
                <label data-pdf-input>Tệp PDF <input type="file" name="attachments" accept=".pdf,application/pdf" required>
                    <span class="meta">Tối đa 4 MiB.</span></label>
                <label data-video-input hidden>Liên kết YouTube <input type="url" name="url" maxlength="2048" required disabled></label>
                <button class="button" type="submit">Lưu tài liệu</button>${feedback}
            </form>`);
            const form = content.querySelector('form');
            const pdfLabel = form.querySelector('[data-pdf-input]');
            const videoLabel = form.querySelector('[data-video-input]');
            const type = form.elements.type;
            type.addEventListener('change', () => {
                const isPdf = type.value === 'pdf';
                pdfLabel.hidden = !isPdf;
                form.elements.attachments.disabled = !isPdf;
                videoLabel.hidden = isPdf;
                form.elements.url.disabled = isPdf;
            });
            bindForm(form, async fields => {
                const payload = { type: fields.get('type'), title: fields.get('title') };
                if (payload.type === 'pdf') {
                    const [file] = await attachmentData(fields);
                    if (!file) throw new Error('Vui lòng chọn tệp PDF.');
                    payload.file = file;
                } else {
                    payload.url = fields.get('url');
                }
                await api(path, 'POST', payload);
                if (form.isConnected) form.closest('dialog').close();
                await loadChapters();
            });
        }

        function chapterCard(chapter) {
            const title = escapeHtml(chapter.title);
            const path = endpoint + '/' + encodeURIComponent(chapter.id);
            const materialsPath = path + '/materials';
            const materials = chapter.materials.filter(material =>
                material.type === 'pdf' || (material.type === 'video' && videoIdPattern.test(material.youtubeId))
            );
            const card = document.createElement('article');
            card.className = 'panel stack class-chapter';
            card.innerHTML = `<div class="chapter-heading">
                <h3>${title}</h3>
                ${canManage ? `<div class="actions">
                    <button class="button secondary" type="button" data-material-add aria-label="Thêm PDF hoặc video vào chương: ${title}">Thêm tài liệu</button>
                    <button class="button text" type="button" data-chapter-edit aria-label="Sửa chương: ${title}">Sửa</button>
                    <button class="button text" type="button" data-chapter-remove aria-label="Xóa chương: ${title}">Xóa</button>
                </div>` : ''}
            </div>
            ${materials.length ? `<ul class="chapter-materials">${materials.map(material =>
                materialRow(material, materialsPath, canManage, escapeHtml)).join('')}</ul>`
                : '<p class="meta">Chương chưa có tài liệu.</p>'}
            ${onViewExams || (canManage && onCreateExam) ? `<div class="actions">
                ${onViewExams ? `<button class="button secondary" type="button" data-chapter-exams
                    aria-label="Xem bài kiểm tra của chương: ${title}">Bài kiểm tra của chương</button>` : ''}
                ${canManage && onCreateExam ? `<button class="button text" type="button" data-chapter-exam-create
                    aria-label="Tạo bài kiểm tra cho chương: ${title}">Tạo bài kiểm tra</button>` : ''}
            </div>` : ''}`;
            card.querySelector('[data-material-add]')?.addEventListener('click', () => materialForm(materialsPath));
            card.querySelector('[data-chapter-edit]')?.addEventListener('click', () => chapterForm(chapter));
            card.querySelector('[data-chapter-exams]')?.addEventListener('click', () => onViewExams(chapter));
            card.querySelector('[data-chapter-exam-create]')?.addEventListener('click', () => onCreateExam(chapter));
            card.querySelector('[data-chapter-remove]')?.addEventListener('click', () => confirmAction(
                'Xóa chương', `Bạn muốn xóa chương “${chapter.title}” và toàn bộ tài liệu trong chương này?`,
                'Xóa chương', () => api(path, 'DELETE'), tools, loadChapters
            ));
            card.querySelectorAll('.chapter-material').forEach((row, index) => {
                const material = materials[index];
                row.querySelector('[data-material-play]')?.addEventListener('click', () => playVideo(material, tools));
                row.querySelector('[data-material-remove]')?.addEventListener('click', () => confirmAction(
                    'Xóa tài liệu', `Bạn muốn xóa “${material.title}” khỏi chương này?`, 'Xóa tài liệu',
                    () => api(materialsPath + '/' + encodeURIComponent(material.id), 'DELETE'), tools, loadChapters
                ));
            });
            return card;
        }

        async function loadChapters() {
            if (!list.isConnected) return;
            const request = ++latestLoad;
            try {
                const { chapters } = await api(endpoint);
                if (request !== latestLoad || !list.isConnected) return;
                if (chapters.length) list.replaceChildren(...chapters.map(chapterCard));
                else list.innerHTML = notice('Lớp chưa có chương học.');
                onChaptersLoaded?.(chapters);
            } catch (error) {
                if (request === latestLoad && list.isConnected) list.innerHTML = notice(error.message, true);
            }
        }

        if (canManage) panel.querySelector('[data-chapter-add]')?.addEventListener('click', () => chapterForm());
        await loadChapters();
    }

    window.classChapters = { mount };
})();
