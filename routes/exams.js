const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const inTransaction = require('../lib/transaction');
const { hashPassword, verifyPassword } = require('./auth');
const { notify } = require('./community');

const sqlDate = '%Y-%m-%dT%H:%i:%s.%fZ';

function requestError(status, message) {
    return Object.assign(new Error(message), { status });
}

function manages(exam, user) {
    return user.role === 'admin' || (user.role === 'teacher' && exam.owner === user.id);
}

function requireManager(exam, user) {
    if (!manages(exam, user)) throw requestError(403, 'Bạn không có quyền quản lý bài kiểm tra này.');
}

function requireEditableExam(exam, user) {
    requireManager(exam, user);
    if (!exam.active) throw requestError(409, 'Lớp học đã bị khóa. Hãy mở lớp trước khi tạo hoặc sửa bài kiểm tra.');
}

function requireStudent(exam, user, checkBan = true) {
    if (user.role !== 'student' || !exam.active || !exam.joined || (checkBan && exam.banned)) {
        throw requestError(403, 'Bạn không có quyền làm bài kiểm tra này.');
    }
}

function readQuestions(input) {
    if (!Array.isArray(input) || input.length < 1 || input.length > 20) {
        throw requestError(400, 'Bài kiểm tra cần từ 1 đến 20 câu hỏi.');
    }
    return input.map((item, index) => {
        const { prompt, options, correctIndex, correctIndices } = item ?? {};
        const validPrompt = typeof prompt === 'string' && prompt.trim().length > 0 && [...prompt.trim()].length <= 500;
        const validOptions = Array.isArray(options) && options.length >= 2 && options.length <= 4 &&
            options.every((option) => typeof option === 'string' && option.trim() && !option.includes('\\'));
        const correct = correctIndices === undefined ? [correctIndex] : correctIndices;
        if (!validPrompt || !validOptions || !Array.isArray(correct) || !correct.length ||
            correct.some((choice) => !Number.isInteger(choice) || choice < 0 || choice >= options.length) ||
            new Set(correct).size !== correct.length) {
            throw requestError(400, `Kiểm tra nội dung và đáp án của câu ${index + 1}.`);
        }
        const choices = options.map((option) => option.trim());
        const encoded = choices.join('\\');
        const key = [...correct].sort((a, b) => a - b).map((choice) => choices[choice]).join('\\');
        if (new Set(choices).size !== choices.length || [...encoded].length > 500 || [...key].length > 100) {
            throw requestError(400, `Câu ${index + 1} cần các phương án khác nhau. Tổng độ dài phương án tối đa 500 ký tự và các đáp án đúng tối đa 100 ký tự.`);
        }
        return [index + 1, prompt.trim(), key, encoded];
    });
}

function parseDate(value) {
    const match = typeof value === 'string' &&
        /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
    if (!match) {
        throw requestError(400, 'Ngày giờ mở và đóng bài kiểm tra không hợp lệ.');
    }
    const date = new Date(value);
    // Check the input's calendar day before applying its UTC offset.
    const day = new Date(match[1]);
    if (!Number.isFinite(date.getTime()) || !Number.isFinite(day.getTime()) ||
        day.toISOString().slice(0, 10) !== match[1] || date.getUTCFullYear() < 1000 || date.getUTCFullYear() > 9999) {
        throw requestError(400, 'Ngày giờ mở và đóng bài kiểm tra không hợp lệ.');
    }
    return date;
}

async function readSettings(input, existing = null) {
    const body = input ?? {};
    const title = body.title ?? existing?.title;
    const duration = body.durationMinutes ?? existing?.durationMinutes;
    const limit = body.attemptLimit ?? existing?.attemptLimit ?? 1;
    const review = body.allowReview ?? Boolean(existing?.allowReview);
    if (typeof title !== 'string' || !title.trim() || [...title.trim()].length > 50) {
        throw requestError(400, 'Tên bài kiểm tra phải dài từ 1 đến 50 ký tự.');
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > 180) {
        throw requestError(400, 'Thời lượng phải từ 1 đến 180 phút.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || typeof review !== 'boolean') {
        throw requestError(400, 'Số lượt làm bài phải từ 1 đến 1000.');
    }
    const opensAt = body.opensAt === undefined ? new Date(existing?.opensAt ?? Date.now()) : parseDate(body.opensAt);
    const closesAt = body.closesAt === undefined
        ? new Date(existing?.closesAt ?? (opensAt.getTime() + 30 * 24 * 3600 * 1000)) : parseDate(body.closesAt);
    if (opensAt >= closesAt) throw requestError(400, 'Thời gian đóng phải sau thời gian mở.');
    let password = existing?.password ?? null;
    if (body.password !== undefined) {
        if (body.password === null || body.password === '') {
            password = null;
        } else if (typeof body.password === 'string' && body.password.length >= 4 && body.password.length <= 128) {
            password = await hashPassword(body.password);
        } else {
            throw requestError(400, 'Mật khẩu phòng thi phải có từ 4 đến 128 ký tự.');
        }
    }
    return { title: title.trim(), duration, limit, review, opensAt, closesAt, password };
}

async function getClass(database, classId, userId, lock = false) {
    const [[room]] = await database.execute(
        `SELECT Ma_ND AS owner, Trang_Thai AS active,
                EXISTS (SELECT 1 FROM HocSinhThuocLop AS h WHERE h.Ma_Lop = l.Ma_Lop AND h.Ma_ND = ?) AS joined
         FROM LopHoc AS l WHERE Ma_Lop = ?${lock ? ' FOR SHARE' : ''}`,
        [userId, classId]
    );
    if (!room) throw requestError(404, 'Không tìm thấy lớp học.');
    return room;
}

async function getExam(database, id, userId, lock = false) {
    // Serialize attempt creation, grade submission, and exam changes on the room row.
    const [[exam]] = await database.execute(
        `SELECT p.Ma_Phong AS id, p.Ma_Lop AS classId, p.Ten_Phong AS title,
                p.Thoi_Luong AS durationMinutes, p.Luot_Thi AS attemptLimit, p.Xem_Lai AS allowReview,
                p.Mat_Khau AS password, l.Ma_ND AS owner, l.Trang_Thai AS active,
                DATE_FORMAT(p.Ngay_Mo, '${sqlDate}') AS opensAt, DATE_FORMAT(p.Ngay_Dong, '${sqlDate}') AS closesAt,
                p.Ngay_Mo <= UTC_TIMESTAMP(6) AND UTC_TIMESTAMP(6) < p.Ngay_Dong AS isOpen,
                UTC_TIMESTAMP(6) >= p.Ngay_Dong AS closed,
                EXISTS (SELECT 1 FROM HocSinhThuocLop AS h WHERE h.Ma_Lop = p.Ma_Lop AND h.Ma_ND = ?) AS joined,
                EXISTS (SELECT 1 FROM BiCamThi AS b WHERE b.Ma_Phong = p.Ma_Phong AND b.Ma_ND = ?) AS banned,
                EXISTS (SELECT 1 FROM ThoiGianLamBai AS a WHERE a.Ma_Phong = p.Ma_Phong) AS hasAttempts
         FROM PhongThi AS p JOIN LopHoc AS l ON l.Ma_Lop = p.Ma_Lop
         WHERE p.Ma_Phong = ?${lock ? ' FOR UPDATE' : ''}`,
        [userId, userId, id]
    );
    if (!exam) throw requestError(404, 'Không tìm thấy bài kiểm tra.');
    return exam;
}

function publicExam(exam) {
    return {
        id: exam.id, classId: exam.classId, title: exam.title, durationMinutes: exam.durationMinutes,
        attemptLimit: exam.attemptLimit, opensAt: exam.opensAt, closesAt: exam.closesAt,
        requiresPassword: Boolean(exam.password), isOpen: Boolean(exam.isOpen), closed: Boolean(exam.closed),
        allowReview: Boolean(exam.allowReview), banned: Boolean(exam.banned)
    };
}

async function getQuestions(database, examId) {
    const [rows] = await database.execute(
        `SELECT STT AS id, Cau_Hoi AS prompt, Loi_Giai AS correct, Dap_An AS choices
         FROM CauHoiThi WHERE Ma_Phong = ? ORDER BY STT`,
        [examId]
    );
    return rows.map(({ id, prompt, correct, choices }) => {
        const options = choices.split('\\');
        const correctIndices = correct.split('\\').map((answer) => options.indexOf(answer)).sort((a, b) => a - b);
        if (correctIndices.some((index) => index < 0) || new Set(correctIndices).size !== correctIndices.length) {
            throw requestError(409, 'Bài kiểm tra này có định dạng đáp án chưa được hỗ trợ.');
        }
        return { id, prompt, options, correctIndices };
    });
}

async function saveQuestions(database, examId, questions) {
    await database.execute(
        `INSERT INTO CauHoiThi (STT, Ma_Phong, Cau_Hoi, Loi_Giai, Dap_An)
         VALUES ${questions.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
        questions.flatMap(([number, prompt, correct, options]) => [number, examId, prompt, correct, options])
    );
}

async function saveExamChapter(database, examId, classId, chapterId) {
    if (chapterId === undefined) return;
    if (chapterId === null) {
        await database.execute('DELETE FROM ExamChapter WHERE Ma_Phong = ?', [examId]);
        return;
    }
    if (typeof chapterId !== 'string' || !/^[a-f0-9]{16}$/.test(chapterId)) {
        throw requestError(400, 'Chương học không hợp lệ.');
    }
    const [[chapter]] = await database.execute(
        'SELECT Id FROM ClassChapter WHERE Id = ? AND Ma_Lop = ? FOR SHARE', [chapterId, classId]);
    if (!chapter) throw requestError(400, 'Chương học không thuộc lớp này hoặc đã bị xóa.');
    await database.execute(
        `INSERT INTO ExamChapter (Ma_Phong, ChapterId) VALUES (?, ?) AS incoming
         ON DUPLICATE KEY UPDATE ChapterId = incoming.ChapterId`, [examId, chapter.Id]);
}

const attemptSelect = `
    SELECT a.Ma_ND AS studentId, a.Lan_Thu AS attemptNumber,
           DATE_FORMAT(UTC_TIMESTAMP(6), '${sqlDate}') AS serverNow,
           DATE_FORMAT(a.Bat_Dau, '${sqlDate}') AS startedAt,
           DATE_FORMAT(a.Ket_Thuc, '${sqlDate}') AS submittedAt,
           UTC_TIMESTAMP(6) >= LEAST(TIMESTAMPADD(MINUTE, p.Thoi_Luong, a.Bat_Dau), p.Ngay_Dong) AS expired,
           DATE_FORMAT(LEAST(TIMESTAMPADD(MINUTE, p.Thoi_Luong, a.Bat_Dau), p.Ngay_Dong), '${sqlDate}') AS deadlineAt
    FROM ThoiGianLamBai AS a JOIN PhongThi AS p ON p.Ma_Phong = a.Ma_Phong
`;

async function getAttempt(database, examId, userId, number) {
    const [[attempt]] = await database.execute(
        `${attemptSelect} WHERE a.Ma_Phong = ? AND a.Ma_ND = ? ${number === undefined ? '' : 'AND a.Lan_Thu = ?'}
         ORDER BY a.Lan_Thu DESC LIMIT 1`,
        number === undefined ? [examId, userId] : [examId, userId, number]
    );
    return attempt;
}

function readAttemptNumber(value) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 2147483647) {
        throw requestError(400, 'Lượt làm bài không hợp lệ.');
    }
    return number;
}

function canStart(exam, attempt) {
    return Boolean(exam.isOpen && !exam.banned &&
        (!attempt || (!attempt.submittedAt && !attempt.expired) || attempt.attemptNumber < exam.attemptLimit));
}

function activeAttempt(exam, attempt) {
    if (!attempt) throw requestError(409, 'Bạn cần bắt đầu bài kiểm tra trước khi nộp bài.');
    if (!exam.isOpen || attempt.expired || attempt.submittedAt) {
        throw requestError(409, 'Lượt làm bài đã kết thúc hoặc hết thời gian.');
    }
}

async function allAnswers(database, examId, studentId) {
    const [rows] = await database.execute(
        `SELECT Ma_ND AS studentId, Lan_Thu AS attemptNumber, STT AS id, Dap_An AS answer
         FROM CauTraLoi WHERE Ma_Phong = ? ${studentId === undefined ? '' : 'AND Ma_ND = ?'}`,
        studentId === undefined ? [examId] : [examId, studentId]
    );
    const answers = new Map();
    for (const row of rows) {
        const key = `${row.studentId}:${row.attemptNumber}`;
        if (!answers.has(key)) answers.set(key, new Map());
        answers.get(key).set(row.id, row.answer);
    }
    return answers;
}

function selectedIndices(question, answer) {
    if (!answer) return [];
    return answer.split('\\').map((choice) => question.options.indexOf(choice))
        .filter((index) => index >= 0).sort((a, b) => a - b);
}

function calculateResult(questions, answers) {
    return {
        correct: questions.filter((question) =>
            selectedIndices(question, answers?.get(question.id)).join(',') === question.correctIndices.join(',')
        ).length,
        total: questions.length
    };
}

function formatAttempt(attempt, questions, answers) {
    const { attemptNumber, startedAt, submittedAt, deadlineAt, expired } = attempt;
    const score = submittedAt ? calculateResult(questions, answers?.get(`${attempt.studentId}:${attemptNumber}`)) : null;
    return { attemptNumber, startedAt, submittedAt, deadlineAt, score,
        status: submittedAt ? 'submitted' : expired ? 'expired' : 'active' };
}

function readAnswers(input, questions) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw requestError(400, 'Câu trả lời không hợp lệ.');
    }
    const byId = new Map(questions.map((item) => [String(item.id), item]));
    const answers = new Map();
    for (const [id, value] of Object.entries(input)) {
        const question = byId.get(id);
        const choices = Array.isArray(value) ? value : [value];
        if (!question || !choices.length || choices.some((choice) => !Number.isInteger(choice) || choice < 0 || choice >= question.options.length) ||
            new Set(choices).size !== choices.length || (question.correctIndices.length === 1 && choices.length > 1)) {
            throw requestError(400, 'Câu trả lời không hợp lệ.');
        }
        answers.set(question.id, [...choices].sort((a, b) => a - b).map((choice) => question.options[choice]).join('\\'));
    }
    return answers;
}

async function replaceAnswers(database, examId, studentId, attemptNumber, answers) {
    await database.execute(
        'DELETE FROM CauTraLoi WHERE Ma_Phong = ? AND Ma_ND = ? AND Lan_Thu = ?',
        [examId, studentId, attemptNumber]
    );
    if (!answers.size) return;
    await database.execute(
        `INSERT INTO CauTraLoi (STT, Ma_Phong, Ma_ND, Lan_Thu, Dap_An)
         VALUES ${Array.from(answers, () => '(?, ?, ?, ?, ?)').join(', ')}`,
        Array.from(answers).flatMap(([id, answer]) => [id, examId, studentId, attemptNumber, answer])
    );
}

async function unlockRoom(exam, value) {
    if (!exam.password) return null;
    if (typeof value !== 'string' || !value.length || value.length > 128) {
        throw requestError(403, 'Nhập mật khẩu phòng thi để làm bài.');
    }
    if (exam.password.startsWith('scrypt$')) {
        if (await verifyPassword(value, exam.password)) return null;
    } else {
        // The original controller saved the submitted room password as plaintext.
        const digest = (text) => createHash('sha256').update(text).digest();
        if (timingSafeEqual(digest(value), digest(exam.password))) return hashPassword(value);
    }
    throw requestError(403, 'Mật khẩu phòng thi không đúng.');
}

function createExams(pool, { requireUser }) {
    const router = Router();

    router.get('/classes/:id/exams', requireUser, async (req, res) => {
        const room = await getClass(pool, req.params.id, req.user.id);
        if (!manages(room, req.user) && (!room.active || !room.joined)) {
            throw requestError(403, 'Bạn cần tham gia lớp để xem bài kiểm tra.');
        }
        const [exams] = await pool.execute(
            `SELECT p.Ma_Phong AS id, p.Ten_Phong AS title, p.Thoi_Luong AS durationMinutes, p.Luot_Thi AS attemptLimit,
                    ch.Id AS chapterId, ch.Title AS chapterTitle,
                    DATE_FORMAT(p.Ngay_Mo, '${sqlDate}') AS opensAt, DATE_FORMAT(p.Ngay_Dong, '${sqlDate}') AS closesAt,
                    p.Ngay_Mo <= UTC_TIMESTAMP(6) AND UTC_TIMESTAMP(6) < p.Ngay_Dong AS isOpen,
                    p.Mat_Khau IS NOT NULL AND p.Mat_Khau <> '' AS requiresPassword,
                    COALESCE(a.Lan_Thu, 0) AS usedAttempts,
                    a.Ket_Thuc IS NOT NULL AS submittedLatest,
                    IFNULL(UTC_TIMESTAMP(6) >= LEAST(TIMESTAMPADD(MINUTE, p.Thoi_Luong, a.Bat_Dau), p.Ngay_Dong), 0) AS expiredLatest,
                    b.Ma_ND IS NOT NULL AS banned,
                    EXISTS (SELECT 1 FROM ThoiGianLamBai AS t
                            WHERE t.Ma_Phong = p.Ma_Phong AND t.Ma_ND = ? AND t.Ket_Thuc IS NOT NULL) AS attempted
             FROM PhongThi AS p
             LEFT JOIN ExamChapter AS link ON link.Ma_Phong = p.Ma_Phong
             LEFT JOIN ClassChapter AS ch ON ch.Id = link.ChapterId AND ch.Ma_Lop = p.Ma_Lop
             LEFT JOIN ThoiGianLamBai AS a ON a.Ma_Phong = p.Ma_Phong AND a.Ma_ND = ?
               AND a.Lan_Thu = (SELECT MAX(t.Lan_Thu) FROM ThoiGianLamBai AS t WHERE t.Ma_Phong = p.Ma_Phong AND t.Ma_ND = a.Ma_ND)
             LEFT JOIN BiCamThi AS b ON b.Ma_Phong = p.Ma_Phong AND b.Ma_ND = ?
             WHERE p.Ma_Lop = ? ORDER BY p.Ngay_Tao DESC, p.Ma_Phong`,
            [req.user.id, req.user.id, req.user.id, req.params.id]
        );
        res.json({ exams: exams.map(({ submittedLatest, expiredLatest, ...exam }) => ({
            ...exam, attempted: Boolean(exam.attempted), isOpen: Boolean(exam.isOpen), banned: Boolean(exam.banned),
            requiresPassword: Boolean(exam.requiresPassword),
            canStart: req.user.role === 'student' && canStart(exam, exam.usedAttempts ? {
                attemptNumber: exam.usedAttempts, submittedAt: submittedLatest, expired: expiredLatest
            } : null)
        })) });
    });

    router.post('/classes/:id/exams', requireUser, async (req, res) => {
        const id = randomBytes(7).toString('hex');
        await inTransaction(pool, async (connection) => {
            // Keep the class state and manager stable until the new exam is saved.
            const room = await getClass(connection, req.params.id, req.user.id, true);
            requireEditableExam(room, req.user);
            const questions = readQuestions(req.body?.questions);
            const settings = await readSettings(req.body);
            await connection.execute(
                `INSERT INTO PhongThi
                   (Ma_Phong, Ma_Lop, Ten_Phong, Ngay_Tao, Ngay_Mo, Ngay_Dong, Mat_Khau, Luot_Thi, Xem_Lai, Thoi_Luong)
                 VALUES (?, ?, ?, UTC_TIMESTAMP(6), ?, ?, ?, ?, ?, ?)`,
                [id, req.params.id, settings.title, settings.opensAt, settings.closesAt, settings.password,
                    settings.limit, settings.review, settings.duration]
            );
            await saveExamChapter(connection, id, req.params.id, req.body?.chapterId);
            await saveQuestions(connection, id, questions);
            const [members] = await connection.execute('SELECT Ma_ND AS id FROM HocSinhThuocLop WHERE Ma_Lop = ?', [req.params.id]);
            for (const member of members) {
                await notify(connection, member.id, 'exam', 'Bài kiểm tra mới', settings.title, '#thi/' + id);
            }
        });
        res.status(201).json({ id });
    });

    router.get('/exams/:id/manage', requireUser, async (req, res) => {
        const payload = await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireManager(exam, req.user);
            const [[chapter]] = await connection.execute(
                `SELECT ch.Id AS chapterId, ch.Title AS chapterTitle
                 FROM ExamChapter AS link JOIN ClassChapter AS ch ON ch.Id = link.ChapterId
                 WHERE link.Ma_Phong = ? AND ch.Ma_Lop = ?`, [exam.id, exam.classId]);
            return { exam: { ...publicExam(exam), hasAttempts: Boolean(exam.hasAttempts),
                chapterId: chapter?.chapterId ?? null, chapterTitle: chapter?.chapterTitle ?? null },
                questions: await getQuestions(connection, exam.id) };
        });
        res.json(payload);
    });

    router.patch('/exams/:id/manage', requireUser, async (req, res) => {
        await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireEditableExam(exam, req.user);
            const questions = req.body?.questions === undefined ? null : readQuestions(req.body.questions);
            const settings = await readSettings(req.body, exam);
            if (exam.hasAttempts && (questions || settings.duration !== exam.durationMinutes ||
                settings.opensAt.getTime() !== Date.parse(exam.opensAt) || settings.closesAt.getTime() < Date.parse(exam.closesAt) ||
                settings.limit < exam.attemptLimit || (exam.closed && settings.closesAt.getTime() !== Date.parse(exam.closesAt)))) {
                throw requestError(409, 'Đã có bài làm. Bạn có thể tăng số lượt hoặc gia hạn bài đang mở.');
            }
            await saveExamChapter(connection, exam.id, exam.classId, req.body?.chapterId);
            await connection.execute(
                `UPDATE PhongThi SET Ten_Phong = ?, Ngay_Mo = ?, Ngay_Dong = ?, Mat_Khau = ?, Luot_Thi = ?, Xem_Lai = ?, Thoi_Luong = ?
                 WHERE Ma_Phong = ?`,
                [settings.title, req.body?.opensAt === undefined ? exam.opensAt.slice(0, -1).replace('T', ' ') : settings.opensAt,
                    req.body?.closesAt === undefined ? exam.closesAt.slice(0, -1).replace('T', ' ') : settings.closesAt,
                    settings.password, settings.limit, settings.review, settings.duration, exam.id]
            );
            if (questions) {
                await connection.execute('DELETE FROM CauHoiThi WHERE Ma_Phong = ?', [exam.id]);
                await saveQuestions(connection, exam.id, questions);
            }
        });
        res.json({ updated: true });
    });

    router.get('/exams/:id/history', requireUser, async (req, res) => {
        const payload = await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id);
            requireStudent(exam, req.user, false);
            const [attempts] = await connection.execute(
                `${attemptSelect} WHERE a.Ma_Phong = ? AND a.Ma_ND = ? ORDER BY a.Lan_Thu DESC`, [exam.id, req.user.id]
            );
            const questions = await getQuestions(connection, exam.id);
            const answers = await allAnswers(connection, exam.id, req.user.id);
            return {
                exam: { ...publicExam(exam), canStart: canStart(exam, attempts[0]) },
                attempts: attempts.map((attempt) => formatAttempt(attempt, questions, answers))
            };
        });
        res.json(payload);
    });

    router.get('/exams/:id/results', requireUser, async (req, res) => {
        const payload = await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id);
            requireManager(exam, req.user);
            const [members] = await connection.execute(
                `SELECT u.Ma_ND AS id, CONCAT_WS(' ', NULLIF(u.Ho_Lot, ''), u.Ten) AS name,
                        h.Ma_ND IS NOT NULL AS enrolled, b.Ma_ND IS NOT NULL AS banned, b.Ly_Do AS reason
                 FROM NguoiDung AS u
                 LEFT JOIN HocSinhThuocLop AS h ON h.Ma_ND = u.Ma_ND AND h.Ma_Lop = ?
                 LEFT JOIN BiCamThi AS b ON b.Ma_ND = u.Ma_ND AND b.Ma_Phong = ?
                 WHERE h.Ma_ND IS NOT NULL OR b.Ma_ND IS NOT NULL
                   OR EXISTS (SELECT 1 FROM ThoiGianLamBai AS a WHERE a.Ma_ND = u.Ma_ND AND a.Ma_Phong = ?)
                 ORDER BY u.Ten, u.Ho_Lot, u.Ma_ND`,
                [exam.classId, exam.id, exam.id]
            );
            const [attempts] = await connection.execute(
                `${attemptSelect} WHERE a.Ma_Phong = ? ORDER BY a.Lan_Thu DESC`, [exam.id]
            );
            const questions = await getQuestions(connection, exam.id);
            const answers = await allAnswers(connection, exam.id);
            const byStudent = new Map();
            for (const attempt of attempts) {
                if (!byStudent.has(attempt.studentId)) byStudent.set(attempt.studentId, []);
                byStudent.get(attempt.studentId).push(formatAttempt(attempt, questions, answers));
            }
            return { exam: publicExam(exam), members: members.map((member) => ({
                ...member, enrolled: Boolean(member.enrolled), banned: Boolean(member.banned), attempts: byStudent.get(member.id) ?? []
            })) };
        });
        res.json(payload);
    });

    router.get('/exams/:id/attempts/:number', requireUser, async (req, res) => {
        const exam = await getExam(pool, req.params.id, req.user.id);
        const manager = manages(exam, req.user);
        if (!manager) {
            requireStudent(exam, req.user, false);
            if (!exam.closed || !exam.allowReview || req.query.studentId !== undefined) {
                throw requestError(403, 'Chưa thể xem lại đáp án của bài kiểm tra này.');
            }
        }
        const studentId = manager ? req.query.studentId : req.user.id;
        if (typeof studentId !== 'string' || !studentId || studentId.length > 7) throw requestError(400, 'Học sinh không hợp lệ.');
        const attempt = await getAttempt(pool, exam.id, studentId, readAttemptNumber(req.params.number));
        if (!attempt?.submittedAt) throw requestError(404, 'Không tìm thấy bài đã nộp.');
        const [questions, answers] = await Promise.all([getQuestions(pool, exam.id), allAnswers(pool, exam.id, studentId)]);
        const selected = answers.get(`${attempt.studentId}:${attempt.attemptNumber}`);
        res.json({ exam: publicExam(exam), attempt: formatAttempt(attempt, questions, answers),
            questions: questions.map((question) => ({ ...question, selectedIndices: selectedIndices(question, selected?.get(question.id)) })) });
    });

    router.put('/exams/:id/bans/:studentId', requireUser, async (req, res) => {
        const reason = req.body?.reason ?? '';
        if (typeof reason !== 'string' || [...reason.trim()].length > 100) {
            throw requestError(400, 'Lý do cấm tối đa 100 ký tự.');
        }
        await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireManager(exam, req.user);
            const value = reason.trim() || null;
            const [record] = await connection.execute(
                `INSERT INTO BiCamThi (Ma_Phong, Ma_ND, Ly_Do)
                 SELECT ?, Ma_ND, ? FROM HocSinhThuocLop WHERE Ma_Lop = ? AND Ma_ND = ?
                 ON DUPLICATE KEY UPDATE Ly_Do = ?`,
                [exam.id, value, exam.classId, req.params.studentId, value]
            );
            if (record.affectedRows === 0) {
                const [[ban]] = await connection.execute(
                    'SELECT 1 FROM BiCamThi WHERE Ma_Phong = ? AND Ma_ND = ?', [exam.id, req.params.studentId]
                );
                if (!ban) throw requestError(404, 'Không tìm thấy học sinh trong lớp.');
            }
        });
        res.json({ banned: true });
    });

    router.delete('/exams/:id/bans/:studentId', requireUser, async (req, res) => {
        await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireManager(exam, req.user);
            await connection.execute(
                'DELETE FROM BiCamThi WHERE Ma_Phong = ? AND Ma_ND = ?', [exam.id, req.params.studentId]
            );
        });
        res.json({ banned: false });
    });

    router.post('/exams/:id/start', requireUser, async (req, res) => {
        const snapshot = await getExam(pool, req.params.id, req.user.id);
        requireStudent(snapshot, req.user);
        if (!snapshot.isOpen) throw requestError(409, 'Bài kiểm tra chưa mở hoặc đã đóng.');
        const upgraded = await unlockRoom(snapshot, req.body?.password);
        const payload = await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireStudent(exam, req.user);
            if (!exam.isOpen) throw requestError(409, 'Bài kiểm tra chưa mở hoặc đã đóng.');
            if (exam.password !== snapshot.password) throw requestError(409, 'Mật khẩu phòng thi đã thay đổi. Hãy thử lại.');
            const questions = await getQuestions(connection, exam.id);
            if (!questions.length) throw requestError(409, 'Bài kiểm tra chưa có câu hỏi.');
            let attempt = await getAttempt(connection, exam.id, req.user.id);
            if (!canStart(exam, attempt)) throw requestError(409, 'Bạn đã hết lượt làm bài kiểm tra.');
            if (upgraded) await connection.execute('UPDATE PhongThi SET Mat_Khau = ? WHERE Ma_Phong = ?', [upgraded, exam.id]);
            if (!attempt || attempt.expired || attempt.submittedAt) {
                await connection.execute(
                    'INSERT INTO ThoiGianLamBai (Ma_ND, Ma_Phong, Lan_Thu, Bat_Dau) VALUES (?, ?, ?, UTC_TIMESTAMP(6))',
                    [req.user.id, exam.id, (attempt?.attemptNumber ?? 0) + 1]
                );
                attempt = await getAttempt(connection, exam.id, req.user.id);
            }
            const byAttempt = await allAnswers(connection, exam.id, req.user.id);
            const saved = byAttempt.get(`${req.user.id}:${attempt.attemptNumber}`);
            return {
                exam: { id: exam.id, classId: exam.classId, title: exam.title, durationMinutes: exam.durationMinutes,
                    deadlineAt: attempt.deadlineAt, serverNow: attempt.serverNow, attemptNumber: attempt.attemptNumber },
                questions: questions.map((question) => ({
                    id: question.id, prompt: question.prompt, options: question.options,
                    multiple: question.correctIndices.length > 1, selectedIndices: selectedIndices(question, saved?.get(question.id))
                }))
            };
        });
        res.json(payload);
    });

    router.put('/exams/:id/attempts/:number/answers', requireUser, async (req, res) => {
        const number = readAttemptNumber(req.params.number);
        await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireStudent(exam, req.user);
            const attempt = await getAttempt(connection, exam.id, req.user.id, number);
            activeAttempt(exam, attempt);
            const questions = await getQuestions(connection, exam.id);
            await replaceAnswers(connection, exam.id, req.user.id, number, readAnswers(req.body?.answers, questions));
        });
        res.json({ saved: true });
    });

    router.post('/exams/:id/submit', requireUser, async (req, res) => {
        const number = req.body?.attemptNumber === undefined ? undefined : readAttemptNumber(req.body.attemptNumber);
        const result = await inTransaction(pool, async (connection) => {
            const exam = await getExam(connection, req.params.id, req.user.id, true);
            requireStudent(exam, req.user);
            if (number === undefined && exam.attemptLimit > 1) throw requestError(400, 'Chỉ định lượt làm bài cần nộp.');
            const attempt = await getAttempt(connection, exam.id, req.user.id, number);
            const questions = await getQuestions(connection, exam.id);
            if (attempt?.submittedAt) {
                const saved = await allAnswers(connection, exam.id, req.user.id);
                return calculateResult(questions, saved.get(`${req.user.id}:${attempt.attemptNumber}`));
            }
            activeAttempt(exam, attempt);
            const answers = readAnswers(req.body?.answers, questions);
            const [submission] = await connection.execute(
                `UPDATE ThoiGianLamBai AS a JOIN PhongThi AS p ON p.Ma_Phong = a.Ma_Phong
                 SET a.Ket_Thuc = UTC_TIMESTAMP(6)
                 WHERE a.Ma_Phong = ? AND a.Ma_ND = ? AND a.Lan_Thu = ? AND a.Ket_Thuc IS NULL
                   AND UTC_TIMESTAMP(6) < LEAST(TIMESTAMPADD(MINUTE, p.Thoi_Luong, a.Bat_Dau), p.Ngay_Dong)`,
                [exam.id, req.user.id, attempt.attemptNumber]
            );
            if (submission.affectedRows !== 1) throw requestError(409, 'Đã hết thời gian nộp bài kiểm tra.');
            await replaceAnswers(connection, exam.id, req.user.id, attempt.attemptNumber, answers);
            return calculateResult(questions, answers);
        });
        res.json(result);
    });

    return router;
}

module.exports = createExams;
