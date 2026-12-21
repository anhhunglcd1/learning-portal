(() => {
    const route = (id) => '/exams/' + encodeURIComponent(id);
    const closeDialog = (content) => content.closest('dialog')?.close();
    const labels = ['A', 'B', 'C', 'D'];
    const attemptLabels = { active: 'Đang làm', expired: 'Hết giờ', submitted: 'Đã nộp' };

    function localDate(value) {
        const date = value instanceof Date ? value : new Date(value);
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }

    function attemptStatus(attempt) {
        return attempt.score ? `${attempt.score.correct}/${attempt.score.total} câu đúng` : attemptLabels[attempt.status];
    }

    async function showForm(tools, basePath, examId, chapters, chapterId) {
        const { api, escapeHtml, notice, openDialog, bindForm, feedback, render } = tools;
        const title = examId ? 'Chỉnh sửa bài kiểm tra' : 'Tạo bài kiểm tra trắc nghiệm';
        const currentPage = location.hash;
        let initial, chapterList;
        try {
            [initial, chapterList] = await Promise.all([
                examId ? api(route(examId) + '/manage') : undefined,
                Promise.resolve(chapters).catch(() => undefined)
            ]);
        } catch (error) {
            if (location.hash === currentPage) openDialog(title, notice(error.message, true));
            return;
        }
        if (location.hash !== currentPage) return;
        const exam = initial?.exam;
        const selectedChapter = (exam ? exam.chapterId : chapterId) ?? '';
        const chapterChoices = [...(chapterList ?? [])];
        if (!examId && chapterId && !chapterChoices.some(chapter => chapter.id === chapterId)) {
            openDialog(title, notice('Không tìm thấy chương học để tạo bài kiểm tra.', true));
            return;
        }
        if (exam?.chapterTitle && selectedChapter && !chapterChoices.some(chapter => chapter.id === selectedChapter)) {
            chapterChoices.push({ id: selectedChapter, title: exam.chapterTitle });
        }
        const frozen = Boolean(exam?.hasAttempts);
        const duration = exam?.durationMinutes ?? 15;
        const opensAt = localDate(exam?.opensAt ?? new Date());
        const closesAt = localDate(exam?.closesAt ?? new Date(Date.now() + 30 * 86400000));
        const content = openDialog(title, `
            <form class="stack">
                <label>Tên bài <input name="title" maxlength="50" required value="${escapeHtml(exam?.title)}"></label>
                ${chapterChoices.length ? `<label>Chương học <select name="chapterId">
                    <option value="">Bài kiểm tra chung</option>
                    ${chapterChoices.map(chapter => `<option value="${escapeHtml(chapter.id)}"
                        ${chapter.id === selectedChapter ? 'selected' : ''}>${escapeHtml(chapter.title)}</option>`).join('')}
                </select></label>` : ''}
                <div class="field-row">
                    <label>Mở lúc <input name="opensAt" type="datetime-local" required value="${opensAt}" ${frozen ? 'disabled' : ''}></label>
                    <label>Đóng lúc <input name="closesAt" type="datetime-local" required value="${closesAt}" ${frozen && exam.closed ? 'disabled' : ''}></label>
                </div>
                <div class="field-row">
                    <label>Thời lượng (phút)
                        <input name="durationMinutes" type="number" value="${duration}" min="1" max="180" required ${frozen ? 'disabled' : ''}>
                    </label>
                    <label>Số lượt làm
                        <input name="attemptLimit" type="number" value="${exam?.attemptLimit || 1}" min="${frozen ? exam.attemptLimit : 1}" max="1000" required>
                    </label>
                </div>
                <label>${exam?.requiresPassword ? 'Đổi mật khẩu (để trống để giữ)' : 'Mật khẩu phòng thi (tùy chọn)'}
                    <input name="password" type="password" minlength="4" maxlength="128" autocomplete="new-password">
                </label>
                ${exam?.requiresPassword ? '<label class="radio-option"><input name="clearPassword" type="checkbox"> Bỏ mật khẩu phòng thi</label>' : ''}
                <label class="radio-option"><input name="allowReview" type="checkbox" ${exam?.allowReview ? 'checked' : ''}> Cho học viên xem đáp án sau khi bài đóng</label>
                ${frozen ? notice('Đã có bài làm. Câu hỏi, giờ mở và thời lượng đã được cố định.') : '<div class="stack" data-questions></div>'}
                <div class="actions">
                    ${frozen ? '' : '<button type="button" class="button secondary" data-add-question>Thêm câu hỏi</button>'}
                    <button type="submit" class="button">${examId ? 'Lưu thay đổi' : 'Tạo bài kiểm tra'}</button>
                </div>
                ${feedback}
            </form>`, true);
        const form = content.querySelector('form');
        const questions = content.querySelector('[data-questions]');
        const addButton = content.querySelector('[data-add-question]');

        function renumber() {
            const count = questions.children.length;
            Array.from(questions.children).forEach((field, index) => {
                field.querySelector('legend').textContent = 'Câu ' + (index + 1);
                field.querySelector('[data-remove-question]').hidden = count < 2;
            });
            addButton.disabled = count >= 20;
        }

        function addQuestion(question) {
            questions.insertAdjacentHTML('beforeend', `
                <fieldset class="stack">
                    <legend></legend>
                    <label>Nội dung <input name="prompt" maxlength="500" required value="${escapeHtml(question?.prompt)}"></label>
                    <div class="field-row">${labels.map((label, index) => `
                        <div class="stack">
                            <label>Phương án ${label}${index >= 2 ? ' (tùy chọn)' : ''}
                                <input name="option" maxlength="125" value="${escapeHtml(question?.options[index])}" ${index < 2 ? 'required' : ''}>
                            </label>
                            <label class="radio-option">
                                <input type="checkbox" name="correct" ${question?.correctIndices.includes(index) ? 'checked' : ''}> ${label} là đáp án đúng
                            </label>
                        </div>`).join('')}</div>
                    <div><button class="button text" type="button" data-remove-question>Bỏ câu hỏi</button></div>
                </fieldset>`);
            renumber();
        }

        if (questions) {
            for (const question of initial?.questions ?? []) addQuestion(question);
            if (!questions.children.length) addQuestion();
            addButton.addEventListener('click', () => addQuestion());
            questions.addEventListener('click', (event) => {
                const button = event.target.closest('[data-remove-question]');
                if (button && questions.children.length > 1) {
                    button.closest('fieldset').remove();
                    renumber();
                }
            });
        }

        bindForm(form, async (data) => {
            const body = {
                title: data.get('title'), attemptLimit: Number(data.get('attemptLimit')), allowReview: data.has('allowReview')
            };
            if (data.has('chapterId')) body.chapterId = data.get('chapterId') || null;
            if (!frozen) body.durationMinutes = Number(data.get('durationMinutes'));
            if (!exam || data.has('opensAt') && data.get('opensAt') !== opensAt) body.opensAt = new Date(data.get('opensAt')).toISOString();
            if (!exam || data.has('closesAt') && data.get('closesAt') !== closesAt) body.closesAt = new Date(data.get('closesAt')).toISOString();
            if (data.has('clearPassword')) body.password = null;
            else if (data.get('password')) body.password = data.get('password');
            if (questions) {
                body.questions = Array.from(questions.children, (field, number) => {
                    const options = [];
                    const correctIndices = [];
                    const marked = field.querySelectorAll('[name="correct"]');
                    field.querySelectorAll('[name="option"]').forEach((input, index) => {
                        const option = input.value.trim();
                        if (!option && marked[index].checked) throw new Error(`Nhập nội dung đáp án đúng của câu ${number + 1}.`);
                        if (!option) return;
                        if (marked[index].checked) correctIndices.push(options.length);
                        options.push(option);
                    });
                    if (!correctIndices.length) throw new Error(`Chọn đáp án đúng cho câu ${number + 1}.`);
                    return { prompt: field.querySelector('[name="prompt"]').value, options, correctIndices };
                });
            }
            await api(exam ? route(examId) + '/manage' : basePath + '/exams', exam ? 'PATCH' : 'POST', body);
            if (!form.isConnected) return;
            closeDialog(content);
            if (location.hash === currentPage) render(body.chapterId);
        });
    }

    async function renderList(tools, list, basePath, canManage, canEdit, chapters, selectedChapterId) {
        const { api, escapeHtml, formatDate, notice } = tools;
        try {
            const [{ exams }, chapterList] = await Promise.all([
                api(basePath + '/exams'),
                Promise.resolve(chapters).catch(() => undefined)
            ]);
            const groups = new Map((chapterList ?? []).map(({ id, title }) => [id, { title, exams: [] }]));
            const general = { title: 'Bài kiểm tra chung', exams: [] };
            for (const exam of exams) {
                if (!exam.chapterId) {
                    general.exams.push(exam);
                    continue;
                }
                if (!groups.has(exam.chapterId)) {
                    groups.set(exam.chapterId, { title: exam.chapterTitle || 'Chương học', exams: [] });
                }
                groups.get(exam.chapterId).exams.push(exam);
            }
            const selectedGroup = groups.get(selectedChapterId);
            const visibleGroups = selectedChapterId
                ? (selectedGroup ? [selectedGroup] : [])
                : [...groups.values(), general].filter(group => group.exams.length);
            const examGroups = visibleGroups.length ? `<div class="stack">${visibleGroups.map(group => `
                <section class="stack exam-group">
                    <h3>${escapeHtml(group.title)}</h3>
                    ${group.exams.length ? `<div class="panel">${group.exams.map(exam => {
                        const id = escapeHtml(exam.id);
                        const examLink = '#thi/' + encodeURIComponent(exam.id);
                        return `<article class="list-row">
                            <div>
                                <h4>${escapeHtml(exam.title)}</h4>
                                <p class="meta">${exam.durationMinutes} phút · ${exam.attemptLimit} lượt${exam.requiresPassword ? ' · Có mật khẩu' : ''}</p>
                                <p class="meta">${escapeHtml(formatDate(exam.opensAt))} – ${escapeHtml(formatDate(exam.closesAt))}</p>
                                ${exam.banned ? '<span class="pill">Bị cấm thi</span>' : ''}
                            </div>
                            <div class="actions">
                                ${canEdit ? `<button class="button secondary" type="button" data-edit-exam="${id}">Sửa</button>` : ''}
                                ${canManage ? `<button class="button secondary" type="button" data-exam-results="${id}">Kết quả</button>` : ''}
                                ${exam.canStart ? `<a class="button secondary" href="${examLink}">Làm bài</a>` : ''}
                                ${!canManage && exam.usedAttempts ? `<a class="button text" href="${examLink}">Lịch sử</a>` : ''}
                            </div>
                        </article>`;
                    }).join('')}</div>` : notice('Chương này chưa có bài kiểm tra.')}
                </section>`).join('')}</div>` : notice(selectedChapterId ? 'Không tìm thấy chương học.' : 'Lớp chưa có bài kiểm tra.');
            list.innerHTML = selectedChapterId ? `<div class="stack">
                <div><a class="button secondary" href="${escapeHtml(basePath.replace(/^\/classes\//, '#lop/'))}/exams">
                    Tất cả bài kiểm tra</a></div>
                ${examGroups}
            </div>` : examGroups;
            for (const button of list.querySelectorAll('[data-edit-exam]')) {
                button.addEventListener('click', () => showForm(tools, basePath, button.dataset.editExam, chapterList));
            }
            for (const button of list.querySelectorAll('[data-exam-results]')) {
                button.addEventListener('click', () => showResults(tools, button.dataset.examResults));
            }
        } catch (error) {
            list.innerHTML = notice(error.message, true);
        }
    }

    async function showResults(tools, id) {
        const { api, escapeHtml, formatDate, notice, openDialog, bindForm, runAction, feedback } = tools;
        try {
            const { exam, members } = await api(route(id) + '/results');
            const content = openDialog(exam.title + ' · Kết quả', members.length ? `
                <div class="stack">
                    ${members.map((member, index) => `
                        <article class="panel stack" data-member="${index}">
                            <div class="list-row"><h3>${escapeHtml(member.name)}</h3>
                                <span class="pill">${member.banned ? 'Bị cấm thi' : `${member.attempts.length} lượt làm`}</span>
                            </div>
                            ${member.reason ? `<p class="meta">${escapeHtml(member.reason)}</p>` : ''}
                            ${member.attempts.length ? `<div>
                                ${member.attempts.map((attempt) => `<div class="list-row">
                                    <p>Lượt ${attempt.attemptNumber} · ${escapeHtml(attemptStatus(attempt))}<br>
                                       <span class="meta">${escapeHtml(formatDate(attempt.startedAt))}</span></p>
                                    ${attempt.score ? `<button class="button text" type="button" data-review="${attempt.attemptNumber}">Xem bài</button>` : ''}
                                </div>`).join('')}
                            </div>` : '<p class="meta">Chưa làm bài.</p>'}
                            ${member.banned ? `<div><button type="button" class="button secondary" data-unban>Bỏ cấm thi</button></div>${feedback}` : member.enrolled ? `
                                <form class="stack">
                                    <label>Lý do cấm thi <input name="reason" maxlength="100"></label>
                                    <div><button type="submit" class="button secondary">Cấm thi</button></div>
                                    ${feedback}
                                </form>` : '<p class="meta">Học viên đã rời lớp.</p>'}
                        </article>`).join('')}
                </div>` : notice('Chưa có học viên trong danh sách.'), true);
            for (const card of content.querySelectorAll('[data-member]')) {
                const member = members[Number(card.dataset.member)];
                const banPath = route(id) + '/bans/' + encodeURIComponent(member.id);
                if (member.banned) {
                    const button = card.querySelector('[data-unban]');
                    button.addEventListener('click', () => runAction(button, async () => {
                        await api(banPath, 'DELETE');
                        await showResults(tools, id);
                    }, card.querySelector('.feedback')));
                } else if (member.enrolled) {
                    bindForm(card.querySelector('form'), async (data) => {
                        await api(banPath, 'PUT', { reason: data.get('reason') });
                        await showResults(tools, id);
                    });
                }
                for (const button of card.querySelectorAll('[data-review]')) {
                    button.addEventListener('click', () => reviewAttempt(
                        tools, id, button.dataset.review, member.id, () => showResults(tools, id)
                    ));
                }
            }
        } catch (error) {
            openDialog('Kết quả bài kiểm tra', notice(error.message, true));
        }
    }

    async function reviewAttempt(tools, id, number, studentId, back) {
        const { api, escapeHtml, notice, openDialog } = tools;
        try {
            const path = route(id) + '/attempts/' + number + (studentId ? '?studentId=' + encodeURIComponent(studentId) : '');
            const { exam, attempt, questions } = await api(path);
            const content = openDialog(exam.title + ' · Lượt ' + attempt.attemptNumber, `
                <div class="stack">
                    <p class="pill">${escapeHtml(attemptStatus(attempt))}</p>
                    ${questions.map((question, index) => `<article class="panel stack">
                        <h3>Câu ${index + 1}</h3><p class="body-text">${escapeHtml(question.prompt)}</p>
                        <p>Bạn chọn: ${escapeHtml(question.selectedIndices.map((choice) => question.options[choice]).join(', ') || 'Bỏ trống')}</p>
                        <p>Đáp án đúng: ${escapeHtml(question.correctIndices.map((choice) => question.options[choice]).join(', '))}</p>
                    </article>`).join('')}
                    ${back ? '<div><button class="button secondary" type="button" data-back>Quay lại kết quả</button></div>' : ''}
                </div>`, true);
            content.querySelector('[data-back]')?.addEventListener('click', back);
        } catch (error) {
            openDialog('Xem lại bài kiểm tra', notice(error.message, true));
        }
    }

    function quizAnswers(form) {
        const answers = Object.create(null);
        for (const [id, choice] of new FormData(form)) {
            (answers[id] ??= []).push(Number(choice));
        }
        return answers;
    }

    function showQuiz(tools, panel, payload) {
        const { api, escapeHtml, formatDate, feedback, bindForm, runAction, notice } = tools;
        const { exam, questions } = payload;
        const heading = '#lop/' + encodeURIComponent(exam.classId) + '/exams';
        const endpoint = route(exam.id);
        panel.innerHTML = `<div class="quiz stack">
            <a class="back-link" href="${heading}">← Về lớp học</a>
            <div class="page-heading"><h1>${escapeHtml(exam.title)}</h1>
                <p>Lượt ${exam.attemptNumber} · Hạn nộp ${escapeHtml(formatDate(exam.deadlineAt))}</p>
                <p class="pill" data-time-left></p>
            </div>
            <form class="stack">
                ${questions.map((question, index) => `<fieldset class="panel">
                    <legend>Câu ${index + 1}${question.multiple ? ' · Chọn nhiều đáp án' : ''}</legend>
                    <p class="body-text">${escapeHtml(question.prompt)}</p>
                    ${question.options.map((option, choice) => `<label class="radio-option">
                        <input type="${question.multiple ? 'checkbox' : 'radio'}" name="${escapeHtml(question.id)}" value="${choice}"
                            ${question.selectedIndices.includes(choice) ? 'checked' : ''}> ${escapeHtml(option)}
                    </label>`).join('')}
                </fieldset>`).join('')}
                <div class="actions">
                    <button class="button secondary" type="button" data-save>Lưu tiến độ</button>
                    <button class="button" type="submit">Nộp bài</button>
                </div>
                <p class="meta" role="status" data-save-status></p>
                ${feedback}
            </form>
        </div>`;
        const form = panel.querySelector('form');
        const clock = panel.querySelector('[data-time-left]');
        const saveButton = form.querySelector('[data-save]');
        const saveStatus = form.querySelector('[data-save-status]');
        const state = { queue: Promise.resolve(), pending: null, finished: false };
        const initialRemaining = Date.parse(exam.deadlineAt) - Date.parse(exam.serverNow);
        const receivedAt = performance.now();

        function save() {
            const answers = quizAnswers(form);
            const job = state.queue.then(async () => {
                if (!form.isConnected || state.finished) return;
                await api(endpoint + '/attempts/' + exam.attemptNumber + '/answers', 'PUT', { answers });
                saveStatus.textContent = 'Đã lưu tiến độ.';
            });
            state.queue = job.catch((error) => {
                if (!state.finished) saveStatus.textContent = error.message;
            });
            return job;
        }
        saveButton.addEventListener('click', () => {
            clearTimeout(state.pending);
            runAction(saveButton, save, form.querySelector('.feedback'));
        });
        form.addEventListener('change', () => {
            clearTimeout(state.pending);
            if (!state.finished) state.pending = setTimeout(() => save().catch(() => {}), 350);
        });
        const tick = () => {
            if (!clock.isConnected || state.finished) {
                clearInterval(timer);
                return;
            }
            const seconds = Math.max(0, Math.ceil((initialRemaining - performance.now() + receivedAt) / 1000));
            const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
            const remainder = String(seconds % 60).padStart(2, '0');
            clock.textContent = seconds > 0 ? `Còn ${minutes}:${remainder}` : 'Đã hết giờ';
            if (seconds <= 0) {
                clearInterval(timer);
                clearTimeout(state.pending);
                state.finished = true;
                for (const control of form.elements) control.disabled = true;
                saveStatus.textContent = 'Đã hết thời gian nộp bài.';
            }
        };
        const timer = setInterval(tick, 1000);
        tick();
        bindForm(form, async () => {
            if (state.finished) throw new Error('Đã hết thời gian nộp bài.');
            const answers = quizAnswers(form);
            clearTimeout(state.pending);
            await state.queue;
            const result = await api(endpoint + '/submit', 'POST', {
                attemptNumber: exam.attemptNumber, answers
            });
            state.finished = true;
            clearInterval(timer);
            form.outerHTML = `${notice(`Đã nộp bài. Kết quả ${result.correct}/${result.total} câu đúng.`)}
                <div><button class="button secondary" type="button" data-history>Về lịch sử</button></div>`;
            panel.querySelector('[data-history]').addEventListener('click', () => renderAttempt(tools, panel, exam.id));
        });
    }

    async function renderAttempt(tools, panel, id) {
        const { api, escapeHtml, formatDate, bindForm, feedback, notice } = tools;
        try {
            const { exam, attempts } = await api(route(id) + '/history');
            panel.innerHTML = `<div class="quiz stack">
                <a class="back-link" href="#lop/${encodeURIComponent(exam.classId)}/exams">← Về lớp học</a>
                <div class="page-heading"><h1>${escapeHtml(exam.title)}</h1>
                    <p>${exam.durationMinutes} phút · ${exam.attemptLimit} lượt · Đóng lúc ${escapeHtml(formatDate(exam.closesAt))}</p>
                </div>
                ${exam.canStart ? `<form class="stack panel">
                    ${exam.requiresPassword ? '<label>Mật khẩu phòng thi <input name="password" type="password" maxlength="128" autocomplete="off" required></label>' : ''}
                    <div><button class="button" type="submit">${attempts[0]?.status === 'active' ? 'Tiếp tục làm bài' : 'Bắt đầu làm bài'}</button></div>
                    ${feedback}
                </form>` : notice(exam.banned ? 'Bạn đang bị cấm làm bài kiểm tra này.' :
                    !exam.isOpen ? 'Bài kiểm tra chưa mở hoặc đã đóng.' : 'Bạn đã hết lượt làm bài.')}
                <section class="stack">
                    <h2>Lịch sử làm bài</h2>
                    ${attempts.length ? `<div class="panel">${attempts.map((attempt) => `
                        <div class="list-row">
                            <p>Lượt ${attempt.attemptNumber} · ${escapeHtml(attemptStatus(attempt))}<br>
                                <span class="meta">${escapeHtml(formatDate(attempt.startedAt))}</span></p>
                            ${exam.allowReview && exam.closed && attempt.score ? `
                                <button class="button secondary" type="button" data-review="${attempt.attemptNumber}">Xem bài</button>` : ''}
                        </div>`).join('')}</div>` : notice('Bạn chưa làm bài kiểm tra này.')}
                </section>
            </div>`;
            const form = panel.querySelector('form');
            if (form) bindForm(form, async (data) => {
                const payload = await api(route(id) + '/start', 'POST', { password: data.get('password') });
                if (form.isConnected) showQuiz(tools, panel, payload);
            });
            for (const button of panel.querySelectorAll('[data-review]')) {
                button.addEventListener('click', () => reviewAttempt(tools, id, button.dataset.review));
            }
        } catch (error) {
            panel.innerHTML = notice(error.message, true);
        }
    }

    window.examTools = { showForm, renderList, renderAttempt };
})();
