(function () {
    const formatMoney = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 2 });
    const statuses = { 0: 'Chờ đối soát', 1: 'Đã duyệt', 2: 'Đã từ chối' };
    const amountField = '<label>Số tiền (₫) <input name="amount" type="number" min="1000" max="50000000" step="1" required></label>';

    function money(amount) {
        return formatMoney.format(Number(amount));
    }

    function walletOperationId() {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    }

    async function renderWallet(panel, tools) {
        const { api, escapeHtml, bindForm, runAction, notice, feedback, formatDate, render, openDialog } = tools;
        const wallet = await api('/wallet');
        panel.innerHTML = `
            <div class="page-heading"><h1>Ví học tập</h1></div>
            <div class="class-layout">
                <section class="stack">
                    <div class="panel stack">
                        <p>Số dư khả dụng</p><h2>${money(wallet.balance)}</h2>
                        ${wallet.active ? `<div class="actions">
                            ${wallet.momo ? `<button class="button" type="button" data-wallet="momo">${wallet.momo === 'test' ? 'Thử MoMo' : 'Nạp qua MoMo'}</button>` : ''}
                            <button class="button secondary" type="button" data-wallet="deposit">Gửi yêu cầu nạp</button>
                            <button class="button secondary" type="button" data-wallet="withdrawal">Yêu cầu rút</button>
                        </div>` : '<p class="notice">Ví đang bị khóa.</p>'}
                    </div>
                    <h2>Lịch sử giao dịch</h2>
                    ${wallet.transactions.length ? `<div class="panel">${wallet.transactions.map((entry) => `
                        <div class="list-row">
                            <div><strong>${escapeHtml(entry.description)}</strong><p class="meta">${formatDate(entry.createdAt)} · Số dư ${money(entry.balance)}</p></div>
                            <span class="pill">${entry.credit ? '+' : '−'}${money(entry.amount)}</span>
                        </div>`).join('')}</div>` : notice('Chưa có giao dịch.')}
                    <h2>Yêu cầu nạp và rút</h2>
                    ${wallet.requests.length ? `<div class="panel">${wallet.requests.map((request) => `
                        <div class="list-row">
                            <div><strong>${escapeHtml(request.type)} · ${money(request.amount)}</strong>
                            <p class="meta">${formatDate(request.createdAt)} ${request.note ? '· ' + escapeHtml(request.note) : ''}</p></div>
                            <span class="pill">${statuses[request.status]}</span>
                        </div>`).join('')}</div>` : notice('Chưa có yêu cầu.')}
                    ${wallet.momoOrders.length ? `<h2>Giao dịch MoMo${wallet.momo === 'test' ? ' thử nghiệm' : ''}</h2>
                        <div class="panel">${wallet.momoOrders.map((order) => `<div class="list-row">
                            <div><strong>${money(order.amount)}</strong><p class="meta">${formatDate(order.createdAt)}</p></div>
                            <span class="pill">${order.confirmedAt ? 'Đã xác nhận' : 'Chưa xác nhận'}</span>
                        </div>`).join('')}</div>` : ''}
                </section>
                <section class="stack"><h2>Gói nâng cấp</h2>
                    ${wallet.subscription ? `<p class="notice">Đang dùng gói ${escapeHtml(wallet.subscription.title)} đến ${formatDate(wallet.subscription.expiresAt)}.</p>` : ''}
                    ${wallet.plans.length ? wallet.plans.map((plan) => `<div class="panel stack">
                        <h3>${escapeHtml(plan.title)}</h3>
                        <p>${money(plan.price)} · ${plan.days} ngày</p>
                        <p class="meta">${escapeHtml(plan.description || '')}</p>
                        <div><button class="button secondary" type="button" data-plan="${plan.id}">${plan.id === wallet.subscription?.id ? 'Gia hạn' : 'Chọn gói'}</button></div>
                    </div>`).join('') : notice('Chưa có gói đang bán.')}
                </section>
            </div>`;
        for (const button of panel.querySelectorAll('[data-wallet]')) {
            button.addEventListener('click', () => {
                const action = button.dataset.wallet;
                const requestId = action === 'withdrawal' ? walletOperationId() : undefined;
                const depositing = action === 'deposit';
                const withdrawing = action === 'withdrawal';
                const form = openDialog(withdrawing ? 'Yêu cầu rút ví' : depositing ? 'Gửi giao dịch nạp ví' : 'Nạp ví qua MoMo', `
                    <form class="stack">${amountField}
                    ${depositing ? '<p class="meta">Nhập mã giao dịch đã chuyển qua kênh do quản trị viên hướng dẫn.</p><label>Mã giao dịch <input name="reference" minlength="4" maxlength="20" required></label>' : ''}
                    ${withdrawing ? '<label>Ngân hàng <input name="bank" maxlength="100" required></label><label>Số tài khoản nhận <input name="account" inputmode="numeric" minlength="5" maxlength="20" required></label>' : ''}
                    ${action === 'momo' && wallet.momo === 'test' ? '<p class="meta">Giao dịch thử nghiệm chỉ hiển thị xác nhận, không cộng vào ví khả dụng.</p>' : ''}
                    <button class="button" type="submit">${action === 'momo' ? 'Mở trang MoMo' : 'Gửi yêu cầu'}</button>${feedback}</form>`).querySelector('form');
                bindForm(form, async (data) => {
                    const path = depositing ? '/deposits' : withdrawing ? '/withdrawals' : '/momo';
                    const result = await api('/wallet' + path, 'POST',
                        { ...Object.fromEntries(data), amount: Number(data.get('amount')), requestId });
                    if (result.payUrl) {
                        location.assign(result.payUrl);
                        return;
                    }
                    form.closest('dialog').close();
                    render();
                });
            });
        }
        for (const button of panel.querySelectorAll('[data-plan]')) {
            button.addEventListener('click', () => {
                const plan = wallet.plans.find((item) => String(item.id) === button.dataset.plan);
                const requestId = walletOperationId();
                const content = openDialog('Xác nhận dùng số dư ví', `
                    <div class="stack"><p>${escapeHtml(plan.title)} · ${money(plan.price)} · ${plan.days} ngày</p>
                    <button class="button" type="button">Xác nhận</button>${feedback}</div>`);
                const confirm = content.querySelector('button');
                confirm.addEventListener('click', () => runAction(confirm, async () => {
                    await api('/wallet/plans/' + plan.id + '/subscribe', 'POST', { requestId });
                    content.closest('dialog').close();
                    render();
                }, content.querySelector('.feedback')));
            });
        }
    }

    async function renderAdmin(panel, tools) {
        const { api, escapeHtml, bindForm, notice, openDialog, feedback, formatDate, render } = tools;
        const { requests } = await api('/admin/wallet-requests');
        panel.innerHTML = `<div class="page-heading"><h1>Đối soát ví</h1></div>
            <section class="stack">
                <div class="section-heading"><h2>Yêu cầu chờ duyệt</h2><button type="button" class="button secondary" data-add-plan>Thêm gói nâng cấp</button></div>
                ${requests.length ? `<div class="panel">${requests.map((request) => `
                    <div class="list-row">
                        <div><strong>${escapeHtml(request.name)} · ${escapeHtml(request.type)} · ${money(request.amount)}</strong>
                        <p class="meta">${formatDate(request.createdAt)} · ${escapeHtml(request.reference)} ${request.note ? '· ' + escapeHtml(request.note) : ''}</p></div>
                        <button class="button secondary" type="button" data-request="${escapeHtml(request.id)}">Xử lý</button>
                    </div>`).join('')}</div>` : notice('Không có yêu cầu chờ xử lý.')}
            </section>`;
        for (const button of panel.querySelectorAll('[data-request]')) {
            button.addEventListener('click', () => {
                const item = requests.find((request) => request.id === button.dataset.request);
                const form = openDialog(item.type + ' · ' + money(item.amount), `
                    <form class="stack">
                        <p class="meta">${item.type === 'Nạp tiền' ? 'Duyệt sau khi đối chiếu khoản tiền đã nhận.' : 'Duyệt sau khi đã chuyển tiền cho người nhận.'}</p>
                        <label>Quyết định <select name="decision" required>
                            <option value="">Chọn quyết định</option><option value="approve">Duyệt</option><option value="reject">Từ chối</option>
                        </select></label>
                        <label>Ghi chú <input name="note" maxlength="90"></label>
                        <button class="button" type="submit">Lưu quyết định</button>${feedback}
                    </form>`).querySelector('form');
                bindForm(form, async (data) => {
                    await api('/admin/wallet-requests/' + encodeURIComponent(item.id) + '/decision', 'POST',
                        { approve: data.get('decision') === 'approve', note: data.get('note') });
                    form.closest('dialog').close();
                    render();
                });
            });
        }
        panel.querySelector('[data-add-plan]').addEventListener('click', () => {
            const form = openDialog('Thêm gói nâng cấp', `<form class="stack">
                <label>Tên gói <input name="title" maxlength="10" required></label>
                ${amountField}<label>Số ngày <input name="days" type="number" min="1" max="365" required></label>
                <label>Mô tả <input name="description" maxlength="100"></label>
                <button class="button" type="submit">Lưu gói</button>${feedback}
            </form>`).querySelector('form');
            bindForm(form, async (data) => {
                await api('/admin/wallet-plans', 'POST', {
                    title: data.get('title'), price: Number(data.get('amount')), days: Number(data.get('days')),
                    description: data.get('description')
                });
                form.closest('dialog').close();
                location.hash = 'wallet';
            });
        });
    }

    window.walletTools = { renderWallet, renderAdmin };
})();
