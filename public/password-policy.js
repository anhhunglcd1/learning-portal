(() => {
    'use strict';

    function check(password) {
        const value = typeof password === 'string' ? password : '';
        return {
            length: value.length <= 128 && [...value].length >= 8,
            upper: /\p{Lu}/u.test(value),
            lower: /\p{Ll}/u.test(value),
            special: /[\p{P}\p{S}]/u.test(value)
        };
    }

    const policy = {
        check,
        message: 'Mật khẩu phải có từ 8 đến 128 ký tự, gồm chữ hoa, chữ thường và ký tự đặc biệt.'
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = policy;
    else window.passwordPolicy = policy;
})();
